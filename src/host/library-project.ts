// Fresh editable copies of official Library versions and scenes built from those copies.
// The ordinary linked-file package resolver supplies the assets and isolates their scopes.
import fs from 'node:fs';
import path from 'node:path';
import { Engine } from '../graph/engine.ts';
import { coerce } from '../graph/params.ts';
import type { GraphSpec, NodeDef, ParamDef, VarDef } from '../graph/types.ts';
import { openPackage } from '../open.ts';
import { initPackage, manifestFile, packageDirOf, readManifest, slugify, writeManifest } from '../package.ts';
import { createNodeHost } from './node.ts';
import { portableBytes, unpackPortable, unpackPortableBytes } from './portable.ts';
import { checkLibraryStop, publicVersionLinks } from './public-library.ts';
import type { LibraryClient, PublicVersion } from './public-library.ts';
import type { StopSignal } from './types.ts';

type Vec3 = [number, number, number];

export interface Placement {
  id: string;
  version: PublicVersion;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3 | number;
  controls?: Record<string, unknown>;
}

interface StagedFolder { dir: string; discard: () => void }

export interface PreparedProject extends StagedFolder {
  manifest: string;
  graph: string;
  points: number;
  primitives: number;
  warnings: string[];
}

interface ScenePlacement {
  id: string;
  asset: string;
  key: string;
  node: string;
  transform: string;
  variables: { position: string; rotation: string; scale: string; controls: Record<string, string> };
}

export interface PreparedScene extends PreparedProject { placements: ScenePlacement[] }

