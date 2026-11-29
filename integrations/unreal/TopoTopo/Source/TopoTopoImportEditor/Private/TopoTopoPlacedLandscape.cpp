// Copyright 2026 faxcorp, Apache-2.0
#include "TopoTopoPackage.h"

#include "Editor.h"
#include "Misc/Paths.h"

FName UTopoTopoPackage::PlacementTag(const FString& OutputId) const
{
    return FName(*(TEXT("TopoTopo.") + GetPathName() + TEXT(":") + OutputId));
}

FString UTopoTopoPackage::PlacementDestination(const FString& OutputId) const
{
    return FString::Printf(TEXT("/Game/TopoTopo/%s_%s"), *GetName(), *OutputId);
}

bool UTopoTopoPackage::UpdatePlacedLandscape(const FString& OutputId, const FString& Bundle, FString& Error) const
{
    UWorld* World = GEditor && !GEditor->PlayWorld ? GEditor->GetEditorWorldContext().World() : nullptr;
    if (!World || !World->GetCurrentLevel()) { return true; }
    if (!ImportLandscapeBundle.IsBound())
    {
        Error = TEXT("The TopoTopo landscape importer is unavailable.");
        return false;
    }
    FTopoTopoLandscapePlacement Placement;
    Placement.World = World;
    Placement.Directory = FPaths::GetPath(FPaths::ConvertRelativePathToFull(FPaths::ProjectDir()) / Bundle);
    Placement.Destination = PlacementDestination(OutputId);
    Placement.Tag = PlacementTag(OutputId);
    Placement.bUpdateOnly = true;
    return ImportLandscapeBundle.Execute(Placement, Error);
}
