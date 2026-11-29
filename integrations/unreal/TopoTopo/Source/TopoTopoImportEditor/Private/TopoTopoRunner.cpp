// Copyright 2026 faxcorp, Apache-2.0
#include "TopoTopoRunner.h"

#include "AssetRegistry/AssetRegistryModule.h"
#include "Containers/Ticker.h"
#include "Editor.h"
#include "Framework/Application/SlateApplication.h"
#include "Framework/Notifications/NotificationManager.h"
#include "FileHelpers.h"
#include "InterchangeManager.h"
#include "Misc/App.h"
#include "Misc/DateTime.h"
#include "Misc/Paths.h"
#include "TopoTopoCook.h"
#include "TopoTopoImporter.h"
#include "TopoTopoPackage.h"
#include "UObject/Package.h"
#include "UObject/SoftObjectPath.h"
#include "UObject/StrongObjectPtr.h"
#include "Widgets/Notifications/SNotificationList.h"

#if WITH_DEV_AUTOMATION_TESTS
#include "EditorFramework/AssetImportData.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformMisc.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/ScopeExit.h"
#endif

#define LOCTEXT_NAMESPACE "TopoTopoImport"

namespace
{
    /** Seconds a package's files must stay quiet before its background cook. */
    constexpr double SettleSeconds = 0.5;

    FTSTicker::FDelegateHandle Tick;
    using TopoTopo::ECookReason;
    using TopoTopo::ECookState;
    using TopoTopo::FCookResult;

    struct FCookRequest
    {
        FCookRequest(UTopoTopoPackage* InPackage, FString InTopo, ECookReason InReason, bool bInForce)
            : Package(InPackage), Topo(MoveTemp(InTopo)), Reason(InReason), bForce(bInForce) {}

        TStrongObjectPtr<UTopoTopoPackage> Package;
        FString Topo;
        ECookReason Reason;
        bool bForce;
    };

    struct FBackgroundCook
    {
        explicit FBackgroundCook(FCookRequest InRequest) : Request(MoveTemp(InRequest)) {}

        void Cancel()
        {
            Process.Cancel();
            bCancelled = true;
        }

        FCookRequest Request;
        TopoTopo::FCookProcess Process;
        TWeakPtr<SNotificationItem> Notice;
        FText Title;
        bool bCancelled = false;
        bool bLoggedWait = false;
    };

    struct FLastImport
    {
        FDateTime At;
        ECookReason Reason;
    };

    TUniquePtr<FBackgroundCook> Active;
    TArray<FCookRequest> Manual;
    TMap<FString, double> Waiting;
    TMap<FSoftObjectPath, FLastImport> LastImports;
    bool bSynchronousCook = false;

    const TCHAR* EditorBusyReason()
    {
        if (!GEditor) { return TEXT("the editor is unavailable"); }
        if (GEditor->PlayWorld) { return TEXT("Play or Simulate is running"); }
        if (GIsSlowTask) { return TEXT("a slow task is running"); }
        if (UE::IsSavingPackage()) { return TEXT("a package is being saved"); }
        if (GEditor->IsTransactionActive()) { return TEXT("an undo transaction is active"); }
        if (FSlateApplication::IsInitialized() && FSlateApplication::Get().GetActiveModalWindow().IsValid()) { return TEXT("a modal window is open"); }
        if (UInterchangeManager::GetInterchangeManager().IsInterchangeActive()) { return TEXT("Interchange is busy"); }
        return nullptr;
    }

    bool IsInteractiveEditor()
    {
        return !FApp::IsUnattended() && !IsRunningCommandlet();
    }

    FString NormalizedSource(FString Topo)
    {
        FPaths::NormalizeFilename(Topo);
        FPaths::CollapseRelativeDirectories(Topo);
        return Topo;
    }

    UTopoTopoPackage* PackageOf(const FString& Topo)
    {
        for (UTopoTopoPackage* Package : TopoTopo::AllPackages())
        {
            if (FPaths::IsSamePath(Package->SourceFile(), Topo)) { return Package; }
        }
        return nullptr;
    }

    const TCHAR* ImportReason(ECookReason Reason)
    {
        switch (Reason)
        {
        case ECookReason::FileChange: return TEXT("a file change");
        case ECookReason::Recook: return TEXT("Recook");
        case ECookReason::OptionChange: return TEXT("an option change");
        case ECookReason::FirstImport: return TEXT("the first import");
        case ECookReason::Reimport: return TEXT("Reimport");
        case ECookReason::CookAll: return TEXT("CookAll");
        }
        return TEXT("a cook");
    }

