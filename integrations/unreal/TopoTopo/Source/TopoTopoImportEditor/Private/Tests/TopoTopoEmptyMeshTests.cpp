// Copyright 2026 faxcorp, Apache-2.0
#if WITH_DEV_AUTOMATION_TESTS

#include "Components/StaticMeshComponent.h"
#include "Editor.h"
#include "EditorFramework/AssetImportData.h"
#include "Engine/StaticMesh.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "HAL/FileManager.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/ScopeExit.h"
#include "TopoTopoImporter.h"
#include "TopoTopoPackage.h"
#include "UObject/Package.h"
#include "UObject/StrongObjectPtr.h"
#include "UObject/UObjectIterator.h"

namespace
{
    bool WriteTriangle(const FString& File, int32 Size)
    {
        const FString Json = FString::Printf(TEXT(
            "{\"asset\":{\"version\":\"2.0\"},\"scene\":0,\"scenes\":[{\"nodes\":[0]}],"
            "\"nodes\":[{\"name\":\"Road\",\"mesh\":0}],\"meshes\":[{\"primitives\":[{\"attributes\":{\"POSITION\":0}}]}],"
            "\"accessors\":[{\"bufferView\":0,\"componentType\":5126,\"count\":3,\"type\":\"VEC3\",\"min\":[0,0,0],\"max\":[%d,%d,0]}],"
            "\"bufferViews\":[{\"buffer\":0,\"byteLength\":36,\"target\":34962}],\"buffers\":[{\"byteLength\":36}]}"), Size, Size);
        const FTCHARToUTF8 Encoded(*Json);
        const int32 JsonLength = Align(Encoded.Length(), 4);
        const float Vertices[] = { 0, 0, 0, float(Size), 0, 0, 0, float(Size), 0 };
        TArray<uint8> Glb;
        const auto Write32 = [&Glb](uint32 Value)
        {
            for (int32 Shift = 0; Shift < 32; Shift += 8) { Glb.Add(uint8(Value >> Shift)); }
        };
        Write32(0x46546c67);
        Write32(2);
        Write32(28 + JsonLength + sizeof(Vertices));
        Write32(JsonLength);
        Write32(0x4e4f534a);
        Glb.Append(reinterpret_cast<const uint8*>(Encoded.Get()), Encoded.Length());
        while (Glb.Num() % 4) { Glb.Add(' '); }
        Write32(sizeof(Vertices));
        Write32(0x004e4942);
        Glb.Append(reinterpret_cast<const uint8*>(Vertices), sizeof(Vertices));
        return FFileHelper::SaveArrayToFile(Glb, *File);
    }
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTopoTopoEmptyMeshClearsTest, "TopoTopo.Editor.Import.EmptyMeshClears",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTopoTopoEmptyMeshClearsTest::RunTest(const FString&)
{
    if (!TestNotNull(TEXT("Editor engine"), GEditor)) { return false; }
    const FString Id = FGuid::NewGuid().ToString(EGuidFormats::Digits);
    const FString Folder = TEXT("/Temp/TopoTopo/") + Id;
    const FString Dir = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir()) / TEXT("TopoTopo/Tests") / Id;
    const FString File = Dir / TEXT("road.glb");
    const FString Report = Dir / TEXT("report.json");
    const FString Record = Dir / TEXT(".topotopo/unreal.json");
    ON_SCOPE_EXIT
    {
        IFileManager::Get().DeleteDirectory(*Dir, false, true);
        for (TObjectIterator<UPackage> It; It; ++It)
        {
            if (It->GetName().StartsWith(Folder + TEXT("/"))) { It->SetDirtyFlag(false); }
        }
    };
    if (!TestTrue(TEXT("Create the test folder"), IFileManager::Get().MakeDirectory(*(Dir / TEXT(".topotopo")), true))) { return false; }
    FString RelativeFile = File;
    const FString Project = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir());
    if (!TestTrue(TEXT("Get the GLB path relative to the project"), FPaths::MakePathRelativeTo(RelativeFile, *Project))) { return false; }
    TStrongObjectPtr<UTopoTopoPackage> Package(NewObject<UTopoTopoPackage>(GetTransientPackage()));
    Package->AssetImportData->UpdateFilenameOnly(Dir / TEXT("track.topo"));

    const auto WriteMeshCook = [&](int32 Size, const TCHAR* Hash)
    {
        const FString Text = FString::Printf(TEXT(
            "{\"protocol\":1,\"outputs\":[{\"id\":\"road\",\"kind\":\"mesh\",\"state\":\"written\",\"files\":[\"%s\"],"
            "\"import\":[{\"as\":\"static_mesh\",\"file\":\"%s\",\"folder\":\"%s\",\"name\":\"road\"}]}]}"),
            *RelativeFile, *RelativeFile, *Folder);
        const FString Hashes = FString::Printf(TEXT("{\"outputs\":{\"road\":{\"files\":{\"%s\":\"%s\"}}}}"), *RelativeFile, Hash);
        return WriteTriangle(File, Size) && FFileHelper::SaveStringToFile(Text, *Report) && FFileHelper::SaveStringToFile(Hashes, *Record);
    };
    const auto Apply = [&]() { return TopoTopo::ApplyCook(Package.Get(), 0, Report, FString(), false, false); };
    if (!TestTrue(TEXT("Write the first mesh cook"), WriteMeshCook(1, TEXT("first")))) { return false; }
    if (!TestTrue(TEXT("Apply the first mesh cook"), Apply().State == TopoTopo::ECookState::Cooked) ||
        !TestTrue(TEXT("The first cook has one mesh asset"), Package->Outputs.Num() == 1 && Package->Outputs[0].Assets.Num() == 1)) { return false; }
    UStaticMesh* Mesh = Cast<UStaticMesh>(Package->Outputs[0].Assets[0].Get());
    if (!TestNotNull(TEXT("Imported mesh"), Mesh)) { return false; }
    TestEqual(TEXT("The first file hash was imported"), Package->ImportedFiles.FindRef(RelativeFile), FString(TEXT("first")));

    UPackage* MapPackage = CreatePackage(*(Folder / TEXT("Map")));
    UWorld* World = UWorld::CreateWorld(EWorldType::Editor, false, FName(TEXT("EmptyMeshMap")), MapPackage);
    if (!TestNotNull(TEXT("Test world"), World)) { return false; }
    GEditor->CreateNewWorldContext(EWorldType::Editor).SetCurrentWorld(World);
    ON_SCOPE_EXIT { GEditor->DestroyWorldContext(World); World->DestroyWorld(false); };
    FActorSpawnParameters Spawn;
    Spawn.ObjectFlags = RF_Transactional;
    AStaticMeshActor* Actor = World->SpawnActor<AStaticMeshActor>(Spawn);
    if (!TestNotNull(TEXT("Tagged static mesh actor"), Actor)) { return false; }
    Actor->Tags.Add(FName(*(TEXT("TopoTopo.") + Package->GetPathName() + TEXT(":road"))));
    UStaticMeshComponent* Component = Actor->GetStaticMeshComponent();
    if (!TestTrue(TEXT("Assign the initial mesh"), Component->SetStaticMesh(Mesh))) { return false; }
    MapPackage->SetDirtyFlag(false);

    const auto WriteEmptyCook = [&](const TCHAR* State)
    {
        const FString Text = FString::Printf(TEXT(
            "{\"protocol\":1,\"outputs\":[{\"id\":\"road\",\"kind\":\"mesh\",\"state\":\"%s\",\"empty\":true,"
            "\"files\":[],\"import\":[],\"warnings\":[\"it is empty (no mesh)\"]}]}"), State);
        return FFileHelper::SaveStringToFile(Text, *Report) && FFileHelper::SaveStringToFile(TEXT("{\"outputs\":{\"road\":{\"files\":{}}}}"), *Record);
    };
    if (!TestTrue(TEXT("Write the empty mesh cook"), WriteEmptyCook(TEXT("written")))) { return false; }
    TestTrue(TEXT("Apply the empty mesh cook"), Apply().State == TopoTopo::ECookState::Cooked);
    TestNull(TEXT("The tagged actor's mesh is cleared"), Component->GetStaticMesh().Get());
    TestTrue(TEXT("The actor's level package is dirty"), MapPackage->IsDirty());
    TestTrue(TEXT("The retained mesh stays listed"), Package->Outputs.Num() == 1 && Package->Outputs[0].Assets.Num() == 1 && Package->Outputs[0].Assets[0].Get() == Mesh);
    TestTrue(TEXT("The empty output is ok with its warning"), Package->Outputs.Num() == 1 && Package->Outputs[0].State == TEXT("ok")
        && Package->Outputs[0].Warnings == TArray<FString>{TEXT("it is empty (no mesh)")});
    TestTrue(TEXT("The empty output has no imported file hashes"), Package->ImportedFiles.IsEmpty());
    MapPackage->SetDirtyFlag(false);

    if (!TestTrue(TEXT("Write the unchanged empty cook"), WriteEmptyCook(TEXT("unchanged")))) { return false; }
    TestTrue(TEXT("Repeating the empty cook is unchanged"), Apply().State == TopoTopo::ECookState::Unchanged);
    TestFalse(TEXT("Repeating the empty cook leaves the level clean"), MapPackage->IsDirty());

    if (!TestTrue(TEXT("Write a new mesh cook"), WriteMeshCook(2, TEXT("restored")))) { return false; }
    TestTrue(TEXT("Apply the new mesh cook"), Apply().State == TopoTopo::ECookState::Cooked);
    TestTrue(TEXT("The same tagged actor has the reimported asset"), Component->GetStaticMesh() == Mesh);
    TestTrue(TEXT("Restoring the mesh dirties the actor's level package"), MapPackage->IsDirty());
    TestEqual(TEXT("The restored file hash was imported"), Package->ImportedFiles.FindRef(RelativeFile), FString(TEXT("restored")));
    if (!HasAnyErrors()) { AddInfo(TEXT("The empty cook cleared the tagged actor and kept its asset. The next mesh cook restored the actor's mesh.")); }
    return !HasAnyErrors();
}

#endif
