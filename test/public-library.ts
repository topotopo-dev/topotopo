// Official Library tool with a strictly offline static fixture. Run against the development CLI or --cli <dist/cli.js>.
// Optionally add --public <built Library folder> to exercise its actual park bench, café and fountain downloads.
import './cache-guard.ts';
import { makeSearch } from '../src/library-search.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Engine } from '../src/graph/engine.ts';
import type { GraphSpec } from '../src/graph/types.ts';
import { createNodeHost } from '../src/host/node.ts';
import { LibraryClient, parsePublicCatalogue } from '../src/host/public-library.ts';
import type { PublicAsset, PublicCatalogue, PublicRun } from '../src/host/public-library.ts';
import { packPortable, unpackPortable } from '../src/host/portable.ts';
import { Contents } from '../src/host/portable-zip.ts';
import { openPackage } from '../src/open.ts';
import { initPackage, readManifest, writeManifest } from '../src/package.ts';
import { fingerprint } from './fingerprint.ts';
import '../src/nodes/index.ts';

{
  const run = { key: 'meter', tags: { 'parking meter': 100 }, fields: [] };
  const match = makeSearch([{ id: 'parking-meter', title: 'Parking meter', category: 'Street', runs: [run] }],
    { park: { facet: 'Setting', aliases: [] } });
  assert(match.query('park')(run) < 0 && match.query('park meter')(run) < 0);
  assert(match.query('par')(run) >= 0 && match.query('parking meter')(run) >= 0);
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-public-library-'));
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const shaFile = (file: string) => sha(fs.readFileSync(file));
const args = process.argv.slice(2);
const option = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const cli = path.resolve(option('--cli') ?? fileURLToPath(new URL('../src/cli.ts', import.meta.url)));
const config = path.join(root, 'config.json');
fs.writeFileSync(config, '{}');
process.env.TOPOTOPO_CONFIG = config;
delete process.env.TOPOTOPO_LIBRARIES;

const json = (v: unknown) => Buffer.from(JSON.stringify(v));
const simpleBox: GraphSpec = { nodes: { box: { type: 'box' } }, output: 'box' };
const fixture = path.join(root, 'public');
fs.mkdirSync(fixture);

function fixtureVersion(n: number, graph: GraphSpec, tags: PublicRun['tags'], fields: PublicRun['fields'], related: PublicRun['related'] = {}): PublicRun {
  const key = n.toString(16).padStart(24, '0');
  const source = path.join(root, 'source-' + n);
  const sameNamedDep = path.join(root, 'dependency-' + n);
  initPackage(sameNamedDep, { title: 'Details', main: json({ ...simpleBox, nodes: { box: { type: 'box', params: { center: [n % 3, 0, 0] } } } }) });
  const p = initPackage(source, { title: 'Shared name', main: json(graph) });
  if (graph.nodes.source) {
    fs.mkdirSync(path.join(source, 'inputs'));
    // Both editions contain inputs/same.obj and the same alias, with differing local geometry.
    fs.writeFileSync(path.join(source, 'inputs', 'same.obj'), `v 0 0 0\nv ${n % 3 + 1} 0 0\nv 0 1 0\nf 1 2 3\n`);
    writeManifest(source, { ...p.manifest, files: { detail: '../dependency-' + n } });
  }
  const out = path.join(fixture, 'run', key);
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, 'project.topo');
  const bytes = packPortable(source, file);
  return { id: 'fixture-' + n, key, edition: 'Original', date: '2026-01-01', tags, related, fields, sha256: shaFile(file), bytes };
}

function controlledGraph(width: number, finish: string): GraphSpec {
  return {
    nodes: {
      body: { type: 'box', params: { size: ['=width', 1, 0.5] } },
      source: { type: 'file', params: { path: 'inputs/same.obj' } },
      detail: { type: 'file/detail' },
      merged: { type: 'merge', in: ['body', 'source', 'detail'] },
      paint: { type: 'color', in: 'merged', params: { color: '=finish === "Graphite" ? [0.2,0.2,0.2] : finish === "Juniper" ? [0.1,0.4,0.2] : [0.7,0.1,0.2]' } },
    },
    vars: { width, finish },
    params: {
      width: { type: 'float', default: 1.94, min: 1, max: 3, label: 'Seat width', desc: 'Width in metres.' },
      finish: { type: 'enum', default: 'Juniper', options: ['Juniper', 'Graphite', 'Oxblood'], label: 'Iron finish', desc: 'Lacquer finish.' },
    },
    output: 'paint',
  };
}

