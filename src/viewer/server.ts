// Live preview web server: serves the viewer page (index.html, a shell loading the ES modules of app/ and three.js
// from /vendor/three/) that shows any graph/node of the package and refreshes over
// Server-Sent Events whenever a graph is rebuilt/edited.
// It is also the human's control surface: files dropped on the page are stored in the package's inputs/ (under
// `topotopo view`, the graph file's package's, or beside the file in no package) and shown as reference layers, the
// graph's exposed vars are set from generated controls (POST /api/vars), and markers clicked into the view (sites,
// paths, zones, volumes) become inputs/markers.json (POST /api/markers).
// Cooks report their progress (the node cooking, the time) as {cook} events, and POST /api/cook/stop stops them at
// the next node boundary. A new value supersedes the cook of the one before: the latest value wins.
// Over a graph file (`topotopo view`, ViewerOptions.source) the controls set session values over the graph, which
// survive reloads of the file; POST /api/vars/save writes them into its vars.
// The packages the open package uses (/api/packages*, src/viewer/packages.ts): their updates, the before/after of one and
// Update, and following a package's working folder for the viewer's session. /api/package says which package the
// viewer shows (the page's title, its default graph, and what an empty package or a folder that is no package says),
// with TopoTopo's built-in packages for the welcome.
// Bound to 127.0.0.1 only; requests must name this server as their Host, and writes must come from its own page.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { varDeclaration, graphVarValue } from '../session.ts';
import type { Session } from '../session.ts';
import type { GraphSource } from './graph-file.ts';
import { GeoBuilder } from '../core/geometry.ts';
import type { Geometry } from '../core/geometry.ts';
import type { GraphSpec } from '../graph/types.ts';
import { exportGeometry } from '../io/export.ts';
import { portableBytes } from '../host/portable.ts';
import { geoFromJSON } from '../io/json.ts';
import { previewGLB, heightfieldRes } from '../render/preview.ts';
import { summarize } from '../inspect.ts';
import { withHeightfieldPreview } from '../core/heightfield.ts';
import { STOPPED, wiringOf } from '../graph/engine.ts';
import type { NodeProgress } from '../graph/engine.ts';
import { packagesNamedIn } from '../graph/packages.ts';
import { createOutputs } from './outputs.ts';
import { createPackages } from './packages.ts';
import { PackageUses, builtinLibrary, isDefaultOutput } from '../packages/registry.ts';
import type { VersionInfo } from '../packages/registry.ts';
import { packageDirOf, packageId, readManifest } from '../package.ts';
import { renderGeometry } from '../render/raster.ts';
import { encodePNG } from '../render/png.ts';
import { imageFromPNGFile } from '../io/textures.ts';
import { SIDECAR_NAMES, SIDECAR_TEXT } from '../io/sidecars.ts';
import { outputKind } from '../io/kinds.ts';
import { CLI_PATH } from '../host/godot.ts';
import { agentConnection, setUpClaude } from '../web/connect.ts';
import { sidecarFile } from '../host/sidecars.ts';
// the page's guide rules, shared so the page and this server check a marker list the same way
import { MARKER_KINDS as KINDS, MarkerError, parseMarkers as parseMarkerList, boxPoints, mm, pointBounds, quatOfRotate, rotateOf, rotateOfQuat, turnY } from './app/markers.js';

// index.html and app/ sit next to this module (the build copies them to dist/viewer/)
const here = path.dirname(fileURLToPath(import.meta.url));
export const appDir = path.join(here, 'app');
// three.js where Node resolves it: this checkout's node_modules, or the hoisted copy next to an installed package
export const threeDir = (() => {
  try { return path.resolve(path.dirname(fileURLToPath(import.meta.resolve('three'))), '..'); }
  catch { return path.resolve(here, '..', '..', 'node_modules', 'three'); }
})();

export const MIME: Record<string, string> = {
  '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
/** largest file POST /api/inputs accepts */
export const MAX_UPLOAD = 512 * 1024 * 1024;
/** uploads in progress are written next to their target as `.<name>.<n>.part`, then renamed */
const PART_RE = /(^|\/)\.[^/]*\.part$/;

class HttpError extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}

/** A built-in package's outputs in a line, its line-up left out: "7 outputs: bench, bollard, cable …". */
function outputsLine(v: VersionInfo, most = 6): string {
  const names = Object.entries(v.outputs).filter(([, o]) => !isDefaultOutput(v, o)).map(([k]) => k);
  return `${names.length} output${names.length === 1 ? '' : 's'}${names.length ? `: ${names.slice(0, most).join(', ')}${names.length > most ? ' …' : ''}` : ''}`;
}

/** The preview GLB could not be written: the result cooked, the page cannot be shown it (500, {preview: true}). */
class PreviewError extends HttpError {
  constructor(msg: string) { super(500, `preview failed: ${msg}`); }
}
/**
 * The GLB a geometry route serves (previewGLB). Writing it fails as the preview's error, not the cook's, and the stack
 * goes to the server's log (stderr) so the step that failed is named.
 */
async function previewOf(g: Geometry, o: Parameters<typeof previewGLB>[1] = {}): Promise<Uint8Array> {
  try { return await previewGLB(g, o); } catch (e: any) {
    console.error(`preview failed: ${e?.stack ?? e}`);
    throw new PreviewError(String(e?.message ?? e));
  }
}
/** The shape every geometry route serves: the same GLB options as /api/geo; images alone show as textured quads. */
const toGLB = (g: Geometry) => previewOf(g);
const issueText = (e: { node: string; message: string }) => `[${e.node}] ${e.message}`;

/**
 * A dropped file's name as stored in inputs/: a plain basename with its extension. Path separators and ".." are
 * rejected; characters Windows cannot store become "_".
 */
export function inputFileName(raw: string): string {
  const s = raw.normalize('NFC').trim();
  if (!s || /[\\/]/.test(s) || s.includes('..') || s.includes('\0')) throw new HttpError(400, `bad file name ${JSON.stringify(raw)}: give a plain file name, without folders or ".."`);
  let n = s.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!n || n.startsWith('.')) throw new HttpError(400, `bad file name ${JSON.stringify(raw)}: it must not start with "."`);
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  if (n.length > 200) throw new HttpError(400, 'file name longer than 200 characters');
  return n;
}

// ---------------------------------------------------------------- markers
// What a person clicks into the view to direct the agent: "village here" (site), "road along here" (path), "keep this
// area empty" (zone, volume). The page sends the editable list; the server stores it and writes the geometry agents
// read as inputs/markers.json, in the conventions of help topic "inputs" (string attributes name and role).

