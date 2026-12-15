// Frozen .topo downloads. No network, editor server, user config, or heavy cooks.
import './cache-guard.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { zipSync } from 'fflate';
import { packPortable, unpackPortable, openPortable } from '../src/host/portable.ts';
import { Contents, decode, MAX_BYTES } from '../src/host/portable-zip.ts';
import { resolveTarget } from '../src/host/open.ts';
import { manifestFile, readManifest } from '../src/package.ts';
import { scanTree } from '../src/scan.ts';
import { bakeCurrent, bakeKey } from '../src/web/library.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-portable-'));
const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const bytes = (v: unknown) => Buffer.from(JSON.stringify(v));
const graph = { nodes: { mesh: { type: 'file', params: { path: '=source' } } }, vars: { source: 'inputs/models/roof.obj' }, output: 'mesh' };
const paths = (file: string) => [...decode(fs.readFileSync(file)).keys()];
const src = path.join(tmp, 'house'), dir = path.join(tmp, 'downloads'), copy = path.join(dir, 'unpacked');
const small = path.join(dir, 'House (1).topo'), big = path.join(dir, 'full.topo');
try {
  fs.mkdirSync(dir);
  write(path.join(tmp, 'tiles', 'tiles.topo'), { title: 'Tiles' });
  write(path.join(tmp, 'tiles', 'assets', 'tile.json'), { nodes: {} });
  write(path.join(src, 'house.topo'), { graph: 'main', files: { tiles: '../tiles' }, links: [{ url: 'https://example.test/ticket' }], private: tmp });
  write(path.join(src, 'main.json'), graph);
  write(path.join(src, 'inputs', 'models', 'roof.obj'), 'v 0 0 0\n');
  write(path.join(src, 'inputs', 'unused.png'), 'unused');
  write(path.join(src, 'inputs', 'secret.json'), 'private');
  write(path.join(src, '.env'), 'private');
  write(path.join(src, '.web', 'thumb.png'), 'thumbnail');
  write(path.join(src, '.web', 'preview.glb'), 'preview');
  write(path.join(src, '.web', 'bake.json'), { key: bakeKey(src, readManifest(src)), ok: true, glb: true });
  write(path.join(src, 'exports', 'house.glb'), 'baked');
  write(path.join(src, 'exports', 'secret.json'), 'private');
  packPortable(src, small);
  packPortable(src, big, true);
  assert.deepEqual(paths(small), ['.web/thumb.png', 'graphs/main.json', 'house.topo', 'inputs/models/roof.obj', 'linked/tiles/assets/tile.json', 'linked/tiles/tiles.topo']);
  assert.deepEqual(paths(big), [...paths(small), '.web/preview.glb', 'exports/house.glb'].sort());
  const again = path.join(src, 'second.topo');
  packPortable(src, again);
  assert.ok(fs.readFileSync(again).equals(fs.readFileSync(small)));
  assert.equal(manifestFile(src), path.join(src, 'house.topo'));
  assert.throws(() => packPortable(src, again), /EEXIST/);
  assert.equal(resolveTarget(dir).kind, 'folder');
  assert.equal(unpackPortable(small, copy), path.join(copy, 'house.topo'));
  assert.deepEqual(scanTree('lib', dir).packages.map(p => p.id), ['house']);
  assert.equal(readManifest(copy).files!.tiles, 'linked/tiles');
  assert.equal(readManifest(copy).links.length, 0);
  assert.ok(!fs.readFileSync(manifestFile(copy), 'utf8').includes('private'));
  assert.ok(bakeCurrent(copy, readManifest(copy)));
  assert.throws(() => unpackPortable(big, copy), /EEXIST/);
  write(path.join(copy, 'graphs', 'main.json'), { nodes: {} });
  assert.ok(!bakeCurrent(copy, readManifest(copy)));
  const home = path.join(tmp, 'home');
  const first = openPortable(small, home);
  write(first, { title: 'Local edit' });
  // The desktop app asks the bundled CLI for this exact manifest, even when Downloads has several .topo files.
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const printed = execFileSync(process.execPath, [cli, 'unpack', small, '--reuse'], {
    env: { ...process.env, TOPOTOPO_HOME: home }, encoding: 'utf8', windowsHide: true,
  });
  assert.equal(fs.realpathSync(printed.trimEnd()), fs.realpathSync(first));
  assert.equal(openPortable(again, home), first);
  assert.equal(readManifest(path.dirname(first)).title, 'Local edit');
  assert.notEqual(openPortable(big, home), first);
  assert.equal(resolveTarget(first).kind, 'package');
  write(path.join(src, 'inputs', 'models', 'roof.obj'), 'mtllib tiles.mtl\nv 0 0 0\n');
  write(path.join(src, 'inputs', 'models', 'tiles.mtl'), 'newmtl brick\nmap_Kd ../brick.png\n');
  write(path.join(src, 'inputs', 'brick.png'), 'texture');
  const textured = path.join(dir, 'textured.topo');
  packPortable(src, textured);
  assert.ok(paths(textured).includes('inputs/brick.png'));
  const scene = path.join(dir, 'scene.topo');
  write(path.join(src, 'inputs', 'scene.gltf'), { buffers: [{ uri: 'mesh%20data.bin' }] });
  write(path.join(src, 'inputs', 'mesh data.bin'), 'buffer');
  write(path.join(src, 'main.json'), { ...graph, vars: { source: 'inputs/scene.gltf' } });
  packPortable(src, scene);
  assert.ok(paths(scene).includes('inputs/mesh data.bin'));
  write(path.join(src, 'inputs', 'scene.gltf'), { buffers: [{ uri: '../shared.bin' }] });
  assert.throws(() => packPortable(src, scene), /local media/);
  write(path.join(src, 'main.json'), { ...graph, title: 'Revised' });
  const stale = path.join(dir, 'revised.topo');
  packPortable(src, stale, true);
  assert.ok(paths(stale).every(k => !k.startsWith('.web/')));
  write(path.join(src, 'main.json'), { ...graph, vars: { source: '../shared/file.png' } });
  assert.throws(() => packPortable(src, small), /under inputs/);

  // The guided example carries its own published packages. No workspace or registry is required to extract them.
  const town = path.join(dir, 'town.topo');
  packPortable(fileURLToPath(new URL('../examples/guided_town/', import.meta.url)), town);
  const target = path.join(tmp, 'town');
  unpackPortable(town, target);
  for (const [pkg, version] of Object.entries(readManifest(target).uses)) {
    assert.ok(fs.existsSync(path.join(target, 'packages', pkg, version, 'version.json')));
  }

  const reject = (data: Uint8Array) => {
    const file = path.join(dir, 'bad.topo'), dest = path.join(dir, 'new');
    fs.writeFileSync(file, data);
    assert.throws(() => unpackPortable(file, dest));
    assert.ok(!fs.existsSync(dest));
  };
  const basics = { 'safe.topo': bytes({}), 'graphs/main.json': bytes({ nodes: {} }) };
  for (const name of ['../item', '/tmp/item', 'inputs\\a.png', 'inputs/dir/../../a.png', 'inputs/CON.png',
    'inputs/x:stream.png', 'graphs/Main.json', 'other.topo', 'inputs/file.exe', '.mcp.json', 'graphs/bad. /a.json']) {
    reject(zipSync({ ...basics, [name]: bytes({}) }));
  }
  reject(zipSync({ ...basics, 'safe.topo': bytes({ files: { bad: '../elsewhere' } }) }));
  reject(zipSync({ ...basics, 'graphs/main.json': bytes(graph) }));
  reject(zipSync({ ...basics, 'graphs/main.json': bytes({ nodes: {}, vars: { path: 'C:/home/other.obj' } }) }));
  const broken = zipSync(basics, { level: 0 });
  broken[30 + 'safe.topo'.length] ^= 1;
  reject(broken);
  reject(broken.subarray(0, 20));
  assert.throws(() => new Contents().check('safe.topo', MAX_BYTES + 1), /256 MiB/);
  console.log('Portable .topo round trip, offline copies, previews, open, scanning, privacy and rejected files passed.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
