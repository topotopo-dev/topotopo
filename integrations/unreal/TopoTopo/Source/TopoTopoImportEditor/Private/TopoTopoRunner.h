// Copyright 2026 faxcorp, Apache-2.0
// Scheduling package cooks and importing their results on the game thread.
#pragma once

#include "CoreMinimal.h"
#include "TopoTopoImporter.h"

class UTopoTopoPackage;

namespace TopoTopo
{
    enum class ECookReason { FileChange, Recook, OptionChange, FirstImport, Reimport, CookAll };

    /** Queue a cook ahead of Live Cook in the editor. Unattended callers get the completed result. */
    TOptional<FCookResult> RequestCook(UTopoTopoPackage* Package, ECookReason Reason, bool bForce = false);

    /** Request a cook after an import option changed. */
    void CookNow(UTopoTopoPackage* Package, bool bForce);

    /** Run the cook and import before returning, including when called from the interactive console. */
    FCookResult CookSynchronously(UTopoTopoPackage* Package, bool bForce, ECookReason Reason);

    /** Save the package asset and print one line: imported, cooked, unchanged or failed with the reason. */
    ECookState ReportCommandCook(UTopoTopoPackage* Package, FCookResult Result, bool bImported);

    /** Cook a package in the background soon, once changes have settled and the editor is free. */
    void CookLater(const FString& Topo, const FString& ChangedFile = FString());

    /** Every package asset of the project. */
    TArray<UTopoTopoPackage*> AllPackages();

    void StartRunner();
    void StopRunner();
}
