// The cook for Unreal and the plugin's setup, without the editor: `topotopo unreal setup` (the plugin copied, the .uproject, the
// Auto Reimport exclusions, .gitignore, idempotence, refusals), the cook's mapping of output kinds to files and import steps
// (src/host/unreal.ts, integrations/unreal/PROTOCOL.md), axes in rows and sockets, freshness and incremental cooks, a failed output
// keeping its last good files, status, the jobs file, and that the plugin's C++ speaks the same protocol and exclusions. What the
// plugin does in the editor (import, reimport, Auto Reimport) is not checked here.
import './cache-guard.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import '../src/nodes/index.ts';
import { cookCommand } from '../src/host/cook-command.ts';
import { COOK_PROTOCOL, RECORD_SCHEMA } from '../src/host/cook.ts';
import { engineSha256 } from '../src/host/engine-code.ts';
import { cookedFor, glbJson } from '../src/host/godot.ts';
import { GITIGNORE_LINES, PLUGIN_NAME, PLUGIN_SOURCE, REIMPORT_INI, UNREAL_EXCLUDES, assetName, contentPathOf, enableInUproject, isContentPath, missingExcludes, normalContentPath, unrealCommand, unrealPlan, unrealStatus, withExcludes } from '../src/host/unreal.ts';
import { UNREAL_COMMANDS } from '../src/host/unreal-commands.ts';
import { canonicalJSON } from '../src/io/source.ts';
import { topicText } from '../src/mcp/docs.ts';
import { packageOutputs } from '../src/packages/registry.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.ts');
const FIXTURE = path.join(ROOT, 'test', 'data', 'cook', 'props');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-unreal-'));
process.env.TOPOTOPO_CONFIG = process.env.TOPOTOPO_UNREAL_TEST_CONFIG ?? path.join(tmp, 'config.json');
process.env.TOPOTOPO_CACHE = path.join(tmp, 'cache');

