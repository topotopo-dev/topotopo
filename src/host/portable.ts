// A download is a frozen copy of an editable package. Only known data enters the archive. Extraction creates a new
// directory and never follows an archive-provided path out of it. As with ordinary packages, open only trusted graphs.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ID_RE } from '../graph/scope.ts';
import { resolveParamName } from '../graph/params.ts';
import { getNodeDef } from '../graph/registry.ts';
import { isGraph } from '../graph/types.ts';
import { texturePaths } from '../core/materials.ts';
import { readMTL } from '../io/import.ts';
import type { GraphSpec } from '../graph/types.ts';
import '../nodes/index.ts';
import { copiesFor, filesAt, manifestFile, parseManifest, readManifest, readUses, VERSION_RE } from '../package.ts';
import { readLockAt, usesClosure } from '../packages/registry.ts';
import type { Lock } from '../packages/registry.ts';
import { graphFiles, NAME_RE } from '../session.ts';
import { forgetScans } from '../scan.ts';
import { bakeKey, readBakeState } from '../web/library.ts';
import { Contents, decode, MAX_BYTES } from './portable-zip.ts';

const json = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2) + '\n');
const media = /\.(?:obj|mtl|stl|ply|glb|gltf|bin|geo|bgeo|blend|csv|json|png|jpe?g|webp|ttf|otf|r16|usda?|usdz|fbx|exr|hdr|svg)$/i;
const isData = (rel: string) => media.test(rel) && !/(^|\/)(credentials|secrets?|token|auth|config|settings|package(-lock)?|tsconfig|id_rsa)(\.|$)/i.test(rel);

/** Reject host paths in structured source data. This does not inspect arbitrary prose, embedded scripts or textures. */
function source(data: Uint8Array, name: string) {
  return JSON.parse(Buffer.from(data).toString('utf8').replace(/^\uFEFF/, ''), (_k, value) => {
    if (typeof value === 'string' && /^(?:[a-z]:[\\/]|\\\\|file:\/|\/(?:Users|home|tmp|root|mnt|var|etc|Volumes)\/)/i.test(value))
      throw new Error(name + ' contains a machine path. Use package-relative paths.');
    return value;
  });
}