    FString LastImportSuffix(const UTopoTopoPackage* Package)
    {
        const FLastImport* Last = LastImports.Find(FSoftObjectPath(Package));
        return Last ? FString::Printf(TEXT(" (last import %s, after %s)"), *Last->At.ToFormattedString(TEXT("%H:%M:%S")), ImportReason(Last->Reason)) : FString();
    }

    FCookResult ApplyResult(UTopoTopoPackage* Package, const TopoTopo::FCookProcess& Process, bool bForce, ECookReason Reason, bool bNotify)
    {
        const FCookResult Result = TopoTopo::ApplyCook(Package, Process.ExitCode(), Process.ReportFile(), Process.Errors(), bForce, bNotify);
        if (Result.bImportedOutputs) { LastImports.Add(FSoftObjectPath(Package), { FDateTime::Now(), Reason }); }
        return Result;
    }

    void FinishNotification(const FBackgroundCook& Cook, const FString& Outcome, bool bSuccess)
    {
        if (const TSharedPtr<SNotificationItem> Notice = Cook.Notice.Pin())
        {
            Notice->SetText(FText::FromString(Outcome));
            Notice->SetCompletionState(bSuccess ? SNotificationItem::CS_Success : SNotificationItem::CS_Fail);
            Notice->ExpireAndFadeout();
        }
    }

    void FinishLive()
    {
        // Keep the active slot occupied throughout the import, which may pump editor tasks.
        TGuardValue<bool> Importing(bSynchronousCook, true);
        FBackgroundCook& Done = *Active;
        if (const TSharedPtr<SNotificationItem> Notice = Done.Notice.Pin()) { Notice->SetCompletionState(SNotificationItem::CS_None); }
        UTopoTopoPackage* Package = Done.Request.Package.Get();
        if (Package && FPaths::IsSamePath(Done.Request.Topo, Package->SourceFile()))
        {
            const bool bNotify = !Done.Notice.IsValid();
            const FCookResult Result = Done.bCancelled
                ? TopoTopo::FailCook(Package, TEXT("the cook was cancelled; the last good assets stay"), bNotify)
                : ApplyResult(Package, Done.Process, Done.Request.bForce, Done.Request.Reason, bNotify);
            FinishNotification(Done, FString::Printf(TEXT("TopoTopo: %s: %s"), *Package->GetName(), *Package->Status), Result.State != ECookState::Failed);
        }
        else
        {
            FinishNotification(Done, TEXT("TopoTopo: the package is no longer available for import"), false);
        }
        Active.Reset();
    }

    void CancelActive()
    {
        if (Active) { Active->Cancel(); }
    }

    void StartBackground(FCookRequest Request)
    {
        UTopoTopoPackage* Package = Request.Package.Get();
        if (!Package || !FPaths::IsSamePath(Request.Topo, Package->SourceFile())) { return; }
        if (Request.Topo.IsEmpty() || !FPaths::FileExists(Request.Topo))
        {
            TopoTopo::FailCook(Package, FString::Printf(TEXT("its source file %s is not there"), *Request.Topo));
            return;
        }
        Active = MakeUnique<FBackgroundCook>(MoveTemp(Request));
        FBackgroundCook& Cook = *Active;
        Cook.Title = FText::Format(LOCTEXT("Cooking", "TopoTopo: cooking {0}"), FText::FromString(Package->GetName()));
        if (IsInteractiveEditor() && FSlateApplication::IsInitialized())
        {
            FNotificationInfo Info(Cook.Title);
            Info.bFireAndForget = false;
            Info.bUseThrobber = true;
            Info.ExpireDuration = 4.f;
            Info.ButtonDetails.Emplace(LOCTEXT("CancelCook", "Cancel"), LOCTEXT("CancelCookTip", "Stop the cook and keep the last good assets."), FSimpleDelegate::CreateStatic(&CancelActive));
            Cook.Notice = FSlateNotificationManager::Get().AddNotification(Info);
            if (const TSharedPtr<SNotificationItem> Notice = Cook.Notice.Pin()) { Notice->SetCompletionState(SNotificationItem::CS_Pending); }
        }
        FString Error;
        if (!Cook.Process.Start(Cook.Request.Topo, Cook.Request.bForce, Error))
        {
            TopoTopo::FailCook(Package, Error, !Cook.Notice.IsValid());
            FinishNotification(Cook, FString::Printf(TEXT("TopoTopo: %s: %s"), *Package->GetName(), *Package->Status), false);
            Active.Reset();
            return;
        }
        UE_LOG(LogTopoTopo, Log, TEXT("TopoTopo: %s: background cook started after %s"), *Package->GetName(), ImportReason(Cook.Request.Reason));
    }

