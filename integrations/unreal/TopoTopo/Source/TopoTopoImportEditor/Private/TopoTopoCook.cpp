// Copyright 2026 faxcorp, Apache-2.0
#include "TopoTopoCook.h"

#include "Dom/JsonObject.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformMisc.h"
#include "Misc/FileHelper.h"
#if WITH_DEV_AUTOMATION_TESTS
#include "Misc/AutomationTest.h"
#endif
#include "Misc/Paths.h"
#include "Misc/SecureHash.h"
#include "Policies/CondensedJsonPrintPolicy.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "TopoTopoImportSettings.h"

#if PLATFORM_WINDOWS
#include "Windows/WindowsHWrapper.h"
#endif

DEFINE_LOG_CATEGORY(LogTopoTopo);

namespace
{
    bool IsFile(const FString& P) { return FPaths::FileExists(P); }

    /** A CLI path as it may be given: a folder means its src/cli.ts, else its dist/cli.js. Empty when none is there. */
    FString CliAt(const FString& Given)
    {
        const FString P = FPaths::ConvertRelativePathToFull(Given);
        if (FPaths::DirectoryExists(P))
        {
            for (const TCHAR* Rel : { TEXT("src/cli.ts"), TEXT("dist/cli.js") })
            {
                if (IsFile(P / Rel)) { return P / Rel; }
            }
            return FString();
        }
        return IsFile(P) ? P : FString();
    }

    FString Env(const TCHAR* Name) { return FPlatformMisc::GetEnvironmentVariable(Name); }

    TArray<FString> PathDirs()
    {
        TArray<FString> Dirs;
        Env(TEXT("PATH")).ParseIntoArray(Dirs, FPlatformMisc::GetPathVarDelimiter());
        return Dirs;
    }

