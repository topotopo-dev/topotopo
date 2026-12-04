'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate } = require('node:timers/promises');
const { test } = require('node:test');
const { startUpdates, verifyInstaller } = require('./updates.cjs');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Authenticode uses a profile-free command and refuses every unverifiable installer', async t => {
  const dir = scratch(t);
  const installer = path.join(dir, "it's an installer [1].exe");
  const standIn = path.join(dir, 'power-shell.cjs');
  fs.writeFileSync(standIn, `
    const [mode, file, ...args] = process.argv.slice(2);
    if (process.env.TOPOTOPO_UPDATE_FILE !== file ||
        args.length !== 4 || args[0] !== '-NoProfile' || args[1] !== '-NonInteractive' ||
        args[2] !== '-Command' || args[3].includes(file) ||
        !args[3].includes('-LiteralPath $env:TOPOTOPO_UPDATE_FILE')) process.exit(99);
    if (mode === 'exit') process.exit(1);
    if (mode === 'hang') setInterval(() => {}, 1000);
    if (mode === 'empty' || mode === 'hang') return;
    if (mode === 'stderr') console.error('check failed');
    const status = mode === 'status' ? 'NotTrusted' : 'Valid';
    const subject = mode === 'subject' ? 'Faxcorp' : 'MB "Faxcorp"';
    console.log(JSON.stringify({ status, subject }));
  `);
  const check = (mode, timeout) => verifyInstaller(installer, {
    command: [process.execPath, standIn, mode, installer], timeout,
  });
  assert.equal(await check('valid'), null);
  assert.equal(await check('hang', 500), 'The signature check timed out.');
  assert.match(await verifyInstaller(installer, { command: [path.join(dir, 'missing-powershell.exe')] }), /could not check/);
  for (const mode of ['exit', 'empty', 'stderr', 'status', 'subject']) {
    assert.ok(await check(mode), mode);
  }
});

test('the updater is not loaded without a packaged app and its update file', t => {
  const resources = scratch(t);
  const getUpdater = () => assert.fail('Unexpected updater load');
  assert.equal(startUpdates({ app: { isPackaged: true }, resources, getUpdater }), null);
  fs.writeFileSync(path.join(resources, 'app-update.yml'), '');
  assert.equal(startUpdates({ app: { isPackaged: false }, resources, getUpdater }), null);
});

function harness(t) {
  const resources = scratch(t);
  const cache = path.join(resources, 'cache');
  fs.mkdirSync(path.join(cache, 'pending'), { recursive: true });
  fs.writeFileSync(path.join(resources, 'app-update.yml'), '');
  const installer = path.join(cache, 'pending', 'TopoTopo-Setup-0.6.2-x64.exe');
  fs.writeFileSync(installer, '');
  const relaunches = [];
  const app = { isPackaged: true, getPath: () => resources, relaunch: () => relaunches.push('relaunch') };
  const updater = new EventEmitter();
  updater.currentVersion = { compare: version => '0.6.1'.localeCompare(version, 'en', { numeric: true }) };
  const checks = [];
  updater.checkForUpdates = async () => { checks.push('check'); };
  const notices = [], launches = [], verified = [];
  const start = (verify = async file => { verified.push(file); return updater.signatureError ?? null; }) => startUpdates({
    app, cache, resources, arch: 'x64', getUpdater: () => updater,
    notify: notice => notices.push(notice), log: { error() {} },
    launch: async (...args) => { launches.push(args); },
    verify,
  });
  const downloaded = () => updater.emit('update-downloaded', { version: '0.6.2', downloadedFile: installer });
  const signatureMarker = path.join(resources, 'update-signature-error');
  return { cache, installer, updater, checks, notices, launches, relaunches, verified, start, downloaded, signatureMarker };
}

test('a verified cached download is shown in the home window and rechecked before restart', async t => {
  const h = harness(t);
  const updates = h.start();
  assert.deepEqual(h.checks, ['check']);
  assert.equal(h.updater.autoDownload, true);
  assert.equal(h.updater.autoInstallOnAppQuit, false);
  assert.equal(h.updater.disableWebInstaller, true);
  h.downloaded();
  await setImmediate();
  assert.deepEqual(updates.status(), { kind: 'ready', version: '0.6.2' });
  await updates.installOnQuit(true);
  assert.deepEqual(h.verified, [h.installer, h.installer]);
  assert.deepEqual(h.launches, [[h.installer, true]]);
});

