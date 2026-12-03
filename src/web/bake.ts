// Baking a package's previews: .web/thumb.png (512 px matcap, or the graph's meta.thumbnail_render: a "pbr" one
// renders through the asynchronous entry, which loads MikkTSpace and the textures itself) and .web/preview.glb
// (meshopt), plus
// .web/bake.json recording the bake key they were made from. The web app never cooks in its own process (cooks
// block the event loop and cannot be cancelled): BakeQueue runs `topotopo library bake <dir>` children one at a time,
// with a shorter simulation limit, a hard time limit and a low priority. A failed bake keeps the previous files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import '../nodes/index.ts';
import { Engine } from '../graph/engine.ts';
import { createNodeHost } from '../host/node.ts';
import { previewGLB, thumbOptions } from '../render/preview.ts';
import { renderGeometryAsync } from '../render/raster.ts';
import { encodePNG } from '../render/png.ts';
import { outputKind } from '../io/kinds.ts';
import { PackageUses } from '../packages/registry.ts';
import { bakeKey, webDir, readBakeState } from './library.ts';
import { processAlive, readManifest, renameInto, writeAtomic } from '../package.ts';
import type { BakeState } from './library.ts';
import { openPackage } from '../open.ts';
import { killSessionChild, sessionChildDetached } from '../host/session-child.ts';

export const THUMB_SIZE = 512;
/** a preview.glb above this is not written (the page shows the thumbnail instead) */
export const MAX_PREVIEW_GLB = 50 * 1024 * 1024;
/** a bake child is stopped after this */
export const BAKE_TIMEOUT_MS = 300_000;
/** the simulation limit inside a bake child (the engine's default is 600 s per node) */
export const BAKE_SIM_TIMEOUT_MS = 120_000;

/** Bake one package in this process. Never throws for a graph problem: the result (also in bake.json) says. */
export async function bakePackage(dir: string): Promise<BakeState> {
  const m = readManifest(dir);
  const key = bakeKey(dir, m);
  const out = process.env.TOPOTOPO_BAKE_OUTPUT ?? webDir(dir);
  fs.mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  const finish = (s: Omit<BakeState, 'key' | 'at' | 'ms'>): BakeState => {
    const state: BakeState = { key, at: Date.now(), ms: Math.round(performance.now() - t0), ...s };
    writeAtomic(path.join(out, 'bake.json'), JSON.stringify(state, null, 1) + '\n');
    return state;
  };
  try {
    const engine = new Engine(createNodeHost({ baseDir: dir }));
    await engine.init();
    // the packages it uses, from its copies (a bake adds none), its graphs and its assets
    const ws = openPackage(engine, dir).session;
    const name = m.bake.graph ?? m.graph;
    const file = path.relative(ws.dir, ws.graphFile(name)).split(path.sep).join('/');
    const unread = ws.unread.find((x) => x.file === file);
    if (unread) return finish({ ok: false, error: `the graph file ${unread.file} cannot be read: ${unread.error}` });
    const g = ws.graphs.get(name);
    if (!g) return finish({ ok: false, error: `no default graph yet: the package has no graph "${name}" (its manifest's "graph")` });
    const r = await engine.cook(g, { target: m.bake.node, frame: m.bake.frame });
    if (!r.ok || !r.geo) return finish({ ok: false, error: r.errors.map((e) => `[${e.node}] ${e.message}`).join('\n') || 'the cook gave no geometry' });
    // the asynchronous render: shading "pbr" needs MikkTSpace and the material's textures, which it loads (a package
    // needs no preload script of its own)
    const img = await renderGeometryAsync(r.geo, thumbOptions(g, THUMB_SIZE), (p) => engine.host.readFile(p));
    const side = img.width; // a single square view tile sits above the footer
    writeAtomic(path.join(out, 'thumb.png'), encodePNG(img.rgba.subarray(0, side * side * 4), side, side, (d) => zlib.deflateSync(d, { level: 9 })));
    const glb = await previewGLB(r.geo, { compress: 'meshopt' });
    const small = glb.length <= MAX_PREVIEW_GLB;
    if (small) writeAtomic(path.join(out, 'preview.glb'), glb);
    else fs.rmSync(path.join(out, 'preview.glb'), { force: true });
    const warnings = r.warnings.map((w) => `[${w.node}] ${w.message}`);
    if (!small) warnings.push(`preview.glb would be ${(glb.length / 2 ** 20).toFixed(0)} MB (over ${MAX_PREVIEW_GLB / 2 ** 20} MB): not written`);
    return finish({ ok: true, glb: small, points: r.geo.numPoints, prims: r.geo.numPrims, warnings });
  } catch (e: any) {
    return finish({ ok: false, error: String(e?.message ?? e) });
  }
}