    void QueueManual(FCookRequest Request)
    {
        if (FCookRequest* WaitingRequest = Manual.FindByPredicate([&](const FCookRequest& Other) { return Other.Package.Get() == Request.Package.Get(); }))
        {
            Request.bForce |= WaitingRequest->bForce;
            if (Request.bForce) { Request.Reason = ECookReason::Recook; }
            *WaitingRequest = MoveTemp(Request);
        }
        else { Manual.Add(MoveTemp(Request)); }
    }

    void StartNext()
    {
        if (!Manual.IsEmpty())
        {
            FCookRequest Request = MoveTemp(Manual[0]);
            Manual.RemoveAt(0);
            // The new cook sees all file changes queued up to this point. Changes received while it runs stay queued.
            Waiting.Remove(Request.Topo);
            StartBackground(MoveTemp(Request));
            return;
        }
        const double Now = FPlatformTime::Seconds();
        for (auto It = Waiting.CreateIterator(); It; ++It)
        {
            if (Now - It->Value < SettleSeconds) { continue; }
            const FString Topo = It->Key;
            It.RemoveCurrent();
            UTopoTopoPackage* Package = PackageOf(Topo);
            if (!Package) { continue; }
            StartBackground({ Package, Topo, ECookReason::FileChange, false });
            return;
        }
    }

    bool OnTick(float)
    {
        TopoTopo::PollViewers();
        if (bSynchronousCook) { return true; }
        if (Active)
        {
            FBackgroundCook& Cook = *Active;
            const TSharedPtr<SNotificationItem> Notice = Cook.Notice.Pin();
            if (Cook.Process.Poll())
            {
                if (Notice && Cook.Process.Total() > 0)
                {
                    Notice->SetText(FText::Format(LOCTEXT("CookProgress", "{0}\n{1}/{2} {3}"), Cook.Title,
                        FText::AsNumber(Cook.Process.Done()), FText::AsNumber(Cook.Process.Total()), FText::FromString(Cook.Process.Current())));
                }
                return true;
            }
            if (const TCHAR* Busy = EditorBusyReason())
            {
                if (!Cook.bLoggedWait)
                {
                    Cook.bLoggedWait = true;
                    UE_LOG(LogTopoTopo, Log, TEXT("TopoTopo: %s: finished cook waiting for the editor: %s"), *Cook.Request.Topo, Busy);
                    if (Notice) { Notice->SetText(FText::Format(LOCTEXT("WaitingForImport", "{0}\nWaiting for the editor"), Cook.Title)); }
                }
                return true;
            }
            FinishLive();
            return true;
        }
        if ((!Manual.IsEmpty() || !Waiting.IsEmpty()) && !EditorBusyReason()) { StartNext(); }
        return true;
    }
}

TArray<UTopoTopoPackage*> TopoTopo::AllPackages()
{
    TArray<FAssetData> Assets;
    FModuleManager::LoadModuleChecked<FAssetRegistryModule>("AssetRegistry").Get().GetAssetsByClass(UTopoTopoPackage::StaticClass()->GetClassPathName(), Assets);
    TArray<UTopoTopoPackage*> Packages;
    for (const FAssetData& Asset : Assets)
    {
        if (Asset.PackageName.ToString().StartsWith(TEXT("/Game/")))
        {
            if (UTopoTopoPackage* Package = Cast<UTopoTopoPackage>(Asset.GetAsset())) { Packages.Add(Package); }
        }
    }
    return Packages;
}

void TopoTopo::CookLater(const FString& Topo, const FString& ChangedFile)
{
    if (Topo.IsEmpty()) { return; }
    Waiting.Add(NormalizedSource(Topo), FPlatformTime::Seconds());
    if (!ChangedFile.IsEmpty()) { UE_LOG(LogTopoTopo, Log, TEXT("TopoTopo: %s: queued Live Cook for %s"), *Topo, *ChangedFile); }
}

