// Cook the shipped house and its four interchangeable pieces directly from the fixtures.
import './cache-guard.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Engine, resolveGeneratorInputs } from '../src/index.ts';
import type { Geometry, GraphSpec } from '../src/index.ts';
import { geoContentHash } from '../src/core/geohash.ts';
import { createNodeHost } from '../src/host/node.ts';

const dir = join(import.meta.dirname, '../integrations/godot/generators');
const manifest = JSON.parse(readFileSync(join(dir, 'house/house.topo'), 'utf8'));
const graph: GraphSpec = JSON.parse(readFileSync(join(dir, 'house/graphs', manifest.graph + '.json'), 'utf8'));
const engine = new Engine(createNodeHost({ baseDir: dir, workers: 0 }));
await engine.init();

function variant(values: Record<string, unknown>) {
  return { ...graph, vars: { ...graph.vars, ...resolveGeneratorInputs(graph, values) } };
}
async function cook(values: Record<string, unknown> = {}) {
  const report = await engine.cook(variant(values));
  assert.deepEqual(report.errors, []);
  const g = report.geo!;
  assert.ok(g.numPrims > 0 && g.P.every(Number.isFinite));
  assert.equal(g.bbox().min[1], 0);
  return g;
}

const base = await cook();
const reversed = await cook({ footprint: [...graph.vars!.footprint].reverse() });
assert.equal(geoContentHash(base), geoContentHash(reversed));
const court = [[-5, 0, -4], [4, 0, -4], [4, 0, 0], [0, 0, 0], [0, 0, 4], [-5, 0, 4]];
const wing = await cook({ footprint: court });
assert.ok(wing.bbox().min[0] < -5 && wing.bbox().max[2] > 4);

// Vary just the row stack so the roof height cancels out.
const short = await cook({ floors: [{ height: 2, repeat: 1 }] });
const tall = await cook({ floors: [{ height: 2 }, { height: 6, repeat: 2 }] });
assert.ok(Math.abs(tall.bbox().max[1] - short.bbox().max[1] - 12) < 1e-5);

function faces(g: Geometry, name: string) {
  const materials = g.prims.get('material')!.data as string[];
  return materials.filter(m => m.startsWith(name + '_')).length;
}
for (const [wall, window] of [['arcade', 'lantern'], ['atelier', 'oriel']]) {
  const wall_mesh = 'pieces/' + wall + '.glb', window_mesh = 'pieces/' + window + '.glb';
  const regular = await cook({ floors: [{ wall_mesh }, {}], window_mesh });
  const wide = await cook({ floors: [{ wall_mesh, bay_width: 5 }, {}], window_mesh });
  assert.ok(faces(regular, wall) > 0 && faces(regular, window) > 0);
  // 7 x 5 m footprint. Narrow bays yield 3+2+3+2 fitted wall modules, wide bays just four.
  assert.equal(faces(regular, wall) * 4, faces(wide, wall) * 10);
  assert.equal(faces(regular, window), faces(wide, window));
  assert.equal(regular.bbox().max[1], base.bbox().max[1]);
}

for (const field of [{ height: 1.99 }, { height: 6.01 }, { repeat: 0 }, { repeat: 9 }, { repeat: 1.5 },
  { wall_mesh: '../other.glb' }, { wall_mesh: 'pieces/not-a-model.png' }]) {
  assert.throws(() => variant({ floors: [field] }), /overrides\.floors\[0\]\./);
}
assert.throws(() => variant({ floors: [] }), /overrides\.floors/);
assert.throws(() => variant({ footprint: court.slice(0, 2) }), /overrides\.footprint/);
for (const [footprint, reason] of [
  [[[0, 0, 0], [1, 0, 0], [2, 0, 0]], /interior area/],
  [[[0, 0, 0], [4, 0, 4], [3, 0, 0], [0, 0, 5]], /crosses itself/],
] as const) {
  const report = await engine.cook(variant({ footprint }));
  assert.ok(report.errors.some(e => reason.test(e.message)), JSON.stringify(report.errors));
}
assert.equal(geoContentHash(await cook()), geoContentHash(base));
console.log('PASS Canal House outlines, floor stack, fitted modules and invalid inputs');