// ------------------------------------------------------------------------------------------------------ BakeQueue

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', import.meta.url.endsWith('.ts') ? 'cli.ts' : 'cli.js');
const workerUrl = new URL(import.meta.url.endsWith('.ts') ? './bake-worker.ts' : './bake-worker.js', import.meta.url);

export const is3DOutput = (kind: string | null) => kind === 'mesh' || kind === 'instances' || kind === 'scene' || kind === 'terrain';
export type OutputBakeStatus = 'ready' | 'unsupported' | 'too-large' | 'failed';
const OUTPUT_GLB = 'output.glb';
const OUTPUT_STATUS = 'output.status';

/** Bake just the requested output, in the scope of its immutable published version. */
export async function bakeOutput(dir: string, type: string, stage: string): Promise<OutputBakeStatus> {
  const host = createNodeHost({ baseDir: dir, conversionCache: path.join(path.dirname(stage), 'blend') });
  const engine = new Engine(host);
  await engine.init();
  engine.root.packages = new PackageUses(engine, null, { restore: false }).versionResolver(dir);
  const r = await engine.cook({ nodes: { output: { type } }, output: 'output' });
  if (!r.ok || !r.geo) {
    console.error(r.errors.map((e) => e.message).join('\n'));
    return 'failed';
  }
  if (!is3DOutput(outputKind(r.geo).published)) return 'unsupported';
  const glb = await previewGLB(r.geo, { compress: 'meshopt', readFile: (p) => host.readFile(p) });
  if (glb.length > MAX_PREVIEW_GLB) return 'too-large';
  writeAtomic(path.join(stage, OUTPUT_GLB), glb);
  return 'ready';
}

/** A queued bake keeps its main thread free to hear EOF, even during synchronous geometry work. */
export function bakeWithLifeline(dir: string): Promise<BakeState>;
export function bakeWithLifeline(dir: string, type: string): Promise<OutputBakeStatus>;
export async function bakeWithLifeline(dir: string, type?: string): Promise<BakeState | OutputBakeStatus> {
  const end = () => process.exit(1);
  if (process.stdin.readableEnded) end();
  process.stdin.once('end', end).once('error', end).resume();
  try {
    return await new Promise<BakeState | OutputBakeStatus>((resolve, reject) => {
      const worker = new Worker(workerUrl, { workerData: { dir, type } });
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', (code) => reject(new Error(`the preview worker stopped unexpectedly (code ${code})`)));
    });
  } finally {
    process.stdin.removeListener('end', end).removeListener('error', end).pause();
  }
}

export function saveOutputStatus(stage: string, status: OutputBakeStatus) {
  writeAtomic(path.join(stage, OUTPUT_STATUS), status);
}

function stopBakeChild(child: ReturnType<typeof spawn>, session?: boolean, hard = false) {
  if (session && !hard) killSessionChild(child);
  else child.kill(hard ? 'SIGKILL' : undefined);
}

function spawnBake(args: string[], stage: string, opts: Pick<BakeQueueOptions, 'session' | 'timeoutMs'>, finish: (why: string) => void) {
  const t0 = Date.now(), limit = opts.timeoutMs ?? BAKE_TIMEOUT_MS;
  const child = spawn(process.execPath, args, {
    env: { ...process.env, TOPOTOPO_BAKE_OUTPUT: stage, TOPOTOPO_SIM_TIMEOUT_MS: process.env.TOPOTOPO_SIM_TIMEOUT_MS ?? String(BAKE_SIM_TIMEOUT_MS) },
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
    detached: opts.session && sessionChildDetached,
  });
  try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed: normal priority */ }
  let spawnError: string | undefined, stderr = '';
  child.on('error', (e) => { spawnError = e.message; });
  child.stderr?.on('data', (d) => { if (stderr.length < 4000) stderr += d; });
  const timer = setTimeout(() => stopBakeChild(child, opts.session), limit).unref();
  child.once('close', (code, signal) => {
    clearTimeout(timer);
    const why = signal ? `stopped after ${((Date.now() - t0) / 1000).toFixed(0)} s (the bake time limit is ${limit / 1000} s)`
      : spawnError ?? (stderr.trim().split('\n').slice(-3).join(' ') || `the preview stopped unexpectedly (code ${code})`);
    finish(why);
  });
  return child;
}

