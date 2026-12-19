#!/usr/bin/env node
// TopoTopo MCP server (stdio). Exposes the geometry engine as tools for LLM agents.
//   node src/mcp/server.ts [--package <dir>] [--viewer]
//   topotopo mcp [--package <dir>] [--viewer]   (installed package: src/cli.ts dispatches here)
// Env: TOPOTOPO_PACKAGE, TOPOTOPO_VIEWER=1, TOPOTOPO_PORT, TOPOTOPO_SCRIPT_TIMEOUT_MS, TOPOTOPO_SIM_TIMEOUT_MS, TOPOTOPO_WORKERS,
//      TOPOTOPO_NODE_CACHE_DIR (the folder of the disk cook cache), TOPOTOPO_NODE_CACHE=off (no disk cache),
//      TOPOTOPO_BENCH=1 (no official Library tool for a scored run)
// stdout carries the MCP protocol — log only to stderr.
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import '../nodes/index.ts';
import { Engine } from '../graph/engine.ts';
import { createNodeHost } from '../host/node.ts';
import { TOPOTOPO_VERSION } from '../host/version.ts';
import type { Session } from '../session.ts';
import { makeTools } from './tools.ts';
import type { ToolDef } from './tools.ts';
import { workspaceTool } from './workspace.ts';
import { INSTRUCTIONS, PUBLIC_LIBRARY_ENABLED } from './docs.ts';
import { libraryTool } from './library.ts';
import type { OpenLibraryOptions } from './library.ts';
import { startViewer } from '../viewer/server.ts';
import type { Viewer } from '../viewer/server.ts';
import { startPackage, setProgram } from '../package.ts';
import { openPackage } from '../open.ts';
import type { PackageUses } from '../packages/registry.ts';

const argv = process.argv.slice(2);
const argOf = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
const named = argOf('--package') ?? process.env.TOPOTOPO_PACKAGE;

const log = (...a: any[]) => process.stderr.write('[topotopo] ' + a.join(' ') + '\n');

// hints name the command a person runs: the sources from a clone, or the installed package's
setProgram(import.meta.url.endsWith('.ts') ? 'node src/cli.ts' : 'topotopo');

// The folder, named (--package, TOPOTOPO_PACKAGE) or not (<cwd>/topotopo, which takes the name of the folder it
// is in), becomes a package when the server starts if it is in no package and holds nothing but what TopoTopo makes
// itself (graphs/, assets/, exports/, inputs/), or nothing at all, as a new one does: then its graphs use packages,
// TopoTopo's own among them, as they come. A folder in a package works in that package's folder. A folder with
// anything else in it (a repository, a folder of the person's) stays as it is: workspace {action:"init"} makes it a
// package when the person says so (startPackage, src/package.ts). The first tool reply says what happened.
const start = startPackage(path.resolve(named ?? path.join(process.cwd(), 'topotopo')), named ? {} : { title: path.basename(process.cwd()) });
log(start.log);
const wsDir = start.dir;
let firstNote = start.note;

// The folder can change while the server runs (workspace {action:"open"} opens a package of a library): every tool and
// the live viewer then work on the new folder. Each session has its own engine (asset registry, base directory,
// packages, cache); the worker pool is shared by the process. Sessions follow what other processes write into their folders
// (Session.watch: the web app's editor, a person editing JSON). The packages a session follows (workspace
// {action:"follow"}) resolve to their working folders as they are at each cook; the live viewer cooks its graphs again
// when one of those folders changes.
let engine: Engine, ws: Session, packages: PackageUses, tools: ToolDef[];
let viewer: Viewer | null = null;
const ensureViewer = async () => {
  if (!viewer) { viewer = await startViewer(ws); log('preview at', viewer.url); }
  return viewer.url;
};
const workspaceTools = workspaceTool({ session: () => ws, packages: () => packages, open: (dir) => openSession(dir) });
const publicLibrary = PUBLIC_LIBRARY_ENABLED ? libraryTool({ session: () => ws, open: (dir, options) => openSession(dir, options) }) : null;
async function openSession(dir: string, options?: OpenLibraryOptions) {
  const ready = () => {
    if (options?.signal?.aborted) throw new Error('Library request cancelled.');
    if (options && ws !== options.expected) throw new Error('The open package changed during the Library request.');
  };
  ready();
  // slow node results are kept on disk between runs (TOPOTOPO_NODE_CACHE=off switches it off, TOPOTOPO_NODE_CACHE_DIR moves it)
  const e = new Engine(createNodeHost({ baseDir: dir, nodeCache: true }));
  await e.init();
  ready();
  const { session: w, packages: pk, loaded } = openPackage(e, dir, { watch: true, restore: !options });
  let newTools: ToolDef[];
  try {
    log(`session ${dir}: ${loaded.graphs} graphs, ${loaded.assets} assets${pk.dir ? `; package ${pk.dir}, ${Object.keys(pk.uses()).length} packages used` : '; in no package'}`);
    const problems = pk.check();
    for (const x of loaded.assetErrors) log('asset error:', x);
    for (const x of loaded.graphErrors) log('graph not read:', x);
    for (const x of problems) log('package problem:', x);
    if (options && (loaded.assetErrors.length || loaded.graphErrors.length || problems.length))
      throw new Error([...loaded.assetErrors, ...loaded.graphErrors, ...problems].join('\n'));
    newTools = [...makeTools(w, { onPreview: ensureViewer }), workspaceTools, ...(publicLibrary ? [publicLibrary] : [])];
    ready();
    viewer?.setSession(w);
  } catch (e) {
    w.unwatch();
    if (options) try { viewer?.setSession(ws); } catch { /* the previous session remains the active MCP package */ }
    throw e;
  }
  const prev = ws as Session | undefined;
  engine = e;
  ws = w;
  packages = pk;
  tools = newTools;
  try { prev?.unwatch(); } catch (e: any) { log('could not stop watching the previous package:', e.message); }
  return loaded;
}
await openSession(wsDir);
if (argv.includes('--viewer') || process.env.TOPOTOPO_VIEWER === '1') await ensureViewer();

const server = new Server(
  { name: 'topotopo', version: TOPOTOPO_VERSION },
  { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
  const t = tools.find((x) => x.name === req.params.name);
  if (!t) return { content: [{ type: 'text', text: `unknown tool "${req.params.name}". Tools: ${tools.map((x) => x.name).join(', ')}` }], isError: true };
  // a long call (workspace update) stops when the client cancels it, and says how far it is when the client asks to
  const token = req.params._meta?.progressToken;
  const progress = token === undefined ? undefined : (done: number, total: number, message: string) => {
    extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: done, total, message } }).catch(() => {});
  };
  // the first reply says where the server works when that is news: a folder that became a package, one left as it is,
  // the package a folder lies in
  const note = firstNote;
  firstNote = null;
  let r: any;
  try { r = await t.run(req.params.arguments ?? {}, { signal: extra.signal, progress }); }
  catch (e: any) { r = { content: [{ type: 'text', text: `error: ${e?.message ?? e}` }], isError: true }; }
  if (note) r.content = [...(r.content ?? []), { type: 'text', text: note }];
  return r;
});

// the client closing the pipe (or a signal) ends the session: stop the worker threads and the viewer, then exit
let closing = false;
const shutdown = async (why: string) => {
  if (closing) return;
  closing = true;
  log(`shutting down (${why})`);
  try { viewer?.close(); await engine.host.pool?.close(); } finally { process.exit(0); }
};
process.stdin.on('end', () => void shutdown('stdin closed'));
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void shutdown(sig));

await server.connect(new StdioServerTransport());
log('ready (stdio)');