TopoTopo::ECookState TopoTopo::ReportCommandCook(UTopoTopoPackage* Package, FCookResult Result, bool bImported)
{
    if (Package->GetOutermost()->IsDirty() && !UEditorLoadingAndSavingUtils::SavePackages({ Package->GetOutermost() }, true))
    {
        if (Result.State != ECookState::Failed) { Result = { ECookState::Failed, TEXT("the package asset could not be saved") }; }
    }
    if (Result.State == ECookState::Failed)
    {
        const FString Reason = Result.Reason.Replace(TEXT("\r"), TEXT(" ")).Replace(TEXT("\n"), TEXT(" "));
        UE_LOG(LogTopoTopo, Display, TEXT("TopoTopo: %s: failed: %s"), *Package->GetPathName(), *Reason);
    }
    else
    {
        const TCHAR* Outcome = bImported ? TEXT("imported") : Result.State == ECookState::Cooked ? TEXT("cooked") : TEXT("unchanged");
        const FString Last = !bImported && Result.State == ECookState::Unchanged ? LastImportSuffix(Package) : FString();
        UE_LOG(LogTopoTopo, Display, TEXT("TopoTopo: %s: %s%s"), *Package->GetPathName(), Outcome, *Last);
    }
    return Result.State;
}

TOptional<TopoTopo::FCookResult> TopoTopo::RequestCook(UTopoTopoPackage* Package, ECookReason Reason, bool bForce)
{
    if (!IsInteractiveEditor()) { return CookSynchronously(Package, bForce, Reason); }
    QueueManual({ Package, NormalizedSource(Package->SourceFile()), Reason, bForce });
    return {};
}

void TopoTopo::CookNow(UTopoTopoPackage* Package, bool bForce)
{
    RequestCook(Package, ECookReason::OptionChange, bForce);
}

TopoTopo::FCookResult TopoTopo::CookSynchronously(UTopoTopoPackage* Package, bool bForce, ECookReason Reason)
{
    const FString Topo = NormalizedSource(Package->SourceFile());
    if (Topo.IsEmpty() || !FPaths::FileExists(Topo))
    {
        return FailCook(Package, FString::Printf(TEXT("its source file %s is not there"), *Topo));
    }
    if (bSynchronousCook) { return { ECookState::Failed, TEXT("another cook is importing") }; }
    TGuardValue<bool> Synchronous(bSynchronousCook, true);
    if (Active)
    {
        const FCookRequest Other = Active->Request;
        if (!Active->bCancelled && (!FPaths::IsSamePath(Other.Topo, Topo) || (Other.bForce && !bForce)))
        {
            if (Other.Reason == ECookReason::FileChange) { Waiting.FindOrAdd(Other.Topo); }
            else if (FCookRequest* Pending = Manual.FindByPredicate([&](const FCookRequest& Request) { return Request.Package.Get() == Other.Package.Get(); }))
            {
                Pending->bForce |= Other.bForce;
                if (Other.bForce) { Pending->Reason = Other.Reason; }
            }
            else { Manual.Insert(Other, 0); }
        }
        if (const TSharedPtr<SNotificationItem> Notice = Active->Notice.Pin())
        {
            Notice->SetCompletionState(SNotificationItem::CS_None);
            Notice->Fadeout();
        }
        Active.Reset();
        UE_LOG(LogTopoTopo, Log, TEXT("TopoTopo: ended the background cook of %s for %s"), *Other.Topo, *Topo);
    }
    Waiting.Remove(Topo);

    FCookProcess Process;
    FString Error;
    if (!Process.Start(Topo, bForce, Error))
    {
        return FailCook(Package, Error);
    }
    while (Process.Poll()) { FPlatformProcess::Sleep(0.03f); }
    return ApplyResult(Package, Process, bForce, Reason, true);
}

void TopoTopo::StartRunner()
{
    Tick = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateStatic(&OnTick), 0.1f);
}

