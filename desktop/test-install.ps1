# Runs on a disposable Windows CI machine. The installer and cook run as a standard user.
param([string]$Installer, [switch]$InTestProfile, [switch]$CheckBench)
$ErrorActionPreference = 'Stop'
$name = 'TopoTopo-' + [char]0x010d

function Check($condition, [string]$description) {
    if (!$condition) { throw $description }
    Write-Output "Passed $description"
}

if (!$InTestProfile) {
    if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
        throw 'Run this test on a disposable GitHub-hosted Windows runner.'
    }
    $stage = Join-Path $env:PUBLIC ('TopoTopo-test-' + [guid]::NewGuid())
    [void](New-Item -ItemType Directory -Path $stage)
    Copy-Item -LiteralPath $Installer -Destination (Join-Path $stage 'setup.exe')
    Copy-Item -LiteralPath $PSCommandPath -Destination $stage
    Copy-Item -Recurse -LiteralPath (Join-Path $PSScriptRoot '../test/data/cook/props') -Destination $stage
    $password = ConvertTo-SecureString ('Aa!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
    $account = New-LocalUser -Name $name -Password $password
    try {
        $users = Get-LocalGroup -SID 'S-1-5-32-545'
        if (!(Get-LocalGroupMember $users | Where-Object { $_.SID -eq $account.SID })) {
            Add-LocalGroupMember -Group $users -Member $account
        }
        $acl = Get-Acl -LiteralPath $stage
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($account.SID,'Modify','ContainerInherit, ObjectInherit','None','Allow'))
        Set-Acl -LiteralPath $stage -AclObject $acl
        $argsPS = '-NoLogo -NoProfile -NonInteractive -File "' + (Join-Path $stage 'test-install.ps1') + '" -InTestProfile'
        if ($CheckBench) { $argsPS += ' -CheckBench' }
        # Leave the environment block unset so Windows builds it from this user's profile.
        $start = [Diagnostics.ProcessStartInfo]::new((Get-Process -Id $PID).Path,$argsPS)
        $start.UseShellExecute = $false
        $start.UserName = $name
        $start.Domain = $env:COMPUTERNAME
        $start.Password = $password
        $start.LoadUserProfile = $true
        $start.WorkingDirectory = $stage
        $child = [Diagnostics.Process]::Start($start)
        $child.WaitForExit()
        $log = Join-Path $stage 'acceptance.log'
        if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log }
        Check ($child.ExitCode -eq 0 -and (Test-Path -LiteralPath (Join-Path $stage 'passed.txt'))) "standard-user acceptance (exit $($child.ExitCode))"
    } finally { Remove-LocalUser -SID $account.SID }
    return
}

