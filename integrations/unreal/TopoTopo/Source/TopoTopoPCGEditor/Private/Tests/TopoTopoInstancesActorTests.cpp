// Copyright 2026 faxcorp, Apache-2.0
#if WITH_DEV_AUTOMATION_TESTS

#include "Components/HierarchicalInstancedStaticMeshComponent.h"
#include "Editor.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Misc/AutomationTest.h"
#include "Misc/ScopeExit.h"
#include "ScopedTransaction.h"
#include "TopoTopoInstances.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTopoTopoInstancesRebuildTest, "TopoTopo.Editor.Instances.Rebuild",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTopoTopoInstancesRebuildTest::RunTest(const FString& Parameters)
{
    const FName WorldName = MakeUniqueObjectName(GetTransientPackage(), UWorld::StaticClass(), TEXT("TopoTopoInstancesTestWorld"));
    UWorld* World = UWorld::CreateWorld(EWorldType::Editor, false, WorldName, GetTransientPackage());
    if (!TestNotNull(TEXT("Test world"), World)) { return false; }
    ON_SCOPE_EXIT { World->DestroyWorld(false); World->RemoveFromRoot(); };
    UStaticMesh* Cube = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube"));
    UStaticMesh* Sphere = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Sphere.Sphere"));
    if (!TestNotNull(TEXT("Cube"), Cube) || !TestNotNull(TEXT("Sphere"), Sphere)) { return false; }
    FActorSpawnParameters Spawn;
    Spawn.ObjectFlags = RF_Transactional;
    ATopoTopoInstancesActor* Actor = World->SpawnActor<ATopoTopoInstancesActor>(Spawn);
    if (!TestNotNull(TEXT("Test instances actor"), Actor)) { return false; }
    Actor->Instances = NewObject<UTopoTopoInstances>(GetTransientPackage(), NAME_None, RF_Transactional);
    const FTransform Offset(FVector(100, 200, 300));
    const auto Set = [&](TArray<FTopoTopoInstanceGroup> Groups)
    {
        Actor->Instances->Modify();
        Actor->Instances->Groups = MoveTemp(Groups);
        Actor->Instances->ContentId = FGuid::NewGuid();
        Actor->Rebuild();
    };
    const auto Check = [&](int32 Cubes, int32 Spheres)
    {
        TArray<UHierarchicalInstancedStaticMeshComponent*> Components;
        Actor->GetComponents(Components);
        TestEqual(TEXT("One component per mesh with rows"), Components.Num(), int32(Cubes > 0) + int32(Spheres > 0));
        TMap<UStaticMesh*, int32> Counts;
        for (const UHierarchicalInstancedStaticMeshComponent* Component : Components)
        {
            TestFalse(TEXT("A mesh occurs in only one component"), Counts.Contains(Component->GetStaticMesh()));
            Counts.Add(Component->GetStaticMesh(), Component->GetInstanceCount());
        }
        TestEqual(TEXT("Cube instances match the asset"), Counts.FindRef(Cube), Cubes);
        TestEqual(TEXT("Sphere instances match the asset"), Counts.FindRef(Sphere), Spheres);
    };
    Set({{Cube, {FTransform::Identity, Offset}}, {Sphere, {Offset}}});
    Check(2, 1);
    Set({{Cube, {Offset}}, {Sphere, {}}});
    Check(1, 0);
    Set({});
    Check(0, 0);
    if (GEditor && GEditor->Trans && !GEditor->IsTransactionActive())
    {
        Set({{Cube, {Offset}}, {Sphere, {Offset}}});
        {
            const FScopedTransaction Transaction(INVTEXT("Rebuild test instances"));
            if (!TestTrue(TEXT("Editor transaction started"), GEditor->IsTransactionActive())) { return false; }
            Set({});
        }
        Check(0, 0);
        if (TestTrue(TEXT("Undo the empty rebuild"), GEditor->UndoTransaction(false))) { Check(1, 1); }
        Set({});
        Check(0, 0);
    }
    else { AddInfo(TEXT("Editor transactions are unavailable. Undo was skipped.")); }
    Set({{Cube, {FTransform::Identity}}, {Cube, {Offset}}});
    Check(2, 0);
    if (!HasAnyErrors()) { AddInfo(TEXT("Instances rebuilt with one component per mesh and cleared when the rows became empty.")); }
    return !HasAnyErrors();
}

#endif
