// The web app's commands (src/cli.ts dispatches here):
//   topotopo web [--port 7340] [--library <folder>] [--no-bake] [--json]  the web app on 127.0.0.1
//   topotopo library add <name> <folder>                             register a folder as a library (~/.topotopo/config.json)
//   topotopo library remove <name>                                   unregister a library (its folder stays as it is)
//   topotopo library list                                            the registered libraries, their packages and problems
//   topotopo library new <library or workspace> <folder/name> [--title t] [--tags a,b] [--description d]
//   topotopo library bake <package folder> | --stale | --all          bake previews in this process
//   topotopo edit [folder] [--port 7341] [--json]                     the live viewer on a package (the web app's editor)
// and the packages a package uses (src/packages/registry.ts, src/packages/update.ts), as PACKAGE_COMMANDS says them:
//   topotopo workspace [folder]                                       the workspace around a folder
//   topotopo workspace init [folder] [--name n] [--engine godot:<path>|unreal:<path>|none] [--library <name or folder>] [--follow | --no-follow]
//                                                                     make a folder a workspace, or change one
//   topotopo workspace library add|remove <name or folder> [--workspace <folder>]
//                                                                     the shared libraries the workspace lists
//   topotopo workspace add|list [folder]                              register a workspace for the web app's front page; list them
//   topotopo init [--example <name>] [folder] [--name owner/name]     make a package, optionally from an example, or set its publishing name
//   topotopo use owner/name [owner/name ...] [folder] [--version 1.1] add packages from the places the package looks in
//   topotopo remove owner/name [folder]                               remove a package no graph of the package names
//   topotopo packages [owner/name] [folder]                           what the package uses and can use; one package
//   topotopo publish [folder] --note "..." [--big] [--dry-run]        publish the next version of the package
//   topotopo search [words] [folder] [--kind k] [--tag t]             the outputs of every library, for the package
//   topotopo outdated [folder]                                        the newer versions of what it uses, with their notes
//   topotopo check [folder]                                           cook what the workspace relies on; what broke and why
//   topotopo update owner/name [folder] [--to 1.4] [--render <folder>]           the before/after of an update
//   topotopo update owner/name [folder] --from 1.3 --to 1.4 --apply              apply the update you looked at
// A folder named must exist (a package's folder, or one inside it); without one, the current folder's package. Each
// package command returns its exit code and says what it did through an Io (the console by default), so that tests
// run them in this process.
import fs from 'node:fs';
import path from 'node:path';
import { KINDS } from '../graph/outputs.ts';
import { packagesNamedIn } from '../graph/packages.ts';
import { parsePackageName } from '../graph/scope.ts';
import { addLibrary, loadConfig, removeLibrary } from '../config.ts';
import { createPackage, isStale, placeNamed, readBakeState, scanAll, workspaceRef } from '../web/library.ts';
import { VERSION_RE, copiesFor, initPackage, locate, manifestAt, manifestFile, oldManifestAbove, packageDirOf, slugify, workspaceFlag } from '../package.ts';
import { isPublishedCopy } from '../host/godot.ts';
import { forgetScans } from '../scan.ts';
import { scanWorkspace } from '../workspace.ts';
import type { WebConfig } from '../config.ts';

/**
 * The package commands as every list of them says them: src/cli.ts (its header and --help), this file's header, the
 * help topic "packages" and REFERENCE.md, each of which holds every usage as it is here (test/docs.ts checks).
 */