void TopoTopo::StopRunner()
{
    FTSTicker::RemoveTicker(Tick);
    if (Active)
    {
        if (const TSharedPtr<SNotificationItem> Notice = Active->Notice.Pin())
        {
            Notice->SetCompletionState(SNotificationItem::CS_None);
            Notice->Fadeout();
        }
        Active.Reset();
    }
    Manual.Reset();
    Waiting.Reset();
    LastImports.Reset();
    StopViewers();
}

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTopoTopoBackgroundCookTest, "TopoTopo.Editor.Cook.Background",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTopoTopoBackgroundCookTest::RunTest(const FString&)
{
    const FString Dir = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir()) / TEXT("TopoTopo/Tests") / FGuid::NewGuid().ToString(EGuidFormats::Digits);
    const FString Topo = Dir / TEXT("Slow.topo");
    const FString Script = Dir / TEXT("slow.cjs");
    IFileManager::Get().MakeDirectory(*Dir, true);
    ON_SCOPE_EXIT
    {
        IFileManager::Get().Delete(*Script);
        IFileManager::Get().Delete(*Topo);
        IFileManager::Get().DeleteDirectory(*Dir);
    };
    if (!TestTrue(TEXT("Write a slow CLI"), FFileHelper::SaveStringToFile(TEXT("setTimeout(() => {}, 10000);"), *Script))
        || !TestTrue(TEXT("Write a source file"), FFileHelper::SaveStringToFile(TEXT("{}"), *Topo))) { return false; }
    const FString OldCli = FPlatformMisc::GetEnvironmentVariable(TEXT("TOPOTOPO_CLI"));
    FPlatformMisc::SetEnvironmentVar(TEXT("TOPOTOPO_CLI"), *Script);
    ON_SCOPE_EXIT { FPlatformMisc::SetEnvironmentVar(TEXT("TOPOTOPO_CLI"), *OldCli); };

    UPackage* Outer = CreatePackage(*(TEXT("/Game/TopoTopo/Tests/SlowCook_") + FGuid::NewGuid().ToString(EGuidFormats::Digits)));
    UTopoTopoPackage* Package = NewObject<UTopoTopoPackage>(Outer, TEXT("SlowCook"), RF_Public | RF_Standalone);
    Package->AssetImportData->Update(Topo);
    FAssetRegistryModule::AssetCreated(Package);
    ON_SCOPE_EXIT
    {
        FAssetRegistryModule::AssetDeleted(Package);
        Package->ClearFlags(RF_Public | RF_Standalone);
        Outer->SetDirtyFlag(false);
    };
    TUniquePtr<FBackgroundCook> PreviousActive = MoveTemp(Active);
    TArray<FCookRequest> PreviousManual = MoveTemp(Manual);
    TMap<FString, double> PreviousWaiting = MoveTemp(Waiting);
    ON_SCOPE_EXIT
    {
        if (Active)
        {
            Active->Cancel();
            Active->Request.Package.Reset();
            FinishLive();
        }
        Active = MoveTemp(PreviousActive);
        Manual = MoveTemp(PreviousManual);
        Waiting = MoveTemp(PreviousWaiting);
    };

    const FString Other = Dir / TEXT("Other.topo");
    Waiting.Add(Other, FPlatformTime::Seconds() - SettleSeconds);
    const FString Status = Package->Status;
    // An unattended test run uses the same queue without switching its synchronous public entry points.
    if (IsInteractiveEditor()) { Package->Recook(); }
    else { QueueManual({ Package, Topo, ECookReason::Recook, true }); }
    TestTrue(TEXT("Recook returned without waiting for the CLI"), Manual.Num() == 1 && !Active && Package->Status == Status);
    StartNext();
    if (!TestTrue(TEXT("A manual Recook started ahead of Live Cook"), Active && Active->Request.Topo == Topo && Waiting.Contains(Other))) { return false; }
    TestTrue(TEXT("Starting the background Recook returned while its process is running"), Active->Process.Poll());
    TestTrue(TEXT("Recook still forces every output"), Active->Request.bForce);

    TopoTopo::CookLater(Topo, Dir / TEXT("graphs/main.json"));
    CancelActive();
    TestFalse(TEXT("Cancel ends the process"), Active->Process.Poll());
    TopoTopo::CookLater(Topo, Dir / TEXT("graphs/late.json"));
    if (!Active->Process.ReportFile().IsEmpty())
    {
        const FString Jobs = FPaths::ChangeExtension(Active->Process.ReportFile(), TEXT("jobs.json"));
        IFileManager::Get().Delete(*Jobs);
    }
    Active->Request.Package.Reset(); // This fixture has no package asset to save.
    FinishLive();
    if (!TestTrue(TEXT("File changes are still queued after the cancelled Recook is handled"), Waiting.Contains(Topo))) { return false; }
    Waiting.Remove(Other);
    Waiting[Topo] = FPlatformTime::Seconds() - SettleSeconds;
    StartNext();
    TestTrue(TEXT("The queued change starts an ordinary Live Cook"), Active && Active->Request.Reason == ECookReason::FileChange && !Active->Request.bForce);
    if (!HasAnyErrors()) { AddInfo(TEXT("Background Recook returned with a running process, took priority and left a file change for the next Live Cook.")); }
    return true;
}
#endif

#undef LOCTEXT_NAMESPACE
