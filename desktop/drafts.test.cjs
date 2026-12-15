'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Drafts } = require('./drafts.cjs');

async function fixture(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-save-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, 'home'), src = path.join(tmp, 'local');
  const archive = path.join(tmp, 'download.topo');
  const graph = dir => path.join(dir, 'graphs', 'main.json');
  const posts = dir => fs.readFile(graph(dir), 'utf8').then(data => JSON.parse(data).vars.posts);
  const set = (dir, count) => fs.writeFile(graph(dir), JSON.stringify({ nodes: {}, vars: { posts: count } }));
  await fs.mkdir(path.join(src, 'graphs'), { recursive: true });
  await set(src, 24);
  const manifest = path.join(src, 'lighthouse.topo');
  await fs.writeFile(manifest, JSON.stringify({ graph: 'main', title: 'Lighthouse' }));
  const { packPortable, unpackPortable } = await import('../src/host/portable.ts');
  const { studioDraft } = await import('../src/host/studio.ts');
  packPortable(src, archive);
  const engine = { async projectCommand(command, from, to) {
    if (command === 'unpack') return unpackPortable(from, to);
    if (command === 'studio-pack') return packPortable(from, to, false, true);
    assert.equal(command, 'studio-draft');
    return studioDraft(from, to);
  } };
  const drafts = new Drafts(home, engine);
  return { tmp, home, src, manifest, archive, posts, set, drafts, engine };
}

test('Bench and downloads always start fresh, including while another draft is open', async t => {
  const { archive, drafts, set, posts } = await fixture(t);
  const before = await fs.readFile(archive);
  const first = await drafts.create(archive, false, true);
  assert.equal(first.file, null);
  assert.equal(await drafts.dirty(first), false);
  await set(first.dir, 32);
  assert.equal(await drafts.dirty(first), true);
  const second = await drafts.create(archive, false, true);
  const third = await drafts.create(archive);
  assert.equal(await posts(second.dir), 24);
  assert.equal(await posts(third.dir), 24);
  assert.equal(await posts(first.dir), 32);
  await drafts.finish(first);
  assert.equal(await posts(second.dir), 24);
  assert.deepEqual(await fs.readFile(archive), before);
});

test('Save As retargets the document, Ctrl+S updates only that copy, downloads stay untitled', async t => {
  const { tmp, archive, drafts, set, posts } = await fixture(t);
  const d = await drafts.create(archive);
  const first = path.join(tmp, 'My lighthouse.topo'), second = path.join(tmp, 'Copy.topo');
  await set(d.dir, 32);
  await drafts.save(d, first);
  assert.equal(d.file, first);
  assert.equal(await drafts.dirty(d), false);
  await set(d.dir, 35);
  await drafts.save(d);
  await set(d.dir, 46);
  await drafts.save(d, second);
  await set(d.dir, 50);
  await drafts.save(d);
  const reopened = await drafts.create(first);
  assert.equal(reopened.file, first);
  assert.equal(await posts(reopened.dir), 35);
  assert.equal(await posts((await drafts.create(second)).dir), 50);
  assert.equal(await posts((await drafts.create(archive)).dir), 24);
  await fs.copyFile(second, archive);
  assert.equal((await drafts.create(archive)).file, null);
  assert.equal((await drafts.create(first, false, true)).file, null);
});

test('saved folders change only on Save, even with graphs stored beside the manifest', async t => {
  const { src, drafts, set, posts, manifest } = await fixture(t);
  const original = await fs.readFile(manifest);
  const other = path.join(src, 'second.json');
  await fs.writeFile(other, '{"nodes":{}}');
  const doc = await drafts.create(src, true);
  await set(doc.dir, 48);
  await fs.writeFile(path.join(doc.dir, 'second.json'), '{"nodes":{},"vars":{"a":1}}');
  assert.equal(await posts(src), 24);
  assert.equal(await fs.readFile(other, 'utf8'), '{"nodes":{}}');
  await drafts.save(doc);
  assert.equal(await posts(src), 48);
  assert.deepEqual(await fs.readFile(manifest), original);
  assert.equal(JSON.parse(await fs.readFile(other, 'utf8')).vars.a, 1);
  await set(doc.dir, 62);
  await drafts.finish(doc);
  assert.equal(await posts(src), 48);
});

test('failed saves, stale sources and collisions never replace work', async t => {
  const { tmp, archive, src, drafts, set, posts, manifest, engine } = await fixture(t);
  const file = path.join(tmp, 'independent.topo');
  const doc = await drafts.create(src, true);
  await set(doc.dir, 30);
  await set(src, 31);
  await assert.rejects(drafts.save(doc), /changed on disk/);
  assert.equal(await posts(src), 31);
  await assert.rejects(drafts.save(doc, manifest), /project folder/);
  await assert.rejects(drafts.save(doc, path.join(doc.dir, 'inside.topo')), /outside/);
  await drafts.save(doc, file);
  await fs.copyFile(archive, file);
  await set(doc.dir, 36);
  await assert.rejects(drafts.save(doc), /changed on disk/);
  engine.projectCommand = async () => { throw new Error('test disk full'); };
  await assert.rejects(drafts.save(doc, file), /disk full/);
  assert.equal(await drafts.dirty(doc), true);
  assert.deepEqual(await fs.readFile(archive), await fs.readFile(file));
});