export interface BakeQueueOptions {
  /** called after each bake with the package folder and its new state (null: the child died without one) */
  onDone?: (dir: string, state: BakeState | null) => void;
  onChange?: (dir?: string) => void;
  timeoutMs?: number;
  log?: (msg: string) => void;
  /** The owning web session waits for its child to clean up and can end the child's process tree. */
  session?: boolean;
}

export interface BakeItem {
  dir: string;
  state: 'waiting' | 'baking' | 'done' | 'failed' | 'skipped';
  startedAt?: number;
  ms?: number;
  error?: string;
}

export interface BakeSnapshot {
  paused: boolean;
  items: BakeItem[];
  done: number;
  failed: number;
  skipped: number;
  total: number;
  leftMs?: number;
}

interface BakeRequest { stage: string; ticket: number }

/** Each queue advertises its request in its own staging directory. Zero means the ticket is still being chosen. */
function bakeRequests(out: string): BakeRequest[] {
  const requests: BakeRequest[] = [];
  const oldest = Date.now() - BAKE_TIMEOUT_MS;
  for (const name of fs.readdirSync(out)) {
    const owner = /^\.preview-([1-9][0-9]*)-[a-zA-Z0-9]+(\.retired)?$/.exec(name);
    if (!owner) continue;
    const stage = path.join(out, name);
    if (owner[2] || !processAlive(Number(owner[1]))) { deleteStage(stage); continue; }
    const ticketFile = path.join(stage, '.ticket');
    try {
      // The OS may have reused the PID of a queue that left its stage behind.
      if (fs.statSync(ticketFile).mtimeMs < oldest) { deleteStage(stage); continue; }
      requests.push({ stage, ticket: Number(fs.readFileSync(ticketFile, 'utf8')) });
    } catch (e: any) {
      if (e?.code !== 'ENOENT') throw e;
      const stat = fs.statSync(stage, { throwIfNoEntry: false });
      if (!stat) continue;
      if (stat.mtimeMs < oldest) deleteStage(stage);
      else requests.push({ stage, ticket: 0 });
    }
  }
  return requests;
}

const deleteStage = (stage: string) => {
  try { fs.rmSync(stage, { recursive: true, force: true }); } catch { /* the next bake can clean up */ }
};

function removeStage(stage: string) {
  // Stop advertising the request in one filesystem operation before deleting its contents.
  const retired = `${stage}.retired`;
  try { renameInto(stage, retired); } catch { deleteStage(stage); return; }
  deleteStage(retired);
}

/** Choose a ticket so simultaneous requests may be ordered without removing a live queue's lock or stage. */
function requestBake(out: string): BakeRequest {
  fs.mkdirSync(out, { recursive: true });
  const stage = fs.mkdtempSync(path.join(out, `.preview-${process.pid}-`));
  try {
    const ticket = 1 + bakeRequests(out).reduce((latest, request) => Math.max(latest, request.ticket), 0);
    writeAtomic(path.join(stage, '.ticket'), String(ticket));
    return { stage, ticket };
  } catch (e) { removeStage(stage); throw e; }
}

/** An earlier ticket, or one still being chosen, can enter first. A name breaks a tie. */
function bakeTurn(out: string, { stage, ticket }: BakeRequest) {
  const requests = bakeRequests(out);
  if (!requests.some((r) => r.stage === stage)) return 'expired';
  if (requests.some((r) => r.stage !== stage && (!r.ticket || r.ticket < ticket || (r.ticket === ticket && r.stage < stage)))) return 'waiting';
  // Give the child the full bake time from when it starts.
  const now = new Date();
  fs.utimesSync(path.join(stage, '.ticket'), now, now);
  return 'ready';
}