# Only the manual live check depends on the public site. The profile, shell
# associations, app and engine are the same ones exercised by the installer test.
function Test-BenchLinks([string]$appDataDir, [string]$shared, [string]$nodeExe) {
    $log = Join-Path $appDataDir 'engine.log'
    $recent = Join-Path $shared 'recent.json'
    $env:TOPOTOPO_HOME = $shared
    Check (!(Test-Path -LiteralPath $log) -and !(Test-Path -LiteralPath $recent)) 'clean desktop session'
    $base = $null
    $engine = $null
    Add-Type -AssemblyName UIAutomationClient

    function Open-BenchLink([string]$id) {
        $start = [Diagnostics.ProcessStartInfo]::new("topotopo://bench/$id")
        $start.UseShellExecute = $true
        $start.WindowStyle = 'Hidden'
        [void][Diagnostics.Process]::Start($start)
    }

    # /api/status lists editors before their windows finish opening. Studio
    # sets the Unsaved title once it has loaded the draft's document state.
    function Get-BenchDraftTitles {
        $owner = [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$engine.Parent.Id)
        $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
            [System.Windows.Automation.TreeScope]::Children, $owner)
        foreach ($window in $windows) {
            try { $caption = $window.Current.Name } catch [System.Windows.Automation.ElementNotAvailableException] { continue }
            if ($caption -cmatch '^(?:● )?(.+) · Unsaved · TopoTopo$') { $Matches[1] }
        }
    }

    function Wait-BenchProject([string]$title, [int]$count, [string]$skip = '') {
        $loaded = 0
        $until = [DateTime]::UtcNow.AddSeconds(100)
        do {
            if ($engine.HasExited) { throw "Engine stopped while opening $title" }
            foreach ($entry in Get-ChildItem -LiteralPath (Join-Path $shared 'drafts') -Directory -ErrorAction SilentlyContinue) {
                if (Test-Path -LiteralPath (Join-Path $entry.FullName 'draft.json')) {
                    $dir = Join-Path $entry.FullName 'project'
                    if ($dir -ieq $skip) { continue }
                    $manifest = @(Get-ChildItem -LiteralPath $dir -Filter '*.topo' -File)
                    if ($manifest.Count -eq 1 -and (Get-Content -LiteralPath $manifest[0].FullName -Raw | ConvertFrom-Json).title -ceq $title) {
                        $status = Invoke-RestMethod "$base/api/status" -TimeoutSec 5
                        if ($status.editors.Count -eq $count -and $status.editors.package -ccontains $title) {
                            $titles = @(Get-BenchDraftTitles)
                            $loaded = $titles.Count
                            if ($loaded -eq $count -and !(Compare-Object $status.editors.package $titles -CaseSensitive)) {
                                return $dir
                            }
                        }
                    }
                }
            }
            Start-Sleep -Milliseconds 300
        } while ([DateTime]::UtcNow -lt $until)
        throw "Timed out waiting for $title in the installed editor ($loaded of $count draft windows ready)"
    }

    try {
        $first = '86c4c1110f35f3c0df8968bd'
        Open-BenchLink $first
        $until = [DateTime]::UtcNow.AddSeconds(75)
        do {
            Start-Sleep -Milliseconds 300
            if (Test-Path -LiteralPath $log) {
                $line = Get-Content -LiteralPath $log | Where-Object { $_ -match '^\{"url":"http://127\.0\.0\.1:\d+/?".*\}$' } | Select-Object -First 1
                if ($line) { $base = ($line | ConvertFrom-Json).url.TrimEnd('/') }
            }
        } while (!$base -and [DateTime]::UtcNow -lt $until)
        if (!$base) {
            $running = @(Get-Process TopoTopo -ErrorAction SilentlyContinue).Count
            $hasLog = Test-Path -LiteralPath $log
            throw "Bench launch timed out after 75 seconds (TopoTopo processes $running, engine log present $hasLog)"
        }
        Check ($base -match '^http://127\.0\.0\.1:\d+$') 'cold Bench activation started a local engine'
        $health = Invoke-RestMethod "$base/api/health" -TimeoutSec 5
        $candidate = Get-Process -Id $health.pid
        Check ($health.web -and !$health.open -and $candidate.Path -ieq $nodeExe) 'running the installed desktop engine'
        $engine = $candidate
        $dirA = Wait-BenchProject 'Lighthouse' 1
        $file = Join-Path $dirA 'graphs\main.json'
        $original = (Get-FileHash -LiteralPath $file).Hash
        # Edit only the disposable user's copy, leaving the geometry unchanged.
        $graph = [System.Text.Json.Nodes.JsonNode]::Parse([IO.File]::ReadAllText($file))
        $graph['description'] = [System.Text.Json.Nodes.JsonValue]::Create('Local Bench edit')
        [IO.File]::WriteAllText($file, $graph.ToJsonString())
        $edited = (Get-FileHash -LiteralPath $file).Hash
        Open-BenchLink 'ca13c537cb8a01e56787befc'
        $dirB = Wait-BenchProject 'Worn pump' 2
        Check ($dirA -ine $dirB) 'warm Bench activation opened a second project'
        Open-BenchLink $first
        $again = Wait-BenchProject 'Lighthouse' 3 $dirA
        Check ($again -ine $dirA -and (Get-FileHash -LiteralPath $file).Hash -eq $edited) 'another activation left the first draft alone'
        Check ((Get-FileHash -LiteralPath (Join-Path $again 'graphs\main.json')).Hash -eq $original) 'another activation opened the original'
        Check (!(Test-Path -LiteralPath $recent) -or !(Get-Content -LiteralPath $recent -Raw).Contains('drafts')) 'drafts excluded from recent projects'
    } finally {
        if ($engine -and !$engine.HasExited) {
            $health = Invoke-RestMethod "$base/api/health" -TimeoutSec 5
            Check ($health.pid -eq $engine.Id) 'same engine handled every activation'
            [void](Invoke-RestMethod "$base/api/stop" -Method Post -Headers @{'x-topotopo-open'='1'} -TimeoutSec 5)
            Check ($engine.WaitForExit(45000)) 'desktop engine stopped'
        }
    }
    $until = [DateTime]::UtcNow.AddSeconds(20)
    while ((Get-Process TopoTopo -ErrorAction SilentlyContinue) -and [DateTime]::UtcNow -lt $until) { Start-Sleep -Milliseconds 250 }
    Check (!(Get-Process TopoTopo -ErrorAction SilentlyContinue)) 'desktop closed after activation checks'
}

