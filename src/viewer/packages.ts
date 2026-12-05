// The packages a package uses, in the live viewer (the registry is src/packages/registry.ts, Update's before/after
// src/packages/update.ts): what the page's Packages tab shows, each package it uses with the version in use and
// its outputs' kinds and tags, the updates its libraries have and their notes, its working folder and whether this
// session follows it; the before/after of an update, with progress events and a stop of its own (its cooks are not the
// session's, so the session's stop does not reach them); applying it; and the follow switch. Following lasts as
// long as the viewer and is never saved. The working folders of the packages it uses are watched: a save in
// one the session follows cooks the graphs that use it again, a save in another is told to the pages (they offer to
// follow it), and a version published there is a new update.
//
//   GET  /api/packages               the package and the packages it uses (package null: the graphs are in no package)
//   GET  /api/packages/search        ?q&kind&tag: the outputs of the packages in TopoTopo's built-in library and the places
//                                    the package looks in, by words, kind and tag, and whether the package can use them (Find packages)
//   GET  /api/packages/thumb         ?id: a kept thumbnail offered by a search hit
//   GET  /api/packages/author        in a package that publishes versions: its last version, and whether its files changed since
//   POST /api/packages/check         in a package that publishes versions: the publish dry run (every check, nothing written)
//   POST /api/packages/compare       {package, to?}: the before/after, answered when it is done or stopped
//   GET  /api/packages/compare       the last before/after in full, and the one in progress
//   GET  /api/packages/compare/geo   ?id&place&side=a|b|overlay: a place cooked with one version, or both overlaid
//   POST /api/packages/stop          stop the before/after at its next node; what was compared stays
//   POST /api/packages/update        {package, from, to}: apply the update; the graphs that use it cook again
//   POST /api/packages/follow        {package, on}: use its working folder instead of its copy for this session, or stop
//   POST /api/packages/dismiss       {package}: drop the list of what the graphs must change kept after a big update
// Events: {packages: n} when what the tab shows changed, with saved: "owner/name" after a save in the working folder of
// a package the session does not follow; {compare: {...}} the progress of a before/after and its end.
import { isGraph } from '../graph/types.ts';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import type { Geometry } from '../core/geometry.ts';
import { diffOverlay } from '../explain.ts';
import { packagesNamedIn, packagesUsed } from '../graph/packages.ts';
import type { Scope } from '../graph/scope.ts';
import { copiesFor, manifestAt, placeText, readManifest, readUses } from '../package.ts';
import { builtinLibrary, compareVersions, isDefaultOutput, loadPackage, PackageUses, publishedVersions, publishPackage, searchPackages, startsBigVersion, workingHash } from '../packages/registry.ts';
import { BUILTIN_LIBRARY, advancedOn } from '../config.ts';
import { parsePackageName } from '../graph/scope.ts';
import type { GraphSpec } from '../graph/types.ts';
import type { SearchLibrary, VersionInfo } from '../packages/registry.ts';
import { applyUpdate, beforeAfter, setText } from '../packages/update.ts';
import type { BeforeAfter, CookedSide, UsePlace } from '../packages/update.ts';
import { previewGLB } from '../render/preview.ts';
import { MANIFEST_EXT } from '../session.ts';
import type { Session } from '../session.ts';
import { lockedWebUrl } from '../host/open.ts';
import { scanLibraryFolder } from '../scan.ts';
import { scanWorkspace } from '../workspace.ts';
import { is3DOutput } from '../web/bake.ts';

/** A version on a package's card: its number, note and date; `big` when it starts a big version, `marked` by its author. */
export interface VersionRow { version: string; note: string; published: string; big: boolean; marked: boolean }

/** A package on the Packages tab. */
export interface PackageRow {
  package: string;
  /** the version in use (the manifest's "uses"); null for a package the session follows without using it yet */
  version: string | null;
  /** the note and date of the version in use, from the package's copy */
  note?: string;
  published?: string;
  /**
   * the outputs of the version in use (its copy's record) with their kinds and tags: "owner/name/output", or
   * "owner/name" for a default output that is no named output; `used` when a graph of the package names it
   */
  outputs?: { type: string; label?: string; kind?: string; tags: string[]; used?: boolean }[];
  /** one of TopoTopo's own packages (its built-in library) */
  builtin: boolean;
  /**
   * it can show the edits of its working folder live: it has exactly one, and it is not one of TopoTopo's own unless the
   * package is inside TopoTopo's own repository (whose library folder holds the built-in packages' working folders)
   */
  canFollow: boolean;
  /** the nodes of the package's graphs that use it: a node of its type, or one whose nested graph names it */
  usedBy: { graph: string; node: string; type: string }[];
  /** the small update (the newest version with the same big number) and the big one */
  small?: string;
  big?: string;
  /** every version after the one in use, oldest first */
  newer: VersionRow[];
  /** the place that has it, as people read it (the workspace "x", library "props", TopoTopo's built-in library) */
  places: string[];
  /** its working folder there: the follow switch needs one */
  working: { place: string; dir: string }[];
  /** the working folder this session follows, null while it cooks from its copy */
  followed: { place: string; dir: string } | null;
  /** why its versions could not be looked up */
  error?: string;
  /** after a big update applied in this viewer: what the graphs must change for it, until the person dismisses it */
  mustChange?: { from: string; to: string; items: string[] };
}

