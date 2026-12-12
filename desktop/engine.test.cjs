'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { Engine, EngineLog, editRoute, fileArgument, droppedFile, localUrl, canonicalDir, workspaceKey } = require('./engine.cjs');

test('file arguments use the launching instance working directory', () => {
  assert.deepEqual(fileArgument(['app.exe', 'one/item.topo'], 'C:\\launch'), { kind: 'package', file: path.resolve('C:\\launch', 'one/item.topo') });
  assert.equal(fileArgument(['app.exe', 'scene.topows'], 'C:\\launch').kind, 'workspace');
  assert.equal(fileArgument(['app.exe'], 'C:\\launch'), null);
});
test('local origin and editor route checks are exact', () => {
  for (const value of ['http://localhost:123/', 'https://127.0.0.1:123/', 'http://127.0.0.1/', 'http://user@127.0.0.1:123/', 'http://127.0.0.1.example:123/']) assert.equal(localUrl(value), null);
  const base = new URL('http://127.0.0.1:123/');
  assert.equal(editRoute('/p/lib/id/edit?foo=1', base), '/p/lib/id/edit');
  assert.equal(editRoute('http://127.0.0.1:124/p/lib/id/edit', base), null);
  assert.equal(editRoute('/p/lib/id/edit/other', base), null);
  assert.equal(editRoute('blob:http://127.0.0.1:123/p/lib/id/edit', base), null);
});
test('open and editor use the engine response, never a redirect target', async t => {
  let posts = [], starts = 0, polls = 0;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topotopo-shell-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = http.createServer((req, res) => {
    if (req.url === '/api/open') {
      let body = ''; req.on('data', b => body += b); req.on('end', () => {
        posts.push({ body: JSON.parse(body), header: req.headers['x-topotopo-open'] });
        res.end(JSON.stringify({ url: '/p/lib/id/edit', dir }));
      });
    } else if (req.url === '/p/lib/id/edit') {
      starts++; res.writeHead(302, { location: 'http://127.0.0.1:9999/' }); res.end();
    } else if (req.url === '/p/lib/id/edit?wait=1') {
      polls++; res.end(JSON.stringify(polls === 1 ? { ok: true, starting: true } : { ok: true, url: 'http://127.0.0.1:8888/', dir }));
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const engine = new Engine('unused'); engine.base = new URL(`http://127.0.0.1:${server.address().port}/`);
  assert.equal((await engine.open({ kind: 'package', dir: 'example' })).url.pathname, '/p/lib/id/edit');
  assert.deepEqual(posts, [{ body: { kind: 'package', dir: 'example', edit: true }, header: '1' }]);
  assert.equal((await engine.editor('/p/lib/id/edit')).url.origin, 'http://127.0.0.1:8888');
  assert.equal(starts, 1);
  assert.equal((await engine.currentEditor('/p/lib/id/edit')).url.origin, 'http://127.0.0.1:8888');
  assert.equal(await engine.currentEditor('/p/missing/id/edit'), null);
  assert.equal(starts, 1); // Checking ownership must not start an editor.
});

test('file identity requires a real file and resolves its folder', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topotopo-shell-files-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sample.topo');
  await fs.writeFile(file, '{}');
  assert.equal(await canonicalDir(file), await fs.realpath(dir));
  await assert.rejects(canonicalDir(path.join(dir, 'missing.topo')));
  await assert.rejects(canonicalDir(dir));
});

test('a portable download opens its own imported copy and never a manifest in Downloads', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'topotopo-desktop-import-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const downloads = path.join(tmp, 'Downloads');
  const folder = path.join(tmp, 'imports', 'copy');
  const file = path.join(downloads, 'House (1).TOPO');
  const manifest = path.join(folder, 'house.topo');
  await fs.mkdir(downloads);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(downloads, 'unrelated.topo'), '{}');
  await fs.writeFile(file, Buffer.from([0x50, 0x4b, 3, 4]));
  await fs.writeFile(manifest, '{}');
  const imported = [];
  assert.equal(await canonicalDir(file, archive => { imported.push(archive); return manifest; }), await fs.realpath(folder));
  assert.deepEqual(imported, [await fs.realpath(file)]);
  assert.equal(await canonicalDir(manifest, () => assert.fail('manifest should open directly')), await fs.realpath(folder));
  await assert.rejects(canonicalDir(file, async () => { throw new Error('failed import'); }), /failed import/);
  await assert.rejects(canonicalDir(file, () => 'relative.topo'), /Invalid portable/);
});

test('drops accept only existing absolute package and workspace file paths', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topotopo-drop-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pkg = path.join(dir, 'My Package.TOPO');
  const workspace = path.join(dir, 'Scene.topows');
  const text = path.join(dir, 'Notes.txt');
  const folder = path.join(dir, 'Folder.topo');
  await Promise.all([fs.writeFile(pkg, ''), fs.writeFile(workspace, ''), fs.writeFile(text, ''), fs.mkdir(folder)]);
  assert.deepEqual(await droppedFile(pkg), { kind: 'package', file: pkg });
  assert.deepEqual(await droppedFile(workspace), { kind: 'workspace', file: workspace });
  for (const ignored of [text, folder, path.join(dir, 'Missing.topo'), 'relative.topo', 'file:///path/example.topo', null]) {
    assert.equal(await droppedFile(ignored), null);
  }
});

test('workspace pages and file-open routes share the workspace name', () => {
  const url = value => new URL(value, 'http://127.0.0.1:123/');
  assert.equal(workspaceKey(url('/w/studio%20%C4%8D/')), 'workspace:studio č');
  assert.equal(workspaceKey(url('/w/studio%20%c4%8d/a/package/')), 'workspace:studio č');
  assert.equal(workspaceKey(url('/model/w/studio%20%C4%8D/mesh.glb')), 'workspace:studio č');
  assert.equal(workspaceKey(url('/l/studio/')), null);
  assert.equal(workspaceKey(url('/w/bad%/')), null);
});

test('engine logs keep the current run and two previous runs at bounded size', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topotopo-log-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ['oldest', 'older', 'previous', 'current']) {
    const log = new EngineLog(dir);
    log.start();
    log.write(Buffer.alloc(300 * 1024, 97));
    log.write('\n' + name + '\n');
  }
  const files = ['engine.log', 'engine.log.1', 'engine.log.2'];
  assert.deepEqual((await fs.readdir(dir)).sort(), files);
  for (const [index, name] of ['current', 'previous', 'older'].entries()) {
    const contents = await fs.readFile(path.join(dir, files[index]), 'utf8');
    assert.ok(contents.endsWith('\n' + name + '\n'));
    assert.ok(Buffer.byteLength(contents) <= 256 * 1024);
  }
});