    /** "install".<Key> of the config topotopo unreal setup writes to. */
    FString InstallRecord(const TCHAR* Key)
    {
        FString File = Env(TEXT("TOPOTOPO_CONFIG"));
        if (File.IsEmpty())
        {
            FString Home = Env(TEXT("USERPROFILE"));
            if (Home.IsEmpty()) { Home = Env(TEXT("HOME")); }
            File = Home / TEXT(".topotopo/config.json");
        }
        FString Text;
        TSharedPtr<FJsonObject> Root;
        if (!FFileHelper::LoadFileToString(Text, *File) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Root) || !Root) { return FString(); }
        const TSharedPtr<FJsonObject>* Install = nullptr;
        FString Value;
        if (Root->TryGetObjectField(TEXT("install"), Install) && (*Install)->TryGetStringField(Key, Value)) { return Value; }
        return FString();
    }

    struct FDesktopInstall
    {
        FString App, Node, Cli, Version;

        bool IsValid() const
        {
            return !Version.IsEmpty() && !FPaths::IsRelative(App) && !FPaths::IsRelative(Node) && !FPaths::IsRelative(Cli)
                && IsFile(App) && IsFile(Node) && IsFile(Cli);
        }
    };

    FDesktopInstall DesktopInstall()
    {
        FDesktopInstall Result;
#if PLATFORM_WINDOWS
        auto Read = [](const TCHAR* Name, FString& Value)
        {
            DWORD Size = 0;
            if (RegGetValueW(HKEY_CURRENT_USER, TEXT("Software\\TopoTopo"), Name, RRF_RT_REG_SZ, nullptr, nullptr, &Size) != ERROR_SUCCESS || Size < sizeof(TCHAR)) { return; }
            TArray<TCHAR> Buffer;
            Buffer.SetNumZeroed(Size / sizeof(TCHAR) + 1);
            if (RegGetValueW(HKEY_CURRENT_USER, TEXT("Software\\TopoTopo"), Name, RRF_RT_REG_SZ, nullptr, Buffer.GetData(), &Size) == ERROR_SUCCESS)
            {
                Value = Buffer.GetData();
            }
        };
        Read(TEXT("App"), Result.App);
        Read(TEXT("Node"), Result.Node);
        Read(TEXT("Cli"), Result.Cli);
        Read(TEXT("Version"), Result.Version);
#endif
        return Result;
    }

    FString FindCli()
    {
        const FString FromEnv = Env(TEXT("TOPOTOPO_CLI"));
        if (!FromEnv.IsEmpty()) { const FString P = CliAt(FromEnv); if (!P.IsEmpty()) { return P; } }
        const FString& FromSettings = GetDefault<UTopoTopoImportSettings>()->TopoTopoPath;
        if (!FromSettings.IsEmpty()) { const FString P = CliAt(FromSettings); if (!P.IsEmpty()) { return P; } }
        // node_modules in the project or above it
        for (FString Dir = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir()); !Dir.IsEmpty();)
        {
            FPaths::NormalizeDirectoryName(Dir);
            const FString P = Dir / TEXT("node_modules/topotopo/dist/cli.js");
            if (IsFile(P)) { return P; }
            const FString Up = FPaths::GetPath(Dir);
            if (Up == Dir) { break; }
            Dir = Up;
        }
        const FDesktopInstall Desktop = DesktopInstall();
        if (Desktop.IsValid()) { return Desktop.Cli; }
        const FString FromRecord = InstallRecord(TEXT("cli"));
        if (!FromRecord.IsEmpty()) { const FString P = CliAt(FromRecord); if (!P.IsEmpty()) { return P; } }
        // the command on PATH: its package lies beside it
        for (const FString& Dir : PathDirs())
        {
            if (!IsFile(Dir / TEXT("topotopo.cmd")) && !IsFile(Dir / TEXT("topotopo"))) { continue; }
            for (const TCHAR* Rel : { TEXT("node_modules/topotopo/dist/cli.js"), TEXT("../lib/node_modules/topotopo/dist/cli.js") })
            {
                const FString P = FPaths::ConvertRelativePathToFull(Dir / Rel);
                if (IsFile(P)) { return P; }
            }
        }
        return FString();
    }

    FString FindNode()
    {
#if PLATFORM_WINDOWS
        const TCHAR* Exe = TEXT("node.exe");
#else
        const TCHAR* Exe = TEXT("node");
#endif
        const FString FromEnv = Env(TEXT("TOPOTOPO_NODE"));
        if (IsFile(FromEnv)) { return FromEnv; }
        const FString& FromSettings = GetDefault<UTopoTopoImportSettings>()->NodePath;
        if (IsFile(FromSettings)) { return FromSettings; }
        const FDesktopInstall Desktop = DesktopInstall();
        if (Desktop.IsValid()) { return Desktop.Node; }
        const FString FromRecord = InstallRecord(TEXT("node"));
        if (IsFile(FromRecord)) { return FromRecord; }
        for (const FString& Dir : PathDirs())
        {
            if (IsFile(Dir / Exe)) { return Dir / Exe; }
        }
        for (const TCHAR* Dir : { TEXT("C:/Program Files/nodejs"), TEXT("/usr/local/bin"), TEXT("/opt/homebrew/bin"), TEXT("/usr/bin") })
        {
            if (IsFile(FString(Dir) / Exe)) { return FString(Dir) / Exe; }
        }
        return FString();
    }

    bool ResolveTools(TopoTopo::FTools& OutTools, FString& OutError)
    {
        OutTools.Cli = FindCli();
        if (OutTools.Cli.IsEmpty())
        {
            OutError = TEXT("TopoTopo was not found. Install it (npm install -g topotopo), run topotopo unreal setup on this project, or set its path in Editor Preferences > Plugins > TopoTopo.");
            return false;
        }
        OutTools.Node = FindNode();
        if (OutTools.Node.IsEmpty())
        {
            OutError = TEXT("Node.js was not found. Install Node.js 22.18 or newer, or set its path in Editor Preferences > Plugins > TopoTopo.");
            return false;
        }
        return true;
    }

    bool NodeIsNewEnough(const FString& Version)
    {
        TArray<FString> Parts;
        Version.Replace(TEXT("v"), TEXT("")).ParseIntoArray(Parts, TEXT("."));
        const int32 Major = Parts.Num() > 0 ? FCString::Atoi(*Parts[0]) : 0;
        const int32 Minor = Parts.Num() > 1 ? FCString::Atoi(*Parts[1]) : 0;
        return Major > 22 || (Major == 22 && Minor >= 18);
    }

    FString NodeVersionError(const FString& Node, const FString& Version)
    {
        return FString::Printf(TEXT("TopoTopo needs Node.js 22.18 or newer, and %s is %s. Update it, or set another one in Editor Preferences > Plugins > TopoTopo."),
            *Node, Version.IsEmpty() ? TEXT("not usable") : *Version);
    }

    FString Quoted(const FString& S) { return TEXT("\"") + S + TEXT("\""); }
}

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTopoTopoDesktopInstallTest, "TopoTopo.Editor.Desktop.InstallValidation",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTopoTopoDesktopInstallTest::RunTest(const FString&)
{
    const FString File = FPaths::ConvertRelativePathToFull(FPaths::GetProjectFilePath());
    FDesktopInstall Install { File, File, File, TEXT("1.0") };
    TestTrue(TEXT("absolute existing paths and version are accepted"), Install.IsValid());
    Install.Version.Reset();
    TestFalse(TEXT("a missing version is rejected"), Install.IsValid());
    Install.Version = TEXT("1.0");
    Install.Cli = TEXT("relative/cli.js");
    TestFalse(TEXT("relative paths are rejected"), Install.IsValid());
    Install.Cli = File + TEXT(".missing");
    TestFalse(TEXT("a stale path is rejected"), Install.IsValid());
    return true;
}
#endif