const benchFields = (width: number, finish: string) => [
  { id: 'width', label: 'Seat width', value: width, min: 1, max: 3 },
  { id: 'finish', label: 'Iron finish', value: finish, options: ['Juniper', 'Graphite', 'Oxblood'] },
];
const originalBench = fixtureVersion(1, controlledGraph(1.94, 'Juniper'), { 'park bench': 100, green: 100 }, benchFields(1.94, 'Juniper'));
const alternateBench = fixtureVersion(2, controlledGraph(2.57, 'Oxblood'), { 'park bench': 100, red: 100, brass: 100 }, benchFields(2.57, 'Oxblood'));
alternateBench.edition = 'Alternate';
const caféGraph: GraphSpec = {
  nodes: {
    post: { type: 'box', params: { size: [0.1, 2, 0.1] } },
    canopy: { type: 'box', params: { size: ['=canopyDiameter', 0.1, '=canopyDiameter'], center: [0, 1, 0] } },
    both: { type: 'merge', in: ['post', 'canopy'] },
    paint: { type: 'color', in: 'both', params: { color: '=canopyColour === "Saffron" ? [0.8,0.5,0.1] : [0.3,0.5,0.8]' } },
  },
  output: 'paint',
  vars: { canopyDiameter: 2.22, canopyColour: 'Saffron' },
  params: {
    canopyDiameter: { type: 'float', min: 1.5, max: 2.5, label: 'Parasol diameter', desc: 'Canopy width.' },
    canopyColour: { type: 'enum', options: ['Marine', 'Saffron'], label: 'Fabric colour', desc: 'Canopy colour.' },
  },
};
const café = fixtureVersion(3, caféGraph, { cafe: 100, parasol: 100 }, [
  { id: 'canopyDiameter', label: 'Parasol diameter', value: 2.22, min: 1.5, max: 2.5 },
  { id: 'canopyColour', label: 'Fabric colour', value: 'Saffron', options: ['Marine', 'Saffron'] },
], { park: 64 });
café.edition = 'Alternate';
const fountain = fixtureVersion(4, simpleBox, { fountain: 100 }, [], { park: 50 });
const bollards = fixtureVersion(5, simpleBox, { bollard: 100 }, [], { park: 62 });
const fence = fixtureVersion(6, controlledGraph(1.01, 'Graphite'), { fence: 100 }, benchFields(1.01, 'Graphite'), { park: 61 });
const plants = fixtureVersion(7, simpleBox, { tree: 100 }, [], { park: 52 });
const badKey = 'ffffffffffffffffffffffff';
const invalid = new Contents();
invalid.set('invalid.topo', json({ graph: 'main', title: 'Invalid' }));
invalid.set('graphs/main.json', json({ nodes: { file: { type: 'file', params: { path: 'inputs/missing.obj' } } }, output: 'file' }));
const badBytes = invalid.encode();
const badFolder = path.join(fixture, 'run', badKey);
fs.mkdirSync(badFolder, { recursive: true });
fs.writeFileSync(path.join(badFolder, 'project.topo'), badBytes);

const asset = (id: string, title: string, subject: string, ...runs: PublicRun[]): PublicAsset => ({ id, title, subject, category: 'Street', runs });
const catalogue: PublicCatalogue = {
  schema: 1, release: 'fixture-release',
  tagDirectory: Object.fromEntries(['park', 'park bench', 'green', 'red', 'brass', 'cafe', 'parasol', 'fountain', 'bollard', 'fence', 'tree'].map(
    t => [t, { facet: t === 'park' ? 'Setting' : ['green', 'red'].includes(t) ? 'Color' : 'Object', aliases: [] }],
  )),
  assets: [
    asset('park-bench', 'Park bench', 'park bench', originalBench, alternateBench),
    asset('cafe-set', 'Café set', 'cafe', café),
    asset('tiered-fountain', 'Tiered fountain', 'fountain', fountain),
    asset('bollards', 'Bollards', 'bollard', bollards),
    asset('fence', 'Fence', 'fence', fence),
    asset('tree', 'Tree', 'tree', plants),
    asset('invalid', 'Invalid fixture', 'invalid', { id: 'invalid', key: badKey, fields: [], tags: {}, sha256: sha(badBytes), bytes: badBytes.length }),
  ],
};
fs.writeFileSync(path.join(fixture, 'library-index.json'), json(catalogue));

