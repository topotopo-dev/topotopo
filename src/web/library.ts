// Libraries and workspaces of packages, as the web app shows them: scanning one for its packages (the one scan,
// src/scan.ts: .topo files only; it never creates folders and never cooks), creating a package in one, a package's
// files, and baking its previews (.web/: thumb.png, preview.glb, bake.json, all derived). Packages themselves are
// src/package.ts.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ID_RE } from '../graph/scope.ts';
import { graphFiles, readGraphFile } from '../session.ts';
import { loadConfig } from '../config.ts';
import type { WebConfig, LibraryRef } from '../config.ts';
import type { PackageLink, PackageManifest } from '../package.ts';
import { filesAt, manifestAt, parseManifest, packageRepoFiles, readManifest, slugify, within, writeAtomic, writeManifest } from '../package.ts';
import { folderKey, forgetScans, scanLibraryFolder, unscanned } from '../scan.ts';
import type { Package, Scan } from '../scan.ts';
import { engineFile, readWorkspace, scanWorkspace } from '../workspace.ts';
import { godotIgnore, isEngineFile } from '../engines.ts';
import { realFolder } from './folder-path.ts';

export type { Package };

/**
 * Bumped when the baked files change shape (render options, GLB options), so every package bakes again. A new TopoTopo
 * version alone does not: a file's picture and preview stay with it (.web/ beside its .topo) until the file changes.
 */
export const BAKE_VERSION = 1;
/** a library name or package id: lower-case letters, digits, "-" and "_", starting with a letter or digit (the package name rule) */
export { ID_RE };

/** Folder names a scan never enters (src/scan.ts), which no package path may hold. */
const SKIPPED = new Set(['node_modules', 'topotopo-packages', 'binaries', 'intermediate', 'saved', 'deriveddatacache', '__externalactors__', '__externalobjects__']);
const jsonFiles = (dir: string) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return []; } };

export interface BakeState {
  key: string;
  /** ms since the epoch */
  at: number;
  ok: boolean;
  error?: string;
  ms?: number;
  /** preview.glb was written (false: too large, or the bake failed before it) */
  glb?: boolean;
  /** Imported thumbnail or preview from a portable file, with no local cook statistics. */
  portable?: boolean;
  points?: number;
  prims?: number;
  warnings?: string[];
}

/** A library's or workspace's packages (src/scan.ts); `workspace`: it is a registered workspace. */
export type LibraryScan = Scan & { workspace?: boolean };

/** A registered library or workspace: its name and folder (a workspace's packages are scanned as its file says). */
export type PlaceRef = LibraryRef & { workspace?: boolean };

// ------------------------------------------------------------------------------------------------------------ scan

/**
 * A library or workspace's packages, sorted by path (src/scan.ts). A library registered at a package's own folder
 * holds that package alone. A workspace's packages carry the name in its file, whatever name it was registered under.
 */
export function scanLibrary(lib: PlaceRef): LibraryScan {
  if (!lib.workspace) return scanLibraryFolder(lib.name, lib.path);
  try { return { ...scanWorkspace(path.resolve(lib.path)), workspace: true }; }
  catch (e: any) { return { name: lib.name, root: path.resolve(lib.path), packages: [], problems: [e.message], workspaces: [], workspace: true }; }
}

/**
 * The registered libraries and workspaces, scanned: the libraries first, then the workspaces; a library inside a
 * registered workspace is left out (its packages are the workspace's).
 */
export function scanAll(cfg: WebConfig = loadConfig()): LibraryScan[] {
  const workspaceDirs = cfg.workspaces.map((w) => realFolder(w.path));
  const libs = cfg.libraries.filter((l) => {
    const dir = realFolder(l.path);
    return !workspaceDirs.some((w) => within(dir, w));
  });
  return [...libs.map((l) => scanLibrary(l)), ...cfg.workspaces.map((w) => scanLibrary({ ...w, workspace: true }))];
}

// ---------------------------------------------------------------------------------------------------------- create

export interface CreateOptions { title?: string; description?: string; tags?: string[]; links?: PackageLink[]; graph?: object }

/**
 * A new package at `<root>/<rel>` ("props/lantern") of a library or a workspace: <id>.topo, the package folders,
 * attachments/, a .gitignore for the derived files and a .gitattributes that keeps its versions and copies byte for
 * byte (inside a Godot project, a .gdignore in inputs/). `graph` (a graph spec) becomes graphs/main.json. Fails when
 * the folder holds a package already, lies inside one, the path holds a folder the scan never enters, or the id is
 * taken in the library or workspace.
 */