let fail = 0, pass = 0;
const check = (ok: boolean, what: string) => { if (ok) { pass++; console.log(`  ok   ${what}`); } else { fail++; console.log(`  FAIL ${what}`); } };
const section = (s: string) => console.log(`\n${s}`);
const write = (f: string, text: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const copyDir = (from: string, to: string) => fs.cpSync(from, to, { recursive: true });
const posix = (p: string) => p.split(path.sep).join('/');

/** An empty Unreal project; `props` puts the fixture package at Content/props. */
function project(name: string, props = true): string {
  const dir = path.join(tmp, name);
  write(path.join(dir, `${name}.uproject`), JSON.stringify({ FileVersion: 3, EngineAssociation: '5.8', Plugins: [{ Name: 'PythonScriptPlugin', Enabled: true }] }, null, '\t') + '\n');
  if (props) copyDir(FIXTURE, path.join(dir, 'Content', 'props'));
  return dir;
}

async function run(fn: (argv: string[], io: { out: (s: string) => void; err: (s: string) => void }) => Promise<number>, argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await fn(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n'), text: [...out, ...err].join('\n') };
}
const cook = (argv: string[]) => run(cookCommand as any, argv);
const unreal = (argv: string[]) => run(unrealCommand as any, argv);
const readJson = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const moduleNames = ['TopoTopoPCG', 'TopoTopoPCGEditor', 'TopoTopoImport', 'TopoTopoImportEditor'];
const legacyPlugins = ['TopoTopoImport', 'TopoTopoPCG'];

/** A small package in a project's Content/<name>: one graph, its outputs, and an import file when given. */
function pkg(game: string, name: string, nodes: Record<string, unknown>, outputs: Record<string, unknown>, importText?: string): string {
  const dir = path.join(game, 'Content', name);
  write(path.join(dir, `${name}.topo`), JSON.stringify({ title: name, graph: name, created: '2026-01-01', name: `studio/${name}` }));
  write(path.join(dir, 'graphs', `${name}.json`), JSON.stringify({ nodes, output: Object.values(outputs as Record<string, { node: string }>)[0].node, outputs }));
  if (importText) write(path.join(dir, `${name}.topo.import`), importText);
  return dir;
}

// ---------------------------------------------------------------------------------------------------------- paths
section('content paths');
{
  const p = path.join(tmp, 'paths');
  check(contentPathOf(p, path.join(p, 'Content', 'props')) === '/Game/props', 'Content/props is /Game/props');
  let threw = '';
  try { contentPathOf(p, path.join(p, 'Plugins', 'Kit', 'Content', 'props')); } catch (e: any) { threw = e.message; }
  check(/in the plugin Kit: .*belong under the project's Content\/ for now/.test(threw), `a plugin's Content/ is refused for now (${threw.slice(-80)})`);
  check(isContentPath('/Game/props') && isContentPath('/Game') && !isContentPath('/home/me/game/Content/props') && !isContentPath('/Gamer/x') && !isContentPath('C:/game/Content'),
    'a content path starts with /Game; an absolute macOS or Linux path is a folder');
  threw = '';
  try { contentPathOf(p, path.join(p, 'Saved', 'x')); } catch (e: any) { threw = e.message; }
  check(/outside the Unreal project's Content/.test(threw), 'a folder outside Content/ is refused');
  check(normalContentPath('/Game//props/./a/../b/') === '/Game/props/b', 'a content path is normalised');
  threw = '';
  try { normalContentPath('/Game/my props'); } catch (e: any) { threw = e.message; }
  check(/no Unreal content path/.test(threw), 'a folder name Unreal refuses is refused');
  check(assetName('a.b c') === 'a_b_c', 'an asset name loses what Unreal refuses');
}

// ---------------------------------------------------------------------------------------------------------- setup
section('unreal setup');
{
  const game = project('setupgame', false);
  const s = await unreal(['setup', game]);
  const copied = path.join(game, 'Plugins', PLUGIN_NAME);
  check(s.code === 0 && fs.readdirSync(path.join(game, 'Plugins')).join() === 'TopoTopo', `setup installs only Plugins/TopoTopo (${s.out.split('\n')[0]})`);
  const descriptor = readJson(path.join(copied, 'TopoTopo.uplugin'));
  check(descriptor.Modules.map((m: any) => m.Name).join() === moduleNames.join(), 'the installed descriptor lists all four modules');
  check(fs.existsSync(path.join(copied, 'Source', 'TopoTopoImportEditor', 'Private', 'TopoTopoImporter.cpp')) && fs.existsSync(path.join(copied, 'README.md')), 'with its source and README');
  const entry = readJson(path.join(game, 'setupgame.uproject')).Plugins.find((p: any) => p.Name === PLUGIN_NAME);
  check(entry?.Enabled === true && entry.SupportedTargetPlatforms?.join() === 'Win64', 'TopoTopo is enabled in the .uproject for Win64');
  check(readJson(path.join(game, 'setupgame.uproject')).Plugins.some((p: any) => p.Name === 'PythonScriptPlugin'), "the .uproject's other plugins stay");
  check(readJson(process.env.TOPOTOPO_CONFIG!).install?.cli && readJson(process.env.TOPOTOPO_CONFIG!).install?.node, 'where TopoTopo is goes in the install record');
  const ini = fs.readFileSync(path.join(game, ...REIMPORT_INI.split('/')), 'utf8');
  check(!missingExcludes(game).length && UNREAL_EXCLUDES.every((w) => ini.includes(`(Wildcard="${w}",bInclude=False)`)), 'the ini excludes every TopoTopo folder from Auto Reimport');
  check(ini.includes('!AutoReimportDirectorySettings=ClearArray') && ini.includes('(Wildcard="Localization/*",bInclude=False)'), "the ini replaces the engine's entry and keeps its wildcard");
  const ignore = fs.readFileSync(path.join(game, '.gitignore'), 'utf8');
  check(GITIGNORE_LINES.every((l) => ignore.includes(l)), '.gitignore holds the cook\'s lines');
  check(ignore.split(/\r?\n/).includes('/Content/**/exports/'), '.gitignore ignores exports at any depth under Content/');

  // again: nothing changes, and what the build wrote stays
  write(path.join(copied, 'Binaries', 'Win64', 'built.dll'), 'x');
  write(path.join(copied, 'stale.txt'), 'x');
  const before = [fs.readFileSync(path.join(game, 'setupgame.uproject'), 'utf8'), fs.readFileSync(path.join(game, ...REIMPORT_INI.split('/')), 'utf8'), fs.readFileSync(path.join(game, '.gitignore'), 'utf8')];
  const again = await unreal(['setup', path.join(game, 'setupgame.uproject')]);
  check(again.code === 0 && /already/.test(again.out), 'setup takes a .uproject too, and says what was already there');
  const after = [fs.readFileSync(path.join(game, 'setupgame.uproject'), 'utf8'), fs.readFileSync(path.join(game, ...REIMPORT_INI.split('/')), 'utf8'), fs.readFileSync(path.join(game, '.gitignore'), 'utf8')];
  check(before.every((t, i) => t === after[i]), 'a second setup changes nothing');
  check(fs.existsSync(path.join(copied, 'Binaries', 'Win64', 'built.dll')) && !fs.existsSync(path.join(copied, 'stale.txt')), 'what the build wrote stays, and what an old plugin had goes');

  const off = project('noenable', false);
  const n = await unreal(['setup', off, '--no-enable']);
  check(n.code === 0 && !readJson(path.join(off, 'noenable.uproject')).Plugins.some((p: any) => p.Name === PLUGIN_NAME), '--no-enable leaves the .uproject');
  const legacy = project('legacy', false);
  const legacyProject = path.join(legacy, 'legacy.uproject');
  const legacyDescriptor = (projectDir: string, name: string) => path.join(projectDir, 'Plugins', name, `${name}.uplugin`);
  for (const name of legacyPlugins) write(legacyDescriptor(legacy, name), '{"CreatedByURL":"https://topotopo.dev"}');
  write(legacyProject, JSON.stringify({ Plugins: legacyPlugins.map((Name) => ({ Name, Enabled: true })) }));
  const legacyStatus = await unreal(['status', legacy]);
  check(legacyStatus.out.includes('no TopoTopo plugin') && !unrealStatus(legacy).plugin, 'status requires the unified plugin descriptor');
  const upgraded = await unreal(['setup', legacy]);
  const removed = upgraded.out.split('\n').filter((line) => line.startsWith('removed earlier TopoTopo plugins:'));
  check(upgraded.code === 0 && removed.length === 1 && legacyPlugins.every((name) => removed[0].includes(`Plugins/${name}/`))
    && fs.readdirSync(path.join(legacy, 'Plugins')).join() === 'TopoTopo' && readJson(legacyProject).Plugins.map((p: any) => p.Name).join() === 'TopoTopo',
    'setup removes both earlier TopoTopo installs and their project references');
  const foreign = project('foreign', false);
  const foreignFile = legacyDescriptor(foreign, legacyPlugins[0]);
  const foreignText = '{"CreatedByURL":"https://example.com"}';
  write(foreignFile, foreignText);
  const warned = await unreal(['setup', foreign]);
  check(warned.code === 0 && warned.out.includes(`warning: left Plugins/${legacyPlugins[0]}/ alone`)
    && fs.existsSync(foreignFile) && fs.readFileSync(foreignFile, 'utf8') === foreignText, 'setup warns and leaves a plugin installed by another creator alone');

  const bare = '{"Plugins":[{"Name":"TopoTopo","Enabled":true}]}';
  const withPlatforms = enableInUproject(bare, PLUGIN_NAME, ['Win64'])!;
  check(JSON.parse(withPlatforms).Plugins[0].SupportedTargetPlatforms?.join() === 'Win64' && enableInUproject(withPlatforms, PLUGIN_NAME, ['Win64']) === null,
    'an enabled entry without the platforms gains them, once');

  const notAProject = path.join(tmp, 'nothing');
  fs.mkdirSync(notAProject);
  const e = await unreal(['setup', notAProject]);
  check(e.code === 2 && /no Unreal project folder/.test(e.err), `a folder without a .uproject exits 2 (${e.err})`);
  check((await unreal(['setup'])).code === 2 && (await unreal(['nope'])).code === 2, 'usage errors exit 2');

  let threw = '';
  try { enableInUproject('not json', PLUGIN_NAME); } catch (x: any) { threw = x.message; }
  check(/no JSON/.test(threw), 'a broken .uproject is said, not overwritten');
  check(enableInUproject(bare, PLUGIN_NAME) === null, 'an enabled plugin stays as it is');

  // an ini that already has an entry of its own keeps it
  const own = '[/Script/UnrealEd.EditorLoadingSavingSettings]\n+AutoReimportDirectorySettings=(SourceDirectory="/Game/",MountPoint="",Wildcards=((Wildcard="Mine/*",bInclude=False)))\n';
  const merged = withExcludes(own)!;
  check(merged.includes('Wildcard="Mine/*"') && UNREAL_EXCLUDES.every((x) => merged.includes(`Wildcard="${x}"`)) && !merged.includes('ClearArray'), 'a /Game/ entry of the project keeps its wildcards and gains the exclusions');
  check(withExcludes(merged) === null, 'and is left alone next time');
}

// ----------------------------------------------------------------------------------------------------------- plan
section('unreal setup --editor-only');
{
  const game = project('editoronly', false);
  const file = path.join(game, 'editoronly.uproject');
  const plugin = () => readJson(file).Plugins.find((p: any) => p.Name === PLUGIN_NAME);
  const normal = await unreal(['setup', game]);
  check(normal.code === 0 && plugin()?.TargetAllowList === undefined, 'setup leaves a new plugin entry available to every target by default');
  const editor = await unreal(['setup', game, '--editor-only']);
  check(editor.code === 0 && plugin()?.Enabled === true && JSON.stringify(plugin()?.TargetAllowList) === '["Editor"]',
    `--editor-only restricts the enabled plugin to the Editor target (${editor.err || JSON.stringify(plugin()?.TargetAllowList)})`);
  const saved = fs.readFileSync(file, 'utf8');
  const again = await unreal(['setup', game]);
  check(again.code === 0 && JSON.stringify(plugin()?.TargetAllowList) === '["Editor"]' && fs.readFileSync(file, 'utf8') === saved,
    'setup without the flag preserves the Editor target allow list');
}

section('the plan: what each kind becomes');
{
  const options = { folder: '/Game/p/outputs', instancing: 'packed' as const, per_output_folders: true, skip: [] };
  const at = 'Saved/TopoTopo/Game/p/outputs';
  const mesh = unrealPlan({ id: 'crate', kind: 'mesh', files: [`${at}/crate/crate.glb`, `${at}/crate/crate_lod2.glb`, `${at}/crate/crate_lod1.glb`, `${at}/crate/crate.sockets.json`] }, options);
  check(mesh.length === 1 && mesh[0].as === 'static_mesh' && mesh[0].folder === '/Game/p/outputs/crate' && mesh[0].name === 'crate', 'a mesh is one static mesh in its folder');
  check(mesh[0].lods?.join() === `${at}/crate/crate_lod1.glb,${at}/crate/crate_lod2.glb` && mesh[0].sockets === `${at}/crate/crate.sockets.json`, 'its LODs in order, and its sockets');
  const inst = unrealPlan({ id: 'scatter', kind: 'instances', files: [`${at}/scatter/scatter.instances.csv`, `${at}/scatter/scatter.instances.meshes.json`, `${at}/scatter/scatter_meshes/a.glb`, `${at}/scatter/scatter_meshes/b.glb`] }, options);
  check(inst.map((s) => s.as).join() === 'static_mesh,static_mesh,instances,points', 'instances: the meshes first, then the instances and the points');
  check(inst[0].folder === '/Game/p/outputs/scatter/Meshes' && inst[2].name === 'scatter_Instances' && inst[3].name === 'scatter_Points' && inst[2].meshes?.a === '/Game/p/outputs/scatter/Meshes/a.a', 'with the assets its rows name');
  const flat = unrealPlan({ id: 'scatter', kind: 'instances', files: [`${at}/scatter.instances.csv`, `${at}/scatter_meshes/a.glb`] }, { ...options, per_output_folders: false });
  check(flat[0].folder === '/Game/p/outputs/scatter_Meshes', 'flat: its meshes keep a folder of their own');
  const points = unrealPlan({ id: 'pts', kind: 'points', files: [`${at}/pts/pts.points.csv`] }, options);
  check(points.length === 1 && points[0].as === 'points' && points[0].name === 'pts_Points', 'points are a PCG asset');
  const tex = unrealPlan({ id: 'panels', kind: 'textures', files: [`${at}/panels/a.png`, `${at}/panels/b c.png`] }, options);
  check(tex.map((s) => `${s.as}:${s.name}`).join() === 'texture:a,texture:b_c', 'textures are one asset per image');
  const land = unrealPlan({ id: 'isle', kind: 'terrain', files: [`${at}/isle/landscape.json`, `${at}/isle/heightmap.png`] }, options);
  check(land.length === 1 && land[0].as === 'landscape' && land[0].file === `${at}/isle/landscape.json`, 'terrain is its bundle');
}

// ----------------------------------------------------------------------------------------------------------- cook
section('output-specific engine cook files');
{
  const game = project('independent', false);
  const dir = pkg(game, 'pair', {
    left: { type: 'box', params: { size: ['=width', 1, 1] } },
    right: { type: 'box', params: { size: ['=depth', 1, 1] } },
  }, { left: { node: 'left', kind: 'mesh' }, right: { node: 'right', kind: 'mesh' } });
  const file = path.join(dir, 'graphs', 'pair.json'), report = path.join(game, 'report.json');
  const graph = { ...readJson(file), vars: { width: 1, depth: 2 } };
  const save = () => write(file, JSON.stringify(graph));
  const run = () => cook([dir, '--for', 'unreal', '--no-cache', '--report', report]);
  const out = (id: string) => readJson(report).outputs.find((o: any) => o.id === id);
  const bytes = (id: string): Buffer[] => out(id).files.map((f: string) => fs.readFileSync(path.join(game, f)));
  save();
  check((await run()).code === 0 && out('left').state === 'written' && out('right').state === 'written', 'both outputs are written on the first cook');
  const right = bytes('right');
  const encoded = glbJson(right[0])?.asset?.extras?.source;
  const source = typeof encoded === 'string' ? JSON.parse(encoded) : encoded;
  check(typeof encoded === 'string' && encoded === canonicalJSON(source), `Unreal stores the source as a canonical JSON string (got ${typeof encoded})`);
  check(source?.engine_sha256 === engineSha256() && /^[a-f0-9]{64}$/.test(source.nodes_sha256)
    && !Object.hasOwn(source, 'graph_sha256') && JSON.stringify(source.vars) === '{"depth":2}',
    'the GLB records the engine and the output nodes and vars');
  check(cookedFor(path.join(game, out('right').files[0])) === 'studio/pair', 'the cooked GLB names its owning package');
  const again = await run();
  check(again.code === 0 && out('right').state === 'unchanged' && !out('right').written.length && bytes('right')[0].equals(right[0]),
    'the same Unreal GLB stays unchanged on a second cook');
  graph.vars.width = 3;
  save();
  check(unrealStatus(game).packages[0].state === 'stale', 'an edit to the graph makes the record stale before cooking');
  const changed = await run();
  check(changed.code === 0 && out('left').state === 'written' && out('right').state === 'unchanged' && out('right').written.length === 0
    && bytes('right').every((b, i) => b.equals(right[i])), `changing width writes only left (left: ${out('left').state}, right: ${out('right').state})`);
  const left = bytes('left');
  graph.export = 'glb';
  save();
  const target = await run();
  check(target.code === 0 && out('left').state === 'unchanged' && out('right').state === 'unchanged'
    && bytes('left').every((b, i) => b.equals(left[i])) && bytes('right').every((b, i) => b.equals(right[i])),
    `setting an export target changes no engine output (left: ${out('left').state}, right: ${out('right').state})`);
  check(unrealStatus(game).packages[0].state === 'ok', 'the cook refreshes the record after an export target edit');
}

section('engine source for a package that uses its own output');
{
  const game = project('ownoutput', false);
  const dir = pkg(game, 'kit', {
    shape: { type: 'box' },
    reuse: { type: 'studio/kit/base' },
  }, { base: { node: 'shape', kind: 'mesh' }, reuse: { node: 'reuse', kind: 'mesh' } });
  const file = path.join(dir, 'graphs', 'kit.json'), report = path.join(game, 'report.json');
  const run = () => cook([dir, '--for', 'unreal', '--report', report]);
  const first = await run();
  check(first.code === 0 && readJson(report).outputs.every((o: any) => o.state === 'written'), `using a local output cooks (${first.out})`);
  write(file, JSON.stringify({ ...readJson(file), export: 'glb' }));
  const edited = await run();
  const outputs = readJson(report).outputs;
  check(edited.code === 0 && outputs.every((o: any) => o.state === 'unchanged'),
    `an export target leaves local output references unchanged (${outputs.map((o: any) => `${o.id}: ${o.state}`).join(', ')})`);
}

section('empty pinned scatter outputs');
{
  const game = project('emptygame', false);
  const dir = pkg(game, 'scatter', {
    field: { type: 'heightfield', params: { size: [4, 4], resolution: 1 } },
    mask: { type: 'heightfield_layer', in: ['field'], params: { operation: 'fill', layer: 'mask', value: '=coverage' } },
    scatter: { type: 'heightfield_scatter', in: ['mask'], params: { mask_layer: 'mask', count: 3, relax: false } },
    box: { type: 'box' },
    painted: { type: 'material', in: ['box'], params: { name: 'paint' } },
    copy: { type: 'copy_to_points', in: ['painted', 'scatter'], params: { pack: true } },
  }, { posts: { node: 'copy', kind: 'instances' }, sites: { node: 'scatter', kind: 'points' } });
  const file = path.join(dir, 'graphs', 'scatter.json'), report = path.join(game, 'report.json');
  const graph = { ...readJson(file), vars: { coverage: 1 } };
  const save = () => write(file, JSON.stringify(graph));
  const run = () => cook([dir, '--for', 'unreal', '--report', report]);
  const out = (id: string) => readJson(report).outputs.find((o: any) => o.id === id);
  save();
  const first = await run();
  check(first.code === 0 && Object.values(out('posts').instances).join() === '3',
    `the first cook writes three packed instances (${out('posts').errors.map((e: any) => e.message).join(' | ') || out('posts').state})`);
  graph.vars.coverage = 0;
  save();
  const changed = await run();
  const posts = out('posts'), sites = out('sites');
  check(changed.code === 0 && posts.kind === 'instances' && posts.state === 'written' && posts.import?.map((s: any) => s.as).join() === 'instances,points',
    `zero coverage writes instances and points import steps (${posts.state}: ${posts.warnings.join(' | ')})`);
  const readOutput = (o: any, suffix: string) => {
    const f = o.files.find((f: string) => f.endsWith(suffix));
    return f === undefined ? '' : fs.readFileSync(path.join(game, f), 'utf8');
  };
  const csv = readOutput(posts, '.instances.csv'), sidecar = JSON.parse(readOutput(posts, '.meshes.json') || '{}');
  check(/^Name,[^\n]*,Mesh(?:,[^\n]*)?\n$/.test(csv) && sidecar.instances === 0 && sidecar.meshes?.length === 0
    && posts.files.length === 2 && Object.keys(posts.instances).length === 0, 'the empty instance stream has only a header and no prototype meshes');
  check(sites.kind === 'points' && sites.state === 'written' && sites.import?.map((s: any) => s.as).join() === 'points'
    && /^Name,[^\n]*\n$/.test(readOutput(sites, '.points.csv')), `zero coverage writes a header-only points stream (${sites.state})`);
  check([posts, sites].every((o) => o.warnings.length === 1 && /empty.*mask "mask" is 0 everywhere/.test(o.warnings[0])),
    `each empty output explains its mask warning once (${posts.warnings.join(' | ')})`);
  check((await run()).code === 0 && [out('posts'), out('sites')].every((o) => o.state === 'unchanged' && o.warnings.length === 1),
    'the record keeps both empty outputs current');

  const godot = path.join(tmp, 'emptygodot'), godotDir = path.join(godot, 'scatter');
  write(path.join(godot, 'project.godot'), 'config_version=5\n');
  copyDir(dir, godotDir);
  const godotReport = path.join(godot, 'report.json');
  const godotCook = await cook([godotDir, '--for', 'godot', '--report', godotReport]);
  const emptyGLBs = readJson(godotReport).outputs;
  check(godotCook.code === 0 && emptyGLBs.length === 2 && emptyGLBs.every((o: any) => {
    if (o.state !== 'written' || o.files.length !== 1 || o.warnings.length !== 1) return false;
    const glb = glbJson(fs.readFileSync(path.join(godot, o.files[0].slice('res://'.length))));
    return !glb?.nodes?.length && !glb?.meshes?.length && !!glb?.asset?.extras?.source;
  }), 'Godot writes an empty GLB for each pinned scatter output');
}

section('empty mesh outputs');
{
  const game = project('meshgame', false);
  const dir = pkg(game, 'track', {
    box: { type: 'box' },
    no_road: { type: 'merge' },
    road_out: { type: 'switch', in: ['no_road', 'box'], params: { index: '=road' } },
  }, { road: { node: 'road_out', kind: 'mesh' }, shoulder: { node: 'road_out' } });
  const file = path.join(dir, 'graphs', 'track.json'), report = path.join(game, 'report.json');
  const graph = { ...readJson(file), vars: { road: 1 } };
  const save = () => write(file, JSON.stringify(graph));
  const run = () => cook([dir, '--for', 'unreal', '--report', report]);
  const outputs = () => readJson(report).outputs;
  save();
  const first = await run();
  const meshes = outputs();
  check(first.code === 0 && readJson(report).protocol === COOK_PROTOCOL && meshes.length === 2
    && meshes.every((o: any) => o.kind === 'mesh' && o.state === 'written' && o.import?.[0]?.as === 'static_mesh'),
    'the first cook writes the pinned and inferred meshes');
  graph.vars.road = 0;
  save();
  const changed = await run();
  check(changed.code === 0 && readJson(report).protocol === COOK_PROTOCOL && outputs().length === 2
    && outputs().every((o: any) => o.kind === 'mesh' && o.state === 'written' && o.empty === true
      && !o.files.length && !o.written.length && Array.isArray(o.import) && !o.import.length && o.warnings.join() === 'it is empty (no mesh)'),
    `turning the mesh off writes an empty output (${changed.err.trim() || outputs().map((o: any) => o.state).join(', ')})`);
  const oldFiles = meshes.flatMap((o: any) => o.files);
  const record = readJson(path.join(dir, '.topotopo', 'unreal.json'));
  check(oldFiles.length === 2 && oldFiles.every((f: string) => record.orphans[f] && fs.existsSync(path.join(game, f)))
    && Object.values(record.outputs).every((o: any) => o.state === 'ok' && Object.keys(o.files).length === 0),
    'the empty cook clears the recorded files and keeps the old GLBs as orphans');
  check((await run()).code === 0 && readJson(report).protocol === COOK_PROTOCOL && outputs().length === 2
    && outputs().every((o: any) => o.state === 'unchanged' && o.empty === true && o.warnings.join() === 'it is empty (no mesh)'),
    'the next cook reports both empty meshes unchanged');

  const freshGame = project('freshmeshgame', false), freshDir = path.join(freshGame, 'Content', 'track');
  write(path.join(freshDir, 'track.topo'), fs.readFileSync(path.join(dir, 'track.topo'), 'utf8'));
  write(path.join(freshDir, 'graphs', 'track.json'), fs.readFileSync(file, 'utf8'));
  const freshReport = path.join(freshGame, 'report.json');
  const fresh = await cook([freshDir, '--for', 'unreal', '--report', freshReport]);
  const freshOutputs = readJson(freshReport).outputs;
  check(fresh.code === 1 && freshOutputs.find((o: any) => o.id === 'road')?.empty === true
    && freshOutputs.find((o: any) => o.id === 'shoulder')?.errors[0]?.message.startsWith('it cooks to nothing:'),
    'without a record only the pinned empty mesh succeeds');

  const godot = path.join(tmp, 'meshgodot'), godotDir = path.join(godot, 'track');
  write(path.join(godot, 'project.godot'), 'config_version=5\n');
  write(path.join(godotDir, 'track.topo'), fs.readFileSync(path.join(dir, 'track.topo'), 'utf8'));
  write(path.join(godotDir, 'graphs', 'track.json'), JSON.stringify({ ...graph, vars: { road: 1 } }));
  const godotReport = path.join(godot, 'report.json');
  const runGodot = () => cook([godotDir, '--for', 'godot', '--report', godotReport]);
  check((await runGodot()).code === 0, 'Godot first cooks the two meshes');
  write(path.join(godotDir, 'graphs', 'track.json'), JSON.stringify(graph));
  const godotCook = await runGodot();
  check(godotCook.code === 0 && readJson(godotReport).outputs.every((o: any) => {
    if (o.state !== 'written' || o.files.length !== 1 || o.empty || o.warnings.join() !== 'it is empty (no mesh)') return false;
    const glb = glbJson(fs.readFileSync(path.join(godot, o.files[0].slice('res://'.length))));
    return !glb?.nodes?.length && !glb?.meshes?.length && !!glb?.asset?.extras?.source;
  }), 'Godot writes an empty GLB for each known mesh output');
}

{
  const game = project('warnmeshgame', false);
  const dir = pkg(game, 'masked', {
    field: { type: 'heightfield', params: { size: [4, 4], resolution: 1 } },
    mask: { type: 'heightfield_layer', in: ['field'], params: { operation: 'fill', layer: 'mask', value: 0 } },
    scatter: { type: 'heightfield_scatter', in: ['mask'], params: { mask_layer: 'mask', count: 3, relax: false } },
  }, { mesh: { node: 'scatter', kind: 'mesh' } });
  const report = path.join(game, 'report.json');
  const result = await cook([dir, '--for', 'unreal', '--report', report]);
  const [output] = readJson(report).outputs;
  check(result.code === 0 && output?.empty === true && output.warnings.length === 2
    && output.warnings[0] === 'it is empty (no mesh)' && /^\[scatter\] mask "mask" is 0 everywhere/.test(output.warnings[1]),
    'an empty mesh includes its own warning and the warning from its node');
}

section('the cook');
{
  const game = project('lampgame', false);
  const lamps = pkg(game, 'props', {
    source: { type: 'box' },
    pts: { type: 'points', params: { positions: [[0, 0, 0]] } },
    lamps: { type: 'copy_to_points', in: ['source', 'pts'], params: { pack: true } },
  }, { placed: { node: 'lamps', kind: 'instances' } });
  const report = path.join(tmp, 'lamps.json');
  const result = await cook([lamps, '--for', 'unreal', '--report', report]);
  const output = readJson(report).outputs.find((o: any) => o.id === 'placed');
  const mesh = output?.import.find((s: any) => s.as === 'static_mesh');
  const instances = output?.import.find((s: any) => s.as === 'instances');
  check(result.code === 0 && mesh?.name === 'lamps' && mesh.file.endsWith('/lamps.glb') &&
    instances?.meshes?.lamps === '/Game/props/outputs/placed/Meshes/lamps.lamps',
  `Unreal cook uses the copy node name in its mesh file and import plan (${mesh?.name})`);
}
{
  const game = project('game');
  const dir = path.join(game, 'Content', 'props');
  const report = path.join(tmp, 'report.json');
  const c = await cook([dir, '--for', 'unreal', '--report', report]);
  check(c.code === 0, `the fixture cooks (${c.out.split('\n')[0]})`);
  const rep = readJson(report);
  const out = (id: string) => rep.outputs.find((o: any) => o.id === id);
  const below = 'Saved/TopoTopo/Game/props/outputs';
  check(rep.protocol === COOK_PROTOCOL && rep.ok === true, `the report speaks protocol ${COOK_PROTOCOL}`);
  check(!fs.existsSync(path.join(dir, 'outputs')) && fs.existsSync(path.join(game, ...below.split('/'), 'crate', 'crate.glb')), 'cooked files go below Saved/, nothing beside the package');
  check(fs.readFileSync(path.join(game, ...below.split('/'), 'crate', 'crate.glb')).subarray(0, 4).toString() === 'glTF', 'a mesh is a GLB');
  check(out('crate').import[0].as === 'static_mesh' && out('crate').import[0].lods?.length === 1 && !!out('crate').import[0].sockets, `the crate has a LOD and sockets (${out('crate').files.length} files)`);
  const nodeNames = (f: string) => { const b = fs.readFileSync(path.join(game, ...below.split('/'), 'crate', f)); return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')).nodes.map((n: any) => n.name); };
  check([...nodeNames('crate.glb'), ...nodeNames('crate_lod1.glb')].every((n: string) => !/_lod\d+$/i.test(n)), `each level's names drop _lod<n>, so Interchange does not take them for LOD names (${nodeNames('crate_lod1.glb')})`);
  check(out('scatter').kind === 'instances' && out('scatter').import.map((s: any) => s.as).join() === 'static_mesh,static_mesh,static_mesh,instances,points', 'scatter has its meshes, instances and points');
  check(out('panels').import[0].as === 'texture' && out('island').import[0].as === 'landscape', 'panels are textures and island a landscape');
  check((out('island').warnings ?? []).some((w: string) => /does not fit Unreal's landscape grid/.test(w)), 'a terrain off the landscape grid warns that it will not be placed');
  const rec = readJson(path.join(dir, '.topotopo', 'unreal.json'));
  check(rec.schema === RECORD_SCHEMA && rec.for === 'unreal' && rec.options.folder === '/Game/props/outputs', 'the record is for Unreal, with the content path');
  check(Object.keys(rec.outputs.crate.files).every((f) => f.startsWith(`${below}/crate/`)) && !JSON.stringify(rec).includes(posix(tmp)), 'it names files below the project, no machine paths');

  // axes: Unreal X = x, Y = z, Z = y, in centimetres
  const csv = fs.readFileSync(path.join(game, ...below.split('/'), 'scatter', 'scatter.instances.csv'), 'utf8').trim().split(/\r?\n/);
  check(csv[0].startsWith('Name,Position.X,Position.Y,Position.Z,Rotation.Roll,Rotation.Pitch,Rotation.Yaw,Scale.X,Scale.Y,Scale.Z,Density,Color.R') && csv[0].includes(',Mesh'), 'the rows have the PCG columns');
  const row = csv[2].split(',');
  check(Number(row[1]) === 100 && Number(row[2]) === 0 && Number(row[3]) === 0, `a point at x = 1 m is X = 100 cm (${row.slice(1, 4).join(' ')})`);
  const sockets = readJson(path.join(game, ...below.split('/'), 'crate', 'crate.sockets.json'));
  check(sockets.format === 'topotopo-sockets' && sockets.version === 1 && sockets.sockets.length > 0 && Array.isArray(sockets.sockets[0].location) && typeof sockets.sockets[0].rotation.yaw === 'number', `the sockets file (${sockets.sockets.map((s: any) => s.name).join()})`);
  const handle = sockets.sockets[0];
  check(/centimetres/.test(sockets.units) && handle.location.join() === '0,0,25', `the handle at y = 0.25 m is Z = 25 cm (${handle.name} at ${handle.location.join(' ')})`);
  // off every axis: a point and a socket at x = 1, y = 2, z = 3 m are X = 100, Y = 300, Z = 200 cm
  const axesGame = project('axesgame', false);
  const axes = pkg(axesGame, 'axes', {
    spots: { type: 'add', params: { points: [[1, 2, 3]] } },
    body: { type: 'box', params: { size: [0.2, 0.2, 0.2] } },
    tip: { type: 'scene_null', in: ['body'], params: { name: 'tip', translation: [1, 2, 3] } },
  }, { spots: { node: 'spots', kind: 'points' }, tip: { node: 'tip', kind: 'mesh' } });
  check((await cook([axes, '--for', 'unreal'])).code === 0, 'a package of a point and a socket off the axes cooks');
  const axesAt = path.join(axesGame, 'Saved', 'TopoTopo', 'Game', 'axes', 'outputs');
  const pt = fs.readFileSync(path.join(axesAt, 'spots', 'spots.points.csv'), 'utf8').trim().split(/\r?\n/)[1].split(',');
  check(pt.slice(1, 4).map(Number).join() === '100,300,200', `a point at (1, 2, 3) m is X Y Z = 100 300 200 cm (${pt.slice(1, 4).join(' ')})`);
  const tip = readJson(path.join(axesAt, 'tip', 'tip.sockets.json')).sockets[0];
  check(tip.location.join() === '100,300,200', `a socket at (1, 2, 3) m is at 100 300 200 cm (${tip.location.join(' ')})`);

  // incremental
  const unchanged = await cook([dir, '--for', 'unreal', '--report', report]);
  check(unchanged.code === 0 && readJson(report).outputs.every((o: any) => o.state === 'unchanged'), 'a second cook changes nothing');
  const graph = path.join(dir, 'graphs', 'crate.json');
  const original = fs.readFileSync(graph, 'utf8');
  const edited = readJson(graph);
  const first = Object.keys(edited.nodes).find((n) => edited.nodes[n].type === 'box') ?? Object.keys(edited.nodes)[0];
  edited.nodes[first].params = { ...(edited.nodes[first].params ?? {}), size: [3, 3, 3] };
  write(graph, JSON.stringify(edited, null, 2));
  const again = await cook([dir, '--for', 'unreal', '--report', report]);
  const states = Object.fromEntries(readJson(report).outputs.map((o: any) => [o.id, o.state]));
  check(again.code === 0 && states.crate !== 'unchanged', `an edited graph cooks its output again (crate: ${states.crate})`);
  check(states.scatter === 'unchanged' && states.panels === 'unchanged', 'and not the others');

  // a failed output keeps its last good files, and its import
  const good = fs.readFileSync(path.join(game, ...below.split('/'), 'crate', 'crate.glb'));
  write(graph, JSON.stringify({ ...edited, nodes: { ...edited.nodes, [first]: { ...edited.nodes[first], type: 'no_such_node' } } }, null, 2));
  const broken = await cook([dir, '--for', 'unreal', '--report', report]);
  const failed = readJson(report).outputs.find((o: any) => o.id === 'crate');
  check(broken.code === 1 && failed.state === 'failed' && failed.errors.length > 0, `a broken graph fails its output, exit 1 (${failed.errors[0]?.message?.slice(0, 60)})`);
  check(fs.readFileSync(path.join(game, ...below.split('/'), 'crate', 'crate.glb')).equals(good), 'its last good file stays');
  check(failed.import?.[0]?.as === 'static_mesh' && failed.import[0].file === `${below}/crate/crate.glb` && failed.import[0].lods?.length === 1,
    `and its import names that file, so the plugin keeps its asset (${failed.import?.map((s: any) => s.as).join()})`);
  const stale = unrealStatus(game);
  check(!stale.ok && stale.packages[0].outputs.some((o) => o.id === 'crate' && o.state === 'failed'), 'status says it failed');
  write(graph, original);
  await cook([dir, '--for', 'unreal']);

  // no cooked files: a checkout is still current
  const status = unrealStatus(game);
  check(status.packages.length === 1 && status.packages[0].state === 'ok' && status.packages[0].content === '/Game/props', 'status reads the package as current');
  fs.rmSync(path.join(game, 'Saved'), { recursive: true });
  check(unrealStatus(game).packages[0].state === 'ok', 'without Saved/TopoTopo/ it is still current (a checkout)');
  // exposed until setup
  check(unrealStatus(game).packages[0].exposed.includes('graphs/') && !unrealStatus(game).ok, "before setup, status says Auto Reimport sees the package's folders");
  const strict = await unreal(['status', game, '--strict']);
  check(strict.code === 1 && /exposed/.test(strict.out), '--strict exits 1 for it');
  await unreal(['setup', game]);
  const fine = await unreal(['status', game, '--strict']);
  check(fine.code === 0 && /TopoTopo plugin installed/.test(fine.out) && /every package is current/.test(fine.out), `after setup, --strict reports TopoTopo and exits 0 (${fine.out.split('\n').at(-1)})`);
  check(readJson(path.join(tmp, 'report.json')).protocol === COOK_PROTOCOL && JSON.parse((await unreal(['status', game, '--json'])).out).plugin === true, '--json reports the plugin');

  // options and flags
  write(path.join(dir, 'props.topo.import'), '[params]\n\noutputs/folder="/Game/Elsewhere"\noutputs/per_output_folders=false\noutputs/skip="island, panels"\ninstances/mode=1\n');
  const opts = await cook([dir, '--for', 'unreal', '--report', report]);
  const r2 = readJson(report);
  check(opts.code === 0 && r2.outputs.find((o: any) => o.id === 'crate').import[0].folder === '/Game/Elsewhere', 'the import file sets the folder');
  check(r2.outputs.find((o: any) => o.id === 'island').state === 'skipped' && !r2.outputs.find((o: any) => o.id === 'island').import, 'and what is skipped');
  check(r2.outputs.find((o: any) => o.id === 'scatter').import.map((s: any) => s.as).join() === 'static_mesh', 'instances/mode 1 expands them into one mesh');
  const flag = await cook([dir, '--for', 'unreal', '--into', '/Game/Flagged', '--report', report]);
  check(flag.code === 0 && readJson(report).outputs.find((o: any) => o.id === 'crate').import[0].folder === '/Game/Flagged', '--into overrides it');
  fs.rmSync(path.join(dir, 'props.topo.import'));

  // refusals
  const outside = project('outside', false);
  copyDir(FIXTURE, path.join(outside, 'NotContent', 'props'));
  const o = await cook([path.join(outside, 'NotContent', 'props'), '--for', 'unreal']);
  check(o.code === 2 && /outside the Unreal project's Content/.test(o.text), `a package outside Content/ exits 2 (${o.text.slice(-70)})`);
  const rootGame = project('rootgame', false);
  copyDir(FIXTURE, path.join(rootGame, 'Content'));
  const root = await cook([path.join(rootGame, 'Content'), '--for', 'unreal']);
  check(root.code === 2 && /directly in Content/.test(root.text), 'a package directly in Content/ exits 2');
  const none = path.join(tmp, 'noproject');
  copyDir(FIXTURE, none);
  const noP = await cook([none, '--for', 'unreal']);
  check(noP.code === 2 && /is in no Unreal project/.test(noP.text), `a package in no project exits 2 (${noP.text.slice(-70)})`);
  const kit = project('kitgame', false);
  write(path.join(kit, 'Plugins', 'Kit', 'Kit.uplugin'), '{"FileVersion": 3}');
  copyDir(FIXTURE, path.join(kit, 'Plugins', 'Kit', 'Content', 'props'));
  const inKit = await cook([path.join(kit, 'Plugins', 'Kit', 'Content', 'props'), '--for', 'unreal']);
  check(inKit.code === 2 && /in the plugin Kit: TopoTopo packages and their assets belong under the project's Content\//.test(inKit.text), `a package in a plugin's Content/ exits 2 (${inKit.text.slice(-90)})`);
  const kitStatus = unrealStatus(kit);
  check(!kitStatus.ok && kitStatus.inPlugins.length === 1 && kitStatus.inPlugins[0].topo === 'Plugins/Kit/Content/props/props.topo', 'status lists it as unsupported');
  const posixInto = await cook([dir, '--for', 'unreal', '--into', '/srv/game/Content/props', '--report', report]);
  check(posixInto.code === 2 && /outside the Unreal project's Content/.test(posixInto.text), `an absolute macOS or Linux --into is a folder, not a content path (${posixInto.text.slice(-60)})`);
  // --into: a content path (above), or a folder on disk under Content/; a relative folder is the working directory's
  const abs = await cook([dir, '--for', 'unreal', '--into', path.join(game, 'Content', 'Baked'), '--report', report]);
  check(abs.code === 0 && readJson(report).outputs.find((o: any) => o.id === 'crate').import[0].folder === '/Game/Baked/crate', '--into takes a folder under Content/ as its content path');
  const recordBefore = fs.readFileSync(path.join(dir, '.topotopo', 'unreal.json'), 'utf8');
  const u = await cook([dir, '--for', 'unreal', '--into', 'relative/folder']);
  check(u.code === 2 && /outside the Unreal project's Content/.test(u.text) && fs.readFileSync(path.join(dir, '.topotopo', 'unreal.json'), 'utf8') === recordBefore,
    `a relative --into outside Content/ exits 2 and writes nothing (${u.text.split('\n')[0].slice(-60)})`);

  // the jobs file
  const jobs = path.join(tmp, 'jobs.json');
  write(jobs, JSON.stringify({ for: 'unreal', protocol: COOK_PROTOCOL, jobs: [{ package: path.join(dir, 'props.topo'), report, timeout: 600 }] }));
  const j = await cook(['--jobs', jobs, '--progress', 'json', '--quiet']);
  const events = j.out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  check(j.code === 0 && events[0].event === 'start' && events.at(-1).event === 'done' && events.at(-1).ok === true, `the plugin's form works, with progress lines (${events.length})`);
  write(jobs, JSON.stringify({ for: 'unreal', protocol: COOK_PROTOCOL + 1, jobs: [{ package: path.join(dir, 'props.topo') }] }));
  const p = await cook(['--jobs', jobs]);
  check(p.code === 2 && /topotopo unreal setup /.test(p.text) && !/Godot/.test(p.text), `another protocol asks for setup (${p.text.slice(0, 90)})`);
  write(jobs, JSON.stringify({ for: 'other', protocol: COOK_PROTOCOL, jobs: [] }));
  check((await cook(['--jobs', jobs])).code === 2, 'another engine exits 2');

  // two packages with one output folder: the second is refused, naming both; a file no package placed is taken over
  const box = { body: { type: 'box', params: { size: [0.5, 0.5, 0.5] } } };
  const shared = '[params]\n\noutputs/folder="/Game/Shared"\n';
  const one = pkg(game, 'one', box, { thing: { node: 'body', kind: 'mesh' } }, shared);
  const two = pkg(game, 'two', { body: { type: 'box', params: { size: [0.3, 0.3, 0.3] } } }, { thing: { node: 'body', kind: 'mesh' } }, shared);
  const sharedGlb = path.join(game, 'Saved', 'TopoTopo', 'Game', 'Shared', 'thing', 'thing.glb');
  check((await cook([one, '--for', 'unreal'])).code === 0, 'a package cooks into a shared folder');
  const firstGlb = fs.readFileSync(sharedGlb);
  const tr = path.join(tmp, 'two.json');
  const second = await cook([two, '--for', 'unreal', '--report', tr]);
  const refusal = readJson(tr).outputs[0].errors[0]?.message ?? '';
  check(second.code === 1 && /belongs to \/Game\/one\/one, and \/Game\/two\/two would write over it/.test(refusal) && fs.readFileSync(sharedGlb).equals(firstGlb),
    `another package with that folder is refused, naming both, and the file stays (${refusal})`);
  const stray = pkg(game, 'stray', { spots: { type: 'add', params: { points: [[0, 0, 0]] } } }, { pts: { node: 'spots', kind: 'points' } });
  write(path.join(game, 'Saved', 'TopoTopo', 'Game', 'stray', 'outputs', 'pts', 'pts.points.csv'), 'left over\n');
  check((await cook([stray, '--for', 'unreal'])).code === 0 && /^Name,/.test(fs.readFileSync(path.join(game, 'Saved', 'TopoTopo', 'Game', 'stray', 'outputs', 'pts', 'pts.points.csv'), 'utf8')),
    'a file below Saved/TopoTopo/ that no package placed is taken over');
  // flat: a texture named like a mesh would make two assets of one name
  const clash = pkg(game, 'clash', {
    body: { type: 'box', params: { size: [0.5, 0.5, 0.5] } },
    noise: { type: 'tex_noise', params: { resolution: [8, 8], name: 'crate' } },
  }, { crate: { node: 'body', kind: 'mesh' }, look: { node: 'noise', kind: 'textures' } }, '[params]\n\noutputs/per_output_folders=false\n');
  const cr = path.join(tmp, 'clash.json');
  const flat = await cook([clash, '--for', 'unreal', '--report', cr]);
  const clashed = readJson(cr).outputs.find((o: any) => o.state === 'failed');
  check(flat.code === 1 && clashed?.id === 'look' && /"crate" and "look" would both make the asset \/Game\/clash\/outputs\/crate/.test(clashed.errors[0].message),
    `flat: an output whose asset is named like another's fails (${clashed?.errors[0]?.message})`);

  // collision pieces by name: Unreal's UCX_ for TopoTopo's -convcolonly / -colonly
  const hulls = path.join(game, 'Content', 'hulls');
  write(path.join(hulls, 'hulls.topo'), JSON.stringify({ title: 'Hulls', graph: 'hulls', created: '2026-01-01', name: 'studio/hulls' }));
  const named = (node: string, input: string, value: string) => ({ [node]: { type: 'attrib_create', in: [input], params: { name: 'name', class: 'prim', value } } });
  write(path.join(hulls, 'graphs', 'hulls.json'), JSON.stringify({
    nodes: {
      body: { type: 'box', params: { size: [1, 0.5, 0.5] } }, ...named('body_n', 'body', 'body'),
      a: { type: 'box', params: { size: [0.6, 0.6, 0.6], center: [-0.3, 0, 0] } }, ...named('a_n', 'a', 'left-convcolonly'),
      b: { type: 'box', params: { size: [0.6, 0.6, 0.6], center: [0.3, 0, 0] } }, ...named('b_n', 'b', 'right-colonly'),
      all: { type: 'merge', in: ['body_n', 'a_n', 'b_n'] },
    },
    output: 'all', outputs: { hulls: { node: 'all', kind: 'mesh' } },
  }));
  const hr = path.join(tmp, 'hulls.json');
  check((await cook([hulls, '--for', 'unreal', '--report', hr])).code === 0, 'a mesh with collision pieces cooks');
  const hb = fs.readFileSync(path.join(game, 'Saved', 'TopoTopo', 'Game', 'hulls', 'outputs', 'hulls', 'hulls.glb'));
  const hn = JSON.parse(hb.subarray(20, 20 + hb.readUInt32LE(12)).toString('utf8')).nodes.map((n: any) => n.name).sort().join();
  check(hn === 'UCX_body_00,UCX_body_01,body', `-convcolonly and -colonly pieces become UCX_<mesh>_<nn> (${hn})`);
  const hw: string[] = readJson(hr).outputs[0].warnings ?? [];
  check(hw.some((w) => /right-colonly becomes a convex hull/.test(w)) && !hw.some((w) => /left-convcolonly/.test(w)), 'a -colonly piece says it becomes convex');
}

// ---------------------------------------------------------------------------------------------------- the commands
section('the commands: every list of them says them the same way');
{
  const help = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' }).stdout;
  const lists: [string, string, string][] = [
    ['src/cli.ts (its header)', fs.readFileSync(CLI, 'utf8'), '//   node src/cli.ts '],
    ['--help', help, 'node src/cli.ts '],
    ['REFERENCE.md', fs.readFileSync(path.join(ROOT, 'REFERENCE.md'), 'utf8'), 'topotopo '],
    ['help topic "unreal"', topicText('unreal') ?? '', 'topotopo '],
    ['integrations/unreal/PROTOCOL.md', fs.readFileSync(path.join(ROOT, 'integrations', 'unreal', 'PROTOCOL.md'), 'utf8'), 'topotopo '],
  ];
  for (const [where, text, prefix] of lists) {
    const missing = UNREAL_COMMANDS.filter((c) => !text.includes(`${prefix}${c.usage}`)).map((c) => c.usage);
    check(!missing.length, `${where} lists every command as UNREAL_COMMANDS says it${missing.length ? `: missing ${missing.join(' | ')}` : ''}`);
  }
  const setup = UNREAL_COMMANDS.find((c) => c.usage.startsWith('unreal setup '))?.usage;
  const pluginReadme = fs.readFileSync(path.join(PLUGIN_SOURCE, 'README.md'), 'utf8');
  check(!!setup?.endsWith('[--no-enable] [--editor-only]') && pluginReadme.includes(`topotopo ${setup}`),
    'the setup usage includes --editor-only and matches the plugin README');
}

// ------------------------------------------------------------------------------------------------------- the plugin
section('the plugin speaks this TopoTopo');
{
  const editor = path.join(PLUGIN_SOURCE, 'Source', 'TopoTopoImportEditor', 'Private');
  const read = (f: string) => fs.readFileSync(path.join(editor, f), 'utf8');
  check(new RegExp(`constexpr int32 Protocol = ${COOK_PROTOCOL};`).test(read('TopoTopoCook.h')), `its protocol is ${COOK_PROTOCOL}`);
  const list = /Excludes\[\] = \{([^}]*)\}/.exec(read('TopoTopoImportEditorModule.cpp'))?.[1] ?? '';
  const excludes = [...list.matchAll(/TEXT\("([^"]*)"\)/g)].map((m) => m[1]);
  check(excludes.join() === UNREAL_EXCLUDES.join(), `it adds the exclusions setup writes (${excludes.length})`);
  const importer = read('TopoTopoImporter.cpp');
  const kinds = [...importer.matchAll(/Step\.As == TEXT\("([a-z_]+)"\)/g)].map((m) => m[1]);
  check(['static_mesh', 'texture', 'instances', 'points', 'landscape'].every((k) => kinds.includes(k)), `it carries out every kind of step (${[...new Set(kinds)].join(', ')})`);
  const uplugin = readJson(path.join(PLUGIN_SOURCE, `${PLUGIN_NAME}.uplugin`));
  check(uplugin.EngineVersion === '5.8.0' && uplugin.Version === 7 && uplugin.VersionName === '0.2.0' && uplugin.FriendlyName === 'TopoTopo', 'the descriptor names TopoTopo 0.2.0 for Unreal 5.8');
  check(uplugin.SupportedTargetPlatforms?.join() === 'Win64', 'the descriptor targets Win64');
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const banned = walk(PLUGIN_SOURCE).filter((f) => /\.(py|uasset)$/i.test(f));
  check(!banned.length, 'no Python and no Blueprints in it');
  const pkg = readJson(path.join(ROOT, 'package.json'));
  check(pkg.files.filter((f: string) => f.startsWith('integrations/unreal/')).join() === 'integrations/unreal/TopoTopo/**', 'the npm package carries one Unreal plugin');
}

section('unreal_landscape demo export');
{
  const game = project('terrain', false);
  const dir = path.join(game, 'Content', 'terrain');
  write(path.join(dir, 'terrain.topo'), JSON.stringify({ title: 'Terrain', graph: 'main' }));
  write(path.join(dir, 'graphs', 'main.json'), fs.readFileSync(path.join(ROOT, 'examples', 'unreal_landscape.json'), 'utf8'));
  const published = packageOutputs(dir).outputs.map((output) => output.id).join(', ');
  check(published === 'landscape, road, rocks, trees', `the landscape package publishes four separate parts (${published})`);
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-demo.ts')], { cwd: ROOT, encoding: 'utf8' });
  const out = path.join(ROOT, 'out', 'unreal_landscape');
  check(result.status === 0, result.status === 0 ? 'the export script writes out/unreal_landscape/' : String(result.error ?? result.stderr).trim());
  if (result.status === 0) {
    const info = readJson(path.join(out, 'demo.json'));
    const files = ['landscape.json', 'heightmap.png', 'instances.csv', 'instances.meshes.json', 'objects_static.glb',
      'layers/rock.png', 'layers/grass.png', 'layers/road.png', ...['pine', 'fir', 'oak', 'boulder', 'slab', 'stone'].map((n) => `meshes/${n}.glb`)];
    check(info.graph === 'examples/unreal_landscape.json' && info.instances === 1418 && files.every((f) => fs.statSync(path.join(out, 'landscape', f), { throwIfNoEntry: false })?.size),
      'the demo bundle has the heightmap, weights, stream and six prototype meshes used by the editor tests');
  }
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