// Keep the test's transport external-network-free without adding an origin override to the shipped client.
const shim = path.join(root, 'offline-fetch.mjs');
fs.writeFileSync(shim, `
import fs from 'node:fs';
import path from 'node:path';
const original = globalThis.fetch;
const root = process.env.FIXTURE_PUBLIC;
const changes = process.env.FIXTURE_CONTROL;
const journal = process.env.FIXTURE_JOURNAL;
globalThis.fetch = async (input, opts) => {
  const url = String(input);
  if (/^(data|blob):/.test(url)) return original(input, opts);
  const m = /^https:\\/\\/bench\\.topotopo\\.dev\\/(library-index\\.json|run\\/[a-f0-9]{24}\\/project\\.topo)$/.exec(url);
  fs.appendFileSync(journal, JSON.stringify({url,redirect:opts?.redirect})+'\\n');
  if (!m || opts.redirect !== 'error') throw Error('Forbidden network request '+url);
  const mode = fs.readFileSync(changes,'utf8');
  if (mode === 'offline') throw Error('Offline fixture');
  if (mode === 'redirect' && m[1].endsWith('project.topo')) return new Response(null,{status:302,headers:{location:'https://example.test/other'}});
  if ((mode === 'wait' || mode === 'wait:'+m[1]) && m[1].endsWith('project.topo')) return await new Promise((resolve,reject) => {
    const stop = () => { fs.appendFileSync(journal,JSON.stringify({cancelled:true})+'\\n'); reject(opts.signal.reason); };
    if (opts.signal.aborted) stop(); else opts.signal.addEventListener('abort',stop,{once:true});
  });
  const data = fs.readFileSync(path.join(root,m[1]));
  if (mode === 'wrong-hash' && m[1].endsWith('project.topo')) data[data.length - 1] ^= 1;
  if (mode === 'wrong-size' && m[1].endsWith('project.topo')) return new Response(data.subarray(0,data.length-1));
  return new Response(data,{headers:{'content-length':String(data.length)}});
};`);

async function cacheChecks() {
  const loaded = parsePublicCatalogue(catalogue);
  assert.equal(loaded.release, catalogue.release);
  const damaged = structuredClone(catalogue);
  damaged.assets[1].runs[0].key = '../escape';
  assert.throws(() => parsePublicCatalogue(damaged), /invalid/);
  let fetches = 0, when = 1000, offline = true, corrupt = false;
  const fetcher: typeof fetch = async (url, opts) => {
    assert.equal(url, 'https://bench.topotopo.dev/library-index.json');
    assert.equal(opts?.redirect, 'error');
    fetches++;
    if (offline) throw new Error('test disconnected');
    return new Response(corrupt ? '{}' : JSON.stringify(catalogue));
  };
  const home = path.join(root, 'cache-check'), make = (appVersion: string) => new LibraryClient({ home, appVersion, now: () => when, fetch: fetcher });
  const first = make('app-a');
  await assert.rejects(first.catalogue(), /Connect once/);
  offline = false;
  assert.equal((await first.catalogue()).source, 'network');
  assert.equal((await first.catalogue()).source, 'cache');
  assert.equal(fetches, 2);
  when += 24 * 60 * 60 * 1000 + 1;
  assert.equal((await first.catalogue()).source, 'network');
  assert.equal((await make('app-b').catalogue()).source, 'network');
  corrupt = true;
  const fallback = await make('app-b').catalogue({ refresh: true });
  assert.equal(fallback.source, 'cache');
  assert.match(fallback.warning ?? '', /refresh failed/);
  assert.equal(fallback.catalogue.release, catalogue.release);
  console.log('PASS catalogue validated, cached offline, refreshed by time and app release, prior release retained on failure');
}