bool TopoTopo::FindTools(FTools& OutTools, FString& OutError)
{
    if (!ResolveTools(OutTools, OutError)) { return false; }
    int32 Code = -1;
    FString Version, Errors;
    if (!FPlatformProcess::ExecProcess(*OutTools.Node, TEXT("--version"), &Code, &Version, &Errors) || Code != 0) { Version.Reset(); }
    Version.TrimStartAndEndInline();
    if (!NodeIsNewEnough(Version))
    {
        OutError = NodeVersionError(OutTools.Node, Version);
        return false;
    }
    return true;
}

TopoTopo::FCookProcess::~FCookProcess()
{
    Cancel();
}

void TopoTopo::FCookProcess::Close()
{
    if (Proc.IsValid()) { FPlatformProcess::CloseProc(Proc); Proc.Reset(); }
    if (OutRead || OutWrite) { FPlatformProcess::ClosePipe(OutRead, OutWrite); OutRead = OutWrite = nullptr; }
    if (ErrRead || ErrWrite) { FPlatformProcess::ClosePipe(ErrRead, ErrWrite); ErrRead = ErrWrite = nullptr; }
}

bool TopoTopo::FCookProcess::Start(const FString& InTopo, bool bForce, FString& OutError)
{
    if (!ResolveTools(Tools, OutError)) { return false; }
    TopoFile = InTopo;
    bForceCook = bForce;
    Timeout = GetDefault<UTopoTopoImportSettings>()->CookTimeout;
    Limit = Timeout + 30.0;
    bCheckingNode = true;
    if (Launch(TEXT("--version"))) { return true; }
    OutError = NodeVersionError(Tools.Node, FString());
    return false;
}

bool TopoTopo::FCookProcess::Launch(const FString& Args)
{
    if (FPlatformProcess::CreatePipe(OutRead, OutWrite) && FPlatformProcess::CreatePipe(ErrRead, ErrWrite))
    {
        const FString Project = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir());
        Proc = FPlatformProcess::CreateProc(*Tools.Node, *Args, false, true, true, nullptr, 0, *Project, OutWrite, nullptr, ErrWrite);
    }
    if (!Proc.IsValid()) { Close(); return false; }
    Started = FPlatformTime::Seconds();
    return true;
}