export const MARKER_KINDS = KINDS as readonly ['site', 'path', 'zone', 'volume'];
export type MarkerKind = (typeof MARKER_KINDS)[number];
/** One marker, in metres, Y-up, world space. */
export interface Marker {
  id: string;
  kind: MarkerKind;
  name: string;
  /** site: its point; path: an open polyline; zone: a closed one; volume: two ground corners before its turn */
  points: [number, number, number][];
  /** XYZ in degrees for a site; Y only for a volume */
  rotate?: [number, number, number];
  /** site: radius (pscale), default 5 */
  radius?: number;
  /** volume: extent upward from the lower corner's y, default 10 */
  height?: number;
}
/**
 * A marker list (the POST /api/markers body, or the stored list) checked and normalised by the page's own rules
 * (app/markers.js): names trimmed and unique (ignoring case), the defaults filled in, ids given to markers without
 * one. Throws HttpError 400 naming the problem.
 */
export function parseMarkers(body: unknown): Marker[] {
  try { return parseMarkerList(body); } catch (e: any) { throw e instanceof MarkerError ? new HttpError(400, e.message) : e; }
}

/**
 * The geometry of inputs/markers.json. Sites are points with name, role "site", pscale = radius and orient;
 * paths are open polylines, zones closed ones facing up, volumes closed boxes of 6 quads facing out; those carry prim
 * name and role.
 */
export function markersGeometry(list: Marker[]): Geometry {
  const b = new GeoBuilder();
  for (const m of list) {
    if (m.kind === 'site') {
      const [x, y, z] = m.points[0];
      const p = b.addPoint(x, y, z);
      b.attrib('point', 'name', 1, 'string').set(p, m.name);
      b.attrib('point', 'role', 1, 'string').set(p, 'site');
      b.attrib('point', 'pscale').set(p, m.radius ?? 5);
      b.attrib('point', 'orient', 4).set(p, quatOfRotate(rotateOf(m)));
      continue;
    }
    const prims: number[] = [];
    if (m.kind === 'volume') {
      // corner (i, j, k) is point base + 4i + 2j + k, at the low (0) or high (1) side of x, y, z
      const base = b.numPoints;
      for (const [x, y, z] of boxPoints(m)) b.addPoint(x, y, z);
      // the box node's winding: counter-clockwise seen from outside
      for (let ax = 0; ax < 3; ax++) for (const s of [0, 1]) {
        const u = (ax + 1) % 3, v = (ax + 2) % 3;
        const quad = [[0, 0], [1, 0], [1, 1], [0, 1]];
        if (!s) quad.reverse();
        prims.push(b.addPrim(quad.map(([cu, cv]) => { const c3 = [0, 0, 0]; c3[ax] = s; c3[u] = cu; c3[v] = cv; return base + 4 * c3[0] + 2 * c3[1] + c3[2]; })));
      }
    } else {
      let pts = m.points;
      if (m.kind === 'zone') {
        // drawn either way round; stored counter-clockwise seen from above, so the polygon faces up (+Y)
        let ny = 0;
        for (let k = 0; k < pts.length; k++) { const p = pts[k], q = pts[(k + 1) % pts.length]; ny += (p[2] - q[2]) * (p[0] + q[0]); }
        if (ny < 0) pts = pts.slice().reverse();
      }
      prims.push(b.addPrim(pts.map(([x, y, z]) => b.addPoint(x, y, z)), m.kind === 'zone'));
    }
    for (const pr of prims) {
      b.attrib('prim', 'name', 1, 'string').set(pr, m.name);
      b.attrib('prim', 'role', 1, 'string').set(pr, m.kind);
    }
  }
  return b.build();
}

/** Recover the yaw from a ground edge of an upright box. Other shapes keep their world bounds. */
function volumeFromFaces(faces: Marker['points'][]): Pick<Marker, 'points' | 'height' | 'rotate'> {
  const world = faces.flat(), { lo, hi } = pointBounds(world);
  const height = hi[1] - lo[1], floor = lo[1];
  const volume: Pick<Marker, 'points' | 'height' | 'rotate'> = {
    points: [[lo[0], floor, lo[2]], [hi[0], floor, hi[2]]],
    ...(height > 0 ? { height } : {}),
  };
  const eps = 1e-8 + 32 * Number.EPSILON * Math.max(...lo.map(Math.abs), ...hi.map(Math.abs));
  let turn = 0, longest = 0;
  for (const face of faces) for (let i = 0; i < face.length; i++) {
    const a = face[i], b = face[(i + 1) % face.length];
    if (Math.abs(a[1] - floor) > eps || Math.abs(b[1] - floor) > eps) continue;
    const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
    if (length <= longest) continue;
    longest = length;
    turn = Math.atan2(-dz, dx) * 180 / Math.PI;
  }
  // Either horizontal axis, in either direction, gives the same turn modulo a quarter turn.
  turn -= 90 * Math.ceil((turn - 45) / 90);
  if (Math.abs(turn) < 1e-10) return volume;
  if (mm(turn) === -45) turn += 90;

  const centre = lo.map((v: number, axis: number) => (v + hi[axis]) / 2);
  const local = world.map((p) => turnY(p, centre, -turn));
  const box = pointBounds(local);
  const corners = boxPoints({ points: [box.lo, box.hi], height });
  const near = (a: number[], b: number[]) => a.every((v, axis) => Math.abs(v - b[axis]) <= eps);
  if (!local.every((p) => corners.some((q: number[]) => near(p, q))) || !corners.every((q: number[]) => local.some((p) => near(p, q)))) return volume;

  const [x0, y, z0] = box.lo.map(mm), [x1, , z1] = box.hi.map(mm);
  if (x0 === x1 || z0 === z1) return volume;
  volume.points = [[x0, y, z0], [x1, y, z1]];
  const angle = mm(turn);
  if (angle) volume.rotate = [0, angle, 0];
  return volume;
}

/**
 * The guides an inputs/markers.json holds, read back from its geometry (markersGeometry's conventions): points with
 * role "site", prims with role "path" (open), "zone" (closed) and "volume" (its quads, by name: the box's lower corners
 * and height). Elements with another role, or none, are not guides. For a markers.json written by hand or by an agent.
 */