type OutputModel = { file: string } | { error: Exclude<OutputBakeStatus, 'ready'> };
interface OutputJob { result: Promise<OutputModel>; child?: ReturnType<typeof spawn> }

/** Share requests in this server, and use staging tickets when another server uses the same cache. */
export class OutputPreviews {
  private jobs = new Map<string, OutputJob>();
  private closed = false;
  private opts: Pick<BakeQueueOptions, 'session' | 'log'>;
  constructor(opts: Pick<BakeQueueOptions, 'session' | 'log'>) { this.opts = opts; }

  get(out: string, dir: string, type: string): Promise<OutputModel> {
    const pending = this.jobs.get(out);
    if (pending) return pending.result;
    if (this.closed) return Promise.resolve({ error: 'failed' });
    const job: OutputJob = {
      result: Promise.resolve()
        .then(() => this.bake(out, dir, type, (child) => { job.child = child; }))
        .finally(() => this.jobs.delete(out)),
    };
    this.jobs.set(out, job);
    return job.result;
  }

  private cached(out: string): OutputModel | undefined {
    const file = path.join(out, OUTPUT_GLB);
    if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return { file };
    const status = readOutputStatus(out);
    if (status === 'unsupported' || status === 'too-large') return { error: status };
  }

  private async bake(out: string, dir: string, type: string, started: (child: ReturnType<typeof spawn>) => void): Promise<OutputModel> {
    let request: BakeRequest | undefined;
    try {
      while (!this.closed) {
        const cached = this.cached(out);
        if (cached) return cached;
        request ??= requestBake(out);
        const turn = bakeTurn(out, request);
        if (turn === 'ready') {
          // A different server may have published and retired its stage since the cache check above.
          const hit = this.cached(out);
          if (hit) return hit;
          break;
        }
        if (turn === 'expired') request = undefined;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (this.closed || !request) return { error: 'failed' };
      const { stage } = request;
      const why = await new Promise<string>((resolve) => {
        started(spawnBake([fileURLToPath(workerUrl), dir, type], stage, this.opts, resolve));
      });
      const status = readOutputStatus(stage);
      if (status === 'ready') {
        const file = path.join(out, OUTPUT_GLB);
        renameInto(path.join(stage, OUTPUT_GLB), file);
        return { file };
      }
      if (status === 'too-large' || status === 'unsupported') {
        renameInto(path.join(stage, OUTPUT_STATUS), path.join(out, OUTPUT_STATUS));
        return { error: status };
      }
      throw new Error(why);
    } catch (e) {
      this.opts.log?.(`3D preview for ${type}: ${e instanceof Error ? e.message : String(e)}`);
      return { error: 'failed' };
    } finally { if (request) removeStage(request.stage); }
  }

  close(hard = false) {
    this.closed = true;
    for (const job of this.jobs.values()) if (job.child) stopBakeChild(job.child, this.opts.session, hard);
  }

  async stop(limitMs: number) {
    this.closed = true;
    const done = Promise.all([...this.jobs.values()].map((job) => job.result));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([done, new Promise<void>((resolve) => { timer = setTimeout(resolve, limitMs).unref(); })]);
    clearTimeout(timer);
    this.close();
    await done;
  }
}

function readOutputStatus(out: string) {
  try { return fs.readFileSync(path.join(out, OUTPUT_STATUS), 'utf8'); }
  catch (e: any) { if (e?.code !== 'ENOENT') throw e; }
}

/** Bakes in child processes, one at a time, each package once however often it is asked for meanwhile. */
export class BakeQueue {
  private items = new Map<string, BakeItem>();
  private order: BakeItem[] = [];
  private waiting = 0;
  private lastMs = new Map<string, number>();
  private skippedKeys = new Map<string, string>();
  private running: BakeItem | null = null;
  private child: ReturnType<typeof spawn> | null = null;
  private request: (BakeRequest & { item: BakeItem }) | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private paused = false;
  private endedAt?: number;
  private opts: BakeQueueOptions;
  constructor(opts: BakeQueueOptions = {}) { this.opts = opts; }

