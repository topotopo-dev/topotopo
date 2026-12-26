// Typed editor inputs still feed an ordinary graph. Test the public resolver and a real cook.
import './cache-guard.ts';
import assert from 'node:assert/strict';
import { Engine, resolveGeneratorInputs } from '../src/index.ts';
import type { GraphSpec } from '../src/index.ts';
import { createNodeHost } from '../src/host/node.ts';
import { topicList, topicText } from '../src/mcp/docs.ts';

const graph: GraphSpec = {
  nodes: {
    levels: { type: 'foreach', params: {
      mode: 'count', count: '=floors.length',
      body: { nodes: { wall: { type: 'box', params: {
        size: [4, '=floors[iteration].height', 3],
        center: [0, '=floors.slice(0,iteration).reduce((sum,f)=>sum+f.height,0)+floors[iteration].height/2', 0],
      } } }, output: 'wall' },
    } },
  },
  output: 'levels',
  vars: {
    footprint: [[0, 0, 0], [1, 2, 0], [1, 3, 5]],
    floors: [{ height: 4, model: 'inputs/wall.glb' }, { height: 3, model: '' }],
    trim: { color: '#ab5577', gloss: false }, finish: 'Brick', albedo: 'inputs/brick.jpg',
    title: 'Corner', count: 2, private_value: 'unexposed',
  },
  meta: { generator: { version: 1, inputs: {
    footprint: { type: 'curve', closed: true },
    floors: { type: 'list', min: 1, max: 4, label: 'Floors', fields: {
      height: { type: 'float', default: 3, min: 2, max: 6, step: 0.1 },
      model: { type: 'mesh', default: '' },
    } },
    trim: { type: 'struct', fields: { color: { type: 'color', default: '#ffffff' }, gloss: { type: 'bool', default: true } } },
    finish: { type: 'enum', options: ['Brick', 'Stone'] }, albedo: { type: 'texture' },
    title: { type: 'string' }, count: { type: 'int', min: 0, max: 5 },
  } } },
};
const engine = new Engine(createNodeHost({ workers: 0 }));
await engine.init();

// Keep the exact graph offered by MCP help and --help-topic usable without any files.
assert(topicList().includes('generators'));
for (const topic of ['overview', 'graph', 'godot']) assert.match(topicText(topic)!, /"generators"/);
const example = topicText('generators')?.match(/^\{\n[\s\S]*?^\}$/m);
assert(example);
const posts: GraphSpec = JSON.parse(example[0]);
assert.deepEqual(engine.dryRun(posts).errors, []);
for (const [gap_m, count] of [[2, 5], [4, 3]]) {
  const report = await engine.cook({ ...posts, vars: { ...posts.vars, gap_m } });
  assert.deepEqual(report.errors, []);
  assert.equal(report.geo!.numPrims, count);
}

const original = structuredClone(graph);
async function height(spec: GraphSpec) {
  const report = await engine.cook(spec);
  assert.deepEqual(report.errors, []);
  return report.geo!.bbox().max[1];
}
assert.equal(await height(graph), 7);
assert.equal(await height({ ...graph, meta: { description: 'Existing metadata' } }), 7);
const overrides = { floors: [{}, { height: 5 }, {}], trim: { gloss: true } };
const resolved = resolveGeneratorInputs(graph, overrides);
assert.equal('private_value' in resolved, false);
assert.deepEqual(resolved.floors, [{ height: 4, model: 'inputs/wall.glb' }, { height: 5, model: '' }, { height: 3, model: '' }]);
assert.deepEqual(resolved.trim, { color: '#ab5577', gloss: true });
assert.equal(await height({ ...graph, vars: { ...graph.vars, ...resolved } }), 12);
assert.equal(await height(graph), 7);
assert.notEqual(resolved.footprint, graph.vars!.footprint);
assert.notEqual((resolved.footprint as number[][])[0], graph.vars!.footprint[0]);
assert.notEqual((resolved.floors as object[])[0], graph.vars!.floors[0]);
assert.deepEqual(graph, original);
const updated = structuredClone(graph);
updated.vars!.floors[0].height = 6;
updated.vars!.floors[1].height = 4;
assert.deepEqual(resolveGeneratorInputs(updated, overrides).floors,
  [{ height: 6, model: 'inputs/wall.glb' }, { height: 5, model: '' }, { height: 3, model: '' }]);