export const PACKAGE_COMMANDS: { usage: string; what: string }[] = [
  { usage: 'workspace [folder]', what: 'the workspace around a folder: its engine project, the shared libraries it lists, its packages (every folder in it with a .topo file)' },
  { usage: 'workspace init [folder] [--name n] [--engine godot:<path>|unreal:<path>|none] [--library <name or folder>] [--follow | --no-follow]', what: 'make a folder a workspace (<name>.topows; the engine project at or above it is found, else one below; --library lists shared libraries when it is made; its packages share one copy of each package, moved into topotopo-packages/; --follow shows its own packages live from their working folders, for looking), or change its name, engine or follow' },
  { usage: 'workspace library add|remove <name or folder> [--workspace <folder>]', what: 'list or unlist a shared library the workspace\'s packages use: a registered library\'s name, or a folder outside the workspace (written as its path from the workspace)' },
  { usage: 'workspace add|list [folder]', what: 'register a workspace by its name for the web app\'s front page, or list the registered ones' },
  { usage: 'init [--example <name>] [folder] [--name owner/name]', what: 'make a folder a package (<id>.topo, graphs/main.json). With --example it starts with that example graph and the packages it needs. With --name you can also name an existing package for publishing.' },
  { usage: 'use owner/name [owner/name ...] [folder] [--version 1.1]', what: 'add each named package from the workspace or the libraries it looks in, including TopoTopo\'s built-in library. Use the newest version of each or pass --version to choose one version number for all names. An existing folder can come last.' },
  { usage: 'remove owner/name [folder]', what: 'remove a package no graph of the package names: its copy goes, with the copies nothing else uses' },
  { usage: 'packages [owner/name] [folder]', what: 'what the package (or, at a workspace\'s root, the workspace) uses and can use, one line each; with a package, its versions and its outputs' },
  { usage: 'publish [folder] --note "..." [--big] [--dry-run]', what: 'publish the next version of the package into versions/; --dry-run checks everything and writes nothing' },
  { usage: 'search [words] [folder] [--kind k] [--tag t]', what: 'the outputs of every place the package looks in, and in a workspace the registered libraries it does not list' },
  { usage: 'outdated [folder]', what: 'the packages it uses that have newer versions, with their notes' },
  { usage: 'check [folder]', what: 'cook what the workspace relies on (the newest version of its packages that publish, every graph of the others, the newest versions in the libraries it lists; outside a workspace the package and its library); list what broke and why, changing nothing but missing .gdignore files inside a Godot project' },
  { usage: 'update owner/name [folder] [--to 1.4] [--render <folder>]', what: 'the before/after of an update: every place the package uses it, cooked with both versions; nothing is written' },
  { usage: 'update owner/name [folder] --from 1.3 --to 1.4 --apply', what: 'apply the update you looked at: copy it in, set "uses" and the lock, delete the copies nothing uses' },
];

/** Where a command says what it did (out) and what went wrong (err). */
export interface Io { out(s: string): void; err(s: string): void }
export const consoleIo: Io = { out: (s) => console.log(s), err: (s) => console.error(s) };

/** A command's failure, said on stderr: exit code 1. */
class Fail extends Error {}
const fail = (msg: string): never => { throw new Fail(msg); };

/** A command: its exit code, or nothing for one that keeps running (a server). */
export type Command = (argv: string[], prog: string, io?: Io) => Promise<number | void>;

/** Run a command's body: a failure, or any error it throws, is said on stderr and exits 1. Scans start afresh. */
async function run(io: Io, f: () => Promise<number | void>): Promise<number | void> {
  forgetScans();
  try { return await f(); } catch (e: any) { io.err(String(e?.message ?? e)); return 1; }
}

/**
 * A command's arguments: its options (`valued` take the next argument as their value, `flags` none) and the rest in
 * order. An unknown option, or a valued one without its value, fails with the usage.
 */
