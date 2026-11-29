// Copyright 2026 faxcorp, Apache-2.0
#include "TopoTopoPackage.h"

#include "Editor.h"
#include "EditorFramework/AssetImportData.h"
#include "Logging/MessageLog.h"
#include "Containers/Ticker.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/Level.h"
#include "Engine/StaticMesh.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "FileHelpers.h"
#include "Misc/App.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "ScopedTransaction.h"
#include "TopoTopoCook.h"
#include "TopoTopoImporter.h"
#include "TopoTopoInstances.h"
#include "TopoTopoRunner.h"
#include "UObject/AssetRegistryTagsContext.h"
#include "UObject/Package.h"

UTopoTopoPackage::UTopoTopoPackage() = default;
FTopoTopoPlaceLandscape UTopoTopoPackage::ImportLandscapeBundle;

void UTopoTopoPackage::PostInitProperties()
{
    if (!HasAnyFlags(RF_ClassDefaultObject | RF_NeedLoad))
    {
        AssetImportData = NewObject<UAssetImportData>(this, TEXT("AssetImportData"));
    }
    Super::PostInitProperties();
}

void UTopoTopoPackage::GetAssetRegistryTags(FAssetRegistryTagsContext Context) const
{
    // what Auto Reimport finds an asset by when its source file changes
    if (AssetImportData)
    {
        Context.AddTag(FAssetRegistryTag(SourceFileTagName(), AssetImportData->GetSourceData().ToJson(), FAssetRegistryTag::TT_Hidden));
    }
    Super::GetAssetRegistryTags(Context);
}

FString UTopoTopoPackage::SourceFile() const
{
    return AssetImportData ? AssetImportData->GetFirstFilename() : FString();
}

void UTopoTopoPackage::PostEditChangeProperty(FPropertyChangedEvent& Event)
{
    Super::PostEditChangeProperty(Event);
    const FName Name = Event.GetMemberPropertyName();
    if (Name != GET_MEMBER_NAME_CHECKED(UTopoTopoPackage, OutputFolder) && Name != GET_MEMBER_NAME_CHECKED(UTopoTopoPackage, bPerOutputFolders)
        && Name != GET_MEMBER_NAME_CHECKED(UTopoTopoPackage, SkipOutputs) && Name != GET_MEMBER_NAME_CHECKED(UTopoTopoPackage, InstanceMode)) { return; }
    OptionsChanged();
}

void UTopoTopoPackage::PostEditUndo()
{
    Super::PostEditUndo();
    // undo and redo bring back other import options: the file the cook reads follows them
    OptionsChanged();
}

void UTopoTopoPackage::OptionsChanged()
{
    FString Error;
    if (!TopoTopo::WriteImportOptions(this, Error))
    {
        TopoTopo::FailCook(this, Error);
        return;
    }
    if (bCookPending) { return; }
    bCookPending = true;
    // the cook and its imports run after the property edit's transaction, so they never become part of its undo step
    FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateWeakLambda(this, [this](float)
    {
        if (GEditor && GEditor->IsTransactionActive()) { return true; }
        bCookPending = false;
        TopoTopo::CookNow(this, false);
        return false;
    }));
}

void UTopoTopoPackage::Recook()
{
    TopoTopo::RequestCook(this, TopoTopo::ECookReason::Recook, true);
}

void UTopoTopoPackage::OpenInTopoTopo()
{
    const FString Topo = SourceFile();
    TopoTopo::OpenViewer(FPaths::GetPath(Topo), FPaths::GetBaseFilename(Topo));
}

void UTopoTopoPackage::ShowCookReport()
{
    FMessageLog(TopoTopo::MessageLogName).Open(EMessageSeverity::Info, true);
}

void UTopoTopoPackage::PlaceTerrainInLevel()
{
    PlaceTerrain(false);
}

bool UTopoTopoPackage::HasTerrain() const
{
    return Outputs.ContainsByPredicate([](const FTopoTopoOutputStatus& Output) { return !Output.Bundle.IsEmpty(); });
}

bool UTopoTopoPackage::UpdatePlacedMesh(const FString& OutputId, UStaticMesh* Mesh) const
{
    if (!GEditor) { return false; }
    const FName Tag = PlacementTag(OutputId);
    TOptional<FScopedTransaction> Transaction;
    bool bChanged = false;
    for (const FWorldContext& Context : GEditor->GetWorldContexts())
    {
        UWorld* World = Context.World();
        if (Context.WorldType != EWorldType::Editor || !World) { continue; }
        for (ULevel* Level : World->GetLevels())
        {
            for (AActor* Actor : Level->Actors)
            {
                AStaticMeshActor* Placed = Cast<AStaticMeshActor>(Actor);
                if (!IsValid(Placed) || !Placed->ActorHasTag(Tag)) { continue; }
                UStaticMeshComponent* Component = Placed->GetStaticMeshComponent();
                if (Component->GetStaticMesh() == Mesh) { continue; }
                if (!Transaction.IsSet())
                {
                    Transaction.Emplace(NSLOCTEXT("TopoTopoImport", "UpdatePlacedMeshesTransaction", "Update placed TopoTopo meshes"));
                }
                Placed->Modify();
                Component->SetFlags(RF_Transactional);
                Component->Modify();
                if (Component->SetStaticMesh(Mesh))
                {
                    Placed->MarkPackageDirty();
                    Level->MarkPackageDirty();
                    bChanged = true;
                }
            }
        }
    }
    return bChanged;
}