export function createPackage(lib: PlaceRef, rel: string, o: CreateOptions = {}): Package {
  const parts = rel.replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p === '.' || p === '..' || p.startsWith('.') || SKIPPED.has(p.toLowerCase()) || /[<>:"|?*\u0000-\u001f]/.test(p)))
    throw new Error(`bad package path "${rel}": give folders below the ${lib.workspace ? 'workspace' : 'library'}, e.g. "props/lantern" (no dot folders, node_modules, topotopo-packages or engine build folders)`);
  const root = path.resolve(lib.path);
  const dir = path.join(root, ...parts);
  if (manifestAt(dir)) throw new Error(`${dir} is a package already`);
  const id = slugify(parts[parts.length - 1]);
  if (!ID_RE.test(id)) throw new Error(`"${parts[parts.length - 1]}" gives no usable id: use letters or digits`);
  const scan = scanLibrary(lib);
  const taken = scan.packages.find((p) => p.id === id);
  if (taken) throw new Error(`id "${id}" is used by ${taken.rel} in ${lib.workspace ? 'the workspace' : 'library'} "${lib.name}": pick another folder name`);
  if (scan.packages.some((p) => dir.startsWith(p.dir + path.sep))) throw new Error(`${rel} is inside another package`);
  // a folder the scan never reaches holds no package it finds (src/scan.ts says why)
  let engine: string | null = null;
  if (lib.workspace) { try { engine = engineFile(root, readWorkspace(root)); } catch { /* its file cannot be read: the scan finds nothing either */ } }
  const unreached = unscanned(root, dir, { engine });
  if (unreached) throw new Error(`bad package path "${rel}": ${unreached}: ${lib.workspace ? 'the workspace' : 'the library'} would not find a package there; pick another folder`);
  for (const d of ['graphs', 'assets', 'inputs', 'exports', 'attachments']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  packageRepoFiles(dir);
  const manifest = parseManifest({
    title: o.title ?? parts[parts.length - 1], description: o.description ?? '', tags: o.tags ?? [], links: o.links ?? [],
    graph: 'main', created: new Date().toISOString().slice(0, 10),
  }, id);
  writeManifest(dir, manifest, id);
  godotIgnore(dir);
  if (o.graph) fs.writeFileSync(path.join(dir, 'graphs', 'main.json'), JSON.stringify(o.graph, null, 2));
  forgetScans();
  const made = scanLibrary(lib).packages.find((p) => folderKey(p.dir) === folderKey(dir));
  if (!made) throw new Error(`made the package ${dir}, and the scan of ${lib.workspace ? 'the workspace' : 'library'} "${lib.name}" does not find it: ${scanLibrary(lib).problems.find((p) => p.includes(parts.join('/'))) ?? 'see topotopo library list'}`);
  return made;
}

/**
 * The place a registered library's or workspace's name stands for, as the web app serves it: a library, a workspace by
 * the name in its file, or for a library inside a registered workspace that workspace (its packages are the
 * workspace's, at /p/<workspace>/<id>), with the library's folder below it (`prefix`, posix; '' for a place that is
 * itself). null for a name none has.
 */
export function placeNamed(cfg: WebConfig, name: string): { place: PlaceRef; prefix: string } | null {
  const lib = cfg.libraries.find((l) => l.name === name);
  if (lib) {
    const dir = realFolder(lib.path);
    for (const w of cfg.workspaces) {
      const workspaceDir = realFolder(w.path);
      if (within(dir, workspaceDir)) {
        const prefix = path.relative(workspaceDir, dir).split(path.sep).join('/');
        return { place: workspaceRef(w), prefix };
      }
    }
    return { place: lib, prefix: '' };
  }
  const ws = cfg.workspaces.map(workspaceRef).find((w) => w.name === name);
  return ws ? { place: ws, prefix: '' } : null;
}

/** A registered workspace's name as a place of the web app (and createPackage), or null when its file cannot be read. */
export function workspaceRef(w: LibraryRef): PlaceRef {
  let name = w.name;
  try { name = readWorkspace(w.path).name; } catch { /* its registered name */ }
  return { name, path: w.path, workspace: true };
}

// ------------------------------------------------------------------------------------------------------ package files

export interface PackageFile { path: string; size: number; mtime: number; image: boolean }
const IMAGE_RE = /\.(png|jpe?g|webp|gif|avif)$/i;

/**
 * Files under a package subfolder (attachments/, exports/, inputs/), recursively: posix paths; dot-files and the files
 * an engine writes beside ours (*.import, *.uid, *.uasset …) skipped.
 */
export function listFiles(dir: string): PackageFile[] {
  const out: PackageFile[] = [];
  const walk = (d: string, rel: string, depth: number) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      let st: fs.Stats;
      try { st = fs.statSync(abs); } catch { continue; }
      if (st.isDirectory()) { if (depth < 16) walk(abs, r, depth + 1); }
      else if (st.isFile() && !isEngineFile(e.name)) out.push({ path: r, size: st.size, mtime: Math.round(st.mtimeMs), image: IMAGE_RE.test(e.name) });
    }
  };
  walk(dir, '', 0);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A package's graph names: graphs/ and the graph files beside its manifest (graphFiles). */
export const graphNames = (dir: string) => [...graphFiles(dir).keys()];

/** A package's graph file, parsed (null when missing or unreadable). */
export function readGraph(dir: string, name: string): any {
  const read = readGraphFile(path.join(dir, 'graphs', name + '.json'));
  return 'graph' in read ? read.graph : null;
}

// ------------------------------------------------------------------------------------------------------------ bake

export const webDir = (dir: string) => path.join(dir, '.web');

/**
 * What a bake depends on: the bake version, the manifest's graph and bake choice, every graph and asset file's content,
 * each input file's path, size and time, the package lock (the versions it uses), and the same of each .topo file it
 * uses by path ("files"), and theirs. Not TopoTopo's version: a new TopoTopo keeps the pictures a file has.
 */
export function bakeKey(dir: string, m: PackageManifest): string {
  const h = createHash('sha256');
  h.update(`${BAKE_VERSION}|${m.graph}|${JSON.stringify(m.bake)}\n`);
  hashContent(h, dir);
  // the files it uses by path, live: a saved houses file makes the map's picture again
  const seen = new Set([folderKey(dir)]);
  const used = (at: string, man: PackageManifest, depth: number) => {
    if (depth > 24) return;
    for (const [alias, abs] of Object.entries(filesAt(at, man))) {
      const k = folderKey(abs);
      if (seen.has(k)) continue;
      seen.add(k);
      h.update(`file ${alias}\n`);
      hashContent(h, abs);
      let other: PackageManifest | null = null;
      try { other = manifestAt(abs) ? readManifest(abs) : null; } catch { /* the cook says what is wrong with it */ }
      if (other) used(abs, other, depth + 1);
    }
  };
  used(dir, m, 0);
  return h.digest('hex').slice(0, 32);
}

/** A package folder's graphs, assets, inputs (path, size, time) and lock, into a bake key. */
function hashContent(h: ReturnType<typeof createHash>, dir: string) {
  for (const c of contentChunks(dir)) h.update(c);
}

/** What hashContent hashes, in order. */
function contentChunks(dir: string): (string | Buffer)[] {
  const out: (string | Buffer)[] = [];
  // the graphs (graphs/ and those beside the manifest) and the assets
  const files = [...graphFiles(dir).values(), ...jsonFiles(path.join(dir, 'assets')).map((f) => path.join(dir, 'assets', f))];
  for (const f of files) {
    out.push(`${path.relative(dir, f).split(path.sep).join('/')}\n`);
    try { out.push(fs.readFileSync(f)); } catch { /* removed meanwhile */ }
  }
  for (const f of listFiles(path.join(dir, 'inputs'))) out.push(`inputs/${f.path}|${f.size}|${f.mtime}\n`);
  const lock = path.join(dir, 'packages', 'lock.json');
  if (fs.existsSync(lock)) { out.push('packages/lock.json\n'); try { out.push(fs.readFileSync(lock)); } catch { /* removed meanwhile */ } }
  return out;
}

/**
 * The TopoTopo versions whose bake keys held their own version (until 0.6.2): a picture one of them made of a package
 * as it is now is kept, not made again (bakeCurrent).
 */
const VERSION_KEYED = ['0.6.2', '0.6.1', '0.6.0', '0.5.3', '0.5.2', '0.5.1', '0.5.0'];

/**
 * Whether a package's bake (its picture, preview and record in .web/) is of the package as it is now. A bake an earlier
 * TopoTopo made, whose key held that TopoTopo's version, counts when it is of the same content: its record takes the
 * key of now, so a new TopoTopo does not make every picture again.
 */
export function bakeCurrent(dir: string, m: PackageManifest, s: BakeState | null = readBakeState(dir), key = bakeKey(dir, m)): boolean {
  if (!s) return false;
  if (s.key === key) return true;
  if (Object.keys(m.files ?? {}).length) return false;
  const chunks = contentChunks(dir);
  const old = VERSION_KEYED.some((v) => {
    const h = createHash('sha256');
    h.update(`${BAKE_VERSION}|${v}|${m.graph}|${JSON.stringify(m.bake)}\n`);
    for (const c of chunks) h.update(c);
    return h.digest('hex').slice(0, 32) === s.key;
  });
  if (!old) return false;
  try { writeAtomic(path.join(webDir(dir), 'bake.json'), JSON.stringify({ ...s, key }, null, 1) + '\n'); } catch { /* kept as it is: asked again next time */ }
  return true;
}

export function readBakeState(dir: string): BakeState | null {
  try { return JSON.parse(fs.readFileSync(path.join(webDir(dir), 'bake.json'), 'utf8')); } catch { return null; }
}

/** The package needs a bake: never baked, or something it depends on changed since. */
export function isStale(p: Package): boolean {
  const s = readBakeState(p.dir);
  return !bakeCurrent(p.dir, p.manifest, s);
}