  /** Ask for a bake; true when it was added or moved to the front. */
  add(dir: string, { first = false } = {}): boolean {
    if (this.closed) return false;
    this.skippedKeys.delete(dir);
    const previous = this.items.get(dir);
    if (previous?.state === 'baking') return false;
    const head = first ? this.order.find((item) => item.state === 'waiting') : undefined;
    if (previous?.state === 'waiting') {
      if (!head || head === previous) return false;
      this.order.splice(this.order.indexOf(previous), 1);
      this.order.splice(this.order.indexOf(head), 0, previous);
    } else {
      if (!this.size) { this.items.clear(); this.order = []; this.lastMs.clear(); this.endedAt = undefined; }
      else if (previous) this.order.splice(this.order.indexOf(previous), 1);
      const item: BakeItem = { dir, state: 'waiting' };
      this.items.set(dir, item);
      const ms = readBakeState(dir)?.ms;
      if (ms !== undefined && Number.isFinite(ms) && ms >= 0) this.lastMs.set(dir, ms);
      else this.lastMs.delete(dir);
      if (head) this.order.splice(this.order.indexOf(head), 0, item);
      else this.order.push(item);
      this.waiting++;
    }
    this.changed(dir);
    this.next();
    return true;
  }

  state(dir: string) { return this.items.get(dir)?.state; }
  pending(dir: string) { const state = this.state(dir); return state === 'waiting' || state === 'baking'; }
  get size() { return this.waiting + (this.running?.state === 'baking' ? 1 : 0); }
  get finishedAt() { return this.endedAt; }

  snapshot(now = Date.now()): BakeSnapshot {
    let done = 0, failed = 0, skipped = 0, timed = 0, finishedMs = 0;
    for (const { state, ms } of this.order) {
      if (state === 'done') done++;
      if (state === 'failed') failed++;
      if (state === 'skipped') skipped++;
      if ((state === 'done' || state === 'failed') && ms !== undefined) { timed++; finishedMs += ms; }
    }
    const average = timed ? finishedMs / timed : undefined;
    let leftMs = 0, estimated = true;
    for (const { dir, state, startedAt } of this.order) {
      if (state !== 'waiting' && state !== 'baking') continue;
      const ms = this.lastMs.get(dir) ?? average;
      if (ms === undefined) { estimated = false; break; }
      leftMs += Math.max(0, ms - (startedAt === undefined ? 0 : Math.max(0, now - startedAt)));
    }
    return { paused: this.paused, items: this.order.map((item) => ({ ...item })), done, failed, skipped, total: this.order.length, ...(estimated ? { leftMs } : {}) };
  }

  pause() {
    if (this.closed || this.paused) return;
    this.paused = true;
    this.cancelRequest();
    this.changed();
  }

  resume() {
    if (this.closed || !this.paused) return;
    this.paused = false;
    this.changed();
    this.next();
  }

  wasSkipped(dir: string, key: string) {
    const skipped = this.skippedKeys.get(dir);
    if (skipped === key) return true;
    if (skipped !== undefined) this.skippedKeys.delete(dir);
    return false;
  }

  skip(dir: string): boolean {
    const item = this.items.get(dir);
    if (!item || !this.pending(dir)) return false;
    try { this.skippedKeys.set(dir, bakeKey(dir, readManifest(dir))); } catch { /* the package was removed */ }
    if (item === this.running) {
      item.ms = Date.now() - item.startedAt!;
      this.killChild();
    } else this.waiting--;
    item.state = 'skipped';
    this.changed(dir);
    this.next();
    return true;
  }

  private changed(dir?: string) {
    if (!this.size && this.items.size) this.endedAt ??= Date.now();
    this.opts.onChange?.(dir);
  }

  /** Resolves when nothing is queued or running. */
  async idle(): Promise<void> {
    while (this.running || this.size) await new Promise((r) => setTimeout(r, 50));
  }

  /**
   * Stop for good the way a person would: nothing queued is started, a bake that is running is given `limitMs` to finish
   * (it writes its files whole or not at all), and is ended only after that.
   */
  async stop(limitMs: number): Promise<void> {
    this.dropWaiting();
    for (const t0 = Date.now(); this.running && Date.now() - t0 < limitMs; ) await new Promise((r) => setTimeout(r, 50));
    this.killChild();
    await this.idle();
  }