function args(argv: string[], valued: string[], flags: string[], usage: string) {
  const opts = new Map<string, string>(), many = new Map<string, string[]>(), rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { rest.push(a); continue; }
    if (flags.includes(a)) { opts.set(a, ''); continue; }
    if (!valued.includes(a)) fail(`unknown option ${a}\n${usage}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) fail(`${a} needs a value\n${usage}`);
    opts.set(a, v);
    many.set(a, [...(many.get(a) ?? []), v]);
    i++;
  }
  // opt: the option's (last) value; all: every value of an option given more than once
  return { opt: (f: string) => opts.get(f), all: (f: string) => many.get(f) ?? [], has: (f: string) => opts.has(f), rest };
}

/**
 * The package a command acts on: the folder named (which must exist; a folder inside a package acts on that package),
 * else the current folder's. Fails for a folder in no package, saying how to make one.
 */
function packageOf(folder: string | undefined, prog: string): string {
  const abs = path.resolve(folder ?? '.');
  if (folder !== undefined && !isDir(abs)) fail(`no folder ${abs}`);
  return packageDirOf(abs) ?? fail(`${abs} is in no package: ${prog} init${folder === undefined ? '' : ` ${quoted(folder)}`} makes the folder a package (<id>.topo)${oldManifestAbove(abs)}`);
}

/**
 * The package whose uses `update` and `outdated` read: the package around the folder, or at a workspace root a package
 * that shares the workspace's copies, so the workspace's own pins are updated through it.
 */
function sharingPackageOf(folder: string | undefined, prog: string): string {
  const abs = path.resolve(folder ?? '.');
  if (isDir(abs) && !packageDirOf(abs)) {
    const ws = locate(abs).workspace;
    if (ws) {
      const root = path.resolve(ws);
      const sharing = scanWorkspace(ws).packages.find((p) => copiesFor(p.dir).workspace === root);
      return sharing?.dir ?? fail('No package in this workspace shares its copies, so nothing uses its pins.');
    }
  }
  return packageOf(folder, prog);
}

const isDir = (abs: string) => !!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory();
/** "owner/name", a package (no output) */
const isPackage = (s: string) => { const n = parsePackageName(s); return typeof n !== 'string' && n.output === null; };
/** A folder argument that is a version ("1.1", "2") and no folder: what was meant, said. */
const versionGiven = (folder: string | undefined, meant: string) => {
  if (folder !== undefined && /^\d+(\.\d+)?$/.test(folder) && !isDir(path.resolve(folder))) fail(`"${folder}" is no folder here: ${meant}`);
};

/** The packages a package uses, in an engine of their own (its worker pool closed by `close`). */
async function usesOfPackage(folder: string, opts: { restore?: boolean } = {}) {
  const { Engine } = await import('../graph/engine.ts');
  const { createNodeHost } = await import('../host/node.ts');
  const { openPackages } = await import('./registry.ts');
  const engine = new Engine(createNodeHost({ baseDir: folder }));
  await engine.init();
  return { engine, pk: openPackages(engine, folder, opts), close: async () => { await engine.host.pool?.close(); } };
}

const quoted = (s: string) => (/[\s"]/.test(s) ? JSON.stringify(s) : s);

// ---------------------------------------------------------------------------------------------------- the web app

export async function webCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number | void> {
  return run(io, async () => {
    const a = args(argv, ['--port', '--library'], ['--no-bake', '--json'], `usage: ${prog} web [--port 7340] [--library <folder>] [--no-bake] [--json]`);
    const session = a.has('--json'), diagnostic = session ? io.err : io.out;
    let stop: (() => void) | undefined, ended = false;
    const onEnd = () => { ended = true; stop?.(); };
    if (session) {
      ended = process.stdin.readableEnded;
      process.stdin.once('end', onEnd);
      process.stdin.resume();
    }
    try {
      const { startWeb, runningWeb } = await import('../web/server.ts');
      if (ended) return 0;
      let cfg: WebConfig = loadConfig();
      const extra = a.opt('--library');
      if (extra) {
        const name = slugify(path.basename(path.resolve(extra))) || 'library';
        cfg = { ...cfg, libraries: [...cfg.libraries.filter((l) => l.name !== name), { name, path: path.resolve(extra) }] };
      }
      if (!cfg.libraries.length && !cfg.workspaces.length) diagnostic(`no libraries or workspaces yet: register a folder with \`${prog} library add <name> <folder>\` or \`${prog} workspace add <folder>\` (or pass --library <folder>)`);
      const portArg = a.opt('--port');
      const port = portArg !== undefined ? Number(portArg) : session ? 0 : cfg.web.port;
      const g = await startWeb({
        config: cfg, port, session, bake: !a.has('--no-bake'), log: diagnostic,
        onStop: async () => {
          if (!session) { const { removeLockIfMine } = await import('../host/open.ts'); removeLockIfMine(); }
          process.exit(0);
        },
      }).catch(async (e: NodeJS.ErrnoException) => {
        if (e?.code !== 'EADDRINUSE') throw e;
        const url = session ? null : await runningWeb(port);
        if (url) { io.out(`web app: ${url}  (already running)`); return; }
        fail(`port ${port} is taken by another program: pass --port, or set "web": {"port": N} in ${cfg.file}`);
      });
      if (!g) return 0;
      stop = g.stop;
      if (ended) { stop(); return; }
      if (session) {
        io.out(JSON.stringify({ url: g.url }));
        return;
      }
      const n = cfg.libraries.length, w = cfg.workspaces.length;
      io.out(`web app: ${g.url}  (${w ? `${w} workspace${w === 1 ? '' : 's'}: ${cfg.workspaces.map((x) => x.name).join(', ')}; ` : ''}${n} librar${n === 1 ? 'y' : 'ies'}: ${cfg.libraries.map((l) => `${l.name} → ${l.path}`).join(', ') || 'none'}; Ctrl+C to stop)`);
      if (g.queue.size) io.out(`baking ${g.queue.size} package(s) in the background`);
    } finally {
      if (session && !stop) {
        process.stdin.removeListener('end', onEnd);
        process.stdin.pause();
      }
    }
  });
}

