// Copyright 2026 faxcorp, Apache-2.0
#if WITH_DEV_AUTOMATION_TESTS

#include "Components/HierarchicalInstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "HAL/FileManager.h"
#include "ImageCore.h"
#include "ImageUtils.h"
#include "Landscape.h"
#include "LandscapeEdit.h"
#include "LandscapeLayerInfoObject.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/ScopeExit.h"
#include "Tests/AutomationEditorCommon.h"
#include "TopoTopoInstances.h"
#include "TopoTopoPackage.h"
#include "UObject/StrongObjectPtr.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTopoTopoPlacedLandscapeTest, "TopoTopo.Editor.PlacedLandscape",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTopoTopoPlacedLandscapeTest::RunTest(const FString& Parameters)
{
    UWorld* World = FAutomationEditorCommonUtils::CreateNewMap();
    if (!TestNotNull(TEXT("Editor test map"), World)) { return false; }
    const FString Id = TEXT("PlacementTest_") + FGuid::NewGuid().ToString(EGuidFormats::Digits);
    const FString Directory = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir() / TEXT("Automation/TopoTopo") / Id);
    if (!TestTrue(TEXT("Create fixture folder"), IFileManager::Get().MakeDirectory(*(Directory / TEXT("layers")), true))) { return false; }
    ON_SCOPE_EXIT { IFileManager::Get().DeleteDirectory(*Directory, false, true); };
    const FString Manifest = Directory / TEXT("landscape.json");
    const auto WriteBundle = [&](int32 Side, uint16 Base, uint8 Weight, int32 OriginZ = 0, int32 ScaleZ = 10)
    {
        TArray<uint8> Bytes;
        for (int32 I = 0; I < Side * Side; ++I)
        {
            const uint16 Height = Base + I;
            Bytes.Add(static_cast<uint8>(Height));
            Bytes.Add(static_cast<uint8>(Height >> 8));
        }
        TArray<uint8> Mask;
        Mask.Init(Weight, Side * Side);
        TArray64<uint8> PNG;
        return FImageUtils::CompressImage(PNG, TEXT(".png"), FImageView(Mask.GetData(), Side, Side, ERawImageFormat::G8)) &&
            FFileHelper::SaveArrayToFile(PNG, *(Directory / TEXT("layers/grass.png"))) &&
            FFileHelper::SaveArrayToFile(Bytes, *(Directory / TEXT("heightmap.r16"))) &&
            FFileHelper::SaveStringToFile(FString::Printf(TEXT(R"json({"format":"topotopo-unreal-landscape","version":1,
"heightmap":{"file":"heightmap.r16"},"instances":null,"layers":[{"name":"grass","file":"layers/grass.png","min":0,"max":1,"encoding":"linear"}],
"landscape":{"exact_fit":true,"overall_resolution":[%d,%d],"sections_per_component":1,"section_size_quads":7,
"actor_location_cm":[0,0,%d],"scale":[100,100,%d]}})json"), Side, Side, OriginZ, ScaleZ), *Manifest);
    };
    TStrongObjectPtr<UTopoTopoPackage> Package(NewObject<UTopoTopoPackage>(GetTransientPackage(), FName(*Id)));
    FTopoTopoOutputStatus& Terrain = Package->Outputs.AddDefaulted_GetRef();
    Terrain.Id = Terrain.Kind = TEXT("terrain");
    Terrain.Bundle = Manifest;
    const FString Project = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir());
    FPaths::MakePathRelativeTo(Terrain.Bundle, *Project);
    UStaticMesh* Cube = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube"));
    if (!TestNotNull(TEXT("Engine cube mesh"), Cube)) { return false; }
    TStrongObjectPtr<UTopoTopoInstances> Instances(NewObject<UTopoTopoInstances>());
    Instances->Groups.Add({Cube, {FTransform::Identity}});
    FTopoTopoOutputStatus& Trees = Package->Outputs.AddDefaulted_GetRef();
    Trees.Id = TEXT("trees");
    Trees.Kind = TEXT("instances");
    Trees.Assets.Add(TSoftObjectPtr<UObject>(Instances.Get()));
    FTopoTopoOutputStatus& Road = Package->Outputs.AddDefaulted_GetRef();
    Road.Id = TEXT("road");
    Road.Kind = TEXT("mesh");
    Road.Assets.Add(TSoftObjectPtr<UObject>(Cube));
    if (!TestTrue(TEXT("Write first terrain bundle"), WriteBundle(8, 32768, 30))) { return false; }
    Package->PlaceTerrain(false);
    TActorIterator<ALandscape> First(World);
    if (!TestTrue(TEXT("First placement has a Landscape"), static_cast<bool>(First))) { return false; }
    ALandscape* Original = *First;
    Original->SetActorLabel(TEXT("Test ground"));
    Original->SetFolderPath(TEXT("Test folder"));
    const FName Grass(TEXT("grass"));
    const FLandscapeTargetLayerSettings* Target = Original->GetTargetLayers().Find(Grass);
    if (!TestNotNull(TEXT("First placement has a grass target layer"), Target) ||
        !TestNotNull(TEXT("First placement has a grass layer info"), Target->LayerInfoObj.Get())) { return false; }
    ULandscapeLayerInfoObject* GrassInfo = Target->LayerInfoObj;
    UMaterialInterface* Material = Original->LandscapeMaterial;
    FTransform Transform = Original->GetActorTransform();
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        TestFalse(TEXT("Terrain without bundle objects has no empty holder"), It->GetClass() == AActor::StaticClass() &&
            It->GetActorLabel().StartsWith(TEXT("TopoTopo_") + Id));
    }

    const auto Check = [&](int32 Side, uint16 Base, uint8 Weight) -> ALandscape*
    {
        TArray<ALandscape*> Landscapes;
        for (TActorIterator<ALandscape> It(World); It; ++It) { Landscapes.Add(*It); }
        int32 Actors = 0;
        for (TActorIterator<ATopoTopoInstancesActor> It(World); It; ++It) { ++Actors; }
        TestEqual(TEXT("Only one instance actor after placing again"), Actors, 1);
        int32 Roads = 0;
        for (TActorIterator<AStaticMeshActor> It(World); It; ++It) { Roads += It->GetActorLabel() == TEXT("Topo_road"); }
        TestEqual(TEXT("Only one road actor after placing again"), Roads, 1);
        if (!TestEqual(TEXT("Only one Landscape after placing again"), Landscapes.Num(), 1)) { return nullptr; }
        ALandscape* Ground = Landscapes[0];
        TestEqual(TEXT("Landscape label retained"), Ground->GetActorLabel(), FString(TEXT("Test ground")));
        TestEqual(TEXT("Landscape folder retained"), Ground->GetFolderPath(), FName(TEXT("Test folder")));
        TestTrue(TEXT("Landscape material retained"), Ground->LandscapeMaterial == Material);
        TestTrue(TEXT("Landscape transform retained"), Ground->GetActorTransform().Equals(Transform));
        const FLandscapeTargetLayerSettings* CurrentTarget = Ground->GetTargetLayers().Find(Grass);
        TestTrue(TEXT("Grass layer info asset retained"), CurrentTarget && CurrentTarget->LayerInfoObj == GrassInfo);
        TArray<uint16> Heights;
        Heights.SetNumZeroed(Side * Side);
        TArray<uint8> Weights;
        Weights.SetNumZeroed(Side * Side);
        FLandscapeEditDataInterface Edit(Ground->GetLandscapeInfo(), FGuid(), false);
        Edit.GetHeightDataFast(0, 0, Side - 1, Side - 1, Heights.GetData(), Side);
        Edit.GetWeightDataFast(GrassInfo, 0, 0, Side - 1, Side - 1, Weights.GetData(), Side);
        for (int32 Index : {0, Side + 2, Side * Side - 1})
        {
            TestEqual(TEXT("Sample comes from the latest terrain bundle"), Heights[Index], static_cast<uint16>(Base + Index));
            TestEqual(TEXT("Weight comes from the latest terrain bundle"), Weights[Index], Weight);
        }
        return Ground;
    };
    if (!TestTrue(TEXT("Write changed terrain bundle"), WriteBundle(8, 33000, 140))) { return false; }
    Package->PlaceTerrain(false);
    TestTrue(TEXT("Same-size terrain uses the same actor"), Check(8, 33000, 140) == Original);
    if (HasAnyErrors()) { return false; }
    // Simulate a level saved by the earlier importer, which did not record placement tags.
    Original->Tags.Reset();
    for (TActorIterator<ATopoTopoInstancesActor> It(World); It; ++It) { It->Tags.Reset(); }
    for (TActorIterator<AStaticMeshActor> It(World); It; ++It)
    {
        if (It->GetActorLabel() == TEXT("Topo_road")) { It->Tags.Reset(); }
    }
    if (!TestTrue(TEXT("Write recooked terrain with a new Z encoding"), WriteBundle(8, 33500, 210, 40, 18))) { return false; }
    Package->PlaceTerrain(false);
    Transform.SetLocation(FVector(0, 0, 40));
    Transform.SetScale3D(FVector(100, 100, 18));
    TestTrue(TEXT("Placement keeps the actor with updated Z encoding"), Check(8, 33500, 210) == Original);
    if (!TestTrue(TEXT("Write resized terrain bundle"), WriteBundle(15, 33800, 50, 40, 18))) { return false; }
    Package->PlaceTerrain(false);
    ALandscape* Resized = Check(15, 33800, 50);
    TestTrue(TEXT("Resizing replaces the Landscape actor"), Resized && Resized != Original);
    if (!HasAnyErrors()) { AddInfo(TEXT("Repeat placement kept one road and one instance actor and applied new heights, weights and layout.")); }
    return !HasAnyErrors();
}

#endif