Start-Transcript -LiteralPath (Join-Path $PSScriptRoot 'acceptance.log')
try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    Check ($identity.Name -ieq "$env:COMPUTERNAME\$name" -and !$principal.IsInRole([Security.Principal.WindowsBuiltinRole]::Administrator)) 'disposable non-administrator identity'
    $profilePath = [Environment]::GetFolderPath('UserProfile')
    Check ($profilePath.Contains([char]0x010d)) 'non-ASCII Windows user profile'
    Check ($env:USERPROFILE -ieq $profilePath -and $env:LOCALAPPDATA.StartsWith($profilePath + '\',[StringComparison]::OrdinalIgnoreCase)) 'test user environment'
    $key = 'HKCU:\Software\TopoTopo'
    $classes = 'HKCU:\Software\Classes'
    Check (!(Test-Path -LiteralPath $key)) 'clean discovery key'
    $userPath = [Environment]::GetEnvironmentVariable('Path','User')
    $project = Join-Path $profilePath 'Studio'
    $content = Join-Path $project 'Content'
    [void][IO.Directory]::CreateDirectory($content)
    Set-Content -LiteralPath (Join-Path $project 'Studio.uproject') -Value '{"FileVersion":3,"EngineAssociation":"5.8"}'
    Copy-Item -Recurse -LiteralPath (Join-Path $PSScriptRoot 'props') -Destination $content
    $package = Join-Path $content 'props\props.topo'
    $original = (Get-FileHash -LiteralPath $package).Hash
    $shared = Join-Path $profilePath '.topotopo'
    [void][IO.Directory]::CreateDirectory($shared)
    $prefs = Join-Path $shared 'keep.txt'
    Set-Content -LiteralPath $prefs -Value 'preserve'

    function Install {
        $p = Start-Process -FilePath (Join-Path $PSScriptRoot 'setup.exe') -ArgumentList '/S' -PassThru -Wait
        Check ($p.ExitCode -eq 0) 'installer exit code'
    }
    function Uninstall([string]$dir) {
        $file = @(Get-ChildItem -LiteralPath $dir -Filter 'Uninstall*.exe')
        Check ($file.Count -eq 1) 'one uninstaller'
        $p = Start-Process -FilePath $file[0].FullName -ArgumentList '/S' -PassThru -Wait
        Check ($p.ExitCode -eq 0) 'uninstaller exit code'
        $end = (Get-Date).AddSeconds(60)
        while ((Test-Path -LiteralPath $dir) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 250 }
        Check (!(Test-Path -LiteralPath $dir)) 'program directory removed'
    }
    Install
    $paths = Get-ItemProperty -LiteralPath $key
    $dir = Join-Path $env:LOCALAPPDATA 'Programs\TopoTopo'
    foreach ($entry in @{ App='TopoTopo.exe'; Node='resources\engine\node.exe'; Cli='resources\engine\dist\cli.js' }.GetEnumerator()) {
        $actual = $paths.($entry.Key)
        Check ($actual -ieq (Join-Path $dir $entry.Value) -and (Test-Path -LiteralPath $actual -PathType Leaf)) "installed $($entry.Key)"
    }
    $version = (Get-Content -Raw -LiteralPath (Join-Path $dir 'resources\engine\package.json') | ConvertFrom-Json).version
    Check ($version -eq $paths.Version) 'registered engine version'
    Check (!(Test-Path -LiteralPath (Join-Path $dir 'resources\app-update.yml'))) 'unsigned app has no update feed'
    $company = 'MB "Faxcorp"'
    Check ((Get-Item -LiteralPath $paths.App).VersionInfo.CompanyName -ceq $company) 'application CompanyName includes the publisher quotes'
    $nodeSignature = Get-AuthenticodeSignature -LiteralPath $paths.Node
    Check ($nodeSignature.Status -eq 'Valid' -and $nodeSignature.SignerCertificate.GetNameInfo('SimpleName', $false) -ceq 'OpenJS Foundation') 'installed Node retains its valid OpenJS Foundation signature'
    $shortcut = Join-Path ([Environment]::GetFolderPath('Programs','Create')) 'TopoTopo.lnk'
    Check (Test-Path -LiteralPath $shortcut) 'Start menu shortcut'
    Check (!(Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('DesktopDirectory','Create')) 'TopoTopo.lnk'))) 'desktop shortcut omitted'
    $apps = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' | Get-ItemProperty | Where-Object DisplayName -eq "TopoTopo $version")
    Check ($apps.Count -eq 1 -and $apps[0].DisplayVersion -eq $version -and $apps[0].UninstallString.Contains($dir)) 'Settings Apps entry'
    Check ($apps[0].Publisher -ceq $company) 'Settings Apps Publisher includes the publisher quotes'
    foreach ($file in @($paths.App,$paths.Node)) {
        $open = [IO.File]::Open($file,'Open','Read','Read')
        try {
            $busy = Start-Process -FilePath (Join-Path $PSScriptRoot 'setup.exe') -ArgumentList '/S' -PassThru -Wait
            Check ($busy.ExitCode -eq 32) "setup reported the file in use: $file"
        } finally { $open.Dispose() }
    }
    $setup = Join-Path $PSScriptRoot 'setup.exe'
    $blocked = Join-Path $env:LOCALAPPDATA 'topotopo-desktop-updater\blocked-version'
    $nodeHash = (Get-FileHash -LiteralPath $paths.Node).Hash
    $appHash = (Get-FileHash -LiteralPath $paths.App).Hash
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $open = [IO.File]::Open($paths.Node,'Open','Read','Read')
    try {
        $busy = Start-Process -FilePath $setup -ArgumentList '--updated','/S' -WindowStyle Hidden -PassThru
        Check ($busy.WaitForExit(150000) -and $busy.ExitCode -eq 32 -and $clock.Elapsed.TotalSeconds -ge 115) 'silent update times out after waiting for the engine'
        Check ((Get-Content -Raw -LiteralPath $blocked) -eq $version) 'silent update records the blocked version'
        Check ((Get-FileHash -LiteralPath $paths.Node).Hash -eq $nodeHash -and (Get-FileHash -LiteralPath $paths.App).Hash -eq $appHash) 'blocked update preserves the installed application'
    } finally { $open.Dispose() }
    $open = [IO.File]::Open($paths.Node,'Open','Read','Read')
    try {
        $retry = Start-Process -FilePath $setup -ArgumentList '--updated','/S' -WindowStyle Hidden -PassThru
        Start-Sleep -Seconds 4
        Check (!$retry.HasExited) 'silent update retries while the engine is busy'
        Check ((Get-FileHash -LiteralPath $paths.Node).Hash -eq $nodeHash -and (Get-FileHash -LiteralPath $paths.App).Hash -eq $appHash) 'silent update preserves the installed application while the engine is busy'
    } finally { $open.Dispose() }
    Check ($retry.WaitForExit(300000) -and $retry.ExitCode -eq 0) 'silent update installs after the engine closes'
    Check (!(Test-Path -LiteralPath $blocked)) 'successful update clears the blocked version'
    foreach ($entry in @{ '.topo'='TopoTopo.Desktop.Package'; '.topows'='TopoTopo.Desktop.Workspace' }.GetEnumerator()) {
        $ext = Join-Path $classes $entry.Key
        Check ((Get-Item -LiteralPath $ext).GetValue('') -eq $entry.Value) "$($entry.Key) association"
        $open = (Get-Item -LiteralPath (Join-Path $classes ($entry.Value + '\shell\open\command'))).GetValue('')
        Check ($open -eq ('"' + $paths.App + '" "%1"')) "quoted $($entry.Key) open command"
        $progId = Get-Item -LiteralPath (Join-Path $classes $entry.Value)
        Check ($progId.GetValue('AppUserModelID') -eq 'dev.topotopo.desktop') "$($entry.Key) taskbar application ID"
    }
    $protocol = Get-Item -LiteralPath "$classes\topotopo"
    Check ($protocol.GetValueNames() -contains 'URL Protocol') 'Bench URI scheme registered'
    $benchOpen = (Get-Item -LiteralPath "$classes\topotopo\shell\open\command").GetValue('')
    Check ($benchOpen -eq ('"' + $paths.App + '" -- "%1"')) 'quoted Bench protocol with switch terminator'
    Check (!(Get-Process TopoTopo -ErrorAction SilentlyContinue)) 'desktop closed before cook'
    $report = Join-Path $project 'report.json'
    & $paths.Node $paths.Cli cook $package --for unreal --report $report
    Check ($LASTEXITCODE -eq 0 -and (Get-Content -Raw $report | ConvertFrom-Json).ok) 'installed engine cooked Unreal fixture'
    Check (@(Get-ChildItem -LiteralPath (Join-Path $project 'Saved\TopoTopo') -Recurse -Filter '*.glb').Count -gt 0) 'cooked meshes on disk'
    $appDataDir = Join-Path $env:APPDATA 'TopoTopo'
    # Electron uses the packaged name for userData. The installer also cleans the product-name folder.
    $desktopDataDir = Join-Path $env:APPDATA 'topotopo-desktop'
    if ($CheckBench) { Test-BenchLinks $desktopDataDir $shared $paths.Node }
    [void][IO.Directory]::CreateDirectory($appDataDir)
    Set-Content -LiteralPath (Join-Path $appDataDir 'window-state') -Value 'example'
    Uninstall $dir
    foreach ($removed in @($key,$shortcut,$appDataDir,$desktopDataDir,$apps[0].PSPath,(Join-Path $env:LOCALAPPDATA 'topotopo-desktop-updater'))) {
        Check (!(Test-Path -LiteralPath $removed)) "removed $removed"
    }
    foreach ($removed in '.topo','.topows','TopoTopo.Desktop.Package','TopoTopo.Desktop.Workspace','topotopo') {
        Check (!(Test-Path -LiteralPath (Join-Path $classes $removed))) "removed $removed registration"
    }
    Check ((Get-FileHash -LiteralPath $package).Hash -eq $original -and (Get-Content $prefs) -eq 'preserve') 'package and shared preferences preserved'
    Check ([Environment]::GetEnvironmentVariable('Path','User') -ceq $userPath) 'user PATH preserved'

    $otherProtocol = 'HKEY_CURRENT_USER\Software\Classes\topotopo\shell\open\command'
    $otherHandler = '"other-handler.exe" "%1"'
    [Microsoft.Win32.Registry]::SetValue($otherProtocol, '', $otherHandler)
    $legacy = @{ '.topo'='TopoTopo.Package'; '.topows'='TopoTopo.Workspace' }
    $oldCommand = '"C:\old\topotopo-open.exe" "%1"'
    $registry = 'HKEY_CURRENT_USER\Software\Classes'
    $launchers = @{
        'Directory\shell\TopoTopo' = 'command'
        'Directory\Background\shell\TopoTopo' = 'command'
        'Applications\topotopo-open.exe' = 'shell\open\command'
    }
    foreach ($entry in $legacy.GetEnumerator()) {
        [Microsoft.Win32.Registry]::SetValue("$registry\$($entry.Key)", '', $entry.Value)
        [Microsoft.Win32.Registry]::SetValue("$registry\$($entry.Key)\OpenWithProgids", $entry.Value, [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None)
        [Microsoft.Win32.Registry]::SetValue("$registry\$($entry.Value)\shell\open\command", '', $oldCommand)
    }
    foreach ($entry in $launchers.GetEnumerator()) {
        [Microsoft.Win32.Registry]::SetValue("$registry\$($entry.Key)\$($entry.Value)", '', $oldCommand)
    }
    Install
    foreach ($entry in $legacy.GetEnumerator()) {
        $ext = Join-Path $classes $entry.Key
        $newProgId = $entry.Value.Replace('TopoTopo.', 'TopoTopo.Desktop.')
        Check ((Get-Item -LiteralPath $ext).GetValue('') -eq $newProgId) "replaced legacy $($entry.Key) default"
        $openWith = (Get-Item -LiteralPath "$ext\OpenWithProgids").GetValueNames()
        Check ($openWith -contains $newProgId -and $openWith -notcontains $entry.Value) "replaced legacy $($entry.Key) Open With option"
        Check (!(Test-Path -LiteralPath (Join-Path $classes $entry.Value))) "removed legacy $($entry.Value) ProgID"
    }
    foreach ($launcher in $launchers.Keys) {
        Check (!(Test-Path -LiteralPath (Join-Path $classes $launcher))) "removed legacy $launcher"
    }
    Uninstall $dir

    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\Software\Classes\.topo','','Other.Package')
    Install
    Check ((Get-Item -LiteralPath "$classes\.topo").GetValue('') -eq 'Other.Package') 'prior default handler preserved'
    Check ((Get-Item -LiteralPath "$classes\.topo\OpenWithProgids").GetValueNames() -contains 'TopoTopo.Desktop.Package') 'registered Open With option'
    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\Software\Classes\.topo\OpenWithProgids','Other.Package','')
    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\Software\Classes\.topows','','Other.Workspace')
    Uninstall $dir
    Check ((Get-Item -LiteralPath "$classes\.topo").GetValue('') -eq 'Other.Package' -and (Get-Item -LiteralPath "$classes\.topows").GetValue('') -eq 'Other.Workspace') 'prior and newly chosen handlers preserved'
    Check ((Get-Item -LiteralPath "$classes\.topo\OpenWithProgids").GetValueNames() -contains 'Other.Package') 'other Open With option preserved'
    Check ([Microsoft.Win32.Registry]::GetValue($otherProtocol, '', '') -eq $otherHandler) 'unrelated protocol handler preserved'
    Set-Content -LiteralPath (Join-Path $PSScriptRoot 'passed.txt') -Value 'passed'
} catch {
    Write-Output $_.Exception.Message
    Write-Output $_.ScriptStackTrace
    throw
} finally { Stop-Transcript }