export async function libraryCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number | void> {
  return run(io, async () => {
    const usage = `usage: ${prog} library add <name> <folder> | remove <name> | list | new <library or workspace> <folder/name> [--title t] [--tags a,b] [--description d] | bake <package folder> | bake --stale | bake --all`;
    const a = args(argv, ['--title', '--tags', '--description'], ['--stale', '--all'], usage);
    const [sub, x, y] = a.rest;
    let cfg = loadConfig();
    if (sub === 'add') {
      if (!x || !y) fail(usage);
      cfg = addLibrary(x, y);
      io.out(`library ${x} → ${path.resolve(y)} (in ${cfg.file})`);
      return 0;
    }
    if (sub === 'remove') {
      if (!x || y) fail(usage);
      const was = cfg.libraries.find((l) => l.name === x);
      cfg = removeLibrary(x);
      io.out(`unregistered library ${x}${was ? ` (its folder ${was.path} stays as it is)` : ''} (in ${cfg.file}); a workspace that lists it by its name says so until it lists it no more`);
      return 0;
    }
    if (sub === 'list') {
      if (!cfg.libraries.length && !cfg.workspaces.length) io.out(`no libraries or workspaces (config ${cfg.file}): ${prog} library add <name> <folder>, or ${prog} workspace add <folder>`);
      for (const s of scanAll(cfg)) {
        io.out(`${s.workspace ? 'workspace ' : ''}${s.name}  ${s.root}  (${s.packages.length} packages)`);
        for (const p of s.packages) {
          const st = readBakeState(p.dir);
          const status = !st ? 'not baked' : !st.ok ? 'bake failed' : isStale(p) ? 'stale' : 'baked';
          io.out(`  ${p.id.padEnd(24)} ${p.rel.padEnd(32)} ${status}${p.manifest.tags.length ? '  [' + p.manifest.tags.join(', ') + ']' : ''}`);
        }
        for (const pr of s.problems) io.out(`  ! ${pr}`);
      }
      // a library inside a registered workspace: its packages are listed as the workspace's
      for (const l of cfg.libraries) {
        const at = placeNamed(cfg, l.name);
        if (at?.place.workspace) io.out(`${l.name}  ${l.path}  (shown as the workspace "${at.place.name}"'s, at ${at.prefix ? `${at.prefix}/` : 'its root'})`);
      }
      return 0;
    }
    if (sub === 'new') {
      if (!x || !y) fail(usage);
      // a workspace by the name in its file; a library inside a registered workspace is the workspace's
      const at = placeNamed(cfg, x)
        ?? fail(`no library or workspace "${x}" (${[...cfg.libraries, ...cfg.workspaces.map(workspaceRef)].map((l) => l.name).join(', ') || `none: ${prog} library add <name> <folder>, or ${prog} workspace add <folder>`})`);
      const p = createPackage(at.place, at.prefix ? `${at.prefix}/${y}` : y, { title: a.opt('--title'), description: a.opt('--description'), tags: a.opt('--tags')?.split(',').map((t) => t.trim()).filter(Boolean) });
      io.out(`package ${p.lib}/${p.id} → ${p.dir}${at.prefix ? ` (library "${x}" lies in the workspace "${at.place.name}": its packages are the workspace's)` : ''}`);
      io.out(`  page: http://127.0.0.1:${cfg.web.port}/p/${p.lib}/${p.id}`);
      return 0;
    }
    if (sub === 'bake') {
      const { bakePackage, bakeWithLifeline } = await import('../web/bake.ts');
      let dirs: string[];
      if (a.has('--all') || a.has('--stale')) dirs = [...new Set(scanAll(cfg).flatMap((s) => s.packages).filter((p) => a.has('--all') || isStale(p)).map((p) => p.dir))];
      else if (x) dirs = [packageOf(x, prog)];
      else return fail(usage);
      let failed = 0;
      for (const d of dirs) {
        const s = await (process.env.TOPOTOPO_BAKE_OUTPUT ? bakeWithLifeline(d) : bakePackage(d));
        if (!s.ok) failed++;
        io.out(`${s.ok ? 'ok  ' : 'FAIL'} ${d}  ${s.ok ? `${s.ms} ms, ${s.points} points, ${s.prims} prims${s.glb ? '' : ', no preview.glb'}` : s.error}`);
      }
      if (!dirs.length) io.out('nothing to bake');
      return failed ? 1 : 0;
    }
    fail(usage);
  });
}

/** How long an editor that is asked to end lets an export under way finish (the web app gives it a few seconds more before it is ended). */
const EDITOR_GRACE_MS = 15_000;

/** How long an editor started with --json stays open after the last page disconnects. */
const EDITOR_IDLE_MS = 10 * 60_000;

export function editorIdleTick({ clients, busy, idleSince, now, lastTick, interval, limit }: {
  clients: number; busy: boolean; idleSince: number; now: number; lastTick: number; interval: number; limit: number;
}) {
  // Give the pages time to reconnect after a sleep or a long stall.
  if (clients || now - lastTick > 3 * interval) return { idleSince: now, stop: false };
  return { idleSince, stop: !busy && now - idleSince >= limit };
}

/** `edit [folder]`: the live viewer on a package, following changes other processes make to it. */
export async function editCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number | void> {
  return run(io, async () => {
    const a = args(argv, ['--port'], ['--json'], `usage: ${prog} edit [folder] [--port 7341] [--json]`);
    const rawIdle = process.env.TOPOTOPO_EDITOR_IDLE_MS;
    const idleMs = rawIdle === undefined ? EDITOR_IDLE_MS : Number(rawIdle);
    if (!Number.isFinite(idleMs) || idleMs <= 0) fail(`TOPOTOPO_EDITOR_IDLE_MS must be a positive number of milliseconds, got "${rawIdle}"`);
    const dir = packageOf(a.rest[0], prog);
    const topo = manifestFile(dir), real = fs.realpathSync.native(dir);
    const copy = isPublishedCopy(topo) ? dir : isPublishedCopy(path.join(real, path.basename(topo))) ? real : null;
    if (copy) {
      const versions = path.dirname(copy), source = path.dirname(versions);
      const ownVersion = path.basename(versions).toLowerCase() === 'versions' && VERSION_RE.test(path.basename(copy)) && manifestAt(source);
      fail(`${dir} is a published copy, which is never changed: open its package's folder${ownVersion ? ` (${source})` : ''}`);
    }
    const { Engine } = await import('../graph/engine.ts');
    const { createNodeHost } = await import('../host/node.ts');
    const { openPackage } = await import('../open.ts');
    const { startViewer } = await import('../viewer/server.ts');
    const host = createNodeHost({ baseDir: dir });
    const engine = new Engine(host);
    await engine.init();
    const ws = openPackage(engine, dir, { watch: true }).session;
    const v = await startViewer(ws, a.opt('--port') !== undefined ? Number(a.opt('--port')) : undefined);
    if (a.has('--json')) {
      // started by the web app: report the URL, and stop once no page has been open for a while
      io.out(JSON.stringify({ url: v.url }));
      const reportMemory = () => io.out(JSON.stringify({ memory: process.memoryUsage().rss }));
      reportMemory();
      const session = process.env.TOPOTOPO_EDITOR_SESSION === '1';
      let stopping = false;
      const stopEditor = async (finishExports: boolean) => {
        if (stopping) return;
        stopping = true;
        clearInterval(idleTimer);
        // EOF gives exports up to EDITOR_GRACE_MS to finish. After the viewer closes, keep an editor owned by a
        // private web session alive until any Blender subprocess finishes or the web session ends its process tree.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          if (finishExports) {
            const grace = new Promise<void>((resolve) => { timer = setTimeout(resolve, EDITOR_GRACE_MS); });
            await Promise.race([v.idle(), grace]);
          }
        } finally {
          clearTimeout(timer);
          v.close();
          if (session) await host.closeConversions();
          process.exit(0);
        }
      };
      const interval = Math.max(1, Math.floor(Math.min(30_000, idleMs / 4)));
      let idleSince = Date.now(), lastTick = idleSince;
      const idleTimer = setInterval(() => {
        const now = Date.now(), { busy, lastPageClosed } = v.idleState();
        reportMemory();
        const tick = editorIdleTick({ clients: v.clients(), busy: busy || (session && host.hasActiveConversions()),
          idleSince: Math.max(idleSince, lastPageClosed), now, lastTick, interval, limit: idleMs });
        idleSince = tick.idleSince;
        lastTick = now;
        if (tick.stop) void stopEditor(false);
      }, interval).unref();
      process.stdin.once('end', () => { void stopEditor(true); });
      process.stdin.resume();
    } else io.out(`edit: ${v.url}  (${dir}; Ctrl+C to stop)`);
  });
}