/** Leave successful projects in a user-owned folder; failures remove only their own newly allocated staging folder. */
function allocate(home: string, title: string): StagedFolder {
  const projectRoot = path.resolve(home, 'library-projects');
  if (packageDirOf(projectRoot)) throw new Error('The Library project folder must be outside existing packages.');
  fs.mkdirSync(projectRoot, { recursive: true });
  const root = fs.realpathSync(projectRoot);
  if (packageDirOf(root)) throw new Error('The Library project folder must be outside existing packages.');
  const slug = slugify(title).slice(0, 40) || 'library-project';
  const container = fs.mkdtempSync(path.join(root, slug + '-'));
  return {
    dir: path.join(container, slug),
    discard: () => {
      if (path.dirname(path.resolve(container)) === root)
        fs.rmSync(container, { force: true, recursive: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}

/** A download must be editable using its own graph and dependency copies, without repairing it from local packages. */
async function openStaged(dir: string, signal?: StopSignal) {
  checkLibraryStop(signal);
  const host = createNodeHost({ baseDir: dir, workers: 0 });
  const engine = new Engine(host);
  try {
    await engine.init();
    checkLibraryStop(signal);
    const opened = openPackage(engine, dir, { restore: false });
    const problems = [...opened.loaded.assetErrors, ...opened.loaded.graphErrors, ...opened.packages.verifyCopies()];
    if (problems.length) throw new Error(problems.join('\n'));
    return { ...opened, host, engine };
  } catch (e) {
    await host.closeConversions();
    throw e;
  }
}

async function checkCook(opened: Awaited<ReturnType<typeof openStaged>>, graph: string, signal?: StopSignal) {
  const result = await opened.session.cook(graph, undefined, undefined, { signal });
  checkLibraryStop(signal);
  if (!result.ok || !result.geo) throw new Error(`The Library project did not cook: ${result.errors.map(e => e.node + ': ' + e.message).join('; ')}`);
  return { graph, points: result.geo.numPoints, primitives: result.geo.numPrims, warnings: result.warnings.map(w => w.node + ': ' + w.message) };
}

/** Extract a download (or a saved portable scene) into a fresh folder and cook its primary graph before opening it. */
async function stageImport(home: string, title: string, unpack: (dir: string) => string, signal?: StopSignal): Promise<PreparedProject> {
  checkLibraryStop(signal);
  const staged = allocate(home, title);
  try {
    const manifest = unpack(staged.dir);
    const opened = await openStaged(staged.dir, signal);
    try {
      const report = await checkCook(opened, readManifest(staged.dir).graph, signal);
      checkLibraryStop(signal);
      return { ...staged, manifest, ...report };
    } finally { await opened.host.closeConversions(); }
  } catch (e) {
    staged.discard();
    throw e;
  }
}

export async function importLibraryVersion(client: LibraryClient, selected: PublicVersion, signal?: StopSignal) {
  const data = await client.download(selected.run, signal);
  return stageImport(client.home, selected.asset.title, dir => unpackPortableBytes(data, dir), signal);
}

export function reopenLibraryProject(home: string, file: string, signal?: StopSignal) {
  return stageImport(home, path.basename(file, '.topo'), dir => unpackPortable(file, dir), signal);
}

const PLACE_ID = /^[A-Za-z_][A-Za-z0-9_]{0,47}$/;

function vec(value: unknown, key: string, fallback: Vec3): Vec3 {
  if (value === undefined) return fallback.slice() as Vec3;
  if (!Array.isArray(value) || value.length !== 3 || !value.every(n => typeof n === 'number' && Number.isFinite(n)))
    throw new Error(`${key} must be a list of three finite numbers.`);
  return value.slice() as Vec3;
}

function placementTransform(p: Placement) {
  const scale = typeof p.scale === 'number' ? [p.scale, p.scale, p.scale] : p.scale;
  return {
    position: vec(p.position, p.id + '.position', [0, 0, 0]),
    rotation: vec(p.rotation, p.id + '.rotation', [0, 0, 0]),
    scale: vec(scale, p.id + '.scale', [1, 1, 1]),
  };
}

/** The output node's actual params carry the graph's saved values, including settings different from its author's defaults. */
function controlValue(name: string, def: ParamDef, value: unknown) {
  return coerce(name, def, value, (_warning, error) => { throw new Error(error); });
}

function checkInputControl(name: string, def: NodeDef, value: unknown) {
  const rel = typeof value === 'string' ? value.replace(/\\/g, '/').replace(/^\.\//, '') : '';
  if (/^(image|embedded):/.test(rel)) return;
  if (!/^inputs\//.test(rel) || rel.split('/').some(part => !part || part.startsWith('.') || part.includes(':'))
    || !fs.existsSync(def.package!.scope.files.resolvePath(rel)))
    throw new Error(`"${name}" needs an input already bundled with that asset.`);
}

function variableName(vars: NonNullable<GraphSpec['vars']>, id: string, control: string) {
  const stem = id + '__' + control.replace(/[^A-Za-z0-9_]/g, '_');
  let name = stem;
  for (let n = 2; Object.hasOwn(vars, name); n++) name = stem + '_' + n;
  return name;
}

function addPlacement(graph: GraphSpec, p: Placement, def: NodeDef, transform: ReturnType<typeof placementTransform>): ScenePlacement {
  const vars = graph.vars!, params = graph.params!;
  const node = p.id + '_asset', transformNode = p.id + '_transform';
  const controlVars: [string, string][] = [];
  const nodeParams: [string, string][] = [];
  const group = p.id.replace(/_/g, ' ');
  const makeVar = (key: string, value: unknown, param: VarDef) => {
    const name = variableName(vars, p.id, key);
    vars[name] = structuredClone(value);
    params[name] = { ...param, group };
    return name;
  };
  const position = makeVar('position', transform.position, { type: 'vec3', label: 'Position', desc: 'Placement in metres (X, Y, Z).', default: transform.position });
  const rotation = makeVar('rotation', transform.rotation, { type: 'vec3', label: 'Rotation', desc: 'Placement rotation in degrees (X, Y, Z).', default: transform.rotation });
  const scale = makeVar('scale', transform.scale, { type: 'vec3', label: 'Scale', desc: 'Placement scale along X, Y and Z.', default: transform.scale });
  const values = p.controls ?? {};
  for (const key of Object.keys(values))
    if (!Object.hasOwn(def.params, key)) throw new Error(`"${p.id}" has no control "${key}". Its controls: ${Object.keys(def.params).join(', ') || 'none'}.`);
  const original = def.package?.spec.params ?? {};
  for (const [key, pd] of Object.entries(def.params)) {
    const saved = pd.default;
    const value = Object.hasOwn(values, key) ? controlValue(p.id + '.' + key, pd, values[key]) : saved;
    // Alternate inputs are allowed when they are already packaged with the source.
    if (pd.type === 'path' && value !== saved) checkInputControl(p.id + '.' + key, def, value);
    const name = makeVar('control_' + key, value, {
      ...original[key], type: pd.type, desc: pd.desc || original[key]?.desc || 'Asset control ' + key,
      min: pd.min, max: pd.max, options: pd.options, default: saved,
      label: original[key]?.label ?? key,
    });
    controlVars.push([key, name]);
    nodeParams.push([key, '=' + name]);
  }
  graph.nodes[node] = { type: def.type, params: Object.fromEntries(nodeParams), note: p.version.asset.title };
  graph.nodes[transformNode] = {
    type: 'transform', in: node, params: { translate: '=' + position, rotate: '=' + rotation, scale: '=' + scale },
  };
  return {
    id: p.id, asset: p.version.asset.id, key: p.version.run.key, node, transform: transformNode,
    variables: { position, rotation, scale, controls: Object.fromEntries(controlVars) },
  };
}

export async function assembleLibraryScene(
  client: LibraryClient, title: string, placements: Placement[],
  options: { signal?: StopSignal; progress?: (done: number, total: number, message: string) => void } = {},
): Promise<PreparedScene> {
  const { signal, progress } = options;
  if (!placements.length) throw new Error('Give at least one placement for the scene.');
  const ids = new Set<string>();
  const transforms = placements.map(p => {
    if (!PLACE_ID.test(p.id) || ids.has(p.id)) throw new Error(`Placement IDs must be unique names using letters, digits and underscores: "${p.id}".`);
    ids.add(p.id);
    if (p.controls !== undefined && (!p.controls || Array.isArray(p.controls) || typeof p.controls !== 'object'))
      throw new Error(`"${p.id}".controls needs an object with the asset's control names and values.`);
    return placementTransform(p);
  });
  checkLibraryStop(signal);

  const staged = allocate(client.home, title);
  try {
    const { manifest: m } = initPackage(staged.dir, { title, empty: true });
    const chosen = new Map(placements.map(p => [p.version.run.key, p.version]));
    const aliases = new Map<string, string>();
    const links = path.join(staged.dir, 'linked');
    fs.mkdirSync(links);
    let done = 0;
    for (const [key, version] of chosen) {
      checkLibraryStop(signal);
      // Include the full key so similarly named assets and different editions cannot collide.
      const alias = version.asset.id.slice(0, 39) + '-' + key;
      const data = await client.download(version.run, signal);
      const dir = path.join(links, alias);
      unpackPortableBytes(data, dir);
      const source = await openStaged(dir, signal);
      await source.host.closeConversions();
      aliases.set(key, alias);
      progress?.(++done, chosen.size + 1, 'Downloaded and verified ' + version.asset.title);
    }

    writeManifest(staged.dir, {
      ...m, files: Object.fromEntries([...aliases.values()].map(alias => [alias, 'linked/' + alias])),
    });
    const opened = await openStaged(staged.dir, signal);
    try {
      const graph: GraphSpec = { nodes: {}, vars: {}, params: {}, output: 'out', export: 'glb' };
      const placed = placements.map((p, i) => {
        const type = 'file/' + aliases.get(p.version.run.key);
        const def = opened.engine.resolveDef(type);
        if (!def?.package) throw new Error(`No editable default output for "${p.version.asset.title}".`);
        return addPlacement(graph, p, def, transforms[i]);
      });
      graph.nodes.out = { type: 'merge', in: placed.map(p => p.transform) };
      graph.meta = {
        libraryPlacements: placed.map(p => {
          const v = chosen.get(p.key)!;
          return { placement: p.id, asset: p.asset, key: p.key, sha256: v.run.sha256, page: publicVersionLinks(v.asset, v.run).page };
        }),
      };
      opened.session.setGraph('main', graph);
      const report = await checkCook(opened, 'main', signal);
      // Run the same archive collector used by Save to verify that the new graph and its dependencies are portable.
      portableBytes(staged.dir, false, true);
      checkLibraryStop(signal);
      progress?.(chosen.size + 1, chosen.size + 1, 'Cooked and verified the editable scene');
      return { ...staged, manifest: manifestFile(staged.dir), ...report, placements: placed };
    } finally { await opened.host.closeConversions(); }
  } catch (e) {
    staged.discard();
    throw e;
  }
}