bool TopoTopo::FCookProcess::StartCook(FString& OutError)
{
    const FString Project = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir());
    const FString Stem = FPaths::GetBaseFilename(TopoFile) + TEXT("-") + FMD5::HashAnsiString(*TopoFile).Left(8);
    const FString Dir = Project / TEXT("Saved/TopoTopo/reports");
    IFileManager::Get().MakeDirectory(*Dir, true);
    Report = Dir / Stem + TEXT(".json");
    const FString Jobs = Dir / Stem + TEXT(".jobs.json");
    IFileManager::Get().Delete(*Report, false, true, true);

    FString Text;
    {
        TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> W = TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Text);
        W->WriteObjectStart();
        W->WriteValue(TEXT("for"), TEXT("unreal"));
        W->WriteValue(TEXT("protocol"), Protocol);
        W->WriteArrayStart(TEXT("jobs"));
        W->WriteObjectStart();
        W->WriteValue(TEXT("package"), TopoFile);
        W->WriteValue(TEXT("report"), Report);
        W->WriteValue(TEXT("timeout"), Timeout);
        W->WriteObjectEnd();
        W->WriteArrayEnd();
        W->WriteObjectEnd();
        W->Close();
    }
    if (!FFileHelper::SaveStringToFile(Text, *Jobs, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
    {
        OutError = FString::Printf(TEXT("cannot write %s"), *Jobs);
        return false;
    }

    FString Args = Quoted(Tools.Cli) + TEXT(" cook --jobs ") + Quoted(Jobs) + TEXT(" --progress json");
    if (bForceCook) { Args += TEXT(" --force --no-cache"); }
    UE_LOG(LogTopoTopo, Log, TEXT("TopoTopo: cooking %s: %s %s"), *TopoFile, *Tools.Node, *Args);
    if (!Launch(Args))
    {
        OutError = FString::Printf(TEXT("%s could not be started"), *Tools.Node);
        return false;
    }
    return true;
}

void TopoTopo::FCookProcess::Read()
{
    Buffer += FPlatformProcess::ReadPipe(OutRead);
    Err += FPlatformProcess::ReadPipe(ErrRead);
    if (bCheckingNode) { return; }
    int32 At = INDEX_NONE;
    while (Buffer.FindChar(TEXT('\n'), At))
    {
        const FString Line = Buffer.Left(At).TrimStartAndEnd();
        Buffer.RightChopInline(At + 1);
        TSharedPtr<FJsonObject> Event;
        if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Line), Event) || !Event) { continue; }
        FString Kind;
        Event->TryGetStringField(TEXT("event"), Kind);
        if (Kind == TEXT("start")) { Event->TryGetNumberField(TEXT("outputs"), OutputsTotal); }
        else if (Kind == TEXT("output"))
        {
            OutputsDone++;
            Event->TryGetStringField(TEXT("output"), CurrentOutput);
        }
    }
}

bool TopoTopo::FCookProcess::Poll()
{
    if (!Proc.IsValid()) { return false; }
    Read();
    if (FPlatformProcess::IsProcRunning(Proc))
    {
        if (FPlatformTime::Seconds() - Started < Limit) { return true; }
        FPlatformProcess::TerminateProc(Proc, true);
        Read();
        Err += FString::Printf(TEXT("TopoTopo did not finish within %d seconds and was ended; the last good assets stay\n"), FMath::RoundToInt(Limit));
        Code = 2;
        Close();
        return false;
    }
    Read();
    FPlatformProcess::GetProcReturnCode(Proc, &Code);
    Close();
    if (bCheckingNode)
    {
        bCheckingNode = false;
        const FString Version = Code == 0 ? Buffer.TrimStartAndEnd() : FString();
        Buffer.Reset();
        Err.Reset();
        Code = -1;
        if (!NodeIsNewEnough(Version))
        {
            Err = NodeVersionError(Tools.Node, Version);
            return false;
        }
        return StartCook(Err);
    }
    return false;
}

void TopoTopo::FCookProcess::Cancel()
{
    if (Proc.IsValid() && FPlatformProcess::IsProcRunning(Proc)) { FPlatformProcess::TerminateProc(Proc, true); }
    Close();
}

// ---------------------------------------------------------------------------------------------------------- viewers

namespace
{
    struct FViewer
    {
        FString Id;
        FProcHandle Proc;
        void* Read = nullptr;
        void* Write = nullptr;
        FString Buffer;
        FString Url;
        bool bWanted = true;
    };
    TMap<FString, FViewer> Viewers;
}

