// Copyright 2026 faxcorp, Apache-2.0
// Bringing a finished cook into the project: the steps of its report (`import`, integrations/unreal/PROTOCOL.md).
#pragma once

#include "CoreMinimal.h"

class UTopoTopoPackage;
class UStaticMesh;

namespace TopoTopo
{
    enum class ECookState { Cooked, Unchanged, Failed };

    struct FCookResult
    {
        ECookState State;
        FString Reason;
        bool bImportedOutputs = false;
    };
    /**
     * Carry out a finished cook: every step whose cooked files changed since they were imported, whose asset is missing, or
     * all of them with bForce. A failed output keeps its last good assets. The package asset gets the outcome.
     */
    FCookResult ApplyCook(UTopoTopoPackage* Package, int32 ExitCode, const FString& ReportFile, const FString& Errors, bool bForce, bool bNotify = true);

    /** A cook that could not run: the reason goes on the asset and to the message log. */
    FCookResult FailCook(UTopoTopoPackage* Package, const FString& Why, bool bNotify = true);

    /** Open the import options the package's <id>.topo.import holds, if it has one. */
    void ReadImportOptions(UTopoTopoPackage* Package);

    /** Write the import options to the package's <id>.topo.import, which the cook reads. */
    bool WriteImportOptions(const UTopoTopoPackage* Package, FString& OutError);

    /** Save an asset's package on the next tick: an asset being imported cannot be saved yet. */
    void SaveSoon(UObject* Asset);

    /** The message log's name, under Window > Message Log. */
    extern const FName MessageLogName;

#if WITH_DEV_AUTOMATION_TESTS
    UStaticMesh* ImportMeshForTest(FString File, const FString& Folder, const FString& Name, TArray<FSoftObjectPath>& Materials, FString& Error);
#endif
}