export function markersFromGeometry(g: Geometry): Marker[] {
  const str = (cls: 'point' | 'prim', n: string, i: number) => { const a = cls === 'point' ? g.points.get(n) : g.prims.get(n); return a && a.type === 'string' ? String(a.get(i) ?? '') : ''; };
  const ps = g.points.get('pscale'), orient = g.points.get('orient');
  const P = (i: number): [number, number, number] => [g.P[i * 3], g.P[i * 3 + 1], g.P[i * 3 + 2]];
  const out: Marker[] = [];
  const used = new Uint8Array(g.numPoints);
  for (let v = 0; v < g.numVertices; v++) used[g.vertexPoint[v]] = 1;
  for (let i = 0; i < g.numPoints; i++) {
    if (used[i] || str('point', 'role', i) !== 'site') continue;
    const r = ps ? Number(ps.get(i)) : NaN;
    const q = orient?.get(i);
    const rotate: Marker['rotate'] = Array.isArray(q) && q.length === 4 ? rotateOfQuat(q) : undefined;
    out.push({ id: `m${out.length + 1}`, kind: 'site', name: str('point', 'name', i), points: [P(i)],
      ...(rotate?.some((v) => v !== 0) ? { rotate } : {}), ...(r > 0 ? { radius: r } : {}) });
  }
  const boxes = new Map<string, Marker['points'][]>();
  for (let p = 0; p < g.numPrims; p++) {
    const role = str('prim', 'role', p), name = str('prim', 'name', p);
    const pts = Array.from(g.vertexPoint.subarray(g.primStart[p], g.primStart[p + 1]), P);
    if (role === 'path' && !g.primClosed[p]) out.push({ id: `m${out.length + 1}`, kind: 'path', name, points: pts });
    else if (role === 'zone' && g.primClosed[p]) out.push({ id: `m${out.length + 1}`, kind: 'zone', name, points: pts });
    else if (role === 'volume') { let l = boxes.get(name); if (!l) boxes.set(name, (l = [])); l.push(pts); }
  }
  for (const [name, faces] of boxes) out.push({ id: `m${out.length + 1}`, kind: 'volume', name, ...volumeFromFaces(faces) });
  return out;
}

interface VarsBody {
  ok: boolean; ms: number; errors: string[];
  savedAt?: number;
  notSaved?: string;
  /** the values the controls show (the graph's vars with the session's over them), the graph's own, the session's names */
  vars?: Record<string, any>; graphVars?: Record<string, any>; overrides?: string[];
  /** the cook was stopped (POST /api/cook/stop) at this node */
  stopped?: string;
}
interface VarsReply { status: number; body: VarsBody }
interface VarsBatch { vars: Record<string, any>; waiters: ((r: VarsReply) => void)[] }

export interface ViewerOptions {
  /**
   * Where the inputs folder is, in words that follow "inputs/" on the page: `topotopo view` passes "beside house.json".
   * Default: "in the package" (or the folder that holds it, when the package was given another inputs folder).
   */
  inputsWhere?: string;
  /**
   * The graph file a graph comes from when it is not the package's own (`topotopo view`: viewGraphFile). The
   * controls then set session values over that graph (Session.sessionVars) instead of editing it: they survive
   * reloads of the file, show where they differ from it, and POST /api/vars/save writes them into its vars. Export
   * targets set on the page go into the file. Both are minimal edits of its text.
   */
  source?: GraphSource;
}

/** A running viewer: its URL, the open pages (SSE clients), a session swap, and close. */
export interface Viewer {
  url: string;
  /** pages open now (event-stream connections) */
  clients: () => number;
  /** resolves when no export is under way (an editor that is asked to end waits for it) */
  idle: () => Promise<void>;
  /** work still in progress, and when the last page disconnected */
  idleState: () => { busy: boolean; lastPageClosed: number };
  /**
   * Show another package (the MCP workspace tool's open): the routes serve it from now on and every open page
   * reconnects and reloads, so the URL stays the same.
   */
  setSession: (ws: Session) => void;
  /** what a change in a package's working folder sets off, without waiting for the file watchers (tests) */
  pokePackages: (pkg?: string, rel?: string) => void;
  close: () => void;
}