test('announcing a newer version clears the previous ready update', async t => {
  const h = harness(t);
  const updates = h.start();
  h.downloaded();
  await setImmediate();
  assert.deepEqual(updates.status(), { kind: 'ready', version: '0.6.2' });
  h.updater.emit('update-available', { version: '0.6.3' });
  assert.equal(updates.status(), null);
  assert.equal(h.notices.at(-1), null);
  await updates.installOnQuit(false);
  assert.deepEqual(h.launches, []);
});

test('a failed download clears a ready update even when the candidate file remains', async t => {
  const h = harness(t);
  let failDownload;
  h.updater.checkForUpdates = async () => ({
    downloadPromise: new Promise((_resolve, reject) => { failDownload = reject; }),
  });
  const updates = h.start();
  h.downloaded();
  await setImmediate();
  assert.deepEqual(updates.status(), { kind: 'ready', version: '0.6.2' });
  failDownload(new Error('download failed'));
  await setImmediate();
  assert.equal(updates.status(), null);
  await updates.installOnQuit(false);
  assert.deepEqual(h.launches, []);
});

for (const restart of [false, true]) {
  test(`a missing candidate on ${restart ? 'Restart now' : 'quit'} does not cause a signature error`, async t => {
    const h = harness(t);
    const updates = h.start();
    h.downloaded();
    await setImmediate();
    assert.deepEqual(updates.status(), { kind: 'ready', version: '0.6.2' });
    h.updater.signatureError = 'missing file';
    fs.unlinkSync(h.installer);
    await updates.installOnQuit(restart);
    assert.deepEqual(h.launches, []);
    assert.deepEqual(h.relaunches, restart ? ['relaunch'] : []);
    assert.equal(fs.existsSync(h.signatureMarker), false);
    assert.deepEqual(h.verified, [h.installer]);
    assert.equal(updates.status(), null);
  });
}

test('a blocked update with no cached installer does not show a busy notice', async t => {
  const h = harness(t);
  fs.writeFileSync(path.join(h.cache, 'blocked-version'), '0.6.2');
  fs.unlinkSync(h.installer);
  const updates = h.start();
  assert.equal(updates.status(), null);
  await updates.installOnQuit(false);
  assert.deepEqual(h.launches, []);
});

test('a blocked installer removed during the quit check does not write a signature error', async t => {
  const h = harness(t);
  fs.writeFileSync(path.join(h.cache, 'blocked-version'), '0.6.2');
  const updates = h.start(async file => {
    fs.unlinkSync(file);
    return 'installer disappeared';
  });
  assert.deepEqual(updates.status(), { kind: 'busy', version: '0.6.2' });
  await updates.installOnQuit(false);
  assert.equal(updates.status(), null);
  assert.equal(fs.existsSync(h.signatureMarker), false);
  assert.deepEqual(h.launches, []);
});

test('an unverifiable cached installer is never launched', async t => {
  const h = harness(t);
  const updates = h.start();
  h.updater.signatureError = 'wrong publisher';
  assert.equal(await h.updater.verifyUpdateCodeSignature([], h.installer), 'wrong publisher');
  h.downloaded();
  await setImmediate();
  assert.deepEqual(h.notices, [{ kind: 'signature' }]);
  await updates.installOnQuit(false);
  assert.deepEqual(h.launches, []);
});

test('a download rejected by electron-updater shows the signature notice', async t => {
  const h = harness(t);
  const updates = h.start();
  h.updater.emit('error', { code: 'ERR_UPDATER_INVALID_SIGNATURE' });
  assert.deepEqual(updates.status(), { kind: 'signature' });
  await updates.installOnQuit(false);
  assert.deepEqual(h.launches, []);
});

test('a blocked update retries on the next quit with its signature checked again, even offline', async t => {
  const h = harness(t);
  fs.writeFileSync(path.join(h.cache, 'blocked-version'), '0.6.2');
  h.updater.checkForUpdates = async () => { throw new Error('offline'); };
  const updates = h.start();
  assert.deepEqual(updates.status(), { kind: 'busy', version: '0.6.2' });
  await updates.installOnQuit(false);
  assert.deepEqual(h.verified, [h.installer]);
  assert.deepEqual(h.launches, [[h.installer, false]]);
});

test('a stale blocked version cannot trigger a downgrade', async t => {
  const h = harness(t);
  fs.writeFileSync(path.join(h.cache, 'blocked-version'), '0.6.0');
  fs.writeFileSync(h.installer.replace('0.6.2', '0.6.0'), '');
  const updates = h.start();
  assert.equal(updates.status(), null);
  await updates.installOnQuit(false);
  assert.deepEqual(h.launches, []);
});
