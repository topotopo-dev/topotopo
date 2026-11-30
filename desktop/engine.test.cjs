'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { Engine, editRoute, fileArgument, localUrl, canonicalDir } = require('./engine.cjs');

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