const open = structuredClone(graph);
open.meta!.generator!.inputs.footprint = { type: 'curve', closed: false };
const sloped = [[-1.2, 0.6, 8], [1, 2, 0]];
assert.deepEqual(resolveGeneratorInputs(open, { footprint: sloped }).footprint, sloped);
assert.throws(() => resolveGeneratorInputs(open, { footprint: [sloped[0]] }), /at least 2/);

let invalid = 0;
function bad(change: (spec: any) => void, expected: RegExp) {
  const copy = structuredClone(graph);
  change(copy);
  const errors = engine.validate(copy).errors;
  assert.ok(errors.some(e => e.node === '(generator)' && expected.test(e.message)), JSON.stringify(errors));
  invalid++;
}
bad(g => g.meta.generator = null, /expected an object/);
bad(g => g.meta.generator.version = 2, /version/);
bad(g => g.meta.generator.inputs = [], /inputs/);
bad(g => g.meta.generator.inputs.BadKey = { type: 'string' }, /snake_case/);
bad(g => g.meta.generator.inputs.title.type = 'script', /unknown generator input type/);
bad(g => g.meta.generator.inputs.finish.options.push('Brick'), /distinct/);
bad(g => g.meta.generator.inputs.count.minimum = 0, /minimum/);
bad(g => g.meta.generator.inputs.floors.max = 1025, /bounds/);
bad(g => g.meta.generator.inputs.floors.min = 5, /bounds/);
bad(g => g.meta.generator.inputs.floors.fields.height.step = 0, /step/);
bad(g => g.meta.generator.inputs.floors.fields.model = { type: 'list' }, /nested/);
bad(g => g.meta.generator.inputs.floors.fields.model = { type: 'curve' }, /top-level/);
bad(g => delete g.meta.generator.inputs.floors.fields.model.default, /model.default/);
bad(g => g.meta.generator.inputs.trim.fields.color.default = 'blue', /color.default/);
bad(g => g.meta.generator.inputs.second = { type: 'curve', closed: true }, /only one curve/);
bad(g => delete g.vars.title, /missing generator default/);
bad(g => delete g.vars.floors[1].height, /vars.floors\[1\].height/);
bad(g => g.vars.trim.extra = 1, /trim.extra/);
bad(g => g.vars.floors[1] = null, /floors\[1\]/);
bad(g => g.vars.floors[0].height = 10, /maximum/);
for (const [k, v] of Object.entries({
  unknown: true, count: 2.5, finish: 'Missing', trim: { gloss: 1 }, floors: [], title: null,
  footprint: [[1, 0, 0], [0, 1, 0], [1, 2, Infinity]],
})) assert.throws(() => resolveGeneratorInputs(graph, { [k]: v }), new RegExp('overrides\\.' + k));
for (const v of ['../wall.glb', 'C:/wall.glb', 'https://other/wall.glb', 'a\\b.glb', '/a.glb', 'a//b.glb', 'a/../b.glb', 'a.png'])
  assert.throws(() => resolveGeneratorInputs(graph, { floors: [{ model: v }] }), /overrides.floors\[0\].model/);
assert.throws(() => resolveGeneratorInputs(graph, { albedo: 'a.glb' }), /overrides.albedo/);
assert.throws(() => resolveGeneratorInputs(graph, { footprint: sloped }), /at least 3/);
assert.throws(() => resolveGeneratorInputs(graph, { footprint: [...graph.vars!.footprint, [0, 0, 0]] }), /closing point/);
console.log('PASS generator defaults, overrides, editor independence, floor cooks and ' + invalid + ' invalid graph declarations or values');
