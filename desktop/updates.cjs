'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const publisher = 'MB "Faxcorp"';
const interval = 4 * 60 * 60 * 1000;
const signatureError = 'ERR_UPDATER_INVALID_SIGNATURE';
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const signatureCommand = String.raw`
  $ErrorActionPreference = 'Stop'
  $signature = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $env:TOPOTOPO_UPDATE_FILE
  $certificate = $signature.SignerCertificate
  $name = $null
  if ($certificate -and $certificate.SubjectName.Decode('UseNewLines') -cmatch '(?m)^CN\s*=') {
    $name = $certificate.GetNameInfo('SimpleName', $false)
  }
  @{ status = $signature.Status.ToString(); subject = $name } | ConvertTo-Json -Compress
`;

function systemPowerShell() {
  return path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function verifyInstaller(file, { command = [systemPowerShell()], timeout = 20_000 } = {}) {
  try {
    const { stdout, stderr } = await run(command[0], [...command.slice(1), '-NoProfile', '-NonInteractive',
      '-Command', signatureCommand], {
      windowsHide: true, timeout, maxBuffer: 64 * 1024,
      env: {
        ...process.env,
        PSModulePath: path.win32.join(path.win32.dirname(systemPowerShell()), 'Modules'),
        TOPOTOPO_UPDATE_FILE: file,
      },
    });
    if (stderr.trim()) return 'PowerShell reported a signature check error.';
    const result = JSON.parse(stdout);
    if (result?.status !== 'Valid') return 'The signature is not valid.';
    if (result.subject !== publisher) return 'The installer publisher does not match TopoTopo.';
    return null;
  } catch (error) {
    return error.killed ? 'The signature check timed out.' : 'PowerShell could not check the signature.';
  }
}

function launchInstaller(file, restart) {
  return new Promise((resolve, reject) => {
    const args = ['--updated', '/S'];
    if (restart) args.push('--force-run');
    const child = spawn(file, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function startUpdates({
  app, resources = process.resourcesPath, arch = process.arch,
  cache = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'topotopo-desktop-updater'),
  getUpdater = () => require('electron-updater').autoUpdater,
  notify, log = console, verify = verifyInstaller, launch = launchInstaller,
}) {
  if (!app.isPackaged || !fs.existsSync(path.join(resources, 'app-update.yml'))) return null;

  const updater = getUpdater();
  updater.autoDownload = true;
  // Cached downloads bypass the updater's download-time verifier. Only our quit
  // handler can launch an installer, and it always checks the signature first.
  updater.autoInstallOnAppQuit = false;
  updater.disableWebInstaller = true;
  updater.verifyUpdateCodeSignature = (_publishers, file) => verify(file);
  updater.logger = log;

  const installerFor = version => path.join(cache, 'pending', `TopoTopo-Setup-${version}-${arch}.exe`);
  const errorFile = path.join(app.getPath('userData'), 'update-signature-error');
  let blockedVersion;
  try {
    const version = fs.readFileSync(path.join(cache, 'blocked-version'), 'utf8').trim();
    if (versionPattern.test(version) && updater.currentVersion.compare(version) < 0) blockedVersion = version;
  } catch (error) {
    if (error.code !== 'ENOENT') log.error(error);
  }

  let status = blockedVersion ? { kind: 'busy', version: blockedVersion } : null;
  if (fs.existsSync(errorFile)) {
    status = { kind: 'signature' };
    try { fs.unlinkSync(errorFile); } catch (error) { log.error(error); }
  }
  let candidate = blockedVersion && fs.existsSync(installerFor(blockedVersion)) ? installerFor(blockedVersion) : null;
  let checking = false;
  let quitting = false;
  const updateStatus = next => { status = next; notify(next); };
  const rejectSignature = reason => {
    log.error(reason);
    candidate = null;
    updateStatus({ kind: 'signature' });
  };
  updater.on('error', error => {
    if (error.code === signatureError) rejectSignature(error);
    else log.error(error);
  });
  updater.on('update-downloaded', ({ version, downloadedFile }) => {
    if (quitting || !versionPattern.test(version)) return;
    const installer = installerFor(version);
    if (path.relative(installer, downloadedFile) !== '') return;
    void verify(installer).then(error => {
      if (quitting) return;
      if (error !== null) return rejectSignature(error);
      candidate = installer;
      updateStatus({ kind: version === blockedVersion ? 'busy' : 'ready', version });
    }).catch(rejectSignature);
  });

  async function check() {
    if (checking || quitting) return;
    checking = true;
    try { await (await updater.checkForUpdates())?.downloadPromise; }
    catch (error) {
      // The updater emits the same failure on its error event.
    } finally { checking = false; }
  }
  void check();
  const timer = setInterval(check, interval);
  timer.unref();
  return {
    status: () => status,
    async installOnQuit(restart, canQuit = () => true) {
      if (quitting) return;
      quitting = true;
      try {
        if (!candidate) return;
        const installer = candidate;
        const error = await verify(installer);
        if (!canQuit()) return;
        if (error !== null) {
          rejectSignature(error);
          fs.writeFileSync(errorFile, '');
          return;
        }
        await launch(installer, restart);
      } catch (error) {
        log.error(error);
      } finally {
        if (canQuit()) clearInterval(timer);
        else quitting = false;
      }
    },
  };
}

module.exports = { startUpdates, verifyInstaller };
