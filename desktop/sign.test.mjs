import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import builder from 'electron-builder';
import { PublishManager } from 'app-builder-lib/out/publish/PublishManager.js';
import { createSignHook, windowsReleaseOptions } from './sign.mjs';

const thumbprint = '0'.repeat(40);

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-sign-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('signs the executable, uninstaller and installer with SHA-256 and skips the engine tree', async t => {
  const dir = scratch(t);
  const tool = path.join(dir, 'sign-tool.cjs');
  const record = path.join(dir, 'args.jsonl');
  fs.writeFileSync(tool, "require('node:fs').appendFileSync(" + JSON.stringify(record) +
    ", JSON.stringify(process.argv.slice(2)) + '\\n');");
  const sign = createSignHook({ thumbprint, tool });
  const config = windowsReleaseOptions(sign);
  assert.equal(config.win.signExecutable, true);
  assert.deepEqual(config.win.signtoolOptions.signingHashAlgorithms, ['sha256']);
  const files = ['win-unpacked/TopoTopo.exe', 'TopoTopo-Setup.__uninstaller.exe', 'TopoTopo-Setup.exe'];
  for (const file of [...files, 'win-unpacked/ReSources/Engine/node.exe', 'win-unpacked/resources/engine/tools/helper.dll']) {
    await config.win.signtoolOptions.sign({ path: path.join(dir, file) });
  }
  const calls = fs.readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls, files.map(file => [
    'sign', '/sha1', thumbprint, '/tr', 'http://time.certum.pl', '/td', 'sha256', '/fd', 'sha256', path.join(dir, file),
  ]));
});

test('stops a waiting signing tool and asks the releaser to log in', async t => {
  const dir = scratch(t);
  const record = path.join(dir, 'pid');
  const tool = path.join(dir, 'waiting-tool.cjs');
  fs.writeFileSync(tool, "require('node:fs').writeFileSync(" + JSON.stringify(record) +
    ", String(process.pid)); setInterval(() => {}, 1000);");
  const sign = createSignHook({ thumbprint, tool, timeout: 1_500 });
  await assert.rejects(sign({ path: path.join(dir, 'TopoTopo.exe') }),
    { message: 'Signing TopoTopo.exe timed out. Log in to SimplySign, then run the build again.' });
  assert.throws(() => process.kill(Number(fs.readFileSync(record, 'utf8')), 0), { code: 'ESRCH' });
});

test('reports the last non-empty error line from SignTool', async t => {
  const dir = scratch(t);
  const tool = path.join(dir, 'failing-tool.cjs');
  const record = path.join(dir, 'args.json');
  fs.writeFileSync(tool, `
    require('node:fs').writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));
    console.log('Signing started');
    console.error('SignTool Error: signing failed.');
    console.error('SignTool Error: No certificates were found.');
    console.error('   ');
    process.exitCode = 1;
  `);
  const sign = createSignHook({ thumbprint, tool });
  const file = path.join(dir, 'TopoTopo.exe');
  await assert.rejects(sign({ path: file }), error => {
    assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')), [
      'sign', '/sha1', thumbprint, '/tr', 'http://time.certum.pl', '/td', 'sha256', '/fd', 'sha256', file,
    ]);
    assert.equal(error.message, 'Signing TopoTopo.exe failed: SignTool Error: No certificates were found.');
    return true;
  });
});

test('electron-builder writes no update configuration during an unsigned installer build', async t => {
  const dir = scratch(t);
  const config = windowsReleaseOptions();
  let afterPack;
  const packager = {
    platform: builder.Platform.WINDOWS,
    platformSpecificBuildOptions: config.win,
    config,
    info: { get repositoryInfo() { throw new Error('Unsigned builds must not infer a publish provider'); } },
    getResourcesDir: () => dir,
    onAfterPack: callback => { afterPack = callback; },
    onArtifactCreated() {},
  };
  new PublishManager(packager, { publish: 'never' });
  await afterPack({ packager, electronPlatformName: 'win32', targets: [{ name: 'nsis' }] });
  assert.equal(config.win.signExecutable, false);
  assert.equal(fs.existsSync(path.join(dir, 'app-update.yml')), false);
});