void UTopoTopoPackage::PlaceTerrain(bool bSave)
{
    FMessageLog Log(TopoTopo::MessageLogName);
    const auto Warn = [&](const FString& Reason)
    {
        const FString Line = FString::Printf(TEXT("TopoTopo: %s: %s"), *GetPathName(), *Reason);
        UE_LOG(LogTopoTopo, Warning, TEXT("%s"), *Line);
        Log.Warning(FText::FromString(Line));
    };
    if (!HasTerrain())
    {
        Warn(TEXT("has no terrain output"));
        if (!FApp::IsUnattended()) { Log.Open(EMessageSeverity::Warning, true); }
        return;
    }
    UWorld* World = GEditor && !GEditor->PlayWorld ? GEditor->GetEditorWorldContext().World() : nullptr;
    if (!World || !World->GetCurrentLevel())
    {
        Warn(TEXT("open an editor level outside Play/Simulate mode before placing terrain"));
        return;
    }
    if (!ImportLandscapeBundle.IsBound())
    {
        Warn(TEXT("the TopoTopo landscape importer is unavailable"));
        return;
    }

    ULevel* Level = World->GetCurrentLevel();
    const TArray<UPackage*> ExternalBefore = bSave ? Level->GetLoadedExternalObjectPackages() : TArray<UPackage*>{};
    TSet<UPackage*> ToSave;
    const FString Project = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir());
    int32 Landscapes = 0, Meshes = 0, Instances = 0;
    bool bSceneIncludesObjects = false;
    TOptional<FScopedTransaction> Transaction;
    Transaction.Emplace(NSLOCTEXT("TopoTopoImport", "PlaceTerrainTransaction", "Place TopoTopo outputs"));
    for (const FTopoTopoOutputStatus& Output : Outputs)
    {
        if (Output.Bundle.IsEmpty()) { continue; }
        FTopoTopoLandscapePlacement Placement;
        Placement.World = World;
        Placement.Tag = PlacementTag(Output.Id);
        Placement.Directory = FPaths::GetPath(Project / Output.Bundle);
        Placement.Destination = PlacementDestination(Output.Id);
        Placement.ToSave = bSave ? &ToSave : nullptr;
        FString Message;
        if (!ImportLandscapeBundle.Execute(Placement, Message))
        {
            Warn(FString::Printf(TEXT("could not place %s: %s"), *Output.Id, *Message));
            continue;
        }
        ++Landscapes;
        bSceneIncludesObjects |= Output.Kind == TEXT("scene");
    }
    if (!Landscapes) { return; }
    if (!bSceneIncludesObjects)
    {
        // Terrain bundles contain the ground. Place the separately imported assets so live cooks can update them.
        Level->Modify();
        FActorSpawnParameters Spawn;
        Spawn.ObjectFlags = RF_Transactional;
        Spawn.OverrideLevel = Level;
        for (const FTopoTopoOutputStatus& Output : Outputs)
        {
            if (Output.bEmptyMesh || !Output.Bundle.IsEmpty() || (Output.Kind != TEXT("mesh") && Output.Kind != TEXT("instances") && Output.Kind != TEXT("scene"))) { continue; }
            const FName Tag = PlacementTag(Output.Id);
            const FString Label = TEXT("Topo_") + Output.Id;
            TArray<AStaticMeshActor*> ExistingMeshes;
            TArray<ATopoTopoInstancesActor*> ExistingInstances;
            bool bBakedInstances = false;
            for (AActor* Actor : Level->Actors)
            {
                if (!IsValid(Actor)) { continue; }
                const bool bTagged = Actor->ActorHasTag(Tag);
                if (!bTagged && (Actor->GetActorLabel() != Label || Actor->Tags.ContainsByPredicate([](FName ExistingTag)
                {
                    return ExistingTag.ToString().StartsWith(TEXT("TopoTopo."));
                }))) { continue; }
                if (AStaticMeshActor* Mesh = Cast<AStaticMeshActor>(Actor)) { ExistingMeshes.Add(Mesh); }
                else if (ATopoTopoInstancesActor* Instanced = Cast<ATopoTopoInstancesActor>(Actor)) { ExistingInstances.Add(Instanced); }
                else if (bTagged && Actor->GetClass() == AActor::StaticClass()) { bBakedInstances = true; }
            }
            TArray<UStaticMesh*> StaticMeshes;
            TSet<UStaticMesh*> Prototypes;
            for (const TSoftObjectPtr<UObject>& Asset : Output.Assets)
            {
                UObject* Object = Asset.LoadSynchronous();
                if (UTopoTopoInstances* Data = Cast<UTopoTopoInstances>(Object))
                {
                    for (const FTopoTopoInstanceGroup& Group : Data->Groups) { Prototypes.Add(Group.Mesh.Get()); }
                    if (bBakedInstances) { continue; }
                    ATopoTopoInstancesActor** Match = ExistingInstances.FindByPredicate([&](const ATopoTopoInstancesActor* Actor)
                    {
                        return Actor->Instances == Data || Actor->ActorHasTag(Tag);
                    });
                    if (Match)
                    {
                        ATopoTopoInstancesActor* Actor = *Match;
                        if (!Actor->ActorHasTag(Tag) || Actor->Instances != Data)
                        {
                            Actor->Modify();
                            Actor->Tags.AddUnique(Tag);
                            Actor->Instances = Data;
                            Actor->Rebuild();
                        }
                        if (bSave && Actor->GetExternalPackage()) { ToSave.Add(Actor->GetExternalPackage()); }
                        continue;
                    }
                    if (ATopoTopoInstancesActor* Actor = World->SpawnActor<ATopoTopoInstancesActor>(Spawn))
                    {
                        Actor->Tags.Add(Tag);
                        Actor->SetActorLabel(Label);
                        Actor->Instances = Data;
                        Actor->Rebuild();
                        Actor->MarkPackageDirty();
                        Instances += Data->NumInstances();
                    }
                    else { Warn(FString::Printf(TEXT("could not place %s"), *Data->GetName())); }
                }
                else if (UStaticMesh* Mesh = Cast<UStaticMesh>(Object)) { StaticMeshes.Add(Mesh); }
            }
            StaticMeshes.RemoveAll([&](UStaticMesh* Mesh) { return Prototypes.Contains(Mesh); });
            StaticMeshes.RemoveAll([&](UStaticMesh* Mesh)
            {
                const int32 Index = ExistingMeshes.IndexOfByPredicate([Mesh](const AStaticMeshActor* Actor)
                {
                    return Actor->GetStaticMeshComponent()->GetStaticMesh() == Mesh;
                });
                if (Index == INDEX_NONE) { return false; }
                AStaticMeshActor* Actor = ExistingMeshes[Index];
                if (!Actor->ActorHasTag(Tag))
                {
                    Actor->Modify();
                    Actor->Tags.Add(Tag);
                    if (bSave && Actor->GetExternalPackage()) { ToSave.Add(Actor->GetExternalPackage()); }
                }
                ExistingMeshes.RemoveAtSwap(Index);
                return true;
            });
            ExistingMeshes.RemoveAll([Tag](const AStaticMeshActor* Actor) { return !Actor->ActorHasTag(Tag); });
            for (UStaticMesh* Mesh : StaticMeshes)
            {
                AStaticMeshActor* Actor = ExistingMeshes.IsEmpty() ? nullptr : ExistingMeshes.Pop();
                if (!Actor)
                {
                    Actor = World->SpawnActor<AStaticMeshActor>(Spawn);
                    if (!Actor) { Warn(FString::Printf(TEXT("could not place %s"), *Mesh->GetName())); continue; }
                    Actor->Tags.Add(Tag);
                    Actor->SetActorLabel(Label);
                    ++Meshes;
                }
                Actor->Modify();
                Actor->GetStaticMeshComponent()->Modify();
                Actor->GetStaticMeshComponent()->SetStaticMesh(Mesh);
                Actor->MarkPackageDirty();
                if (bSave && Actor->GetExternalPackage()) { ToSave.Add(Actor->GetExternalPackage()); }
            }
        }
    }
    Transaction.Reset();
    UE_LOG(LogTopoTopo, Display, TEXT("TopoTopo: %s: placed or updated %d Landscape output(s), added %d separate mesh actor(s) and %d separate instances"), *GetPathName(), Landscapes, Meshes, Instances);
    if (!bSave) { return; }
    // a level that was never saved would ask for a file name, which no one answers in an unattended editor
    if (FPackageName::IsTempPackage(Level->GetOutermost()->GetName()))
    {
        Warn(TEXT("the level was never saved, so it is not saved now: open a saved map (the map argument of the command line)"));
        return;
    }
    Level->MarkPackageDirty();
    ToSave.Add(Level->GetOutermost());
    for (UPackage* External : Level->GetLoadedExternalObjectPackages())
    {
        if (!ExternalBefore.Contains(External)) { ToSave.Add(External); }
    }
    if (UEditorLoadingAndSavingUtils::SavePackages(ToSave.Array(), true))
    {
        UE_LOG(LogTopoTopo, Display, TEXT("TopoTopo: saved %s and its new assets"), *Level->GetOutermost()->GetName());
    }
    else { Warn(TEXT("could not save the level and its new assets")); }
}