// ---------------------------------------------------------------------------------------------------- packages

/** Make a folder a package, optionally from an example, or set an existing package's publishing name. */
export async function initCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const usage = `usage: ${prog} init [--example <name>] [folder] [--name owner/name]`;
    const a = args(argv, ['--name', '--example'], [], usage);
    if (a.rest.length > 1) fail(usage);
    const name = a.opt('--example');
    const example = name === undefined ? undefined : await (async () => {
      const { readExamples } = await import('../mcp/examples.ts');
      const all = readExamples();
      return all.find((e) => e.name === name) ?? fail(`Unknown example "${name}". Available examples are ${all.map((e) => e.name).join(', ') || 'none in this installation'}.`);
    })();
    const r = initPackage(a.rest[0] ?? '.', { name: a.opt('--name'), main: example && fs.readFileSync(example.graphFile) });
    io.out(r.said);
    if (example) {
      const needed = packagesNamedIn(example.graph);
      if (needed.length) {
        const { pk, close } = await usesOfPackage(r.dir);
        try { for (const pkg of needed) io.out(pk.use(pkg).text); }
        finally { await close(); }
      }
    }
    const ws = locate(r.dir).workspace;
    if (!/ publishes as \S+ (already|now)$/.test(r.said))
      io.out(`  graphs go in graphs/ (it shows "${r.manifest.graph}"); ${ws ? `it finds packages in its workspace and the libraries the workspace lists (${prog} workspace library add <name or folder>${workspaceFlag(ws)} lists one)` : 'outside a workspace it finds packages in every registered library'}; TopoTopo's own packages need none`);
    return 0;
  })) ?? 0;
}