/** A before/after in progress (the {compare} events), or how it ended. */
export interface CompareProgress {
  id: string;
  package: string;
  from: string;
  to: string;
  big: boolean;
  /** cooks done, of all (two per place), and what cooks now */
  done: number;
  total: number;
  what: string;
  /** ms since it started */
  elapsed: number;
  running: boolean;
  /** a stop was asked for: the node cooking runs to its end */
  stopping: boolean;
  stopped?: boolean;
  /** a newer before/after took its place */
  superseded?: boolean;
  error?: string;
}

export interface PackagesState {
  /** the open package: its id, title, label, folder, the places it finds packages in (TopoTopo's built-in library after them) and the name it publishes under; null: the viewer's graphs are in no package (nothing to show) */
  package: { id: string; title: string; label: string; dir: string; places: string[]; name: string | null } | null;
  packages: PackageRow[];
  /** the other .topo files the package uses by path, live (Add asset from file…), with their assets as node types */
  files?: { alias: string; path: string; assets: { type: string; label: string; kind?: string }[]; error?: string }[];
  /** the .topo files in the folders beside the package's, not used yet: what Add asset from file… offers first */
  nearby?: { path: string; title: string }[];
  /** the advanced switch is on (src/config.ts advancedOn): versions and publishing show */
  advanced?: boolean;
  problems: string[];
  /** the before/after in progress, and the last one finished (GET /api/packages/compare has it in full) */
  running: CompareProgress | null;
  compare: { id: string; package: string; from: string; to: string } | null;
}