async function openLocal(dir: string) {
  const engine = new Engine(createNodeHost({ baseDir: dir, workers: 0 }));
  await engine.init();
  return openPackage(engine, dir, { restore: false }).session;
}

async function withMcp(publicDir: string, work: string, run: (client: Client, journal: string, controls: string, home: string, project: string) => Promise<void>, bench = false) {
  const home = path.join(work, 'home'), project = path.join(work, 'original');
  const controls = path.join(work, 'control.txt'), journal = path.join(work, 'journal.jsonl');
  initPackage(project, { title: 'Original', main: json(simpleBox) });
  fs.writeFileSync(journal, '');
  fs.writeFileSync(controls, 'offline');
  const client = new Client({ name: 'official-library-test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--import', pathToFileURL(shim).href, cli, 'mcp', '--package', project],
    env: { ...getDefaultEnvironment(), TOPOTOPO_HOME: home, TOPOTOPO_CONFIG: config, TOPOTOPO_WORKERS: '0',
      TOPOTOPO_NODE_CACHE_DIR: process.env.TOPOTOPO_NODE_CACHE_DIR!, TOPOTOPO_BENCH: bench ? '1' : '0',
      FIXTURE_PUBLIC: publicDir, FIXTURE_CONTROL: controls, FIXTURE_JOURNAL: journal },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', data => { stderr = (stderr + data.toString()).slice(-8000); });
  await client.connect(transport);
  try { await run(client, journal, controls, home, project); }
  catch (e) { console.error(stderr); throw e; }
  finally { await client.close(); }
}

const entries = (file: string): { url?: string; cancelled?: boolean }[] =>
  fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
async function waitFor(test: () => boolean) {
  const until = Date.now() + 5000;
  while (!test()) {
    if (Date.now() > until) throw new Error('Timed out waiting for fixture download.');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function actualMcp(publicDir: string, real: boolean) {
  const records = parsePublicCatalogue(JSON.parse(fs.readFileSync(path.join(publicDir, 'library-index.json'), 'utf8')));
  const version = (id: string, edition?: string) => records.assets.find(a => a.id === id)!.runs.find(r => !edition || r.edition === edition)!;
  const bench = version('park-bench', 'Alternate'), table = version('cafe-set', 'Alternate'), water = version('tiered-fountain');
  const frozen = [bench, table, water].map(r => path.join(publicDir, 'run', r.key, 'project.topo'));
  const originalHashes = frozen.map(shaFile);
  const work = path.join(root, real ? 'actual-mcp' : 'fixture-mcp');
  let proof: { moved: string; firstGLB: string; expected: ReturnType<typeof fingerprint>; vars: GraphSpec['vars'] } | undefined;
  await withMcp(publicDir, work, async (mcp, journal, control, home, original) => {
    const call = async (name: string, a: Record<string, unknown>, error = false) => {
      const r: any = await mcp.callTool({ name, arguments: a });
      const text = r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
      assert.equal(!!r.isError, error, text);
      return text;
    };
    const library = async (a: Record<string, unknown>) => JSON.parse(await call('library', a));
    const tools = await mcp.listTools();
    assert.ok(tools.tools.some(t => t.name === 'library'));
    assert.match(mcp.getInstructions() ?? '', /OFFICIAL LIBRARY/);
    assert.match(await call('help', { topic: 'library' }), /editable scene/);
    const local = await call('workspace', { action: 'search', query: 'bench' });
    assert.match(local, /topotopo\/street/);
    const originalSha = shaFile(path.join(original, 'graphs', 'main.json'));
    // The failed first-use search has no valid catalogue to fall back to.
    assert.match(await call('library', { action: 'search', query: 'park' }, true), /Connect once/);
    fs.writeFileSync(control, '');
    const first = await library({ action: 'search', query: 'park' });
    assert.equal(first.matches.length, 5);
    if (real) {
      // Other park structures may outrank the bench as the Library grows.
      const ids = first.matches.map((match: { asset: string }) => match.asset);
      assert.ok(ids.includes('park-bench'), JSON.stringify(ids));
      assert.ok(!ids.includes('parking-meter'), JSON.stringify(ids));
    } else assert.equal(first.matches[0].asset, 'park-bench');
    assert.equal(first.catalogueSource, 'network');
    assert.equal(first.matches[0].links.download, 'https://bench.topotopo.dev/run/' + first.matches[0].key + '/project.topo');
    assert.ok(first.matches[0].reason);
    assert.equal(entries(journal).filter(e => e.url?.endsWith('/project.topo')).length, 0);
    fs.writeFileSync(control, 'offline');
    const cached = await library({ action: 'search', query: 'park' });
    assert.deepEqual(first.matches, cached.matches);
    assert.equal(entries(journal).length, 2);
    const stale = await library({ action: 'refresh' });
    assert.match(stale.warning, /cached release/);
    assert.equal(stale.release, first.release);
    assert.equal(shaFile(path.join(original, 'graphs', 'main.json')), originalSha);
    if (!real) {
      const match = await library({ action: 'search', tags: ['green', 'brass'] });
      assert.equal(match.total, 0, 'filters must match the same edition');
      assert.equal((await library({ action: 'search', query: 'green brass' })).total, 0);
      const pair = await library({ action: 'search', query: 'red brass' });
      assert.equal(pair.tagMode, 'both');
      assert.equal(pair.matches[0].key, alternateBench.key);
      assert.deepEqual(pair.matches[0].evidence.parts, [{ label: 'red', level: 4 }, { label: 'brass', level: 4 }]);
      assert.equal((await library({ action: 'search', query: 'green brass', matchTag: 'green' })).matches[0].key, originalBench.key);
      assert.equal((await library({ action: 'search', query: 'park', minMatch: 4 })).total, 4);
      assert.equal((await library({ action: 'search', query: 'park', minMatch: 0, tags: ['red'] })).total, 1);
      assert.equal((await library({ action: 'search', query: 'park', matchTag: 'park bench' })).total, 1);
      assert.match(await call('library', { action: 'search', query: 'park', minMatch: 5 }, true), /minMatch/);
      assert.match(await call('library', { action: 'search', query: 'park', matchTag: 'tree' }, true), /matchTag/);
    }

    fs.writeFileSync(control, 'wrong-hash');
    assert.match(await call('library', { action: 'import', key: bench.key }, true), /SHA-256/);
    fs.writeFileSync(control, 'wrong-size');
    assert.match(await call('library', { action: 'import', key: bench.key }, true), /byte count/);
    fs.writeFileSync(control, 'redirect');
    assert.match(await call('library', { action: 'import', key: bench.key }, true), /redirect/);
    assert.ok(!fs.existsSync(path.join(home, 'library-projects')), 'failed downloads produced no project folders');
    fs.writeFileSync(control, 'wait');
    const before = entries(journal).length, controller = new AbortController();
    const pending = mcp.callTool({ name: 'library', arguments: { action: 'import', key: bench.key } }, undefined, { signal: controller.signal });
    await waitFor(() => entries(journal).length > before);
    controller.abort();
    await assert.rejects(pending);
    await waitFor(() => entries(journal).some(e => e.cancelled));
    assert.ok(!fs.existsSync(path.join(home, 'library-projects')));
    assert.match(await call('workspace', { action: 'get' }), /Original/);
    assert.equal(shaFile(path.join(original, 'graphs', 'main.json')), originalSha);

    fs.writeFileSync(control, '');
    const imported = await library({ action: 'import', key: bench.key });
    const importedSession = await openLocal(imported.directory);
    assert.equal(importedSession.getGraph(imported.graph).vars?.width, 2.57);
    assert.equal(importedSession.getGraph(imported.graph).vars?.finish, 'Oxblood');
    const savedBench = fingerprint((await importedSession.cook(imported.graph)).geo!);
    assert.match(await call('workspace', { action: 'get' }), /graph/);
    const onlyImported = fs.readdirSync(path.join(home, 'library-projects')).length;
    if (!real) {
      assert.match(await call('library', { action: 'assemble', placements: [{ id: 'good', key: bench.key }, { id: 'bad', key: badKey }] }, true), /missing.obj/);
      assert.equal(fs.readdirSync(path.join(home, 'library-projects')).length, onlyImported);
    }
    // Cancel with one valid project already extracted in the staged scene.
    fs.writeFileSync(control, 'wait:run/' + table.key + '/project.topo');
    const stagedCount = entries(journal).length, cancelled = entries(journal).filter(e => e.cancelled).length;
    const stop = new AbortController();
    const partial = mcp.callTool({ name: 'library', arguments: { action: 'assemble', placements: [{ id: 'a', key: bench.key }, { id: 'b', key: table.key }] } }, undefined, { signal: stop.signal });
    await waitFor(() => entries(journal).length >= stagedCount + 2);
    stop.abort();
    await assert.rejects(partial);
    await waitFor(() => entries(journal).filter(e => e.cancelled).length > cancelled);
    await waitFor(() => fs.readdirSync(path.join(home, 'library-projects')).length === onlyImported);
    fs.writeFileSync(control, '');
    assert.match(await call('library', { action: 'assemble', placements: [{ id: 'bench', key: bench.key, controls: { misspelled: 1 } }] }, true), /no control/);
    assert.equal(fs.readdirSync(path.join(home, 'library-projects')).length, onlyImported);
    const additional = real ? [] : [version('park-bench', 'Original'), version('fence')];
    const chosen = [bench, table, water, ...additional];
    const count = entries(journal).length;
    const made = await library({ action: 'assemble', title: 'Park', placements: [
      { id: 'bench_left', key: bench.key, position: [-4, 0, 2], controls: { width: 1.55, finish: 'Graphite' } },
      { id: 'bench_right', key: bench.key, position: [4, 0, 2] },
      { id: 'cafe', key: table.key, position: [-4, 0, -3], controls: { canopyDiameter: 1.7 } },
      { id: 'fountain', key: water.key, position: [0, 0, -3] },
      ...additional.map((selection, i) => ({ id: 'extra' + i, key: selection.key, position: [i * 3, 0, -6] })),
    ] });
    const downloads = entries(journal).slice(count).map(e => e.url);
    assert.deepEqual(downloads, chosen.map(r => 'https://bench.topotopo.dev/run/' + r.key + '/project.topo'));
    assert.equal(Object.keys(readManifest(made.directory).files ?? {}).length, chosen.length);
    const p = (id: string) => made.placements.find(p => p.id === id);
    const left = p('bench_left'), right = p('bench_right'), café = p('cafe'), fountainPlacement = p('fountain');
    if (!real) assert.deepEqual(fountainPlacement.variables.controls, {}, 'assets without vars still have transforms');
    const scene = await openLocal(made.directory), g = scene.getGraph('main');
    assert.equal(g.vars?.[left.variables.controls.width], 1.55);
    assert.equal(g.vars?.[left.variables.controls.finish], 'Graphite');
    assert.equal(g.vars?.[right.variables.controls.width], 2.57);
    assert.equal(g.vars?.[right.variables.controls.finish], 'Oxblood');
    assert.equal(g.vars?.[café.variables.controls.canopyDiameter], 1.7);
    assert.equal(g.vars?.[café.variables.controls.canopyColour], 'Saffron');
    let result = await scene.cook('main');
    assert.ok(result.ok);
    const leftBefore = fingerprint(result.results.get(left.node)!.geo!);
    assert.deepEqual(fingerprint(result.results.get(right.node)!.geo!), savedBench);
    assert.notDeepEqual(leftBefore, savedBench);
    for (const [i, selection] of additional.entries()) {
      // Both a second edition and another asset deliberately have the same manifest ID,
      // inputs/same.obj and the file/detail dependency alias. Each must match its standalone cook.
      const local = path.join(work, 'standalone' + i);
      unpackPortable(path.join(publicDir, 'run', selection.key, 'project.topo'), local);
      const standalone = await openLocal(local);
      const independent = fingerprint((await standalone.cook('main')).geo!);
      assert.deepEqual(fingerprint(result.results.get(p('extra' + i).node)!.geo!), independent);
      assert.notDeepEqual(independent, savedBench);
    }
    await call('edit', { ops: [{ op: 'vars', vars: { [left.variables.controls.width]: 1.85, [left.variables.controls.finish]: 'Juniper', [left.variables.position]: [-4.5, 0, 2] } }] });
    const edited = await openLocal(made.directory);
    result = await edited.cook('main');
    assert.ok(result.ok);
    assert.notDeepEqual(fingerprint(result.results.get(left.node)!.geo!), leftBefore);
    assert.deepEqual(fingerprint(result.results.get(right.node)!.geo!), savedBench);
    const expected = fingerprint(result.geo!), expectedVars = edited.getGraph('main').vars;
    const firstGLB = path.join(work, 'original.glb');
    await call('export', { path: firstGLB, format: 'glb' });
    const archive = path.join(work, 'scene.topo');
    await library({ action: 'save', path: archive });
    const archiveHash = shaFile(archive);
    await call('library', { action: 'save', path: archive }, true);
    assert.equal(shaFile(archive), archiveHash);
    const clean = path.join(work, 'clean'), moved = path.join(clean, 'scene.topo');
    fs.mkdirSync(clean);
    fs.renameSync(archive, moved);
    proof = { moved, firstGLB, expected, vars: expectedVars };
    assert.equal(shaFile(path.join(original, 'graphs', 'main.json')), originalSha);
  });
  assert.ok(proof);
  // Close the producing MCP and move its private home out of the way, including all its editable copies.
  // The receiving MCP has a new empty home, no catalogue, and a network guard from the first request.
  const saved = proof as NonNullable<typeof proof>;
  fs.renameSync(path.join(work, 'home'), path.join(work, 'offline-source-home'));
  await withMcp(publicDir, path.join(work, 'receiving-mcp'), async (mcp, journal) => {
    const call = async (name: string, a: Record<string, unknown>) => {
      const r: any = await mcp.callTool({ name, arguments: a });
      const text = r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
      assert.ok(!r.isError, text);
      return text;
    };
    // The first reply can contain the connection's ordinary startup note as a separate block.
    await call('workspace', { action: 'get' });
    const opened = JSON.parse(await call('library', { action: 'open', path: saved.moved }));
    assert.equal(entries(journal).length, 0);
    const reopened = await openLocal(opened.directory);
    assert.deepEqual(reopened.getGraph('main').vars, saved.vars);
    assert.deepEqual(fingerprint((await reopened.cook('main')).geo!), saved.expected);
    const secondGLB = path.join(path.dirname(saved.moved), 'reopened.glb');
    await call('export', { path: secondGLB, format: 'glb' });
    assert.equal(shaFile(secondGLB), shaFile(saved.firstGLB));
    const p = reopened.getGraph('main').vars!;
    const rotation = Object.keys(p).find(k => k.startsWith('bench_left__rotation'))!;
    await call('edit', { ops: [{ op: 'vars', vars: { [rotation]: [0, 25, 0] } }] });
    const edited = await openLocal(opened.directory);
    assert.deepEqual(edited.getGraph('main').vars?.[rotation], [0, 25, 0]);
    assert.deepEqual(frozen.map(shaFile), originalHashes);
    console.log(`PASS ${real ? 'actual Library' : 'fixture'} MCP search, failed/cancelled imports, independent editable scene, save/move/offline reopen and byte-identical GLB`);
  });
}

try {
  await cacheChecks();
  await actualMcp(fixture, false);
  await withMcp(fixture, path.join(root, 'bench'), async (mcp, journal) => {
    const tools = await mcp.listTools();
    assert.ok(!tools.tools.some(t => t.name === 'library'));
    assert.ok(tools.tools.some(t => t.name === 'workspace'));
    assert.doesNotMatch(mcp.getInstructions() ?? '', /OFFICIAL LIBRARY/);
    const missing: any = await mcp.callTool({ name: 'library', arguments: { action: 'search', query: 'park' } });
    assert.ok(missing.isError);
    assert.equal(entries(journal).length, 0);
    console.log('PASS scored Bench MCP has no official Library tool or instructions');
  }, true);
  const publicDir = option('--public');
  if (publicDir) await actualMcp(path.resolve(publicDir), true);
  console.log('Public Library: all checks passed.');
} finally {
  if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir())) fs.rmSync(root, { force: true, recursive: true });
}