/** `topotopo libraries …` is gone: it only says where its work went. */
export async function librariesCommand(_argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => fail(`\`${prog} libraries\` is gone: \`${prog} workspace library add <entry>\` lists a library for the workspace; outside a workspace every registered library counts`))) ?? 1;
}

/** Add the named packages in order, from the places the package looks in. */
export async function useCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const usage = `usage: ${prog} use owner/name [owner/name ...] [folder] [--version 1.1], or ${prog} use path/to/other.topo [folder]`;
    const a = args(argv, ['--version'], [], usage);
    const last = a.rest.at(-1);
    const folder = last !== undefined && isDir(path.resolve(last)) ? a.rest.pop() : undefined;
    if (!a.rest.length) fail(usage);
    if (a.rest.some((name) => isDir(path.resolve(name)))) fail(`The folder must come after the package names.\n${usage}`);
    const v = a.rest.slice(1).find((x) => /^\d+(\.\d+)?$/.test(x));
    if (v) versionGiven(v, `a version is named with --version, ${prog} use ${a.rest[0]} --version ${/^\d+$/.test(v) ? `${v}.0` : v}`);
    const { pk, close } = await usesOfPackage(packageOf(folder, prog), { restore: false });
    try {
      let code = 0;
      for (const pkg of a.rest) {
        // a .topo file's path: that file, used by path and live
        try { io.out(pkg.toLowerCase().endsWith('.topo') ? pk.useFile(path.resolve(pkg)).text : pk.use(pkg, { version: a.opt('--version') }).text); }
        catch (e: any) { io.err(String(e?.message ?? e)); code = 1; }
      }
      if (code === 0 || a.rest.length > 1) for (const p of pk.check()) io.err(`warning: ${p}`);
      return code;
    } finally { await close(); }
  })) ?? 0;
}

/** `remove owner/name [folder]`: remove a package no graph of the package names any more. */
export async function removeCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const usage = `usage: ${prog} remove owner/name [folder], or ${prog} remove file/<alias> [folder]`;
    const [pkg, folder] = args(argv, [], [], usage).rest;
    if (!pkg) fail(usage);
    const { removePackage } = await import('./update.ts');
    const { pk, close } = await usesOfPackage(packageOf(folder, prog));
    try { io.out(removePackage(pk, pkg).text); return 0; } finally { await close(); }
  })) ?? 0;
}

/** `packages [owner/name] [folder]`: what the package uses and can use, one line each; or one package with its outputs. */
export async function packagesCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const a = args(argv, [], [], `usage: ${prog} packages [owner/name] [folder]`);
    // a package name first (one that is no folder here), then the folder
    const first = a.rest[0], named = first !== undefined && isPackage(first) && !isDir(path.resolve(first));
    const pkg = named ? first : undefined, folder = named ? a.rest[1] : a.rest[0];
    const { packagesText, packageText } = await import('./registry.ts');
    // at a workspace's root (in no package): the workspace's
    const at = path.resolve(folder ?? '.');
    if (folder !== undefined && !isDir(at)) fail(`no folder ${at}`);
    const { pk, close } = await usesOfPackage(!packageDirOf(at) && locate(at).workspace ? at : packageOf(folder, prog));
    try { io.out(pkg ? packageText(pk, pkg) : packagesText(pk)); return 0; } finally { await close(); }
  })) ?? 0;
}

/**
 * `publish [folder] --note "..." [--big] [--dry-run]`: publish the next version of the package; --dry-run
 * says what publishing would do and writes nothing.
 */
export async function publishCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const a = args(argv, ['--note'], ['--big', '--dry-run'], `usage: ${prog} publish [folder] --note "what changed" [--big] [--dry-run]`);
    const { publishPackage, publishText } = await import('./registry.ts');
    const { pk, close } = await usesOfPackage(packageOf(a.rest[0], prog));
    try {
      const r = await publishPackage(pk, { note: a.opt('--note'), big: a.has('--big'), dryRun: a.has('--dry-run') });
      io.out(publishText(r));
      return r.ok ? 0 : 1;
    } finally { await close(); }
  })) ?? 0;
}

/**
 * `search [words] [folder] [--kind k] [--tag t]`: the outputs of every library, and whether the package can use them.
 * The folder is written as a path (".", "./forest", "../forest", an absolute path), so that a word is never one.
 */