/** The .topo files in the folders beside `dir` (its parent's folders), but `dir` and those in `used`; at most 50, by name. */
function nearbyFiles(dir: string, used: string[]): { path: string; title: string }[] {
  const parent = path.dirname(dir), skip = new Set([dir, ...used].map((d) => path.resolve(d).toLowerCase()));
  let names: string[] = [];
  try { names = fs.readdirSync(parent, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch { return []; }
  const out: { path: string; title: string }[] = [];
  for (const name of names) {
    const folder = path.join(parent, name);
    if (skip.has(folder.toLowerCase())) continue;
    let at: { file: string; id: string } | null = null;
    try { at = manifestAt(folder); } catch { continue; }
    if (!at) continue;
    let title = at.id;
    try { title = readManifest(folder).title || at.id; } catch { /* the id names it */ }
    out.push({ path: `../${name}/${path.basename(at.file)}`, title });
    if (out.length >= 50) break;
  }
  return out;
}

/** What a version holds besides its record and its manifest (<id>.topo): a change there is a save of the working folder (and versions/ a publish). */
const SAVED = new Set(['graphs', 'assets', 'inputs', 'packages']);

function err(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
/** The registry's errors say what is wrong and what to do: they are the request's (400). */
function asked<T>(f: () => T): T {
  try { return f(); } catch (e: any) { if (typeof e?.status === 'number') throw e; return err(400, String(e?.message ?? e)); }
}
const sameDir = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const versionRow = (v: VersionInfo): VersionRow => ({ version: v.version, note: v.note, published: v.published, big: startsBigVersion(v.version), marked: !!v.big });
/** A version's outputs by the node type a graph names them with, with their kinds and tags (PackageRow.outputs). */
const outputRows = (pkg: string, v: VersionInfo, used: Set<string> = new Set()): NonNullable<PackageRow['outputs']> => {
  const isDefault = (o: { graph: string; node: string }) => isDefaultOutput(v, o);
  // used: a graph names it, or names the package alone and it is the default output
  const row = (type: string, o: VersionInfo['default'], dflt: boolean) => ({
    type, ...(o.label ? { label: o.label } : {}), ...(o.kind ? { kind: o.kind } : {}), tags: o.tags ?? [], ...(used.has(type) || (dflt && used.has(pkg)) ? { used: true } : {}),
  });
  const rows = Object.entries(v.outputs).map(([k, o]) => row(`${pkg}/${k}`, o, isDefault(o)));
  return Object.values(v.outputs).some(isDefault) ? rows : [row(pkg, v.default, true), ...rows];
};
const byName = <T extends { package: string }>(a: T, b: T) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0);
/**
 * The package output types a node names, as its type and in its nested graphs (foreach and solver bodies), as
 * "owner/name/output" or "owner/name".
 */
function typesNamedBy(node: unknown, depth = 0): string[] {
  if (!node || typeof node !== 'object' || depth > 64) return [];
  const out: string[] = [], n = node as { type?: unknown; params?: Record<string, unknown> };
  if (typeof n.type === 'string' && n.type.includes('/') && typeof parsePackageName(n.type) !== 'string') out.push(n.type);
  if (n.params && typeof n.params === 'object') for (const v of Object.values(n.params)) if (isGraph(v)) for (const inner of Object.values(v.nodes)) out.push(...typesNamedBy(inner, depth + 1));
  return out;
}
const packageOf = (type: string) => type.split('/').slice(0, 2).join('/');
/** The folder of TopoTopo's own repository, whose library/ holds the built-in packages' working folders. */
const TOPOTOPO_REPO = path.dirname(BUILTIN_LIBRARY.path);
const inside = (dir: string, root: string) => { const r = path.relative(root, dir); return !r.startsWith('..') && !path.isAbsolute(r); };

function thumbnailFolders(library: SearchLibrary, workspace: string | null) {
  try {
    if (library.standing === 'builtin') return new Map(builtinLibrary(library.root).map((p) => [p.name, p.dir]));
    const scan = workspace && sameDir(library.root, workspace) ? scanWorkspace(workspace) : scanLibraryFolder(library.name, library.root);
    return new Map(scan.packages.flatMap((p) => p.manifest.name ? [[p.manifest.name, p.dir] as const] : []));
  } catch { /* the library changed since search read it */ }
}

function keptThumbnail(dir: string, output: string): string | undefined {
  try {
    const root = path.join(fs.realpathSync.native(dir), 'thumbs');
    const file = fs.realpathSync.native(path.join(root, `${output}.png`));
    if (inside(file, root) && fs.statSync(file).isFile()) return file;
  } catch { /* the thumbnail is absent or unreadable */ }
}

export function createPackages(ws: Session, broadcast: (ev: object) => void) {
  const pk = ws.packages instanceof PackageUses ? ws.packages : null;
  const configuredWebUrl = process.env.TOPOTOPO_WEB_URL;
  // Only the standalone edit command can discover a public web app through the lock.
  const terminal = process.argv[2] === 'edit' && !process.env.TOPOTOPO_EDITOR_REOPEN && !process.env.TOPOTOPO_EDITOR_SESSION;
  let lockLookup: Promise<string | undefined> | undefined, lockExpires = 0;
  const cachedLockedWebUrl = () => {
    if (lockLookup && performance.now() < lockExpires) return lockLookup;
    // Share an active probe as well as its result, including when the web app is unavailable.
    lockExpires = Infinity;
    lockLookup = lockedWebUrl().finally(() => { lockExpires = performance.now() + 3000; });
    return lockLookup;
  };
  const thumbnails = new Map<string, { dir: string; output: string }>();
  let closed = false, n = 0, shown = '', lastStamp = '';
  /** what the graphs must change for a big update applied in this viewer, by package */
  const kept = new Map<string, { from: string; to: string; items: string[] }>();

  /** The packages in use, or the reason there are none to work with (400). */
  const need = (): PackageUses => {
    if (!pk) err(400, 'this viewer opened no package: its graphs use no packages (topotopo edit <package folder>, or topotopo view <graph.json> on a graph in a package)');
    asked(() => pk.package());
    return pk;
  };

  // ---------------------------------------------------------------- the state
  function state(): PackagesState {
    const base = { running: run?.progress ?? null, compare: last ? { id: last.id, package: last.result.target.package, from: last.result.target.from, to: last.result.target.to } : null };
    if (!pk?.dir) return { package: null, packages: [], problems: [], ...base };
    pk.refresh();
    if (!pk.manifest) return { package: { id: '', title: '', label: pk.label, dir: pk.dir, places: [], name: null }, packages: [], problems: [pk.error ?? `the manifest of ${pk.dir} cannot be read`], ...base };
    const problems: string[] = [];
    let outdated: ReturnType<PackageUses['outdated']> = [];
    try { outdated = pk.outdated(); } catch (e: any) { problems.push(e.message); }
    const following = new Map(pk.following().map((f) => [f.package, { place: f.place, dir: f.dir }]));
    // where the package's graphs use each package: the nodes, and the output types they name
    const usedBy = new Map<string, PackageRow['usedBy']>(), usedTypes = new Set<string>();
    for (const [graph, g] of ws.graphs) for (const [node, spec] of Object.entries(g.nodes)) {
      const types = typesNamedBy(spec);
      for (const type of types) usedTypes.add(type);
      for (const pkg of new Set(types.map(packageOf))) {
        const list = usedBy.get(pkg) ?? [];
        list.push({ graph, node, type: types.find((t) => packageOf(t) === pkg)! });
        usedBy.set(pkg, list);
      }
    }
    const developing = inside(pk.dir, TOPOTOPO_REPO);
    const row = (o: { package: string; working: { place: string; dir: string }[] }, followed: { place: string; dir: string } | null) => {
      const builtin = o.package.startsWith('topotopo/');
      return { builtin, canFollow: !!followed || (o.working.length === 1 && (!builtin || developing)), usedBy: usedBy.get(o.package) ?? [] };
    };
    const packages: PackageRow[] = outdated.map((o) => {
      const info = pk.copyInfo(o.package, o.version), followed = following.get(o.package) ?? null;
      const outputs = info ? outputRows(o.package, info, usedTypes) : undefined;
      return {
        package: o.package, version: o.version, ...(info ? { note: info.note, published: info.published, outputs } : {}),
        ...(o.small ? { small: o.small } : {}), ...(o.big ? { big: o.big } : {}),
        newer: o.newer.map(versionRow), places: o.places, working: o.working, followed, ...row(o, followed),
        ...(o.error ? { error: o.error } : {}), ...(kept.has(o.package) ? { mustChange: kept.get(o.package) } : {}),
      };
    });
    // a package followed before the package uses it (a working folder without a published version, say)
    for (const [p, f] of following) if (!packages.some((r) => r.package === p)) packages.push({ package: p, version: null, newer: [], places: [f.place], working: [f], followed: f, ...row({ package: p, working: [f] }, f) });
    problems.push(...pk.check());
    const m = pk.manifest;
    let places: string[] = [];
    try { const l = pk.libraries(); places = l.libs.map(placeText); problems.push(...l.problems); } catch (e: any) { problems.push(e.message); }
    const used = pk.fileRows();
    const files = used.map(({ dir: _dir, ...f }) => f);
    return { package: { id: pk.id ?? '', title: m.title, label: pk.label, dir: pk.dir, places, name: m.name ?? null }, packages: packages.sort(byName), files, nearby: nearbyFiles(pk.dir, used.map((f) => f.dir)), problems: [...new Set(problems)], ...base };
  }

  /** Tell the pages that what the tab shows changed (`force`: after something a page did), and watch its folders. */
  function changed(force = false) {
    if (closed) return;
    let s: PackagesState;
    try { s = state(); } catch { return; }
    rewatch(s.packages);
    lastStamp = stamp();
    const key = JSON.stringify({ ...s, running: null, compare: null });
    if (!force && key === shown) return;
    shown = key;
    broadcast({ packages: ++n });
  }

  /** What can change the state without the viewer: the manifest, the lock, the versions published in the working folders. */
  const stamp = () => {
    if (!pk?.dir) return '';
    const published = [...watchers.keys()].map((d) => { try { return fs.readdirSync(path.join(d, 'versions')).sort().join(','); } catch { return '-'; } });
    return `${pk.revision()}|${published.join(';')}|${pk.following().map((f) => f.package).join(',')}`;
  };
  const check = () => { if (!closed && stamp() !== lastStamp) changed(); };
  let soonTimer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => { clearTimeout(soonTimer); soonTimer = setTimeout(check, 250); soonTimer.unref?.(); };
  // in a package: a build, an edit or the workspace tool may add a package or update one; another process may too (the timer)
  const onGraph = () => soon();
  const timer = pk?.dir ? setInterval(check, 2000) : undefined;
  if (timer) { ws.listeners.add(onGraph); timer.unref(); }

  // ---------------------------------------------------------------- the working folders
  const watchers = new Map<string, { w: fs.FSWatcher; pkg: string }>();
  const saves = new Map<string, ReturnType<typeof setTimeout>>();
  function rewatch(rows: PackageRow[]) {
    const want = new Map<string, string>();
    for (const r of rows) for (const w of [...r.working, ...(r.followed ? [r.followed] : [])]) want.set(path.resolve(w.dir), r.package);
    for (const [dir, x] of watchers) if (want.get(dir) !== x.pkg) { x.w.close(); watchers.delete(dir); }
    for (const [dir, p] of want) {
      if (watchers.has(dir)) continue;
      try {
        const w = fs.watch(dir, { recursive: true }, (_ev, f) => onWorking(p, f ? String(f) : ''));
        w.on('error', () => { w.close(); if (watchers.get(dir)?.w === w) watchers.delete(dir); });
        w.unref();
        watchers.set(dir, { w, pkg: p });
      } catch { /* not watchable: the timer still sees versions published there */ }
    }
  }
  /** A change in a package's working folder: a publish (versions/), a save, or something a version does not hold. */
  function onWorking(pkg: string, rel: string) {
    const parts = rel.split(/[\\/]+/);
    if (!rel || path.isAbsolute(rel) || parts[0] === 'versions') { soon(); return; }
    if (!(SAVED.has(parts[0]) || (parts.length === 1 && parts[0].endsWith(MANIFEST_EXT))) || parts.some((x) => x.startsWith('.'))) return;
    // a folder the session follows cooks the graphs again (pk.watch below); a save in another is offered to the person
    const followed = () => !!pk?.following().some((f) => f.package === pkg);
    if (followed()) return;
    clearTimeout(saves.get(pkg));
    const t = setTimeout(() => {
      saves.delete(pkg);
      if (!closed && !followed()) broadcast({ packages: ++n, saved: pkg });
    }, 300);
    t.unref?.();
    saves.set(pkg, t);
  }

  // ---------------------------------------------------------------- cooking the scene again
  /** The graphs that use any of the packages: they name one (in nested graphs too) or use it through assets and graph_ref. */
  const usersOf = (pkgs: string[]) => [...ws.graphs].filter(([, g]) => {
    if (packagesNamedIn(g).some((p) => pkgs.includes(p))) return true;
    let used: string[] = [];
    try { used = Object.keys(packagesUsed(ws.engine, g)); } catch { /* it resolves nothing */ }
    return used.some((k) => pkgs.some((p) => k.startsWith(`${p}@`)));
  }).map(([name]) => name);
  const queue = new Set<string>();
  let recooking: Promise<void> | null = null;
  /** Cook the graphs as a whole again, one after the other, and have the pages read them; graphs asked for meanwhile follow. */
  function recook(graphs: string[]): Promise<void> {
    for (const g of graphs) queue.add(g);
    recooking ??= (async () => {
      try {
        while (queue.size && !closed) {
          const g = queue.values().next().value!;
          queue.delete(g);
          if (!ws.graphs.has(g)) continue;
          // a failure is the graph's report (its nodes show it); the page reads the graph again either way
          try { await ws.cook(g); } catch { /* reported */ }
          ws.bump(g);
        }
      } finally { recooking = null; }
    })();
    return recooking;
  }
  // a save in a working folder this session follows: refresh() has taken it in, the graphs that use it cook again
  // and a save in a file the package uses by path (or in one that file uses): the graphs that name its files
  if (pk) pk.watch(() => { soon(); void recook(usersOf([...pk.following().map((f) => f.package), ...pk.usedFiles()])); });

  // ---------------------------------------------------------------- the before/after
  interface Run { id: string; signal: { aborted: boolean }; t0: number; progress: CompareProgress; done: Promise<void> }
  interface Done { id: string; result: BeforeAfter; glb: Map<string, Promise<Uint8Array>> }
  let run: Run | null = null, last: Done | null = null, seq = 0, packageScope: Scope | null = null;
  const send = (r: Run) => { r.progress.elapsed = performance.now() - r.t0; broadcast({ compare: r.progress }); };

  /**
   * Where the package's graphs and assets cook: the engine's root when the session's folder is the package folder (the MCP
   * server, topotopo edit), else (topotopo view keeps its session in a scratch folder) a scope of the package folder
   * with its graphs and assets, read again for each before/after.
   */
  const packageOption = (p: PackageUses) => {
    if (sameDir(path.resolve(ws.dir), p.dir!)) return {};
    packageScope ??= ws.engine.createScope(`package ${p.dir}`, { folder: p.dir!, packages: p.resolver });
    loadPackage(ws.engine, p.dir!, packageScope);
    return { package: { scope: packageScope, folder: p.dir! } };
  };

  /**
   * The before/after of updating `pkg` (to `to`, else the newest version with the same big number), with progress
   * events. One runs at a time: a newer one stops the one before. The person's values tuned without saving play no part:
   * like the CLI's and the agent's, it compares the package as its files hold it, which is what Update changes.
   */
  async function compare(pkg: string, to: string | undefined) {
    const p = need();
    if (run) {
      const before = run;
      before.progress.superseded = true;
      before.signal.aborted = true;
      await before.done;
    }
    const target = asked(() => p.updateTarget(pkg, to));
    let finish!: () => void;
    const id = String(++seq), signal = { aborted: false };
    const r: Run = {
      id, signal, t0: performance.now(), done: new Promise<void>((resolve) => { finish = resolve; }),
      progress: { id, package: pkg, from: target.from, to: target.to, big: target.big, done: 0, total: 0, what: 'finding the places the package uses it', elapsed: 0, running: true, stopping: false },
    };
    run = r;
    send(r);
    try {
      const result = await beforeAfter(p, pkg, {
        to: target.to, signal,
        progress: (done, total, what) => { Object.assign(r.progress, { done, total, what }); send(r); },
        ...packageOption(p),
      });
      Object.assign(r.progress, { stopped: result.stopped, done: result.compared.length * 2, total: result.total, what: '' });
      if (r.progress.superseded) err(409, 'a newer before/after took the place of this one');
      last = { id, result, glb: new Map() };
      return summary(last);
    } catch (e: any) {
      if (!r.progress.superseded) r.progress.error = String(e?.message ?? e);
      throw typeof e?.status === 'number' ? e : Object.assign(e instanceof Error ? e : new Error(String(e)), { status: 400 });
    } finally {
      if (run === r) run = null;
      r.progress.running = false;
      r.progress.stopping = false;
      send(r);
      finish();
    }
  }

  const sideOf = (s: CookedSide) => ({ ok: s.ok, errors: s.errors, warnings: s.warnings, cooked: s.cooked });
  const useOf = (u: UsePlace) => ({ node: u.node, type: u.type, set: setText(u.spec).trim() });
  /** A before/after for the page: every place and what changed in each, without the geometry (compare/geo serves it). */
  function summary(d: Done) {
    const r = d.result, t = r.target;
    return {
      ok: true, id: d.id, package: r.package, stopped: r.stopped, ms: Math.round(r.ms), comparisons: r.total / 2,
      target: { package: t.package, from: t.from, to: t.to, big: t.big, up: compareVersions(t.to, t.from) > 0, library: t.library, place: t.place, between: t.between.map(versionRow) },
      interfaceBig: r.interfaceBig, interfaceSmall: r.interfaceSmall, mustChange: r.mustChange, problems: r.problems,
      uses: r.uses.map((u) => ({ file: u.file, kind: u.kind, ...useOf(u) })),
      places: r.compared.map((c, index) => ({
        index, file: c.file, kind: c.kind, node: c.node, uses: c.uses.map(useOf), before: sideOf(c.before), after: sideOf(c.after),
        diff: c.diff ? { text: c.diff.text, identical: c.diff.identical, verdict: /^verdict: (.*)$/m.exec(c.diff.text)?.[1] ?? '', hausdorff: Number.isFinite(c.diff.hausdorff) ? c.diff.hausdorff : null } : null,
        notes: c.notes,
        // what the view can show: each side that cooked, and the overlay when both have points to compare
        views: { a: !!c.before.geo, b: !!c.after.geo, overlay: !!(c.geo && c.geo[0].numPoints && c.geo[1].numPoints) },
      })),
    };
  }

  /**
   * The overlay as the view draws it: diffOverlay's colours, without the materials that would tint them. b's polygons
   * and a's (those left where they do not lie on b) are told apart by the material they name, "overlay_b" and
   * "overlay_a": the view draws a's a sliver behind b's, so where the two lie in one plane b's colour shows, without
   * the stripes of two surfaces fighting for each pixel.
   */
  const overlayOf = (a: Geometry, b: Geometry) => {
    const g = diffOverlay(a, b);
    g.table('prim').delete('material');
    g.table('detail').delete('materials');
    const m = g.prims.add('material', 'string', 1), nb = b.numPrims;
    for (let p = 0; p < g.numPrims; p++) m.set(p, p < nb ? 'overlay_b' : 'overlay_a');
    return g;
  };
  /** A place of the last before/after as a GLB: side a (the version in use), b (the new one), or both overlaid. */
  function placeGLB(d: Done, place: number, side: string): Promise<Uint8Array> {
    const c = d.result.compared[place] ?? err(404, `this before/after has no place ${place}`);
    const t = d.result.target, key = `${place}:${side}`;
    let bytes = d.glb.get(key);
    if (!bytes) {
      const failed = (v: string, s: CookedSide) => err(422, `with ${t.package} ${v} it does not cook: ${s.errors.join('; ') || 'no geometry'}`);
      let geo: Geometry;
      if (side === 'a') geo = c.before.geo ?? failed(t.from, c.before);
      else if (side === 'b') geo = c.after.geo ?? failed(t.to, c.after);
      else if (side === 'overlay') {
        if (!c.geo || !c.geo[0].numPoints || !c.geo[1].numPoints) err(422, 'no overlay: it needs points cooked with both versions');
        geo = overlayOf(c.geo[0], c.geo[1]);
      } else return err(400, 'side is a (the version in use), b (the new version) or overlay');
      bytes = previewGLB(geo);
      d.glb.set(key, bytes);
      bytes.catch(() => d.glb.delete(key));
    }
    return bytes;
  }

  // ---------------------------------------------------------------- Update and follow
  async function update(pkg: string, from: unknown, to: unknown) {
    const p = need();
    if (typeof from !== 'string' || typeof to !== 'string') err(400, '"from" and "to" are required: the versions of the before/after the person saw');
    if (run?.progress.package === pkg) { run.signal.aborted = true; await run.done; }
    const now = asked(() => readUses(copiesFor(p.dir!))[pkg]);
    if (now !== from) err(409, now === undefined ? `${p.holder} does not use ${pkg} now: look at its packages again` : `${p.usesFileName} uses ${pkg} ${now} now, not ${from}: look at the before/after again`);
    const r = asked(() => applyUpdate(p, pkg, { from: from as string, to: to as string }));
    if (r.mustChange.length) kept.set(pkg, { from, to: r.target.to, items: r.mustChange });
    else kept.delete(pkg);
    if (last?.result.target.package === pkg) last = null;
    changed(true);
    void recook(usersOf([pkg]));
    return { ok: true, text: r.text, package: pkg, from: r.target.from, to: r.target.to, big: r.target.big, mustChange: r.mustChange };
  }

  // ---------------------------------------------------------------- a package that publishes versions
  /** Its last published version, and whether its files changed since (a publish would make a new version). */
  function authorState() {
    const p = need(), m = p.manifest;
    if (!m?.name) err(400, `this package has no name to publish under: ${p.usesFileName} names none ("name": "owner/name")`);
    const last = publishedVersions(p.dir!, m.name).at(-1);
    let changed: boolean | null = null;
    try { changed = last ? workingHash(p.dir!) !== last.hash : null; } catch { /* unreadable files: the check says why */ }
    return { ok: true, package: m.name, last: last?.version ?? null, published: last?.published ?? null, note: last?.note ?? '', changed };
  }
  /** The publish dry run: every check, every output cooked, the number it would get; nothing is written. */
  let checking: Promise<unknown> | null = null;
  async function checkPublish() {
    const p = need();
    if (!p.manifest?.name) err(400, `this package has no name to publish under: ${p.usesFileName} names none ("name": "owner/name")`);
    checking ??= publishPackage(p, { dryRun: true }).finally(() => { checking = null; });
    return { ok: true, check: await checking };
  }

  function follow(pkg: string, on: boolean) {
    const p = need();
    const text = asked(() => p.follow(pkg, on));
    changed(true);
    void recook(usersOf([pkg]));
    return { ok: true, text, followed: p.following().some((f) => f.package === pkg) };
  }

  // the first look, without telling the pages: they ask when they open
  try { const s = state(); rewatch(s.packages); shown = JSON.stringify({ ...s, running: null, compare: null }); lastStamp = stamp(); } catch { /* the next check tries again */ }

  return {
    /** what the Packages tab shows (GET /api/packages) */
    state,
    /**
     * What a change in a package's working folder sets off (`rel`: the file, as the watcher names it), and the check
     * the timer makes, at once: for a test, or a host that knows a folder changed, without waiting for the watchers.
     */
    poke(pkg?: string, rel?: string) {
      if (pkg) onWorking(pkg, rel ?? '');
      pk?.poke();
      check();
    },
    close() {
      closed = true;
      if (run) run.signal.aborted = true;
      clearInterval(timer);
      clearTimeout(soonTimer);
      for (const t of saves.values()) clearTimeout(t);
      for (const x of watchers.values()) x.w.close();
      watchers.clear();
      ws.listeners.delete(onGraph);
      pk?.unwatch();
      last = null;
    },
    async handle(req: http.IncomingMessage, res: http.ServerResponse, u: URL, readJSON: (r: http.IncomingMessage) => Promise<any>): Promise<boolean> {
      if (u.pathname !== '/api/packages' && !u.pathname.startsWith('/api/packages/')) return false;
      const json = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
      try {
        const gets = ['/api/packages', '/api/packages/search', '/api/packages/thumb', '/api/packages/author', '/api/packages/compare', '/api/packages/compare/geo'];
        const posts = ['/api/packages/compare', '/api/packages/stop', '/api/packages/update', '/api/packages/follow', '/api/packages/dismiss', '/api/packages/check', '/api/packages/file'];
        if (!gets.includes(u.pathname) && !posts.includes(u.pathname)) err(404, `no route ${u.pathname}`);
        if (req.method === 'GET' || req.method === 'HEAD') {
          if (u.pathname === '/api/packages') { json(200, { ...state(), advanced: advancedOn() }); return true; }
          if (u.pathname === '/api/packages/author') { json(200, authorState()); return true; }
          if (u.pathname === '/api/packages/search') {
            // Find packages: the places the package looks in and TopoTopo's built-in packages, and whether this package can use each
            const q = { query: u.searchParams.get('q') ?? '', ...(u.searchParams.get('kind') ? { kind: u.searchParams.get('kind')! } : {}), ...(u.searchParams.get('tag') ? { tag: u.searchParams.get('tag')! } : {}) };
            const r = asked(() => searchPackages(pk?.start ?? ws.dir, q));
            const address = configuredWebUrl ?? (terminal ? await cachedLockedWebUrl() : undefined);
            const web = address ? URL.parse(address) : null;
            const libraries = r.libraries.map((l) => {
              const folders = l.hits.length ? thumbnailFolders(l, r.workspaceDir) : null;
              const hits = l.hits.map((h) => {
                const name = parsePackageName(h.type);
                if (typeof name === 'string') return h;
                const output = name.output, dir = folders?.get(name.package);
                const file = dir && output ? keptThumbnail(dir, output) : undefined;
                const thumbId = file ? createHash('sha256').update(file).digest('hex') : undefined;
                if (thumbId && dir && output) thumbnails.set(thumbId, { dir, output });
                const view = web && /^https?:$/.test(web.protocol) && is3DOutput(h.kind)
                  ? new URL(`/output/${encodeURIComponent(name.package)}/${encodeURIComponent(output ?? '@default')}`, web).href : undefined;
                return { ...h, ...(thumbId ? { thumb: `/api/packages/thumb?id=${thumbId}` } : {}), ...(view ? { view } : {}) };
              });
              return { name: l.name, place: l.place, standing: l.standing, hits };
            });
            json(200, { ...r, libraries });
            return true;
          }
          if (u.pathname === '/api/packages/thumb') {
            const thumb = thumbnails.get(u.searchParams.get('id') ?? '');
            const file = thumb && keptThumbnail(thumb.dir, thumb.output);
            if (!file) err(404, 'No thumbnail is available.');
            const bytes = req.method === 'HEAD' ? undefined : fs.readFileSync(file);
            res.writeHead(200, { 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
            res.end(bytes);
            return true;
          }
          if (u.pathname === '/api/packages/compare') { json(200, { compare: last ? summary(last) : null, running: run?.progress ?? null }); return true; }
          if (u.pathname === '/api/packages/compare/geo') {
            const id = u.searchParams.get('id'), place = Number(u.searchParams.get('place') || NaN);
            if (!last || last.id !== id) err(404, 'this before/after is no longer the last one: run it again');
            if (!Number.isInteger(place) || place < 0) err(400, 'place is the index of a place in the before/after');
            const bytes = await placeGLB(last, place, u.searchParams.get('side') ?? '');
            res.writeHead(200, { 'content-type': 'model/gltf-binary', 'cache-control': 'no-store' });
            res.end(bytes);
            return true;
          }
          err(405, 'POST required');
        }
        if (req.method !== 'POST' || !posts.includes(u.pathname)) err(405, 'GET required');
        const body = await readJSON(req) ?? {};
        if (u.pathname === '/api/packages/check') { json(200, await checkPublish()); return true; }
        // Add asset from file…: another .topo file used by path, live ({path}: the file or its folder, absolute or from the package)
        if (u.pathname === '/api/packages/file') {
          if (typeof body.path !== 'string' || !body.path.trim()) err(400, '"path" is required: the .topo file to use, or its folder');
          const p = need();
          const r = asked(() => p.useFile(body.path.trim()));
          changed(true);
          json(200, { ok: true, ...r });
          return true;
        }
        if (u.pathname === '/api/packages/stop') {
          if (run) { run.signal.aborted = true; run.progress.stopping = true; send(run); }
          json(200, { ok: true, stopping: !!run });
          return true;
        }
        const pkg = body.package;
        if (typeof pkg !== 'string' || !pkg) err(400, '"package" is required: "owner/name", a package the open package uses (GET /api/packages lists them)');
        if (u.pathname === '/api/packages/compare') {
          if (body.to !== undefined && typeof body.to !== 'string') err(400, '"to" is a version, such as "2.0"');
          json(200, await compare(pkg, body.to));
        } else if (u.pathname === '/api/packages/update') json(200, await update(pkg, body.from, body.to));
        else if (u.pathname === '/api/packages/follow') json(200, follow(pkg, body.on !== false));
        else {
          kept.delete(pkg);
          changed(true);
          json(200, { ok: true });
        }
      } catch (e: any) {
        if (res.headersSent || res.destroyed) return true;
        json(typeof e?.status === 'number' ? e.status : 500, { ok: false, error: String(e?.message ?? e) });
      }
      return true;
    },
  };
}