/** Literal file parameters and simple variable bindings can be collected without running a graph. */
function references(g: GraphSpec, input: (file: string, optional: boolean) => void, uses: Set<string>, depth = 0) {
  if (depth > 64) throw new Error('too many nested graphs');
  for (const n of Object.values(g.nodes)) {
    if (!n || typeof n.type !== 'string') continue;
    if (n.type.includes('/')) uses.add(n.type.split('/').slice(0, 2).join('/'));
    const def = getNodeDef(n.type);
    for (const [k, v] of Object.entries(n.params ?? {})) {
      if (isGraph(v)) { references(v, input, uses, depth + 1); continue; }
      const key = def && resolveParamName(def, k);
      if (!key || def!.params[key].type !== 'path' || !v) continue;
      const p = typeof v === 'string' && v.startsWith('=') ? g.vars?.[v.slice(1).trim()] : v;
      if (typeof p === 'string' && /^(image|embedded):/.test(p)) continue;
      const rel = typeof p === 'string' ? p.replace(/\\/g, '/').replace(/^\.\//, '') : '';
      if (!/^inputs(\/|$)/.test(rel) || rel.split('/').some(s => s.startsWith('.') || s.includes(':')))
        throw new Error('Portable packages need literal paths under inputs/ or a variable bound to one. Check ' + n.type + '.' + k);
      input(rel.replace(/\/$/, ''), n.params?.missing === 'empty');
    }
  }
}

function readFile(file: string, out?: Contents, key?: string): Buffer {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('expected a regular file of at most 256 MiB: ' + file);
  if (out && key) out.check(key, stat.size);
  return fs.readFileSync(file);
}

/** Follow glTF buffers and images and OBJ material libraries, including their texture files. */
function mediaReferences(rel: string, data: Uint8Array): string[] {
  const refs: string[] = [];
  const add = (file: string, ext: RegExp) => {
    const ref = file.replace(/\\/g, '/');
    const name = path.posix.join(path.posix.dirname(rel), ref);
    if (/^\/|:/.test(ref) || !name.startsWith('inputs/') || name.split('/').some(p => p.startsWith('.')) || !ext.test(name))
      throw new Error('expected a local media reference under inputs/ in ' + rel);
    refs.push(name);
  };
  if (/\.obj$/i.test(rel)) {
    for (const line of Buffer.from(data).toString('utf8').split('\n')) {
      const m = /^mtllib\s+(.+)$/i.exec(line.trim());
      if (m) add(m[1], /\.mtl$/i);
    }
  } else if (/\.mtl$/i.test(rel)) {
    for (const tex of texturePaths(readMTL(Buffer.from(data).toString('utf8')))) add(tex, /\.(png|jpe?g|webp)$/i);
  } else if (/\.gltf$/i.test(rel)) {
    const scene = source(data, rel);
    for (const { uri } of [...scene.buffers ?? [], ...scene.images ?? []]) {
      if (uri && !uri.startsWith('data:')) add(decodeURIComponent(uri), /\.(bin|png|jpe?g|webp)$/i);
    }
  }
  return refs;
}

/** For inputs, bakes and the immutable copies, never accept a link in any path component. */
function addData(out: Contents, root: string, rel: string, prefix: string, opts: { copy?: boolean; optional?: boolean; requiredMedia?: boolean } = {}) {
  const name = prefix + rel;
  if (out.has(name)) return;
  let file = root;
  for (const part of rel.split('/')) {
    if (!part || part === '.' || part === '..') throw new Error('invalid relative path');
    file = path.join(file, part);
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('cannot pack a link: ' + name);
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat && opts.optional) return;
  if (stat?.isDirectory()) {
    if (rel.split('/').length > 32) throw new Error('portable folder nesting exceeds 32');
    for (const item of fs.readdirSync(file).sort()) {
      if (!item.startsWith('.')) addData(out, root, rel + '/' + item, prefix, opts);
    }
    return;
  }
  if (!opts.copy && !isData(rel)) {
    if (opts.requiredMedia) throw new Error('Cannot store ' + rel + ' in a portable project. Keep the file separately.');
    return;
  }
  const data = readFile(file, out, name);
  out.set(name, data);
  if (rel.startsWith('inputs/')) for (const ref of mediaReferences(rel, data)) addData(out, root, ref, prefix);
}

/** Include the lock's transitive closure only. A workspace can own thousands of unrelated copies. */
function addCopies(out: Contents, prefix: string, dir: string, uses: Record<string, string>) {
  if (!Object.keys(uses).length) return;
  const store = copiesFor(dir);
  if (fs.lstatSync(store.packages).isSymbolicLink()) throw new Error('cannot pack linked package copies');
  const lock = readLockAt(store.packages), subset: Lock = { packages: {} };
  for (const [pkg, v] of usesClosure(uses, lock)) {
    (subset.packages[pkg] ??= {})[v] = lock.packages[pkg][v];
    addData(out, store.packages, pkg + '/' + v, prefix + 'packages/', { copy: true });
  }
  out.set(prefix + 'packages/lock.json', json(subset));
}

function collect(out: Contents, root: string, prefix: string, parents: string[], bakes: boolean, localSave: boolean) {
  const dir = fs.realpathSync(root);
  if (parents.includes(dir) || parents.length > 8) throw new Error('cyclic or deeply nested file dependencies');
  const m = readManifest(dir);
  const used = new Set<string>();
  const addGraph = (file: string, name: string) => {
    const data = readFile(file, out, prefix + name);
    const graph = source(data, name);
    if (!isGraph(graph)) throw new Error('invalid graph: ' + name);
    references(graph, (rel, optional) => addData(out, dir, rel, prefix, { optional }), used);
    out.set(prefix + name, data);
  };
  for (const sub of ['graphs', 'assets', 'inputs', '.web', 'packages']) {
    if (fs.lstatSync(path.join(dir, sub), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('cannot pack a link: ' + sub);
  }
  for (const [name, file] of graphFiles(dir)) addGraph(file, 'graphs/' + name + '.json');
  // A local document also owns dropped media and guide geometry that no graph
  // references yet. Shareable downloads retain their narrower input selection.
  if (localSave) addData(out, dir, 'inputs', prefix, { optional: true, requiredMedia: true });
  const assets = path.join(dir, 'assets');
  if (fs.existsSync(assets)) for (const item of fs.readdirSync(assets).sort()) {
    if (item.endsWith('.json') && !item.startsWith('.')) addGraph(path.join(assets, item), 'assets/' + item);
  }
  const store = copiesFor(dir);
  if (store.workspace) m.uses = Object.fromEntries(Object.entries(readUses(store)).filter(([k]) => used.has(k)));
  addCopies(out, prefix, dir, m.uses);
  for (const [alias, folder] of Object.entries(filesAt(dir, m))) {
    const rel = 'linked/' + alias;
    collect(out, folder, prefix + rel + '/', [...parents, dir], false, localSave);
    m.files![alias] = rel;
  }
  // No local board links, tickets, arbitrary extra manifest keys or cache diagnostic text.
  out.set(prefix + path.basename(manifestFile(dir)), json({ ...m, links: [] }));
  if (prefix) return;
  const current = readBakeState(dir);
  if (current?.ok && current.key === bakeKey(dir, readManifest(dir))) {
    addData(out, dir, '.web/thumb.png', '', { optional: true });
    if (bakes && current.glb) addData(out, dir, '.web/preview.glb', '', { optional: true });
  }
  if (bakes) addData(out, dir, 'exports', '', { optional: true });
}

/** Check both incoming archives and our own output. No extraction until all paths and references have passed. */
function check(out: Contents) {
  const manifests = new Map<string, string>();
  const linked = new Set(['']);
  const deps = new Set<string>();
  for (const [name, data] of out) {
    if (name === '.web/thumb.png' || name === '.web/preview.glb' || (name.startsWith('exports/') && isData(name))) continue;
    const parts = name.split('/');
    let base = '';
    while (parts[0] === 'linked' && ID_RE.test(parts[1] ?? '')) base += parts.splice(0, 2).join('/') + '/';
    const copy = parts[0] === 'packages' && parts.length >= 5;
    if (copy && ID_RE.test(parts[1]) && ID_RE.test(parts[2]) && VERSION_RE.test(parts[3])) {
      base += parts.splice(0, 4).join('/') + '/';
    }
    const rel = parts.join('/');
    if (rel.startsWith('inputs/') && isData(rel)) {
      for (const ref of mediaReferences(rel, data)) if (!out.has(base + ref)) throw new Error(name + ' needs ' + ref);
      continue;
    }
    if (rel === 'packages/lock.json' || (copy && rel === 'version.json')) { source(data, name); continue; }
    if (parts.length === 2 && ['graphs', 'assets'].includes(parts[0]) && parts[1].endsWith('.json') && NAME_RE.test(parts[1].slice(0, -5))) {
      const graph = source(data, name);
      if (!isGraph(graph)) throw new Error('invalid portable graph: ' + name);
      references(graph, (p, optional) => {
        if (!optional && !out.has(base + p) && ![...out.keys()].some(k => k.startsWith(base + p + '/')))
          throw new Error(name + ' needs ' + p);
      }, new Set());
      continue;
    }
    if (parts.length !== 1 || !rel.endsWith('.topo') || !ID_RE.test(rel.slice(0, -5))) throw new Error('unexpected portable file: ' + name);
    if (manifests.has(base)) throw new Error('a portable package holds one manifest');
    manifests.set(base, name);
    const m = parseManifest(source(data, name), rel.slice(0, -5));
    if (!base && !out.has('graphs/' + m.graph + '.json')) throw new Error('missing primary graph ' + m.graph);
    for (const [alias, folder] of Object.entries(m.files ?? {})) {
      if (copy || folder !== 'linked/' + alias) throw new Error('portable file links must point at bundled packages');
      linked.add(base + folder + '/');
    }
    for (const [pkg, v] of Object.entries(m.uses)) {
      const prefix = copy ? base.slice(0, base.lastIndexOf('packages/')) : base;
      deps.add(prefix + 'packages/' + pkg + '/' + v + '/');
      if (!out.has(base + 'packages/lock.json')) throw new Error('missing portable dependency lock');
    }
  }
  for (const base of linked) if (!manifests.has(base)) throw new Error('missing portable package manifest: ' + base);
  for (const base of deps) if (!manifests.has(base) || !out.has(base + 'version.json')) throw new Error('missing portable copy: ' + base);
  for (const base of manifests.keys()) if (!linked.has(base) && !deps.has(base)) throw new Error('unexpected portable copy: ' + base);
  return manifests.get('')!;
}

/** Build the same offline snapshot for both the CLI and the local editor. */
export function portableBytes(dir: string, bakes = false, localSave = false): Uint8Array {
  const out = new Contents();
  collect(out, dir, '', [], bakes, localSave);
  check(out);
  return out.encode();
}

/** Existing files are never replaced. */
export function packPortable(dir: string, file: string, bakes = false, localSave = false): number {
  if (!file.endsWith('.topo')) throw new Error('choose an output file ending in .topo');
  const bytes = portableBytes(dir, bakes, localSave);
  fs.writeFileSync(file, bytes, { flag: 'wx' });
  return bytes.length;
}

function install(bytes: Buffer, dest: string): string {
  const out = decode(bytes);
  const manifest = check(out);
  fs.mkdirSync(dest, { mode: 0o700 });
  try {
    for (const [name, data] of out) {
      const file = path.join(dest, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data, { flag: 'wx' });
    }
    if (out.has('.web/thumb.png')) {
      // File times and the package layout may differ from the original, so compute the local key once.
      const key = bakeKey(dest, readManifest(dest));
      fs.writeFileSync(path.join(dest, '.web', 'bake.json'), json({
        key, at: Date.now(), ok: true, portable: true, glb: out.has('.web/preview.glb'),
      }), { flag: 'wx' });
    }
    forgetScans();
    return path.join(dest, manifest);
  } catch (e) {
    fs.rmSync(dest, { recursive: true, force: true });
    throw e;
  }
}

/** Extract for editing without opening or cooking any graph. */
export function unpackPortable(file: string, dest: string): string {
  return install(readFile(file), path.resolve(dest));
}

/** A verified download can be opened directly from its bytes, without creating an intermediate archive. */
export function unpackPortableBytes(bytes: Buffer, dest: string): string {
  return install(bytes, path.resolve(dest));
}

/** The same download opens the same editable copy even if it was moved. A revised download gets a new directory. */
export function openPortable(file: string, home: string): string {
  const bytes = readFile(file);
  const id = createHash('sha256').update(bytes).digest('hex');
  const root = path.join(home, 'imports');
  fs.mkdirSync(root, { recursive: true });
  const dir = path.join(root, id);
  if (!fs.existsSync(dir)) return install(bytes, dir);
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('expected a local import folder');
  return manifestFile(dir);
}