export async function startViewer(ws: Session, port = Number(process.env.TOPOTOPO_PORT ?? 7341), opts: ViewerOptions = {}): Promise<Viewer> {
  const instanceId = randomUUID(), reopen = process.env.TOPOTOPO_EDITOR_REOPEN || null;
  // a built-in package's try copy, which the web app started (TOPOTOPO_EDITOR_TRY): the page offers Save as there
  const tryId = process.env.TOPOTOPO_EDITOR_TRY, web = process.env.TOPOTOPO_WEB_URL;
  const tried = tryId && web && /^[a-z0-9][a-z0-9_-]*$/.test(tryId) ? { saveAs: new URL(`/new-package?try=${encodeURIComponent(tryId)}`, web).href } : null;
  const desktopEngine = process.env.TOPOTOPO_EDITOR_SESSION === '1' ? { node: process.execPath, cli: CLI_PATH } : null;
  let connectKey = randomUUID();
  const clients = new Set<http.ServerResponse>();
  let lastPageClosed = 0, activeRequests = 0;
  const broadcast = (ev: object) => {
    const msg = `data: ${JSON.stringify(ev)}\n\n`;
    for (const c of clients) c.write(msg);
  };
  // a graph changed: after a stop the page keeps the geometry it has instead of fetching (and cooking) it again
  const graphChanged = (ev: { graph: string; version: number }) => broadcast({ ...ev, ...(ws.held(ev.graph) ? { stopped: true } : {}) });
  ws.listeners.add(graphChanged);
  /** The package the viewer shows: that of the packages attached to the session, else the one its folder is in. */
  const packageOf = (refresh = false) => {
    const pk = ws.packages instanceof PackageUses ? ws.packages : null;
    if (refresh && pk?.dir) pk.refresh();
    const dir = pk ? pk.dir : packageDirOf(ws.dir);
    let m = pk?.manifest ?? null;
    if (!pk && dir) try { m = readManifest(dir); } catch { /* unreadable: no package to name */ }
    return m && dir ? { id: packageId(dir), title: m.title, description: m.description, graph: m.graph, name: m.name ?? null, dir } : null;
  };
  // TopoTopo's built-in packages, read once: they change only with TopoTopo itself
  let builtin: { name: string; title: string; description: string; version: string | null; outputs: string }[] | null = null;
  /**
   * GET /api/package: the package the viewer shows (null for a folder that is in no package), the folder, the graph
   * file of `topotopo view`, TopoTopo's built-in packages, unreadable graphs and how to connect to the package.
   */
  const packageInfo = () => {
    builtin ??= builtinLibrary().map((b) => {
      const v = b.versions.at(-1);
      return { name: b.name, title: b.manifest.title, description: b.manifest.description, version: v?.version ?? null, outputs: v ? outputsLine(v) : '0 outputs' };
    });
    const pkg = packageOf(true);
    const connect = pkg && !opts.source && !tried ? {
      ...agentConnection(desktopEngine, pkg.dir),
      addKey: connectKey,
    } : null;
    return { package: pkg, folder: ws.dir, file: opts.source?.label ?? null, builtin, unread: [...ws.unread, ...(opts.source?.unread ? [opts.source.unread] : [])], connect, instanceId, reopen, tried };
  };
  // the package's default graph cooks its cards first
  const makeOutputs = () => createOutputs(ws, () => broadcast({ outputs: true }), { source: opts.source, first: () => packageOf()?.graph });
  let outputs = makeOutputs();
  const makePackages = () => createPackages(ws, broadcast);
  let packages = makePackages();

  // ---------------------------------------------------------------- the state of the cooks
  // {cook: {graph, running, last}} events: each node of the graph as it starts (before it can hold the thread for
  // long: the session yields there), the rest of the progress at most every 100 ms, the end at once. A cook that
  // only finds cached results is announced only when it lasts past 120 ms.
  const sessionMode = (graph: string) => opts.source?.graph === graph;
  const cookState = (graph: string) => {
    const last = ws.lastCook.get(graph);
    return { running: ws.activity(graph), last: last ? { ...last, error: last.error ? { node: last.error.node, message: last.error.message } : undefined } : null };
  };
  const cookTimers = new Map<string, ReturnType<typeof setTimeout>>(), cookSent = new Map<string, { at: number; running: boolean; last: string }>();
  const sendCook = (graph: string) => {
    cookTimers.delete(graph);
    const state = cookState(graph), sent = cookSent.get(graph), last = JSON.stringify(state.last);
    if (!state.running && !sent?.running && sent?.last === last) return;
    cookSent.set(graph, { at: performance.now(), running: !!state.running, last });
    broadcast({ cook: { graph, ...state } });
  };
  const onActivity = (graph: string, ev?: NodeProgress) => {
    if (closed) return;
    if (ev?.phase === 'start' && ev.depth === 0) { clearTimeout(cookTimers.get(graph)); sendCook(graph); return; }
    if (cookTimers.has(graph)) return;
    const sent = cookSent.get(graph), running = !!ws.activity(graph);
    const wait = !running ? 0 : sent?.running ? Math.max(0, 100 - (performance.now() - sent.at)) : 120;
    cookTimers.set(graph, setTimeout(() => sendCook(graph), wait));
  };
  ws.activityListeners.add(onActivity);

  // ---------------------------------------------------------------- inputs/
  let inputsVersion = 0;
  const inputsChanged = () => broadcast({ inputs: ++inputsVersion });
  // an export's sidecar (kind "metadata") says what it is: the page shows it with the file it describes
  const listInputs = () => ws.listInputs().filter((f) => !PART_RE.test(f.path))
    .map((f) => (f.sidecar ? { ...f, about: `${SIDECAR_NAMES[f.sidecar.role]}: ${SIDECAR_TEXT[f.sidecar.role]}` } : f));
  const inputsWhere = () => opts.inputsWhere ?? (path.dirname(ws.inputDir) === ws.dir ? (packageOf() ? 'in the package' : 'in this folder') : `in ${path.dirname(ws.inputDir)}`);
  // Files copied into inputs/ by other means (file manager, an agent) show up too, once the folder exists. The viewer
  // does not make it just to watch it (`topotopo view`'s inputs/ appears with the first drop):
  // uploads and listings start the watch when the folder is there by then.
  let watcher: fs.FSWatcher | null = null, watchTimer: ReturnType<typeof setTimeout> | undefined, closed = false;
  const changed = () => { clearTimeout(watchTimer); watchTimer = setTimeout(inputsChanged, 250); };
  const unwatch = (w = watcher) => { w?.close(); if (watcher === w) watcher = null; };
  const watchInputs = () => {
    if (watcher || closed) return;
    try {
      if (!fs.statSync(ws.inputDir, { throwIfNoEntry: false })?.isDirectory()) return;
      const w = fs.watch(ws.inputDir, { recursive: true }, (_ev, f) => {
        const rel = f ? String(f) : '';
        // The folder itself went away. Windows says so with no error but a stream of events naming it by absolute path,
        // which goes on after the folder is made again. Stop; the listing this change prompts watches a new folder.
        if (path.isAbsolute(rel) || !fs.existsSync(ws.inputDir)) { unwatch(w); changed(); return; }
        if (!PART_RE.test(rel.split(path.sep).join('/'))) changed();
      });
      w.on('error', () => { unwatch(w); changed(); });
      w.unref();
      watcher = w;
    } catch { /* no watch: uploads through the viewer still notify */ }
  };
  // The editor makes the package's own inputs/ when it opens (people open that folder to drop reference files in); a
  // folder given to the session (`topotopo view`) is made by the first file written into it.
  const openInputs = () => { if (path.dirname(ws.inputDir) === ws.dir) ws.makeFolder(ws.inputDir); };
  openInputs();
  watchInputs();

  /** `path` query of /api/input*: a file below inputs/ (posix, relative). */
  const inputPath = (raw: string | null): { rel: string; abs: string } => {
    const rel = (raw ?? '').replace(/\\/g, '/');
    const parts = rel.split('/');
    if (!rel || rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || parts.some((s) => s === '' || s === '.' || s === '..'))
      throw new HttpError(400, `bad input path ${JSON.stringify(raw)}: give a path relative to inputs/ as GET /api/inputs lists it`);
    const root = path.resolve(ws.inputDir);
    const abs = path.resolve(root, ...parts);
    if (!abs.startsWith(root + path.sep)) throw new HttpError(400, `input path ${JSON.stringify(raw)} leaves inputs/`);
    if (!fs.statSync(abs, { throwIfNoEntry: false })?.isFile()) throw new HttpError(404, `no input "${rel}" (GET /api/inputs lists them)`);
    const realRelative = path.relative(fs.realpathSync(root), fs.realpathSync(abs));
    if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) throw new HttpError(400, 'input path leaves inputs/');
    return { rel, abs };
  };

  const inputThumbs = new Map<string, Promise<Uint8Array>>();
  const imageType = (p: string) => ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' })[path.extname(p).toLowerCase()];
  /** The one-node graph that loads an input. */
  const inputGraph = (rel: string, abs: string): GraphSpec => {
    // "inputs/<rel>", the path a graph's file node uses, resolves against the host's base directory: the folder that
    // holds inputs/ under the MCP server (its folder) and under `topotopo view` (the graph file's folder). A
    // session whose engine resolves paths elsewhere (an embedding app, a test) gets the absolute path.
    const ref = `inputs/${rel}`;
    const p = path.resolve(ws.engine.host.resolvePath(ref)) === abs ? ref : abs;
    return { nodes: { f: { type: 'file', params: { path: p } } }, output: 'f' };
  };

  const upload = async (req: http.IncomingMessage, u: URL): Promise<{ status: number; body: object }> => {
    const name = inputFileName(u.searchParams.get('name') ?? '');
    const overwrite = u.searchParams.get('overwrite') === '1';
    const root = path.resolve(ws.inputDir);
    const dest = path.join(root, name);
    if (path.dirname(dest) !== root) throw new HttpError(400, `bad file name "${name}"`);
    const len = Number(req.headers['content-length']);
    if (len > MAX_UPLOAD) throw new HttpError(413, `${name} is ${(len / 2 ** 20).toFixed(0)} MB; uploads are limited to ${MAX_UPLOAD / 2 ** 20} MB`);
    const exists = () => fs.existsSync(dest);
    const conflict = { status: 409, body: { ok: false, exists: true, path: name, error: `inputs/${name} exists (overwrite=1 replaces it)` } };
    if (!overwrite && exists()) return conflict;
    // the first drop makes the folder (again, after it was deleted): a watch from before is on a folder that is gone
    if (fs.mkdirSync(root, { recursive: true }) !== undefined) unwatch();
    const part = path.join(root, `.${name}.${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.part`);
    let n = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) { n += chunk.length; cb(n > MAX_UPLOAD ? new HttpError(413, `uploads are limited to ${MAX_UPLOAD / 2 ** 20} MB`) : null, chunk); },
    });
    try {
      await pipeline(req, limit, fs.createWriteStream(part, { flags: 'wx' }));
      if (!overwrite && exists()) { fs.rmSync(part, { force: true }); return conflict; }
      fs.renameSync(part, dest);
    } catch (e) {
      fs.rmSync(part, { force: true });
      throw e;
    }
    watchInputs();
    inputsChanged();
    return { status: 200, body: { ok: true, path: name, size: n } };
  };

  // ---------------------------------------------------------------- markers
  // The editable list is inputs/.markers.json (a dot-file: not listed, not read by agents); the geometry is
  // inputs/markers.json. An empty list removes both.
  const markersListFile = () => path.join(ws.inputDir, '.markers.json');
  const markersGeoFile = () => path.join(ws.inputDir, 'markers.json');
  /** Written as a dot-file next to the target and renamed, so readers never see half a file. */
  const writeAtomic = (file: string, data: string | Uint8Array) => {
    const part = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.part`);
    try { fs.writeFileSync(part, data); fs.renameSync(part, file); } catch (e) { fs.rmSync(part, { force: true }); throw e; }
  };
  const mtime = (f: string) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? null;
  const loadMarkers = (): { markers: Marker[]; error?: string } => {
    // the list the page saved, unless markers.json was written after it (by hand or by an agent) or there is none:
    // then the guides markers.json holds, as geometry or as the page's own list ({"markers": [...]})
    const listAt = mtime(markersListFile()), geoAt = mtime(markersGeoFile());
    if (listAt !== null && (geoAt === null || geoAt <= listAt)) {
      let text: string;
      try { text = fs.readFileSync(markersListFile(), 'utf8'); } catch { return { markers: [] }; }
      try { return { markers: parseMarkers(JSON.parse(text)) }; }
      catch (e: any) { return { markers: [], error: `inputs/.markers.json is unreadable (${e.message}); saving markers replaces it` }; }
    }
    if (geoAt === null) return { markers: [] };
    try {
      const j = JSON.parse(fs.readFileSync(markersGeoFile(), 'utf8'));
      if (Array.isArray(j?.markers)) {
        // the page's list format in markers.json: stored as the page stores it, so agents read geometry there again
        const list = parseMarkers(j);
        saveMarkers(list);
        return { markers: list };
      }
      const list = parseMarkers({ markers: markersFromGeometry(geoFromJSON(j)) });
      // Reading guide geometry must not dirty a newly opened desktop document.
      if (list.length && process.env.TOPOTOPO_EDITOR_SESSION !== '1') writeAtomic(markersListFile(), JSON.stringify({ markers: list }, null, 1));
      return { markers: list };
    } catch (e: any) { return { markers: [], error: `inputs/markers.json holds no guides the viewer can read (${e.message}); saving markers replaces it` }; }
  };
  const saveMarkers = (list: Marker[]) => {
    let counts = { points: 0, prims: 0 };
    if (!list.length) for (const f of [markersGeoFile(), markersListFile()]) fs.rmSync(f, { force: true });
    else {
      const g = markersGeometry(list);
      counts = { points: g.numPoints, prims: g.numPrims };
      // as for an upload: the first marker makes the folder (again, after it was deleted), and a watch from before is
      // on a folder that is gone
      if (fs.mkdirSync(ws.inputDir, { recursive: true }) !== undefined) unwatch();
      writeAtomic(markersGeoFile(), exportGeometry(g, 'json'));
      writeAtomic(markersListFile(), JSON.stringify({ markers: list }, null, 1));
    }
    const savedAt = Date.now();
    watchInputs();
    inputsChanged();
    return { ok: true, count: list.length, path: list.length ? 'markers.json' : null, ...counts, savedAt };
  };

  // ---------------------------------------------------------------- POST /api/vars
  // One cook at a time per graph. A request that arrives while one runs stops it at its next node boundary (the
  // latest value wins; values in between may never cook); the waiting requests are merged (the latest value of each
  // var wins) and applied by a single further cook. Every request is answered once its values are applied, or when a
  // stop (POST /api/cook/stop) ends the cook. Over a graph file the values are session values, set at once; in a
  // package they edit the stored graph (an agent reads them there).
  const varQueues = new Map<string, { busy: boolean; next: VarsBatch | null }>();
  const varsState = (name: string, session = ws) => {
    const g = session.graphs.get(name);
    return { vars: g ? session.effectiveGraph(name).vars ?? {} : {}, graphVars: g?.vars ?? {}, overrides: Object.keys(session.sessionVars(name)) };
  };
  const reply = (name: string, report: { ok: boolean; ms: number; errors: { node: string; message: string }[]; stopped?: string }, session = ws): VarsReply =>
    ({ status: 200, body: { ok: report.ok, ms: report.ms, errors: report.errors.map(issueText), ...varsState(name, session), ...(report.stopped ? { stopped: report.stopped } : {}) } });
  /** Session values a request sets, checked against the graph: its own vars only, and a graph that still validates. */
  const sessionErrors = (name: string, vars: Record<string, any>): string[] => {
    const g = ws.getGraph(name);
    const unknown = Object.keys(vars).filter((k) => varDeclaration(g, k) === null);
    if (unknown.length) return [`graph ${name} has no var ${unknown.map((k) => JSON.stringify(k)).join(', ')}: the controls set the graph's own vars`];
    const trial = { ...(ws.effectiveGraph(name).vars ?? {}) };
    for (const [k, v] of Object.entries(vars)) {
      const back = graphVarValue(g, k);
      if (v !== null) trial[k] = v; else if (back === undefined) delete trial[k]; else trial[k] = back;
    }
    // nothing is written yet: a package the graph names for the first time counts as the version its first use adds
    const tried = { ...g, vars: trial };
    return ws.engine.validate(tried, '', ws.dryScope(tried).scope).errors.map(issueText);
  };
  const applyBatch = async (name: string, b: VarsBatch, stopAt?: string): Promise<VarsReply> => {
    if (!ws.graphs.get(name)) return { status: 404, body: { ok: false, ms: 0, errors: [`no graph ${name}`] } };
    if (sessionMode(name)) {
      const report = await ws.cook(name, undefined, undefined, { kind: 'edit' });
      if (!report.stopped) ws.bump(name);
      return reply(name, report);
    }
    const session = ws, before = session.getGraph(name);
    const writtenAt = () => session.graphs.get(name) === before ? undefined : Math.trunc(fs.statSync(session.graphFile(name)).mtimeMs);
    let savedAt: number | undefined;
    try {
      const edit = session.edit(name, [{ op: 'vars', vars: b.vars }], { kind: 'edit', ...(stopAt ? { signal: { aborted: true } } : {}) });
      // edit stores the graph synchronously, before yielding to its cook. Take the file's write time while it is ours.
      savedAt = writtenAt();
      const { report } = await edit;
      const r = reply(name, stopAt ? { ...report, ok: false, stopped: stopAt } : report, session);
      r.body.savedAt = savedAt ?? writtenAt();
      return r;
    } catch (e: any) {
      // rejected edits carry their issues (one string each); op errors are plain messages
      const errors = Array.isArray(e?.errors) ? e.errors.map(issueText) : [String(e?.message ?? e)];
      return savedAt === undefined
        // a value the graph refuses was never meant to be stored: only a write that failed leaves the package unsaved
        ? { status: 400, body: { ok: false, ms: 0, errors, ...(Array.isArray(e?.errors) ? {} : { notSaved: errors.join('; ') }), ...varsState(name, session) } }
        : { status: 200, body: { ok: false, ms: 0, errors, savedAt, ...varsState(name, session) } };
    }
  };
  const applyVars = (name: string, vars: Record<string, any>) => new Promise<VarsReply>((resolve) => {
    if (sessionMode(name)) {
      const errors = sessionErrors(name, vars);
      if (errors.length) return resolve({ status: 400, body: { ok: false, ms: 0, errors } });
      ws.setSessionVars(name, vars);
    }
    let q = varQueues.get(name);
    if (!q) varQueues.set(name, q = { busy: false, next: null });
    if (q.next) { Object.assign(q.next.vars, vars); q.next.waiters.push(resolve); }
    else q.next = { vars: { ...vars }, waiters: [resolve] };
    // the latest value wins: the cook of the values before (and the previews of them) stop at their next node boundary
    if (q.busy) { ws.stop(name, ['edit', 'preview'], { superseded: true }); return; }
    q.busy = true;
    const session = ws;
    (async () => {
      try {
        while (q.next) {
          const b = q.next;
          q.next = null;
          if (ws !== session) {
            const reason = 'the package changed';
            for (const w of b.waiters) w({ status: 409, body: { ok: false, ms: 0, errors: [reason], notSaved: reason } });
            break;
          }
          const r = await applyBatch(name, b).catch((e: any): VarsReply => ({ status: 500, body: { ok: false, ms: 0, errors: [String(e?.message ?? e)] } }));
          // superseded: its values are in the batch that came after it, and that cook answers its requests too
          const later = q.next as VarsBatch | null;
          if (r.body.stopped && later) {
            if (sessionMode(name) || r.body.savedAt === undefined) later.vars = { ...b.vars, ...later.vars };
            // If the next write fails, the values already stored by this batch are still saved.
            const waiters = r.body.savedAt === undefined ? b.waiters
              : b.waiters.map((w) => (next: VarsReply) => w(next.body.savedAt === undefined ? r : next));
            later.waiters.unshift(...waiters);
            continue;
          }
          for (const w of b.waiters) w(r);
        }
      } finally { q.busy = false; }
    })();
  });
  /** POST /api/cook/stop: stop every cook of the graph, including the cook of the values waiting to be saved. */
  const stopCooks = (name: string) => {
    const n = ws.stop(name);
    const q = varQueues.get(name), waiting = q?.next;
    if (q) q.next = null;
    if (waiting) {
      const at = ws.activity(name)?.node ?? ws.engine.findOutput(ws.getGraph(name)).name;
      if (sessionMode(name)) {
        const r: VarsReply = { status: 200, body: { ok: false, ms: 0, errors: [], ...varsState(name), stopped: at } };
        for (const w of waiting.waiters) w(r);
      } else {
        // The edit saves and validates as usual, but its pre-stopped cook runs no nodes.
        void applyBatch(name, waiting, at).then((r) => { for (const w of waiting.waiters) w(r); });
      }
    }
    // nothing cooks it again on its own until the graph or a value changes
    if (n || waiting) ws.hold(name);
    return { ok: true, stopping: n > 0 };
  };
  /** POST /api/vars/save: the session values into the graph file's vars; the graph holds them from now on. */
  const saveVars = (name: string) => {
    const src = opts.source;
    if (!src || src.graph !== name) throw new HttpError(400, sessionMode(name)
      ? 'this viewer cannot write the graph file: start it with `topotopo view <graph.json>` to save values'
      : `graph ${name} is the package's own: its values are saved as they change`);
    const values = ws.sessionVars(name), names = Object.keys(values);
    if (names.length) {
      try { src.save(names.map((k) => ({ path: ['vars', k], value: values[k] }))); }
      catch (e: any) { throw new HttpError(500, `could not write ${src.label}: ${e?.message ?? e}`); }
      ws.bump(name);
    }
    return { ok: true, saved: names, file: src.label, ...varsState(name) };
  };
  const readJSON = (req: http.IncomingMessage, max = 4 << 20) => new Promise<any>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on('data', (c: Buffer) => { n += c.length; if (n <= max) chunks.push(c); });
    req.on('end', () => {
      if (n > max) return reject(new HttpError(413, `request body over ${max >> 20} MB`));
      const s = Buffer.concat(chunks).toString('utf8');
      try { resolve(s.trim() ? JSON.parse(s) : {}); } catch (e: any) { reject(new HttpError(400, `body is not JSON: ${e.message}`)); }
    });
    req.on('error', reject);
  });

  // ---------------------------------------------------------------- routes
  const server = http.createServer(async (req, res) => {
    const send = (code: number, body: string | Uint8Array, type = 'text/plain; charset=utf-8') => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    const json = (code: number, body: unknown) => send(code, JSON.stringify(body), MIME['.json']);
    let route = '';
    // Count work through the end of its request, including an export's writes after the cook.
    activeRequests++;
    try {
      // DNS rebinding: only requests addressed to this server; cross-site writes: only from this server's own page
      const host = String(req.headers.host ?? '');
      if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return json(403, { error: `unexpected Host "${host}"` });
      const origin = req.headers.origin;
      if (req.method !== 'GET' && req.method !== 'HEAD' && origin !== undefined && origin !== `http://${host}`) return json(403, { error: `cross-origin ${req.method} refused (${origin})` });
      const u = new URL(req.url ?? '/', 'http://localhost');
      route = u.pathname;
      if (await outputs.handle(req, res, u, readJSON)) return;
      if (await packages.handle(req, res, u, readJSON)) return;
      if (u.pathname === '/' || u.pathname === '/index.html') return send(200, fs.readFileSync(path.join(here, 'index.html')), MIME['.html']);
      // the page's modules and style sheet
      if (u.pathname.startsWith('/app/')) {
        const p = path.resolve(appDir, decodeURIComponent(u.pathname.slice('/app/'.length)));
        if (!p.startsWith(appDir + path.sep) || !fs.statSync(p, { throwIfNoEntry: false })?.isFile()) return send(404, 'not found');
        return send(200, fs.readFileSync(p), MIME[path.extname(p)] ?? 'application/octet-stream');
      }
      if (u.pathname.startsWith('/vendor/three/')) {
        const rel = decodeURIComponent(u.pathname.slice('/vendor/three/'.length));
        const p = path.resolve(threeDir, rel);
        if (!p.startsWith(threeDir + path.sep) || !fs.existsSync(p)) return send(404, 'not found');
        return send(200, fs.readFileSync(p), MIME[path.extname(p)] ?? 'application/octet-stream');
      }
      if (u.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': hello\n\n');
        clients.add(res);
        req.on('close', () => { if (clients.delete(res) && !clients.size) lastPageClosed = Date.now(); });
        return;
      }
      if (u.pathname === '/api/package') return json(200, packageInfo());
      if (u.pathname === '/api/portable') {
        if (req.method !== 'POST') return json(405, { error: 'Use Save in the editor.' });
        if (origin !== `http://${host}` || req.headers['x-topotopo-copy'] !== connectKey) {
          return json(403, { error: 'Reload this project to save a copy.' });
        }
        const pkg = packageOf(true);
        if (!pkg || opts.source || tried) return json(400, { error: 'Open a local .topo project to save a copy.' });
        try {
          const archive = portableBytes(pkg.dir, u.searchParams.get('bakes') === '1');
          res.setHeader('content-disposition', 'attachment; filename="project.topo"');
          return send(200, archive, 'application/zip');
        } catch (e) { return json(400, { error: (e as Error).message }); }
      }
      if (u.pathname === '/api/connect/claude') {
        if (req.method !== 'POST') return json(405, { message: 'Use Add to Claude Code in the editor.' });
        if (origin !== `http://${host}` || req.headers['x-topotopo-connect'] !== connectKey) {
          return json(403, { message: 'Open the connection panel in the editor and try again.' });
        }
        const pkg = packageOf();
        if (!pkg || opts.source) return json(404, { message: 'Open a package to add TopoTopo to Claude Code.' });
        const { status, message } = setUpClaude(pkg.dir, agentConnection(desktopEngine, pkg.dir).server);
        return json(status, { ok: status === 200, message });
      }
      if (u.pathname === '/api/graphs') {
        const out = [...ws.graphs].map(([name, g]) => {
          const last = ws.lastReport.get(name);
          return {
            // a cook that failed validation (a package update the graph must follow) has no target
            name, output: last?.target || g.output || null, version: ws.versions.get(name) ?? 0,
            // vars: what the controls show; graphVars: the graph's own; overrides: the session values among them
            ...varsState(name), params: g.params ?? {},
            // "file": the controls set session values over a graph file (saveable when it names the file); "package":
            // they edit the stored graph
            mode: sessionMode(name) ? 'file' : 'package', file: opts.source?.graph === name ? opts.source.label : null,
            cook: cookState(name),
            nodes: Object.entries(g.nodes).map(([n, spec]) => {
              const def = ws.engine.resolveDef(spec.type);
              const r = last?.results.get(n);
              // the packages it names, as its type or in its nested graphs: the Scene tree marks those with an update
              const named = packagesNamedIn({ nodes: { [n]: spec } });
              // its error: from its cook, or from the graph's validation (a slider a package version does not have)
              const error = r?.error?.message ?? (last && !last.ok ? last.errors.find((e) => e.node === n)?.message : undefined) ?? null;
              return { name: n, type: spec.type, in: def ? wiringOf(spec, def).list : [], error, ms: r?.ms ?? null, ...(named.length ? { packages: named } : {}) };
            }),
          };
        });
        return json(200, out);
      }
      // the last cook of a graph, for the page's status bar: cook time, errors and warnings
      if (u.pathname === '/api/report') {
        const name = u.searchParams.get('graph') ?? 'main';
        if (!ws.graphs.has(name)) return json(404, { error: `no graph ${name}` });
        const r = ws.lastReport.get(name), version = ws.versions.get(name) ?? 0;
        if (!r) return json(200, { graph: name, version, cooked: false });
        return json(200, { graph: name, version, cooked: true, target: r.target, ok: r.ok, ms: r.ms, errors: r.errors.map(issueText), warnings: r.warnings.map(issueText) });
      }
      if (u.pathname === '/api/vars') {
        if (req.method !== 'POST') return json(405, { ok: false, ms: 0, errors: ['POST {"vars": {...}}'] });
        const name = u.searchParams.get('graph') ?? 'main';
        const body = await readJSON(req);
        const vars = body?.vars ?? {};
        if (!vars || typeof vars !== 'object' || Array.isArray(vars)) throw new HttpError(400, '"vars" must be an object {name: value}');
        if (!ws.graphs.has(name)) return json(404, { ok: false, ms: 0, errors: [`no graph ${name}`] });
        const r = await applyVars(name, vars);
        return json(r.status, r.body);
      }
      if (u.pathname === '/api/vars/save' || u.pathname === '/api/cook/stop') {
        if (req.method !== 'POST') throw new HttpError(405, 'POST required');
        const name = u.searchParams.get('graph') ?? 'main';
        const body = await readJSON(req);
        if (!ws.graphs.has(name)) throw new HttpError(404, `no graph ${name}`);
        if (u.pathname === '/api/cook/stop') return json(200, stopCooks(name));
        // the save may carry the values the page shows (some may still be on their way): they are set first
        const vars = body?.vars;
        if (vars !== undefined && (!vars || typeof vars !== 'object' || Array.isArray(vars))) throw new HttpError(400, '"vars" must be an object {name: value}');
        if (vars && Object.keys(vars).length && sessionMode(name)) {
          const errors = sessionErrors(name, vars);
          if (errors.length) throw new HttpError(400, errors.join('; '));
          ws.setSessionVars(name, vars);
        }
        return json(200, saveVars(name));
      }
      if (u.pathname === '/api/inputs') {
        if (req.method === 'POST') { const r = await upload(req, u); return json(r.status, r.body); }
        watchInputs();
        return json(200, listInputs());
      }
      // where dropped files go: the absolute folder, and in words for the page ("beside house.json")
      if (u.pathname === '/api/inputs_dir') return json(200, { dir: ws.inputDir, where: inputsWhere() });
      if (u.pathname === '/api/markers') {
        if (req.method === 'POST') return json(200, saveMarkers(parseMarkers(await readJSON(req))));
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { ok: false, error: 'GET, or POST {"markers": [...]}' });
        return json(200, loadMarkers());
      }
      if (u.pathname === '/api/input_image' || u.pathname === '/api/input_thumb') {
        if (req.method !== 'GET') throw new HttpError(405, 'GET required');
        const { rel, abs } = inputPath(u.searchParams.get('path')), mime = imageType(abs);
        if (mime) return send(200, fs.readFileSync(abs), mime);
        if (u.pathname === '/api/input_image') throw new HttpError(400, 'choose a PNG, JPEG or WebP image');
        if (sidecarFile(abs)) throw new HttpError(400, `inputs/${rel} is an export's sidecar (metadata), not geometry: it has no thumbnail`);
        const stat = fs.statSync(abs), key = `${abs}:${stat.size}:${stat.mtimeMs}`;
        if (!inputThumbs.has(key)) {
          if (inputThumbs.size >= 128) inputThumbs.delete(inputThumbs.keys().next().value!);
          const pending = (async () => {
            await new Promise<void>((resolve) => setImmediate(resolve));
            const r = await ws.engine.cook(inputGraph(rel, abs));
            if (!r.ok || !r.geo) throw new HttpError(422, r.errors.map(issueText).join('\n'));
            const image = renderGeometry(withHeightfieldPreview(r.geo), { size: 160, views: ['persp'], viewLabels: false });
            return encodePNG(image.rgba.subarray(0, image.width * 160 * 4), image.width, 160, (d) => zlib.deflateSync(d));
          })();
          inputThumbs.set(key, pending);
        }
        return send(200, await inputThumbs.get(key)!, 'image/png');
      }
      if (u.pathname === '/api/input' || u.pathname === '/api/input_info') {
        const { rel, abs } = inputPath(u.searchParams.get('path'));
        // an export's sidecar (io/sidecars.ts) is metadata of the file beside it: described, never cooked
        const side = sidecarFile(abs);
        if (side) {
          const what = `${SIDECAR_NAMES[side.role]} of ${side.of ? `inputs/${path.relative(ws.inputDir, side.of).split(path.sep).join('/')}` : 'an export that is not in inputs/'}: ${SIDECAR_TEXT[side.role]}`;
          if (u.pathname === '/api/input_info') return json(200, { path: rel, summary: `${what} (metadata, not geometry)`, metadata: true });
          throw new HttpError(400, `inputs/${rel} is ${what}: metadata, not geometry to show`);
        }
        if (u.pathname === '/api/input_info' && imageType(abs)) {
          let summary = `${imageType(abs)} · ${fs.statSync(abs).size} bytes`;
          // Preserve the existing PNG summary contract without cooking a file-node graph.
          if (path.extname(abs).toLowerCase() === '.png') {
            const geo = new GeoBuilder().build(); geo.volumes.push(imageFromPNGFile(fs.readFileSync(abs), abs)); summary = summarize(geo);
          }
          return json(200, { path: rel, summary, image: true });
        }
        const r = await ws.engine.cook(inputGraph(rel, abs));
        if (!r.ok || !r.geo) return json(500, { error: r.errors.map(issueText).join('\n') });
        if (u.pathname === '/api/input_info') return json(200, { path: rel, summary: summarize(r.geo), ms: r.ms });
        return send(200, await toGLB(r.geo), MIME['.glb']);
      }
      if (u.pathname === '/api/geo' || u.pathname === '/api/info') {
        const name = u.searchParams.get('graph') ?? 'main';
        const g = ws.graphs.get(name);
        if (!g) return send(404, JSON.stringify({ error: `no graph ${name}` }), MIME['.json']);
        // a preview with the session values; the output by name, so it never counts as the graph's own cook (lastCook).
        // After a stop the output is the last finished cook's: asking for it does not cook again what was stopped.
        const last = ws.lastReport.get(name);
        const node = u.searchParams.get('node') || ws.engine.findOutput(g).name;
        const r = !u.searchParams.get('node') && ws.held(name) && last?.ok && last.target === node ? last : await ws.cook(name, node, undefined, { kind: 'preview' });
        if (r.stopped) return send(409, JSON.stringify({ error: `${STOPPED} at ${r.stopped}`, stopped: r.stopped }), MIME['.json']);
        if (!r.ok || !r.geo) return send(500, JSON.stringify({ error: r.errors.map(issueText).join('\n') }), MIME['.json']);
        // info: what it is (io/kinds.ts), for the properties and their heightfield layer picker
        if (u.pathname === '/api/info') return send(200, JSON.stringify({ target: r.target, summary: summarize(r.geo), ms: r.ms, about: outputKind(r.geo) }), MIME['.json']);
        // heightfields: the layer drawn in red (the page's layer picker; the mask by default) and the terrain detail (the
        // page's setting: quads per side, "preview" or "full")
        return send(200, await previewOf(r.geo, { heightfieldLayer: u.searchParams.get('heightfield_layer') || undefined, heightfieldRes: heightfieldRes(u.searchParams.get('heightfield_res')) }), MIME['.glb']);
      }
      send(404, 'not found');
    } catch (e: any) {
      if (res.headersSent || res.destroyed) return;
      const status = e instanceof HttpError ? e.status : 500;
      const msg = String(e?.message ?? e);
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(status === 413 ? { connection: 'close' } : {}) });
      res.end(JSON.stringify(route === '/api/vars' ? { ok: false, ms: 0, errors: [msg] } : { ok: false, error: msg, ...(e instanceof PreviewError ? { preview: true } : {}) }));
    } finally {
      activeRequests--;
    }
  });

  const listen = (p: number) => new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(p, '127.0.0.1', () => resolve((server.address() as any).port));
  });
  let actual = 0;
  for (let i = 0; i < 20; i++) {
    try { actual = await listen(port + i); break; } catch (e: any) { if (e.code !== 'EADDRINUSE') throw e; }
  }
  if (!actual) actual = await listen(0);
  const keepAlive = setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);
  keepAlive.unref();
  return {
    url: `http://127.0.0.1:${actual}/`,
    clients: () => clients.size,
    idle: () => outputs.idle(),
    idleState: () => ({ busy: activeRequests > 0 || [...ws.graphs.keys()].some((g) => ws.activity(g)), lastPageClosed }),
    pokePackages: (pkg, rel) => packages.poke(pkg, rel),
    setSession: (next: Session) => {
      if (next === ws || closed) return;
      ws.listeners.delete(graphChanged);
      ws.activityListeners.delete(onActivity);
      outputs.close();
      packages.close();
      clearTimeout(watchTimer);
      for (const t of cookTimers.values()) clearTimeout(t);
      cookTimers.clear(); cookSent.clear();
      unwatch();
      varQueues.clear();
      inputThumbs.clear();
      ws = next;
      connectKey = randomUUID();
      ws.listeners.add(graphChanged);
      ws.activityListeners.add(onActivity);
      outputs = makeOutputs();
      packages = makePackages();
      openInputs();
      watchInputs();
      // the pages reconnect (EventSource retries) and reload graphs, layers and guides from the new package
      for (const c of clients) c.end();
      clients.clear();
    },
    close: () => {
      closed = true;
      outputs.close();
      packages.close();
      clearInterval(keepAlive);
      clearTimeout(watchTimer);
      for (const t of cookTimers.values()) clearTimeout(t);
      unwatch();
      ws.listeners.delete(graphChanged);
      ws.activityListeners.delete(onActivity);
      for (const c of clients) c.end();
      server.close();
    },
  };
}