test('crash recovery offers only changed drafts and never inherits an overwrite destination', async t => {
  const { home, engine, archive, src, posts, set, drafts } = await fixture(t);
  const doc = await drafts.create(src, true);
  await drafts.create(archive);
  await set(doc.dir, 56);
  const restarted = new Drafts(home, engine);
  const found = await restarted.recover({ error: assert.fail });
  assert.equal(found.length, 1);
  assert.equal(found[0].file, null);
  assert.equal(await posts(found[0].dir), 56);
  assert.equal(await posts(src), 24);
  await restarted.finish(found[0]);
  assert.equal((await restarted.recover({ error: assert.fail })).length, 0);
});

test('portable project saves retain dropped inputs and guide geometry before a graph uses them', async t => {
  const { tmp, archive, drafts } = await fixture(t);
  const doc = await drafts.create(archive);
  const file = path.join(tmp, 'Guides.topo');
  await fs.mkdir(path.join(doc.dir, 'inputs'));
  await fs.writeFile(path.join(doc.dir, 'inputs', 'sky.png'), 'image bytes');
  await fs.writeFile(path.join(doc.dir, 'inputs', 'markers.json'), '{"markers":[]}');
  await drafts.save(doc, file);
  const reopened = await drafts.create(file);
  assert.equal(await fs.readFile(path.join(reopened.dir, 'inputs', 'sky.png'), 'utf8'), 'image bytes');
  assert.equal(await fs.readFile(path.join(reopened.dir, 'inputs', 'markers.json'), 'utf8'), '{"markers":[]}');
  const saved = await fs.readFile(file);
  await fs.writeFile(path.join(doc.dir, 'inputs', 'extra.unsupported'), 'unsupported');
  await assert.rejects(drafts.save(doc), /Cannot store/);
  assert.deepEqual(await fs.readFile(file), saved);
  assert.equal(await drafts.dirty(doc), true);
});

test('Save As makes linked files independent and leaves the working folders untouched', async t => {
  const { tmp, src, manifest, drafts, set, posts } = await fixture(t);
  const file = path.join(tmp, 'saved.topo');
  const tiles = path.join(tmp, 'tiles');
  await fs.mkdir(path.join(tiles, 'assets'), { recursive: true });
  await fs.writeFile(path.join(tiles, 'tiles.topo'), '{}');
  const asset = path.join(tiles, 'assets', 'tile.json');
  await fs.writeFile(asset, '{"nodes":{}}');
  await fs.writeFile(manifest, JSON.stringify({ files: { tiles: '../tiles' } }));
  const doc = await drafts.create(src, true);
  await set(doc.dir, 46);
  await drafts.save(doc, file);
  await fs.writeFile(asset, '{"nodes":{},"vars":{"other":3}}');
  const reopened = await drafts.create(file);
  assert.equal(await fs.readFile(path.join(reopened.dir, 'linked', 'tiles', 'assets', 'tile.json'), 'utf8'), '{"nodes":{}}');
  assert.equal(await posts(src), 24);
  assert.equal(await posts(reopened.dir), 46);
});

test('only persistent projects get recent entries and automatic library previews', async t => {
  const { archive, drafts, home, src } = await fixture(t);
  const old = process.env.TOPOTOPO_HOME;
  process.env.TOPOTOPO_HOME = home;
  t.after(() => {
    if (old === undefined) delete process.env.TOPOTOPO_HOME;
    else process.env.TOPOTOPO_HOME = old;
  });
  const { startWeb } = await import('../src/web/server.ts');
  const web = await startWeb({ port: 0, session: true,
    config: { file: path.join(home, 'config.json'), libraries: [], workspaces: [], web: { port: 0, cors: [] } } });
  try {
    web.queue.pause();
    const open = async dir => {
      const response = await fetch(new URL('/api/open', web.url), { method: 'POST',
        headers: { 'x-topotopo-open': '1' }, body: JSON.stringify({ dir, kind: 'package', edit: true }) });
      assert.equal(response.status, 200, await response.text());
    };
    const draft = await drafts.create(archive);
    await open(draft.dir);
    assert.equal(web.queue.size, 0);
    await open(src);
    assert.equal(web.queue.size, 1);
    const recent = JSON.parse(await fs.readFile(path.join(home, 'recent.json'), 'utf8'));
    assert.equal(recent.length, 1);
    assert.equal(recent[0].dir, await fs.realpath(src));
  } finally { web.close(); }
});