  close(hard = false) {
    this.dropWaiting();
    this.killChild(hard);
  }

  private killChild(hard = false) {
    if (this.child) stopBakeChild(this.child, this.opts.session, hard);
  }

  private dropWaiting() {
    this.closed = true;
    this.cancelRequest();
    if (!this.waiting) return;
    for (const item of this.order) if (item.state === 'waiting') this.items.delete(item.dir);
    this.order = this.order.filter((item) => item.state !== 'waiting');
    this.waiting = 0;
    this.changed();
  }

  private cancelRequest() {
    clearTimeout(this.retry);
    if (this.request) removeStage(this.request.stage);
    this.request = undefined;
  }

  private stageFor(item: BakeItem, out: string): string | undefined {
    if (this.request?.item !== item) {
      this.cancelRequest();
      this.request = { item, ...requestBake(out) };
    }
    const { stage } = this.request;
    const turn = bakeTurn(out, this.request);
    // A long wait can expire our ticket too. Rejoin before trying to start a child.
    if (turn === 'expired') this.cancelRequest();
    if (turn !== 'ready') {
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.next(), 100);
      return;
    }
    clearTimeout(this.retry);
    this.request = undefined;
    return stage;
  }

  private next() {
    if (this.running || this.closed || this.paused) return;
    const item = this.order.find((item) => item.state === 'waiting');
    if (!item) { this.cancelRequest(); return; }
    const { dir } = item;
    const out = webDir(dir);
    let grantedStage: string | undefined;
    try { grantedStage = this.stageFor(item, out); }
    catch (e) {
      this.cancelRequest();
      this.waiting--;
      item.state = 'failed';
      item.error = e instanceof Error ? e.message : String(e);
      this.opts.log?.(`bake ${dir}: failed: ${item.error}`);
      this.opts.onDone?.(dir, null);
      this.changed(dir);
      this.next();
      return;
    }
    if (!grantedStage) return;
    const stage = grantedStage;
    const t0 = item.startedAt = Date.now();
    item.state = 'baking';
    this.waiting--;
    this.running = item;
    const finish = (why: string) => {
      if (item.state !== 'skipped') {
        let state: BakeState | null = null;
        try {
          const result = fs.existsSync(path.join(stage, 'bake.json')) ? JSON.parse(fs.readFileSync(path.join(stage, 'bake.json'), 'utf8')) as BakeState : null;
          if (result) {
            if (result.ok) {
              renameInto(path.join(stage, 'thumb.png'), path.join(out, 'thumb.png'));
              if (result.glb) renameInto(path.join(stage, 'preview.glb'), path.join(out, 'preview.glb'));
              else fs.rmSync(path.join(out, 'preview.glb'), { force: true });
            }
            renameInto(path.join(stage, 'bake.json'), path.join(out, 'bake.json'));
            state = result;
          }
        } catch (e) { why = `could not save the preview files: ${e instanceof Error ? e.message : String(e)}`; }
        item.ms = state?.ms ?? Date.now() - t0;
        // A timeout or crash has no result to publish. Record it so the same bake is not asked for in a loop.
        if (!state) {
          try {
            const failed: BakeState = { key: bakeKey(dir, readManifest(dir)), at: Date.now(), ok: false, error: why, ms: item.ms };
            fs.mkdirSync(out, { recursive: true });
            writeAtomic(path.join(out, 'bake.json'), JSON.stringify(failed, null, 1) + '\n');
            state = failed;
          } catch { /* the folder may be gone by now */ }
        }
        item.state = state?.ok ? 'done' : 'failed';
        if (!state?.ok) item.error = state?.error ?? why;
        this.opts.log?.(`bake ${dir}: ${state?.ok ? `ok in ${state.ms} ms` : `failed: ${item.error}`}`);
        this.opts.onDone?.(dir, state);
        this.changed(dir);
      }
      removeStage(stage);
      this.child = null;
      this.running = null;
      this.next();
    };
    try {
      // The child prepares files privately so Skip can leave the previous preview untouched.
      this.child = spawnBake([cli, 'library', 'bake', dir], stage, this.opts, finish);
    } catch (e) {
      this.changed(dir);
      finish(e instanceof Error ? e.message : String(e));
      return;
    }
    this.changed(dir);
  }
}