export async function searchCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const a = args(argv, ['--kind', '--tag'], [], `usage: ${prog} search [words] [folder] [--kind ${KINDS.join('|')}] [--tag t]`);
    const asPath = (s: string) => s === '.' || s === '..' || /^\.\.?[\\/]/.test(s) || path.isAbsolute(s) || /^[A-Za-z]:/.test(s);
    const last = a.rest.at(-1), folder = last !== undefined && asPath(last) ? last : undefined;
    const words = folder === undefined ? a.rest : a.rest.slice(0, -1);
    if (folder !== undefined && !isDir(path.resolve(folder))) fail(`no folder ${path.resolve(folder)}`);
    const { searchPackages, searchText } = await import('./registry.ts');
    io.out(searchText(searchPackages(path.resolve(folder ?? '.'), { query: words.join(' '), kind: a.opt('--kind'), tag: a.opt('--tag') })));
    return 0;
  })) ?? 0;
}

/** `outdated [folder]`: the packages it uses that have newer versions, with their notes. */
export async function outdatedCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const folder = args(argv, [], [], `usage: ${prog} outdated [folder]`).rest[0];
    const { outdatedText } = await import('./update.ts');
    const { pk, close } = await usesOfPackage(sharingPackageOf(folder, prog));
    try { io.out(outdatedText(pk, false, folder)); return 0; } finally { await close(); }
  })) ?? 0;
}

/**
 * `check [folder]`: cook the newest version of every package in the libraries of the workspace around the folder (or
 * of its package), and every graph of its packages; say what broke and why. Writes nothing but the .gdignore files a
 * package inside a Godot project lacks; exit code 1 when something broke (a build machine runs it after updating
 * TopoTopo).
 */
export async function checkCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const folder = args(argv, [], [], `usage: ${prog} check [folder]`).rest[0];
    const at = path.resolve(folder ?? '.');
    if (folder !== undefined && !fs.existsSync(at)) fail(`${at} does not exist`);
    const { checkAll, checkText } = await import('./check.ts');
    const r = await checkAll(at, { progress: (what) => io.err(`checking ${what}`) });
    io.out(checkText(r));
    return r.items.some((i) => i.failures.length) ? 1 : 0;
  })) ?? 0;
}

/**
 * `update owner/name [folder] [--to <version>] [--render <folder>]`: the before/after of updating a package in
 * use, which writes nothing (--render writes its overlay renders into a folder); `--from <version> --to <version>
 * --apply` applies the update whose before/after the person saw. Ctrl+C stops a long before/after at the next node.
 * Nothing to update is no failure.
 */
export async function updateCommand(argv: string[], prog: string, io: Io = consoleIo): Promise<number> {
  return (await run(io, async () => {
    const usage = `usage: ${prog} update owner/name [folder] [--to <version>] [--render <folder>]   (the before/after)\n       ${prog} update owner/name [folder] --from <version> --to <version> --apply   (apply the update you looked at)`;
    const a = args(argv, ['--to', '--from', '--render'], ['--apply'], usage);
    const [pkg, folder] = a.rest;
    if (!pkg) fail(usage);
    versionGiven(folder, `a version is named with --to, ${prog} update ${pkg} --to ${/^\d+$/.test(folder ?? '') ? `${folder}.0` : folder}`);
    const { applyUpdate, beforeAfter, beforeAfterText, overlayRenders } = await import('./update.ts');
    const { NothingToUpdate, loadPackage } = await import('./registry.ts');
    const packageDir = sharingPackageOf(folder, prog);
    const { engine, pk, close } = await usesOfPackage(packageDir);
    try {
      if (a.has('--apply')) {
        const from = a.opt('--from'), to = a.opt('--to');
        if (!from || !to) fail(`--apply needs --from and --to: the version in use and the version of the before/after you looked at (the before/after ends with the command)\n${usage}`);
        io.out(applyUpdate(pk, pkg, { from: from!, to: to! }).text);
        return 0;
      }
      if (a.has('--from')) fail(`--from goes with --apply\n${usage}`);
      for (const p of loadPackage(engine, packageDir)) io.err(`warning: ${p}`);
      const stop = { aborted: false };
      const onStop = () => { stop.aborted = true; io.err('stopping at the next node (Ctrl+C again ends it at once); nothing is written'); };
      process.once('SIGINT', onStop);
      let r;
      try { r = await beforeAfter(pk, pkg, { to: a.opt('--to'), signal: stop, progress: (done, total, what) => io.err(`[${done + 1}/${total}] ${what}`) }); }
      finally { process.off('SIGINT', onStop); }
      const again = `${prog} ${['update', pkg, ...(folder ? [folder] : []), '--from', r.target.from, '--to', r.target.to, '--apply'].map(quoted).join(' ')}`;
      io.out(beforeAfterText(r, `nothing was written. To apply it: ${again}`));
      const renders = overlayRenders(r, Infinity), dir = a.opt('--render');
      if (dir && renders.length) {
        fs.mkdirSync(path.resolve(dir), { recursive: true });
        const files = renders.map((x, i) => {
          const file = path.join(path.resolve(dir), `${String(i + 1).padStart(2, '0')}-${x.title.replace(/[^A-Za-z0-9_.-]+/g, '_')}.png`);
          fs.writeFileSync(file, x.png);
          return file;
        });
        io.out([`overlay renders (grey: the same with both, blue: only with ${r.target.to}, orange: only with ${r.target.from}):`, ...files.map((f) => `  ${f}`)].join('\n'));
      } else if (renders.length) io.out(`--render <folder> writes an overlay render of each place that changed`);
      return r.stopped ? 1 : 0;
    } catch (e) {
      if (e instanceof NothingToUpdate) { io.out(e.message); return 0; }
      throw e;
    } finally { await close(); }
  })) ?? 0;
}