void TopoTopo::OpenViewer(const FString& Topo)
{
    const FString PackageDir = FPaths::GetPath(Topo);
    const FString Id = FPaths::GetBaseFilename(Topo);
    const FDesktopInstall Desktop = DesktopInstall();
    if (Desktop.IsValid() && IsFile(Topo))
    {
        FProcHandle App = FPlatformProcess::CreateProc(*Desktop.App, *Quoted(Topo), true, false, false, nullptr, 0, *PackageDir, nullptr);
        if (App.IsValid())
        {
            FPlatformProcess::CloseProc(App);
            return;
        }
    }
    if (FViewer* V = Viewers.Find(PackageDir))
    {
        if (FPlatformProcess::IsProcRunning(V->Proc))
        {
            V->bWanted = true;
            return;
        }
        Viewers.Remove(PackageDir);
    }
    FTools Tools;
    FString Error;
    if (!FindTools(Tools, Error))
    {
        UE_LOG(LogTopoTopo, Error, TEXT("TopoTopo: %s"), *Error);
        return;
    }
    FViewer V;
    V.Id = Id;
    FPlatformProcess::CreatePipe(V.Read, V.Write);
    const FString Args = Quoted(Tools.Cli) + TEXT(" edit ") + Quoted(PackageDir) + TEXT(" --json");
    V.Proc = FPlatformProcess::CreateProc(*Tools.Node, *Args, false, true, true, nullptr, 0, *PackageDir, V.Write, nullptr, nullptr);
    if (!V.Proc.IsValid())
    {
        FPlatformProcess::ClosePipe(V.Read, V.Write);
        UE_LOG(LogTopoTopo, Error, TEXT("TopoTopo: the viewer could not start"));
        return;
    }
    UE_LOG(LogTopoTopo, Log, TEXT("TopoTopo: starting the viewer on %s"), *Id);
    Viewers.Add(PackageDir, MoveTemp(V));
}

void TopoTopo::PollViewers()
{
    for (auto It = Viewers.CreateIterator(); It; ++It)
    {
        FViewer& V = It->Value;
        V.Buffer += FPlatformProcess::ReadPipe(V.Read);
        // whole lines only: the first line can arrive over two reads; once the URL is known the rest is not needed
        int32 At = INDEX_NONE;
        while (V.Url.IsEmpty() && V.Buffer.FindChar(TEXT('\n'), At))
        {
            TSharedPtr<FJsonObject> Line;
            if (FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(V.Buffer.Left(At)), Line) && Line && Line->TryGetStringField(TEXT("url"), V.Url))
            {
                UE_LOG(LogTopoTopo, Log, TEXT("TopoTopo: the viewer on %s is at %s"), *V.Id, *V.Url);
            }
            V.Buffer.RightChopInline(At + 1);
        }
        if (!V.Url.IsEmpty()) { V.Buffer.Reset(); }
        if (!V.Url.IsEmpty() && V.bWanted)
        {
            V.bWanted = false;
            FPlatformProcess::LaunchURL(*V.Url, nullptr, nullptr);
        }
        if (!FPlatformProcess::IsProcRunning(V.Proc))
        {
            if (V.Url.IsEmpty()) { UE_LOG(LogTopoTopo, Error, TEXT("TopoTopo: the viewer on %s stopped before it opened"), *V.Id); }
            FPlatformProcess::CloseProc(V.Proc);
            FPlatformProcess::ClosePipe(V.Read, V.Write);
            It.RemoveCurrent();
        }
    }
}

void TopoTopo::StopViewers()
{
    for (TPair<FString, FViewer>& It : Viewers)
    {
        if (FPlatformProcess::IsProcRunning(It.Value.Proc)) { FPlatformProcess::TerminateProc(It.Value.Proc, true); }
        FPlatformProcess::CloseProc(It.Value.Proc);
        FPlatformProcess::ClosePipe(It.Value.Read, It.Value.Write);
    }
    Viewers.Reset();
}