/**
 * `workspace [folder]`, `workspace init …`, `workspace library add|remove …`, `workspace add|list`: the workspace a
 * package sits in (src/workspace.ts).
 */
const workspaceCommand: Command = (argv, prog, io = consoleIo) => run(io, async () => {
  const { initWorkspace, workspaceLibrary, workspaceText, readWorkspace, assetsGone } = await import('../workspace.ts');
  const { addWorkspace } = await import('../config.ts');
  const sub = ['init', 'add', 'list', 'library'].includes(argv[0]) ? argv[0] : 'show';
  const usage = `usage: ${prog} workspace [folder] | workspace init [folder] [--name n] [--engine godot:<path>|unreal:<path>|none] [--library <name or folder>] [--follow | --no-follow] | workspace library add|remove <name or folder> [--workspace <folder>] | workspace add|list [folder]`;
  if (sub === 'library') {
    const a = args(argv.slice(1), ['--workspace'], [], usage);
    const [op, given, extra] = a.rest;
    if ((op !== 'add' && op !== 'remove') || !given || extra !== undefined) fail(`usage: ${prog} workspace library add|remove <name or folder> [--workspace <folder>]`);
    const at = a.opt('--workspace');
    if (at !== undefined && !fs.existsSync(path.resolve(at))) fail(`${path.resolve(at)} does not exist`);
    io.out(workspaceLibrary(op as 'add' | 'remove', given, { at: at === undefined ? undefined : path.resolve(at) }));
    return 0;
  }
  const a = args(sub === 'show' ? argv : argv.slice(1), ['--name', '--engine', '--assets', '--library'], ['--follow', '--no-follow'], usage);
  const folder = path.resolve(a.rest[0] ?? '.');
  if (a.rest[0] !== undefined && !fs.existsSync(folder)) fail(`${folder} does not exist`);
  if (sub === 'init') {
    if (a.has('--assets')) fail(assetsGone('--assets'));
    if (a.has('--follow') && a.has('--no-follow')) fail('--follow or --no-follow, not both');
    const r = initWorkspace(folder, { name: a.opt('--name'), engine: a.opt('--engine'), libraries: a.all('--library'), follow: a.has('--follow') ? true : a.has('--no-follow') ? false : undefined });
    io.out(r.text);
    io.out(`next: ${prog} workspace add ${a.rest[0] ?? '.'} lists it on the web app's front page`);
    return 0;
  }
  if (sub === 'add') {
    const ws = locate(folder).workspace;
    if (!ws) fail(`${folder} is in no workspace: ${prog} workspace init <folder> makes one`);
    const m = readWorkspace(ws!);
    const cfg = addWorkspace(m.name, ws!);
    io.out(`registered the workspace "${m.name}" (${ws}) in ${cfg.file}`);
    return 0;
  }
  if (sub === 'list') {
    const cfg = loadConfig();
    io.out(cfg.workspaces.length ? cfg.workspaces.map((w) => `${w.name}  ${w.path}`).join('\n') : `no workspaces registered (${cfg.file}): ${prog} workspace add <folder>`);
    return 0;
  }
  io.out(workspaceText(folder));
  return 0;
});

export const commands: Record<string, Command> = {
  web: webCommand, library: libraryCommand, edit: editCommand, workspace: workspaceCommand, init: initCommand, libraries: librariesCommand, use: useCommand,
  remove: removeCommand, packages: packagesCommand, publish: publishCommand, search: searchCommand, outdated: outdatedCommand, check: checkCommand, update: updateCommand,
};
