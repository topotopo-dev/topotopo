// Engine tests: time and time-dependent caching, the solver node, expression references to other
// nodes, graph versioning, deprecation, progress reports and stopping a cook, and the CLI frame range.
//   node test/engine.ts
import './cache-guard.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import '../src/nodes/index.ts';
import { Engine, geoBytes, resolveTime, STOPPED } from '../src/graph/engine.ts';
import type { CookOptions, CookReport } from '../src/graph/engine.ts';
import { allNodeDefs, defineNode, getNodeDef } from '../src/graph/registry.ts';
import { createNodeHost, packageBaseDir } from '../src/host/node.ts';
import { replayArgs } from '../src/io/source.ts';
import { exportOptionFlags } from '../src/io/targets.ts';
import type { GraphSpec } from '../src/graph/types.ts';
import { resolveParamName, scanExpr } from '../src/graph/params.ts';
import { EXPR_HELPERS, REF_FUNCS, evalExpr, isSimpleExpr } from '../src/graph/expr.ts';
import type { Host } from '../src/host/types.ts';
import { rand } from '../src/core/random.ts';
import { clamp, fit, lerp, smoothstep } from '../src/core/math.ts';
import { catalogText, nodeDoc, TOPICS } from '../src/mcp/docs.ts';
import { SNIPPET_LIB_NAMES } from '../src/core/snippet-lib.ts';
import { JS_GLOBALS } from '../src/core/usercode.ts';
import { renderNodeReference } from '../scripts/gen-docs.ts';
import { Session } from '../src/session.ts';
import { refreshGraph, refreshNotes } from '../src/graph/refresh.ts';
import { makeTools } from '../src/mcp/tools.ts';
import { Geometry } from '../src/core/geometry.ts';
import { Image } from '../src/core/image.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
/** The graphs TopoTopo ships: examples/*.json and the graphs of its own packages (library/<name>/graphs/), by path. */
const shippedGraphs = (): [string, any][] => [
  ...fs.readdirSync(path.join(root, 'examples')).filter((f) => f.endsWith('.json')).map((f) => `examples/${f}`),
  ...fs.readdirSync(path.join(root, 'library')).flatMap((k) => fs.readdirSync(path.join(root, 'library', k, 'graphs')).filter((f) => f.endsWith('.json')).map((f) => `library/${k}/graphs/${f}`)),
].map((rel) => [rel, JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'))]);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-engine-'));

let failures = 0, passes = 0;
const check = (cond: any, msg: string) => {
  if (cond) passes++;
  else failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`);
};
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const section = (s: string) => console.log(`\n== ${s}`);

const newEngine = async () => {
  const e = new Engine(createNodeHost({ baseDir: tmp }));
  await e.init();
  return e;
};
const engine = await newEngine();
const cook = async (g: GraphSpec, o: CookOptions = {}, e = engine): Promise<CookReport> => {
  const r = await e.cook(g, o);
  if (!r.ok) console.log('   cook errors:', r.errors.map((x) => `[${x.node}] ${x.message}`).join('; '));
  return r;
};
const res = (r: CookReport, n: string) => r.results.get(n)!;
const bboxOf = (g: Geometry | null) => g!.bbox();
const size3 = (g: Geometry | null) => { const b = g!.bbox(); return [0, 1, 2].map((k) => +(b.max[k] - b.min[k]).toFixed(6)); };

// test-only nodes (registered in this process only)
let counter = 0;
defineNode({
  type: 'test_counter', category: 'flow', summary: 'test only: counts cooks, passes input 0 through',
  inputs: [{ name: 'geo', desc: 'geometry', optional: true }], params: {},
  cook: ({ input }) => { counter++; return input(0); },
});
defineNode({
  type: 'test_old_box', category: 'generate', summary: 'test only: a deprecated box',
  deprecated: 'use "box" instead', inputs: [], params: { size: { type: 'float', default: 1, desc: 'edge length' } },
  cook: async ({ p, engine: e }) => (await e.cook({ nodes: { b: { type: 'box', params: { size: p.size } } } })).geo!,
});

// ------------------------------------------------------------------ time
section('the CLI: --version');
{
  const cli = (args: string[]) => { const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'cli.ts'), ...args], { cwd: tmp, encoding: 'utf8' }); return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') }; };
  const v = cli(['--version']), v2 = cli(['-v']);
  check(v.code === 0 && /^topotopo \d+\.\d+\.\d+/.test(v.out) && v2.out === v.out, `a leading --version or -v prints the version: ${v.out.trim()}`);
  const use = cli(['use', 'studio/none', '--version', '1.0']);
  check(use.code === 1 && /is in no package/.test(use.out) && !/^topotopo \d/.test(use.out), `use <package> --version reaches the command: ${use.out.trim()}`);
}

section('cache accounting counts volume buffers once');
{
  const plain = new Geometry({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], prims: [[0, 1, 2]] });
  const tex = new Image(1024, 1024, 'tex').set('C', new Float32Array(1024 * 1024 * 4));
  const withTex = plain.clone();
  withTex.volumes = [tex];
  const withTex2 = plain.clone();
  withTex2.volumes = [tex];
  check(geoBytes(withTex) - geoBytes(plain) >= 4e6, `a 1024² RGBA image adds its buffer (${((geoBytes(withTex) - geoBytes(plain)) / 1e6).toFixed(1)} MB)`);
  const seen = new Set<ArrayBuffer>();
  const first = geoBytes(withTex, seen), second = geoBytes(withTex2, seen);
  check(first - second >= 4e6 && second === geoBytes(plain), `a buffer shared by two geometries is counted once (${first} then ${second})`);
  const e = await newEngine();
  e.cache.set('a', withTex);
  e.cache.set('b', withTex2);
  check(e.cache.stats.mb < 20 && e.cache.stats.mb > 16, `the cache charges the shared buffer once (${e.cache.stats.mb} MB)`);
}

section('time resolution');
{
  const a = resolveTime({});
  check(a.frame === 1 && a.time === 0 && a.fps === 24 && near(a.timeInc, 1 / 24), 'defaults: frame 1, time 0, 24 fps');
  check(resolveTime({ frame: 25 }).time === 1, 'frame 25 → time 1 s');
  check(resolveTime({ time: 0.5 }).frame === 13, 'time 0.5 s → frame 13');
  check(resolveTime({ time: 1, fps: 30 }).frame === 31, 'fps 30: time 1 → frame 31');
  const bad = await engine.cook({ nodes: { b: { type: 'box' } } }, { frame: NaN });
  check(!bad.ok && /frame must be a finite number/.test(bad.errors[0]?.message ?? ''), 'non-finite frame is a cook error');
}

section('time-independent nodes keep their signature across frames');
{
  const e = await newEngine();
  const g: GraphSpec = {
    nodes: {
      b: { type: 'box', params: { size: [1, 2, 1] } },
      t: { type: 'transform', in: ['b'], params: { translate: [0, 1, 0] } },
      w: { type: 'wrangle', in: ['t'], params: { code: '@P.y *= 2;' } },
    },
  };
  const r1 = await cook(g, { frame: 1 }, e);
  const r7 = await cook(g, { frame: 7 }, e);
  for (const n of ['b', 't', 'w']) check(res(r1, n).sig === res(r7, n).sig && res(r7, n).cached, `${n}: same signature at frames 1 and 7, cache hit`);
  check(!r7.timeDependent && !res(r7, 'w').timeDependent, 'report and wrangle without @Frame are not time-dependent');
  check(r7.frame === 7 && near(r7.time, 6 / 24), 'report carries frame and time');
}

section('wrangle @Frame re-cooks per frame, upstream stays cached');
{
  const e = await newEngine();
  const g: GraphSpec = {
    nodes: {
      grid: { type: 'grid', params: { size: [2, 2], divisions: [2, 2] } },
      w: { type: 'wrangle', in: ['grid'], params: { code: '@P.y = @Frame * 0.5; f@t = @Time; f@dt = @TimeInc;' } },
      down: { type: 'transform', in: ['w'], params: { translate: [0, 0, 0] } },
    },
  };
  const r1 = await cook(g, { frame: 1 }, e);
  const r3 = await cook(g, { frame: 3 }, e);
  check(res(r3, 'grid').cached && res(r3, 'grid').sig === res(r1, 'grid').sig, 'upstream grid cached at frame 3');
  check(!res(r3, 'w').cached && res(r3, 'w').sig !== res(r1, 'w').sig, 'wrangle re-cooked with a new signature');
  check(res(r3, 'w').timeDependent && res(r3, 'down').timeDependent && r3.timeDependent, 'wrangle and downstream flagged time-dependent');
  check(near(r3.geo!.P[1], 1.5) && near(r1.geo!.P[1], 0.5), '@Frame value reaches the snippet');
  check(near(r3.geo!.points.get('t')!.get(0) as number, 2 / 24) && near(r3.geo!.points.get('dt')!.get(0) as number, 1 / 24), '@Time and @TimeInc values');
  const again = await cook(g, { frame: 3 }, e);
  check(res(again, 'w').cached && res(again, 'down').cached, 'cooking frame 3 again is a cache hit');
}

section('"=expr" params reading time');
{
  const e = await newEngine();
  const g: GraphSpec = {
    nodes: {
      b: { type: 'box' },
      t: { type: 'transform', in: ['b'], params: { translate: [0, '=frame * 0.25', '=time'] } },
      shadow: { type: 'transform', in: ['b'], params: { translate: [0, '=frame', 0] } },
    },
    vars: {},
    output: 't',
  };
  const r1 = await cook(g, { frame: 1 }, e);
  const r5 = await cook(g, { frame: 5 }, e);
  check(res(r5, 't').timeDependent && res(r5, 't').sig !== res(r1, 't').sig, 'node whose expression reads frame is time-dependent');
  check(near(bboxOf(r5.geo).min[1], 1.25 - 0.5) && near(bboxOf(r5.geo).min[2], 4 / 24 - 0.5), 'frame and time values in expressions');
  // a graph var cannot be named like the time: it would hide it from every expression (a solver body's own frame var is
  // the step's time, see "solver")
  const gv: GraphSpec = { ...g, vars: { frame: 2 }, output: 'shadow' };
  const s1 = await e.cook(gv, { frame: 1 });
  check(!s1.ok && s1.errors.some((x) => x.node === '(vars)' && /var "frame" would hide the cook time/.test(x.message)), 'a graph var named frame is rejected: it would hide the time');
}

section('script lib.frame and foreach/asset bodies propagate time dependence');
{
  const e = await newEngine();
  const g: GraphSpec = {
    nodes: {
      s: { type: 'script', params: { code: "return await lib.run('box', { size: lib.frame });" } },
      plain: { type: 'script', params: { code: "return await lib.run('box', { size: 2 });" } },
      runexpr: { type: 'script', params: { code: "return await lib.run('box', { size: '=frame' });" } },
      out: { type: 'merge', in: ['s', 'plain', 'runexpr'] },
    },
  };
  const r2 = await cook(g, { frame: 2 }, e);
  const r4 = await cook(g, { frame: 4 }, e);
  check(res(r4, 's').timeDependent && !res(r4, 's').cached && near(bboxOf(res(r4, 's').geo).max[0], 2), 'script reading lib.frame is time-dependent');
  check(!res(r4, 'plain').timeDependent && res(r4, 'plain').cached && res(r4, 'plain').sig === res(r2, 'plain').sig, 'script without time stays cached');
  check(res(r4, 'runexpr').timeDependent && near(bboxOf(res(r4, 'runexpr').geo).max[0], 2), 'lib.run("=frame") marks the script time-dependent');

  const loop: GraphSpec = {
    nodes: {
      b: { type: 'box' },
      f: {
        type: 'foreach', in: ['b'],
        params: { mode: 'count', count: 2, body: { nodes: { i: { type: 'input' }, w: { type: 'wrangle', in: ['i'], params: { code: '@P.y += @Frame;' } } }, output: 'w' } },
      },
      still: { type: 'foreach', in: ['b'], params: { mode: 'count', count: 2, body: { nodes: { i: { type: 'input' }, t: { type: 'transform', in: ['i'], params: { translate: [0, '=iteration', 0] } } }, output: 't' } } },
      out: { type: 'merge', in: ['f', 'still'] },
    },
  };
  const l1 = await cook(loop, { frame: 1 }, e);
  const l3 = await cook(loop, { frame: 3 }, e);
  check(res(l3, 'f').timeDependent && res(l3, 'f').sig !== res(l1, 'f').sig && near(bboxOf(res(l3, 'f').geo).max[1], 3.5), 'foreach with a time-dependent body re-cooks per frame (discovered while cooking)');
  check(!res(l3, 'still').timeDependent && res(l3, 'still').cached, 'foreach with a static body stays cached');
  const l3b = await cook(loop, { frame: 3 }, e);
  check(res(l3b, 'f').cached && res(l3b, 'f').sig === res(l3, 'f').sig, 'discovered dependence: same frame is a cache hit');

  // foreach now re-cooks when a parent var used only inside its body changes
  const vg = (h: number): GraphSpec => ({
    vars: { h },
    nodes: { b: { type: 'box' }, f: { type: 'foreach', in: ['b'], params: { mode: 'count', count: 1, body: { nodes: { i: { type: 'input' }, t: { type: 'transform', in: ['i'], params: { translate: [0, '=h', 0] } } }, output: 't' } } } },
  });
  const v1 = await cook(vg(1), {}, e), v5 = await cook(vg(5), {}, e);
  check(near(bboxOf(v1.geo).max[1], 1.5) && near(bboxOf(v5.geo).max[1], 5.5), 'foreach body sees changed parent vars (cache keyed on vars)');

  e.registerAsset('test_bob', { vars: { amp: 1 }, nodes: { i: { type: 'input' }, w: { type: 'wrangle', in: ['i'], params: { code: '@P.y += @Frame * amp;' } } }, output: 'w' });
  const ag: GraphSpec = { nodes: { b: { type: 'box' }, a: { type: 'test_bob', in: ['b'] } } };
  const a1 = await cook(ag, { frame: 1 }, e), a2 = await cook(ag, { frame: 2 }, e);
  check(res(a2, 'a').timeDependent && near(bboxOf(a2.geo).max[1] - bboxOf(a1.geo).max[1], 1), 'asset with a time-dependent body is time-dependent');
}

// ------------------------------------------------------------------ solver
section('solver');
{
  const e = await newEngine();
  const grow: GraphSpec = {
    nodes: {
      seed: { type: 'box', params: { size: [1, 1, 1], center: [0, 0.5, 0] } },
      sim: {
        type: 'solver', in: ['seed'],
        params: {
          body: {
            nodes: {
              prev: { type: 'input', params: { index: 0 } },
              count: { type: 'test_counter', in: ['prev'] },
              top: { type: 'group', in: ['count'], params: { name: 'up', class: 'prim', normal: [0, 1, 0], spread_angle: 5 } },
              grow: { type: 'poly_extrude', in: ['top'], params: { group: 'up', distance: 0.1 } },
            },
            output: 'grow',
          },
        },
      },
    },
    output: 'sim',
  };
  const heights: number[] = [];
  for (const f of [1, 3, 6]) heights.push(bboxOf((await cook(grow, { frame: f }, e)).geo).max[1]);
  check(near(heights[0], 1.1) && near(heights[1], 1.3) && near(heights[2], 1.6), `growth: height grows with frame (${heights.map((h) => h.toFixed(2)).join(', ')})`);

  const e2 = await newEngine();
  counter = 0;
  const r10 = await cook(grow, { frame: 10 }, e2);
  check(counter === 10 && res(r10, 'sim').stats?.body_runs === 10, `frame 10 from scratch: body ran 10 times (counter ${counter})`);
  counter = 0;
  const r11 = await cook(grow, { frame: 11 }, e2);
  const st = res(r11, 'sim').stats!;
  check(counter === 1 && st.body_runs === 1 && st.resumed_from === 10, `frame 11 after frame 10: body ran once, resumed from frame ${st.resumed_from} (counter ${counter})`);
  check(near(bboxOf(r11.geo).max[1], 2.1), 'frame 11 result continues frame 10');
  counter = 0;
  const r5 = await cook(grow, { frame: 5 }, e2);
  check(counter === 0 && res(r5, 'sim').stats?.resumed_from === 5 && near(bboxOf(r5.geo).max[1], 1.5), 'going back to frame 5 reuses the cached frame state');
  const r10b = await cook(grow, { frame: 10 }, e2);
  check(res(r10b, 'sim').cached && res(r10b, 'seed').cached, 'frame 10 again: cache hit');
  check(res(r10b, 'sim').sig !== res(r11, 'sim').sig && res(r10b, 'seed').sig === res(r11, 'seed').sig, 'solver signature depends on the frame, its static input does not');

  // before start_frame the initial geometry passes through; start_frame runs the body once
  const late: GraphSpec = structuredClone(grow);
  late.nodes.sim.params!.start_frame = 5;
  const b4 = await cook(late, { frame: 4 }, e2), at5 = await cook(late, { frame: 5 }, e2);
  check(near(bboxOf(b4.geo).max[1], 1) && near(bboxOf(at5.geo).max[1], 1.1), 'start_frame: earlier frames pass the initial geometry through');

  // substeps, body vars and time
  const sub: GraphSpec = {
    nodes: {
      seed: { type: 'box' },
      sim: {
        type: 'solver', in: ['seed'],
        params: {
          substeps: 2,
          body: {
            nodes: {
              prev: { type: 'input', params: { index: 0 } },
              w: { type: 'wrangle', in: ['prev'], params: { run_over: 'detail', code: 'f@runs = (@runs || 0) + 1; f@f = @Frame; f@dt = @TimeInc; f@it = iteration; f@sub = substep; f@vf = frame; f@vt = time;' } },
            },
            output: 'w',
          },
        },
      },
    },
  };
  const s3 = await cook(sub, { frame: 3 }, e2);
  const d = (k: string) => s3.geo!.detail.get(k)!.get(0) as number;
  check(d('runs') === 6 && d('f') === 3 && near(d('dt'), 1 / 48) && d('it') === 2 && d('sub') === 1, `substeps 2 at frame 3: 6 runs, @Frame ${d('f')}, @TimeInc ${d('dt').toFixed(4)}, iteration ${d('it')}, substep ${d('sub')}`);
  check(d('vf') === 3 && near(d('vt'), 2 / 24), 'body vars frame/time match the step time');

  // extra inputs are cooked at each simulated frame
  const extra: GraphSpec = {
    nodes: {
      seed: { type: 'merge' },
      mover: { type: 'box', params: { size: 0.2, center: ['=frame', 0, 0] } },
      sim: {
        type: 'solver', in: ['seed', 'mover'],
        params: { body: { nodes: { prev: { type: 'input', params: { index: 0 } }, x: { type: 'input', params: { index: 2 } }, m: { type: 'merge', in: ['prev', 'x'] } }, output: 'm' } },
      },
    },
    output: 'sim',
  };
  const x3 = await cook(extra, { frame: 3 }, e2);
  const xb = bboxOf(x3.geo);
  check(x3.geo!.numPrims === 18 && near(xb.min[0], 0.9) && near(xb.max[0], 3.1), 'extra input is evaluated at every simulated frame (snapshots at x = 1, 2, 3)');

  // cookFrames over a range reuses the cache
  const e3 = await newEngine();
  counter = 0;
  const seen: number[] = [];
  const cf = await e3.cookFrames(grow, { start: 1, end: 8, step: 1 }, (r, f) => { seen.push(f); });
  check(cf.frames === 8 && !cf.failed.length && seen.join(',') === '1,2,3,4,5,6,7,8' && counter === 8, `cookFrames 1-8: body ran ${counter} times in total (once per frame)`);
}

// ------------------------------------------------------------------ expression references
section('expression references to other nodes');
{
  const e = await newEngine();
  const valid = (boxSize: number[]): GraphSpec => ({
    nodes: {
      box1: { type: 'box', params: { size: boxSize, center: [0, boxSize[1] / 2, 0] } },
      g: { type: 'grid', params: { size: [2, 2], divisions: [3, 3] } },
      info: { type: 'wrangle', in: ['g'], params: { run_over: 'detail', code: 'f@height = 7.5; v@dir = [1, 2, 3];' } },
      unrelated: { type: 'sphere', params: { radius: 0.5 } },
      onTop: { type: 'transform', in: ['unrelated'], params: { translate: [0, "=bbox('box1').max.y", 0] } },
      counted: { type: 'box', params: { size: "=npoints('g')" } },
      det: { type: 'box', params: { size: ["=detail('info', 'height')", "=detail('info', 'dir', 1)", "=detail('info', 'dir').z"] } },
      pt: { type: 'box', params: { center: "=point('g', 0, 'P')", size: "=centroid('box1').y" } },
      chs: { type: 'box', params: { size: ["=ch('box1', 'size')[0]", "=ch('box1/size').y", "=nprims('box1') + nvertices('box1') / 100"] } },
      pr: { type: 'box', params: { size: "=prim('box1', 0, 'P').x + 3" } },
      out: { type: 'merge', in: ['onTop', 'counted', 'det', 'pt', 'chs', 'pr'] },
    },
  });
  const r = await cook(valid([2, 3, 4]), {}, e);
  check(r.ok, 'graph with expression references cooks');
  const size = (rep: CookReport, n: string) => { const b = bboxOf(res(rep, n).geo); return [0, 1, 2].map((k) => +(b.max[k] - b.min[k]).toFixed(6)); };
  check(near(bboxOf(res(r, 'onTop').geo).min[1], 2.5), 'bbox("box1").max.y = 3 (sphere moved on top)');
  check(size(r, 'counted').join() === '16,16,16', 'npoints("g") = 16');
  check(size(r, 'det').join() === '7.5,2,3', 'detail() value, component index and .z accessor');
  const g0 = res(r, 'g').geo!;
  check(near(bboxOf(res(r, 'pt').geo).min[0], g0.P[0] - 0.75) && near(size(r, 'pt')[0], 1.5), 'point("g", 0, "P") and centroid("box1").y');
  check(size(r, 'chs').join() === '2,3,6.24', 'ch("box1", "size") / ch("box1/size") / nprims + nvertices');
  const b1 = res(r, 'box1').geo!, pp = b1.primPoints(0);
  const cx = pp.reduce((s, p) => s + b1.P[p * 3], 0) / pp.length;
  check(near(size(r, 'pr')[0], cx + 3), 'prim("box1", 0, "P") = prim centroid');
  check(res(r, 'g').geo !== null && res(r, 'info').geo !== null, 'referenced nodes are cooked although not wired');
  const leaf = e.findOutput({ nodes: { base: { type: 'box' }, top: { type: 'sphere', params: { center: [0, "=bbox('base').max.y", 0] } } } });
  check(leaf.name === 'top' && !leaf.note, 'expression-referenced nodes are not end nodes');

  const r2 = await cook(valid([2, 5, 4]), {}, e);
  check(!res(r2, 'onTop').cached && near(bboxOf(res(r2, 'onTop').geo).min[1], 4.5), 'changing the referenced box re-cooks the dependent node');
  check(!res(r2, 'chs').cached && size(r2, 'chs')[1] === 5, 'ch() dependent re-cooks with the new value');
  check(res(r2, 'counted').cached && res(r2, 'det').cached && res(r2, 'unrelated').cached, 'nodes referencing unchanged nodes stay cached');

  // hidden dependency on a time-dependent node makes the dependent time-dependent
  const anim: GraphSpec = {
    nodes: {
      mover: { type: 'box', params: { center: [0, '=frame', 0] } },
      follower: { type: 'sphere', params: { center: [0, "=bbox('mover').max.y", 0] } },
    },
    output: 'follower',
  };
  const f2 = await cook(anim, { frame: 2 }, e), f4 = await cook(anim, { frame: 4 }, e);
  check(res(f4, 'follower').timeDependent && near(bboxOf(f4.geo).max[1] - bboxOf(f2.geo).max[1], 2), 'reading a time-dependent node follows it over frames');

  // inside a body: references resolve to nodes of that body
  const body: GraphSpec = {
    nodes: {
      b: { type: 'box' },
      f: { type: 'foreach', in: ['b'], params: { mode: 'count', count: 2, body: { nodes: { i: { type: 'input' }, s: { type: 'sphere', params: { radius: 0.1, center: [0, "=bbox('i').max.y + iteration", 0] } } }, output: 's' } } },
    },
  };
  const rb = await cook(body, {}, e);
  check(rb.ok && near(bboxOf(rb.geo).max[1], 1.6), 'references inside a foreach body resolve to body nodes');

  // validation
  const unknown = await e.cook({ nodes: { box1: { type: 'box' }, t: { type: 'transform', in: ['box1'], params: { translate: [0, "=bbox('box2').max.y", 0] } } } });
  const um = unknown.errors.map((x) => x.message).join(' | ');
  check(!unknown.ok && /unknown node "box2"/.test(um) && /did you mean box1/.test(um), `unknown reference: ${um.slice(0, 100)}`);
  const unknownParam = await e.cook({ nodes: { box1: { type: 'box' }, t: { type: 'box', params: { size: "=ch('box1/sise')" } } } });
  check(!unknownParam.ok && /no param "sise"/.test(unknownParam.errors[0]?.message ?? '') && /"size"/.test(unknownParam.errors[0]?.message ?? ''), 'ch() unknown param: did-you-mean');
  const cyc = await e.cook({ nodes: { a: { type: 'box', params: { size: "=npoints('b')" } }, b: { type: 'transform', in: ['a'] } } });
  const cm = cyc.errors.map((x) => x.message).join(' | ');
  check(!cyc.ok && /cycle: .*a.*b.*a/.test(cm), `cycle through a reference: ${cm}`);
  const selfCh = await e.cook({ nodes: { box1: { type: 'box', params: { size: 2, center: [0, "=ch('box1/size')[1] / 2", 0] } } } });
  check(!selfCh.ok && selfCh.errors.some((x) => /cycle: box1 \(params\) → box1 \(params\)/.test(x.message)), 'ch() of the same node is reported as a cycle');
  const dyn = await e.cook({ vars: { n: 'g' }, nodes: { g: { type: 'grid' }, b: { type: 'box', params: { size: '=npoints(n)' } } } });
  check(!dyn.ok && /string literal/.test(dyn.errors[0]?.message ?? ''), 'dynamic node names are rejected');
  const inVars = await e.cook({ vars: { h: "=npoints('g')" }, nodes: { g: { type: 'grid' } } });
  check(!inVars.ok && inVars.errors.some((x) => x.node === '(vars)' && /vars are graph constants/.test(x.message)), 'reference functions in vars are rejected');
  const failing = await e.cook({ nodes: { bad: { type: 'box', params: { size: '=nope_var' } }, t: { type: 'box', params: { size: "=npoints('bad')" } } }, output: 't' });
  check(!failing.ok && failing.errors.some((x) => x.node === 'bad') && !failing.errors.some((x) => x.node === 't'), 'a failing referenced node is reported once, at its source');
  const outOfRange = await e.cook({ nodes: { g: { type: 'grid', params: { divisions: [1, 1] } }, t: { type: 'box', params: { center: "=point('g', 9, 'P')" } } }, output: 't' });
  check(!outOfRange.ok && /index out of range/.test(outOfRange.errors[0]?.message ?? ''), 'point() index out of range is a clear error');

  // dry run defers reference functions
  const dr = e.dryRun(valid([2, 3, 4]));
  check(!dr.errors.length && dr.notes.some((n) => /onTop: translate read other nodes/.test(n)), 'dryRun: reference params are deferred, not errors');

  // static scan
  const sc = scanExpr(`npoints("a") + bbox('b').size.y + ch("c/size")[0] + ch('d', 'radius') + x.point(1) + detail(\`e\`, 'h')`);
  check(sc.geo.join() === 'a,b,e' && sc.ch.map((c) => `${c.node}.${c.param}`).join() === 'c.size,d.radius' && !sc.errors.length, 'scanExpr finds literal references only');
}

// ------------------------------------------------------------------ expression sandbox
// (hostile and never-ending expressions, with the worker pool off and on, are in test/fuzz.ts)
section('expression sandbox');
{
  const host = engine.host;
  const ev = (src: string, vars: Record<string, any> = {}) => evalExpr(src, vars, { host });
  const errOf = (f: () => any) => { try { f(); return ''; } catch (e: any) { return String(e?.message ?? e); } };
  check(!!host.exprSandbox, 'the Node host provides an expression sandbox');

  // the helpers are built inside the sandbox realm: they must compute what the engine's own functions compute
  const xs = [0, 1, -1, 2.5, -7.25, 0.1, 1e9, 2 ** 31, -(2 ** 31) - 1, 2 ** 40 + 0.5, 123456789, Math.PI];
  let same = ev('rand(3)') === rand(3);
  for (const x of xs) {
    for (const s of [0, 1, 2.5, -3, 17]) if (ev(`rand(${x}, ${s})`) !== rand(x, s)) same = false;
    if (ev(`clamp(${x}, -2, 3)`) !== clamp(x, -2, 3) || ev(`lerp(-1, 4, ${x})`) !== lerp(-1, 4, x)) same = false;
    if (ev(`fit(${x}, -1, 3, 10, 20)`) !== fit(x, -1, 3, 10, 20) || ev(`smoothstep(-1, 2, ${x})`) !== smoothstep(-1, 2, x)) same = false;
  }
  check(same, 'rand, clamp, fit, lerp, smoothstep in the sandbox equal src/core/random.ts and src/core/math.ts');
  check(ev('frac(-1.25) + mod(-1, 3) + degrees(radians(90)) + TAU / PI + pick([4, 5, 6], -1) + E * 0') === 0.75 + 2 + 90 + 2 + 6, 'frac, mod, radians, degrees, TAU, pick');
  const missing = [...EXPR_HELPERS, ...REF_FUNCS].filter((n) => /not/.test(errOf(() => ev(`typeof ${n}`))));
  const undocumented = EXPR_HELPERS.filter((n) => !['Math', 'NaN', 'Infinity', 'undefined'].includes(n) && !new RegExp(`\\b${n}\\b`).test(TOPICS.expressions));
  check(!missing.length && !undocumented.length, `every helper is in scope and documented in topic "expressions"${missing.length + undocumented.length ? `; missing: ${missing.join(', ')}; undocumented: ${undocumented.join(', ')}` : ''}`);

  // the static check: every expression shipped in examples/ and in TopoTopo's own packages runs without the per-call timer
  const shipped: string[] = [];
  const walk = (v: any) => {
    if (typeof v === 'string') { if (v.length > 1 && v[0] === '=') shipped.push(v.slice(1)); }
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  for (const [, g] of shippedGraphs()) walk(g);
  const timedShipped = shipped.filter((s) => !isSimpleExpr(s));
  check(shipped.length > 100 && !timedShipped.length, `all ${shipped.length} shipped expressions run without the timer${timedShipped.length ? '; not: ' + timedShipped.join(' | ') : ''}`);
  const timedForms = [
    '(() => 1)()', 'list.map(sin)', "'a'.match('a')", '/a/.test(s)', '`t`', 'h = 1', '({ a: 1 }).a', 'new Array(3)', 'f?.(1)',
    'h // c', 'h /* c */ + 1', '[...list]', 'Math.max.apply(null, list)', '(sin)(1)', "list['map'](sin)", 'h++', "'a' in b", 'this',
    'h; 1', 'h <!-- c', 'x.Math.max(1)', 'sin(1)' + ' + sin(1)'.repeat(40), 'h'.repeat(1001), '\\u0068',
  ];
  const plainForms = [
    'h * 2', "bbox('a').max.y + 1", 'Math.min(a, b) / 2', 'c ? 1 : 0', '[1, 2, h][i % 3]', 'typeof h', 'h / 2 / 3', "s == 'x' && !t",
    'a?.b ?? 0', "ch('n/size')[0]", 'pick([1, 2, 3], iteration)', '0x1f + 1e-3 + .5 + 1_000', 'attr.import_x', 'x.while',
  ];
  check(timedForms.every((s) => !isSimpleExpr(s)), `forms that need the timer are detected${timedForms.some(isSimpleExpr) ? '; missed: ' + timedForms.filter(isSimpleExpr).join(' | ') : ''}`);
  check(plainForms.every(isSimpleExpr), `straight-line forms skip the timer${plainForms.some((s) => !isSimpleExpr(s)) ? '; not: ' + plainForms.filter((s) => !isSimpleExpr(s)).join(' | ') : ''}`);
  check(ev('[1, 2, 3].map((x) => x * h).reduce((a, b) => a + b)', { h: 2 }) === 12 && ev('(() => { let s = 0; for (let i = 0; i < 4; i++) s += i; return s; })()') === 6, 'timed expressions (function literals, loops) still evaluate');

  // timed expressions remember their result together with everything they read: a re-cook with the same inputs skips
  // the timed host call, any changed input (var, time, referenced geometry, a var shadowing a helper) re-evaluates
  {
    const e = await newEngine();
    const sb = e.host.exprSandbox!;
    const run0 = sb.run;
    let timedRuns = 0;
    sb.run = (job, ms) => { timedRuns++; return run0.call(sb, job, ms); };
    const g = (h: number, size: number, extra: Record<string, any> = {}): GraphSpec => ({
      vars: { h, ...extra },
      nodes: {
        base: { type: 'box', params: { size } },
        t: { type: 'box', params: { size: 0.5, center: ['=(() => h * 2)()', "=(() => bbox('base').max.y)()", '=(() => frame + sin(0))()'] } },
      },
      output: 't',
    });
    const center = (r: CookReport) => { const b = bboxOf(r.geo); return [0, 1, 2].map((k) => +((b.max[k] + b.min[k]) / 2).toFixed(6)).join(); };
    const a = await cook(g(2, 1), {}, e);
    const runsA = timedRuns;
    e.cache.clear();
    const b = await cook(g(2, 1), {}, e);
    const runsB = timedRuns - runsA;
    const c = await cook(g(3, 4), { frame: 5 }, e);
    check(runsA === 3 && runsB === 0 && center(a) === '4,0.5,1' && center(b) === '4,0.5,1' && res(b, 't').timeDependent, `same inputs: remembered results, no timed call (${runsA} then ${runsB}), still time-dependent`);
    // graphs cannot declare a var named like a helper, but a scope can have one (assert's bbox, a solver body's frame)
    const shadow = '(() => typeof sin + typeof frame)()';
    const s0 = evalExpr(shadow, {}, { host: e.host }), s1 = evalExpr(shadow, { sin: 5, frame: 2 }, { host: e.host });
    check(center(c) === '6,2,5' && s0 === 'functionnumber' && s1 === 'numbernumber', `changed var, geometry and frame re-evaluate (${center(c)}); a var shadowing a helper is not served from memory (${s0}, ${s1})`);
    const rnd = async () => (await cook({ nodes: { t: { type: 'box', params: { size: '=(() => 1 + Math.random())()' } } } }, {}, e)).geo!.bbox().max[0];
    e.cache.clear();
    const r1 = await rnd();
    e.cache.clear();
    check(r1 !== await rnd(), 'an expression that reads Math (Math.random) is not remembered');
  }

  // errors name the param and the expression
  const r1 = await engine.cook({ nodes: { b: { type: 'box', params: { size: '=nope_var * 2' } } } });
  check(!r1.ok && /^param "size": expression "=nope_var \* 2" failed: nope_var is not defined/.test(r1.errors[0]?.message ?? ''), `error names the param and the expression: ${r1.errors[0]?.message}`);
  const r2 = await engine.cook({ nodes: { b: { type: 'box' }, t: { type: 'transform', in: ['b'], params: { translate: [0, '=1 +', 0] } } } });
  check(!r2.ok && /^param "translate"\[1\]: syntax error in expression "=1 \+"/.test(r2.errors[0]?.message ?? ''), `syntax error names the param component: ${r2.errors[0]?.message}`);
  const r3 = await engine.cook({ nodes: { b: { type: 'box', params: { size: '=(() => {\n  return 1 +;\n})()' } } } });
  check(!r3.ok && /syntax error in expression .*\(line 2\)$/s.test(r3.errors[0]?.message ?? ''), `multi-line syntax error names the line: ${r3.errors[0]?.message.split('\n').pop()}`);

  // values cross the realm boundary as copies: vars are read-only, results are engine-realm data
  const vv = { list: [3, 1, 2] };
  const r4 = await engine.cook({ vars: vv, nodes: { b: { type: 'box', params: { size: '=list.sort()[0]' } } } });
  check(!r4.ok && /read only/.test(r4.errors[0]?.message ?? '') && vv.list.join() === '3,1,2', 'vars are read-only in expressions and the graph vars stay untouched');
  const arr = ev("[1, [2, h], 'x']", { h: 5 });
  check(Object.getPrototypeOf(arr) === Array.prototype && Object.getPrototypeOf(arr[1]) === Array.prototype && arr.flat().join() === '1,2,5,x', 'array results are engine-realm arrays');
  check(/gives a function/.test(errOf(() => ev('sin'))) && /circular/.test(errOf(() => ev('(() => { const a = []; a.push(a); return a; })()'))), 'functions and circular results are errors');
  check(ev('v.x + v.z', { v: Object.defineProperty([1, 2, 3], 'x', { get() { return 1; } }) }) === 4, 'vectors keep .x .y .z in vars');

  // a host without exprSandbox (e.g. a browser host) falls back to new Function: the same names are hidden, but
  // there is no realm isolation and no timeout (so no loop cases here)
  const fbHost: Host = Object.assign(createNodeHost({ baseDir: tmp, workers: 0 }), { exprSandbox: undefined });
  const fb = new Engine(fbHost);
  fb.manifold = engine.manifold;
  const fbMsgs: string[] = [];
  for (const x of ['=process.pid', '=globalThis.process.pid', "=fetch('x') ? 1 : 1", "=import('node:fs') ? 1 : 1", "=this.constructor.constructor('return process')().pid", "=require('fs') ? 1 : 1"]) {
    const r = await fb.cook({ nodes: { b: { type: 'box', params: { center: [0, x, 0] } } } });
    fbMsgs.push(r.ok ? `${x} cooked` : r.errors[0].message);
  }
  check(fbMsgs.every((m) => /is not available in expressions/.test(m)), `fallback hides host names${fbMsgs.some((m) => !/is not available/.test(m)) ? ': ' + fbMsgs.join(' | ') : ''}`);
  const fbOk = await fb.cook({ vars: { h: 2 }, nodes: { b: { type: 'box', params: { size: ['=h * sin(PI / 2)', "=[1, 2].map((x) => x * h)[1]", '=rand(3) * 0 + 1'] } } } });
  check(fbOk.ok && size3(fbOk.geo).join() === '2,4,1', 'fallback evaluates plain and timed forms');
  const fbConv = await fb.cook({ vars: { n: '3' }, nodes: { b: { type: 'box', params: { size: ['=Number(n)', '=parseFloat("1.5m")', '=String(n).length'] } } } });
  check(fbConv.ok && size3(fbConv.geo).join() === '3,1.5,1', 'fallback has the conversions too');
}

// ------------------------------------------------------------------ conversions in expressions
section('expression conversions: Number, parseFloat, parseInt, String, Boolean, isFinite, isNaN');
{
  const host = engine.host;
  const ev = (src: string, vars: Record<string, any> = {}) => evalExpr(src, vars, { host });
  // a terrain graph's menu var holds text ("8") and Number() failed in "=" expressions (+x worked)
  check(ev('Number(res) * 2', { res: '8' }) === 16 && ev('+res * 2', { res: '8' }) === 16, 'Number(x) converts like +x');
  check(ev('parseFloat(s)', { s: '2.5 m' }) === 2.5 && ev('parseInt(s, 10)', { s: '42px' }) === 42 && ev('parseInt("ff", 16)') === 255, 'parseFloat, parseInt (with a radix)');
  check(ev('String(n) + "x"', { n: 3 }) === '3x' && ev('Boolean(0)') === false && ev('Boolean(s)', { s: 'no' }) === true, 'String, Boolean');
  check(ev('isFinite(Number(s))', { s: '1e3' }) === true && ev('isNaN(Number(s))', { s: 'abc' }) === true && ev('Number.isInteger(n)', { n: 4 }) === true, 'isFinite, isNaN, Number.isInteger');
  check(['Number(x)', 'parseInt(s, 10) + 1', 'String(n)', 'Boolean(b)', 'isNaN(Number(s))', 'Number.isInteger(n)', 'Number.parseFloat(s)'].every(isSimpleExpr) && !isSimpleExpr('Number.prototype.toFixed.call(1, 2)'),
    'conversions are straight-line calls: they run without the timer (Number.<name> like Math.<name>)');
  const r = await engine.cook({ vars: { res: '8' }, nodes: { b: { type: 'box', params: { size: ['=Number(res)', '=parseInt(res) / 2', '=Number.isInteger(Number(res)) ? 1 : 0'] } } } });
  check(r.ok && size3(r.geo).join() === '8,4,1', 'in node params');
}

// ------------------------------------------------------------------ enum options that are numbers
section('enum options may be numbers: the value is the number');
{
  const e = await newEngine();
  e.registerAsset('test_res_box', {
    vars: { res: 8, mode: 'b' },
    params: { res: { type: 'enum', options: [4, 8, 16], desc: 'resolution' }, mode: { type: 'enum', options: ['a', 'b'], desc: 'mode' } },
    nodes: { b: { type: 'box', params: { size: ['=res + 1', '=typeof res == "number" ? 1 : 0', '=mode == "b" ? 2 : 3'] } } }, output: 'b',
  });
  const run = async (params: Record<string, any>) => e.cook({ nodes: { a: { type: 'test_res_box', params } } });
  const def = await run({}), sixteen = await run({ res: 16 }), text = await run({ res: '4' }), bad = await run({ res: 5 }), idx = await run({ mode: 0 }), byIdx = await run({ res: 1 });
  check(def.ok && size3(def.geo).join() === '9,1,2' && sixteen.ok && size3(sixteen.geo).join() === '17,1,2', 'a numeric option is a number in the asset ("=res + 1" adds)');
  check(text.ok && size3(text.geo).join() === '5,1,2', 'the same number written as text picks the numeric option ("4" → 4)');
  check(!bad.ok && /param "res" must be one of: 4 \| 8 \| 16 \(got 5\)/.test(bad.errors[0]?.message ?? ''), `a number that is not an option is an error (${bad.errors[0]?.message})`);
  check(idx.ok && size3(idx.geo)[2] === 3 && !byIdx.ok, 'a whole number is an index into text options only (mode 0 = "a"; res 1 is not an option)');
  const untyped = e.registerAsset('test_untyped_options', { vars: { n: 2 }, params: { n: { options: [1, 2, 3], desc: 'n' } }, nodes: { b: { type: 'box', params: { size: '=n' } } }, output: 'b' });
  check(untyped.params.n.type === 'enum' && JSON.stringify(untyped.params.n.options) === '[1,2,3]', 'a declared var with options and no type is an enum');
  const badOpts = await e.cook({ vars: { k: 1 }, params: { k: { type: 'enum', options: [{ a: 1 }] as any, desc: 'k' } }, nodes: { b: { type: 'box' } } });
  check(!badOpts.ok && /options must be a list of strings or numbers/.test(badOpts.errors[0]?.message ?? ''), 'options that are neither strings nor numbers are rejected');
  check(/\| `4`, `8`, `16` \|/.test(renderNodeReference([], [e.root.assets.get('test_res_box')!.def])), 'the node reference lists numeric options');
}

// ------------------------------------------------------------------ graph vars in code: one form, by their bare name
section('graph vars: expressions and code read them by their bare name');
{
  const e = await newEngine();
  const hf = { type: 'heightfield', params: { size: [4, 4], resolution: 1 } };
  const top = (r: CookReport) => +bboxOf(r.geo).max[1].toFixed(6);
  // every place user code runs reads the same var the same way
  const reads: [string, GraphSpec, (r: CookReport) => boolean][] = [
    ['"=expr" param', { nodes: { b: { type: 'box', params: { size: '=h * 2' } } } }, (r) => top(r) === 0.75],
    ['wrangle', { nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: '@P.y += h;' } } } }, (r) => top(r) === 1.25],
    ['script', { nodes: { s: { type: 'script', params: { code: "return await lib.run('box', { size: h * 4 });" } } } }, (r) => top(r) === 1.5],
    ['heightfield_layer', { nodes: { f: hf, l: { type: 'heightfield_layer', in: ['f'], params: { expression: 'height + h' } }, m: { type: 'heightfield_to_mesh', in: ['l'] } } }, (r) => top(r) === 0.75],
    ['sdf_expr', { nodes: { s: { type: 'sdf_expr', params: { code: 'sdSphere(p, h)' } }, m: { type: 'sdf_to_mesh', in: ['s'], params: { divisions: 16 } } } }, (r) => Math.abs(top(r) - 0.75) < 0.05],
    ['parametric_curve', { nodes: { c: { type: 'parametric_curve', params: { expr: '[t, t * h, 0]', count: 3 } } } }, (r) => top(r) === 0.75],
    ['parametric_surface', { nodes: { c: { type: 'parametric_surface', params: { expr: '[u, h, v]', divisions: [2, 2] } } } }, (r) => top(r) === 0.75],
    ['group expr', { nodes: { b: { type: 'box' }, g: { type: 'group', in: ['b'], params: { class: 'point', name: 'up', expr: '@P.y > h - 0.5' } }, d: { type: 'delete', in: ['g'], params: { class: 'point', group: 'up' } } } }, (r) => top(r) === -0.5],
    ['assert expr', { nodes: { b: { type: 'box' }, a: { type: 'assert', in: ['b'], params: { expr: 'npoints == 8 && h == 0.75' } } } }, (r) => top(r) === 0.5],
    ['foreach body wrangle', { nodes: { b: { type: 'box' }, f: { type: 'foreach', in: ['b'], params: { mode: 'count', count: 2, body: { nodes: { i: { type: 'input' }, w: { type: 'wrangle', in: ['i'], params: { code: '@P.y += h * iteration + value;' } } }, output: 'w' } } } } }, (r) => top(r) === 2.25],
  ];
  const bad: string[] = [];
  for (const [label, g, ok] of reads) {
    const r = await e.cook({ ...g, vars: { h: 0.75 } });
    if (!r.ok || !ok(r)) bad.push(`${label}: ${r.ok ? `top ${top(r)}` : r.errors.map((x) => x.message).join('; ')}`);
  }
  check(!bad.length, `"=expr" params, wrangle, script, heightfield_layer, sdf_expr, parametric curves and surfaces, group and assert expressions and loop bodies read h${bad.length ? ': ' + bad.join(' | ') : ''}`);

  // the old form fails everywhere, saying what to write instead
  const old: [string, GraphSpec, string][] = [
    ['"=expr" param', { nodes: { b: { type: 'box', params: { size: '=vars.h * 2' } } } }, 'param "size": expression "=vars.h * 2" failed: vars.h: read graph vars by their bare name: h'],
    ['wrangle', { nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: '@P.y += vars.h;' } } } }, 'wrangle error: vars.h: read graph vars by their bare name: h (line 1: @P.y += vars.h;)'],
    ['script', { nodes: { s: { type: 'script', params: { code: "return await lib.run('box', { size: vars.h });" } } } }, 'script error: vars.h: read graph vars by their bare name: h'],
    ['heightfield_layer', { nodes: { f: hf, l: { type: 'heightfield_layer', in: ['f'], params: { expression: 'height + vars.h' } } } }, 'heightfield_layer: vars.h: read graph vars by their bare name: h'],
    ['sdf_expr', { nodes: { s: { type: 'sdf_expr', params: { code: 'sdSphere(p, vars.h)' } } } }, 'sdf_expr: vars.h: read graph vars by their bare name: h'],
    ['parametric_curve', { nodes: { c: { type: 'parametric_curve', params: { expr: '[t, vars.h, 0]' } } } }, 'parametric_curve: vars.h: read graph vars by their bare name: h'],
    ['assert expr', { nodes: { b: { type: 'box' }, a: { type: 'assert', in: ['b'], params: { expr: 'vars.h > 0' } } } }, 'assert expr "vars.h > 0" cannot be evaluated: vars.h: read graph vars by their bare name: h'],
    ['destructuring', { nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: 'const { h } = vars;' } } } }, 'wrangle error: vars.h: read graph vars by their bare name: h'],
    ['the whole object', { nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: 'Object.keys(vars);' } } } }, 'wrangle error: vars: read graph vars by their bare name (height, not vars.height)'],
  ];
  const unclear: string[] = [];
  for (const [label, g, want] of old) {
    const r = await e.cook({ ...g, vars: { h: 0.75 } });
    const msg = r.errors[0]?.message ?? '';
    if (r.ok || !msg.startsWith(want)) unclear.push(`${label}: ${r.ok ? 'cooked' : msg}`);
  }
  check(!unclear.length, `vars.h fails in every realm with what to write instead${unclear.length ? ': ' + unclear.join(' | ') : ''}`);

  // the code's own names come first; vars are read-only copies
  const local = await e.cook({ vars: { h: 0.75, list: [1, 2] }, nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: 'const h = 2; @P.y += h;' } } } });
  const own = await e.cook({ vars: { ptnum: 5 } as any, nodes: { b: { type: 'box' } } });
  check(local.ok && top(local) === 2.5 && !own.ok, 'a local of the code hides the var of the same name (and a graph cannot declare a wrangle\'s own names such as ptnum)');
  const vv = { h: 0.75, list: [1, 2] };
  const write = await e.cook({ vars: vv, nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: 'h = 2;' } } } });
  const push = await e.cook({ vars: vv, nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: 'list.push(3);' } } } });
  const scriptPush = await e.cook({ vars: vv, nodes: { s: { type: 'script', params: { code: 'list[0] = 9; return geo;' } } } });
  check(/Assignment to constant variable/.test(write.errors[0]?.message ?? '') && /not extensible/.test(push.errors[0]?.message ?? '') && /read only/.test(scriptPush.errors[0]?.message ?? '') && vv.list.join() === '1,2',
    'assigning a var or changing its value fails, and the graph\'s own value stays');

  // heightfield_layer: a layer of the same name comes first, with a warning
  const layerVar = await e.cook({ vars: { height: 5 }, nodes: { f: hf, l: { type: 'heightfield_layer', in: ['f'], params: { expression: 'height + 1' } }, m: { type: 'heightfield_to_mesh', in: ['l'] } } });
  check(layerVar.ok && top(layerVar) === 1 && layerVar.warnings.some((w) => /^height in the expression is this node's own \(a layer or a sample variable\), not the graph var of that name/.test(w.message)),
    `heightfield_layer: the layer named height comes first, and the cook says the var is hidden (${layerVar.warnings.map((w) => w.message).join('; ')})`);

  // names a graph cannot declare: code could not read them, or they would hide one of code's own names
  const names: [string, RegExp][] = [
    ['class', /is a JavaScript keyword/], ['default', /is a JavaScript keyword/], ['noise', /would hide the helper noise/],
    ['rand', /would hide the helper rand/], ['length', /would hide the helper length/], ['bbox', /would hide the helper bbox/],
    ['Number', /would hide the helper Number/], ['JSON', /would hide JavaScript's JSON/], ['time', /would hide the cook time/],
    ['Frame', /would hide @Frame in wrangles/], ['vars', /has no vars object/], ['__env', /belong to the engine/], ['2d', /not a name code can read/],
    ['my-var', /not a name code can read/],
  ];
  const wrong: string[] = [];
  for (const [n, want] of names) {
    const r = await e.cook({ vars: { [n]: 1 }, nodes: { b: { type: 'box' } } });
    const err = r.errors.find((x) => x.node === '(vars)');
    if (r.ok || !err || !want.test(err.message) || !/bare name/.test(err.hint ?? '')) wrong.push(`${n}: ${r.ok ? 'accepted' : r.errors.map((x) => x.message).join('; ')}`);
  }
  const declared = await e.cook({ vars: {}, params: { rand: { type: 'float', desc: 'r' } }, nodes: { b: { type: 'box' } } });
  const nested = await e.cook({ nodes: { b: { type: 'box' }, f: { type: 'foreach', in: ['b'], params: { mode: 'count', count: 1, body: { vars: { noise: 1 }, nodes: { i: { type: 'input' } }, output: 'i' } } } } });
  const fine = await e.cook({ vars: { height: 1, seed: 2, wall_length: 3, _x: 4, $k: 5, value: 6 }, nodes: { b: { type: 'box' } } });
  check(!wrong.length && !declared.ok && nested.errors.some((x) => x.node === 'f/(vars)') && fine.ok, `var names that code cannot read by name, or that would hide its own names, are rejected where the graph declares them (vars, params, a body)${wrong.length ? ': ' + wrong.join(' | ') : ''}`);
  const realmGlobals = Object.getOwnPropertyNames(e.host.compile('globalThis')).filter((k) => !SNIPPET_LIB_NAMES.includes(k) && !k.startsWith('__') && !JS_GLOBALS.has(k));
  check(!realmGlobals.length, `every global of the scripting realm is a name a var cannot take${realmGlobals.length ? '; not listed in JS_GLOBALS: ' + realmGlobals.join(', ') : ''}`);

  // caching: code is keyed by the vars it names, so changing another var leaves it cached
  const keyed = (h: number, k: number): GraphSpec => ({
    vars: { h, k },
    nodes: {
      b: { type: 'box' },
      w: { type: 'wrangle', in: ['b'], params: { code: '@P.y += h;' } },
      g: { type: 'group', in: ['b'], params: { class: 'point', name: 'up', expr: '@P.y > h' } },
      a: { type: 'assert', in: ['b'], params: { expr: 'h < 10' } },
      l: { type: 'heightfield_layer', in: ['f'], params: { expression: 'height + h' } }, f: hf,
      s: { type: 'sdf_expr', params: { code: 'sdSphere(p, h)' } },
      c: { type: 'parametric_curve', params: { expr: '[t, h, 0]', count: 3 } },
      sc: { type: 'script', params: { code: 'return geo;' } },
      out: { type: 'merge', in: ['w', 'g', 'a', 'l', 's', 'c', 'sc'] },
    },
    output: 'out',
  });
  const codeNodes = ['w', 'g', 'a', 'l', 's', 'c'];
  const k1 = await cook(keyed(0.5, 1), {}, e), k2 = await cook(keyed(0.5, 2), {}, e), k3 = await cook(keyed(0.25, 2), {}, e);
  check(k1.ok && codeNodes.every((n) => res(k2, n).cached && res(k2, n).sig === res(k1, n).sig) && !res(k2, 'sc').cached,
    'changing a var the code does not name leaves wrangle, group, assert, heightfield_layer, sdf_expr and parametric nodes cached (a script, whose lib.run params can read any var, re-cooks)');
  check(codeNodes.every((n) => !res(k3, n).cached && res(k3, n).sig !== res(k2, n).sig) && top(k3) !== top(k2), 'changing a var the code names re-cooks it');
}

// ------------------------------------------------------------------ the one form everywhere we ship and teach
section('shipped graphs, help topics and node docs read vars by their bare name');
{
  const oldForm = /(?<![\w$.])vars(\.[A-Za-z_$]|\[)/;
  const hits: string[] = [];
  const walk = (where: string, v: any) => {
    // ("height, not vars.height" says what not to write)
    if (typeof v === 'string') { if (oldForm.test(v.replace(/not `?vars\.height/g, ''))) hits.push(where); }
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(`${where}.${k}`, x);
  };
  for (const [rel, g] of shippedGraphs()) walk(rel, g);
  for (const [k, t] of Object.entries(TOPICS)) walk(`topic ${k}`, t);
  for (const d of allNodeDefs()) walk(`node ${d.type}`, nodeDoc(d));
  for (const file of ['README.md', 'REFERENCE.md']) walk(file, fs.readFileSync(path.join(root, file), 'utf8'));
  check(!hits.length, `no vars.name anywhere${hits.length ? ': ' + hits.join(', ') : ''}`);
}

// ------------------------------------------------------------------ param coercion
section('param coercion');
{
  // A number param had to be finite, a numeric string did not: "Infinity" or "1e999" (JSON has no Infinity, so a
  // string is how one arrives from a graph file or an MCP client) reached the node as Infinity (resample
  // {count: "Infinity"} ran the process out of memory); here a box of infinite size cooked with a warning
  const bad = [
    { type: 'box', params: { size: ['Infinity', 1, 1] } }, { type: 'sphere', params: { radius: '-Infinity' } },
    { type: 'box', params: { center: [0, '1e999', 0] } },
  ];
  const msgs: string[] = [];
  for (const n of bad) {
    const r = await cook({ nodes: { n } });
    msgs.push(r.ok ? `${JSON.stringify(n.params)} cooked` : r.errors[0].message);
  }
  check(msgs.every((m) => /^param "(size|radius|center)"(\[\d\])? (expects a number|is not a number)/.test(m)), `non-finite numeric strings are rejected like non-finite numbers: ${msgs.join(' | ')}`);
  const ok = await cook({ nodes: { b: { type: 'box', params: { size: ['2', ' 0.5 ', '1e2'] } } } });
  check(ok.ok && size3(ok.geo).join() === '2,0.5,100', 'finite numeric strings still coerce');
}

// ------------------------------------------------------------------ versioning and deprecation
section('graph version field');
{
  // graphs are read as they are: no migrations (no backwards compatibility for now); a version, when given, is a number
  const any = await engine.cook({ version: 7, nodes: { b: { type: 'box' } } });
  check(any.ok, 'a graph cooks whatever version it says');
  const badV = await engine.cook({ version: -1 as any, nodes: { b: { type: 'box' } } });
  check(!badV.ok && badV.errors.some((e) => /"version" must be a non-negative integer/.test(e.message)), 'a malformed version is an error');
  // "output" names a node; a published output's name there is answered with the node to write
  const byName = await engine.cook({ nodes: { a: { type: 'box' }, b: { type: 'sphere' } }, output: 'kit', outputs: { kit: { node: 'a' } } });
  const typo = await engine.cook({ nodes: { box1: { type: 'box' } }, output: 'boxl' });
  check(!byName.ok && byName.errors[0]?.message === `output "kit" is the name of a published output, not a node: "output" names the default output's node, so write "output": "a" (outputs.kit.node)`
    && !typo.ok && typo.errors[0]?.message === 'output "boxl" is not a node' && typo.errors[0]?.hint === 'box1',
    `"output" naming a published output says which node to write (${byName.errors[0]?.message}); any other name is not a node, with near names`);

  const wsDir = path.join(tmp, 'ws');
  fs.mkdirSync(path.join(wsDir, 'graphs'), { recursive: true });
  const ws = new Session(wsDir, await newEngine());
  ws.load();

  // rename keeps expression references working
  ws.setGraph('refs', { nodes: { base: { type: 'box' }, top: { type: 'sphere', params: { center: [0, "=bbox('base').max.y", 0], radius: "=ch('base/size')[0] / 4" } } }, output: 'top' });
  const ed = ws.applyEdits('refs', [{ op: 'rename', node: 'base', to: 'plinth' }]);
  const tp = ed.graph.nodes.top.params!;
  check(tp.center[1] === "=bbox('plinth').max.y" && tp.radius === "=ch('plinth/size')[0] / 4" && ed.notes.some((n) => /expression references/.test(n)), 'rename rewrites expression references');

  // MCP tools in-process: frame parameter and docs
  const tools = makeTools(ws);
  const call = async (name: string, a: any) => {
    const r = await tools.find((t) => t.name === name)!.run(a);
    return { txt: r.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n'), isError: !!r.isError };
  };
  const solverGraph = JSON.parse(fs.readFileSync(path.join(root, 'test', 'scenes', 'solver_growth.json'), 'utf8'));
  const b12 = await call('build', { name: 'anim', graph: solverGraph, frame: 12 });
  check(!b12.isError && /cooked at frame 12/.test(b12.txt) && /stats: grow resumed_from=1 frames=11 body_runs=11/.test(b12.txt) && /time-dependent: .*grow/.test(b12.txt), 'MCP build frame:12 reports the frame and solver stats');
  const b1 = await call('build', { name: 'anim', graph: solverGraph });
  check(!b1.isError && !/at frame/.test(b1.txt.split('\n')[0]), 'MCP build at frame 1 does not mention the frame');
  const insp = await call('inspect', { graph: 'anim', frame: 12 });
  check(/anim\/out at frame 12/.test(insp.txt), 'MCP inspect frame');
  const ex = await call('export', { graph: 'anim', path: 'exports/anim.obj', frame: 3 });
  check(!ex.isError && /at frame 3/.test(ex.txt) && fs.existsSync(path.join(wsDir, 'exports', 'anim.obj')), 'MCP export frame');
  const help = await call('help', { topic: 'time' });
  check(/SOLVER vs FOREACH/.test(help.txt) && /\{frame:04\}/.test(help.txt), 'help topic time');
  check(/bbox\('n'\)/.test(TOPICS.expressions) && /ch\('n', 'param'\)/.test(TOPICS.expressions) && /dynamic names/.test(TOPICS.expressions), 'expressions topic documents reference functions');
}

section('deprecation');
{
  const cat = catalogText(allNodeDefs());
  check(!/test_old_box/.test(cat) && /deprecated node type\(s\) hidden/.test(cat), 'catalog hides deprecated nodes');
  check(/test_old_box ◦ \(deprecated\)/.test(catalogText(allNodeDefs(), { deprecated: true })), 'catalog lists them when asked');
  const doc = nodeDoc(allNodeDefs().find((d) => d.type === 'test_old_box')!);
  check(/DEPRECATED: use "box" instead/.test(doc), 'help shows the deprecation notice');
  const r = await engine.cook({ nodes: { old: { type: 'test_old_box', params: { size: 2 } } } });
  check(r.ok && r.warnings.some((w) => w.node === 'old' && /deprecated: use "box" instead/.test(w.message)), 'cooking a deprecated node warns');
  const again = await engine.cook({ nodes: { old: { type: 'test_old_box', params: { size: 2 } } } });
  check(res(again, 'old').cached && again.warnings.some((w) => /deprecated/.test(w.message)), 'the warning repeats on cache hits');
  check(engine.dryRun({ nodes: { old: { type: 'test_old_box' } } }).notes.some((n) => /deprecated/.test(n)), 'dryRun notes deprecated nodes');
}

section('renamed params');
{
  const current = allNodeDefs().flatMap((def) => Object.keys(def.renamed ?? {})
    .filter((key) => resolveParamName(def, key) !== null).map((key) => def.type + ' ' + key));
  check(!current.length, `renamed lists contain no current param names or aliases (${current.length}: ${current.slice(0, 5).join(', ')})`);
  const renamed = getNodeDef('tex_noise')?.renamed ?? {};
  const old = engine.validate({ nodes: { n: { type: 'tex_noise', params: { size: 2 } } } });
  const valid = engine.validate({ nodes: { n: { type: 'tex_noise', params: { texture_size: 2 } } } });
  check(!Object.hasOwn(renamed, 'texture_size') && Object.hasOwn(renamed, 'size') && !valid.errors.length
    && old.errors.some((e) => e.message.includes('the metres the image width covers are texture_size on the node that makes the image')),
    'tex_noise accepts texture_size and still gives the hint for size');
}

section('param ranges');
{
  // a value outside a param's min/max is clamped, and the cook says so (a silent clamp hid a wall asset whose range
  // was narrower than the house that drives it)
  const g = { nodes: { s: { type: 'sphere', params: { type: 'ico', level: 9 } } } };
  const r = await engine.cook(g);
  check(r.ok && r.warnings.some((w) => w.node === 's' && /^param "level" 9 clamped to 7 \(range 0\.\.7\)$/.test(w.message)), `clamping warns: ${r.warnings.map((w) => w.message).join('; ')}`);
  const again = await engine.cook(g);
  check(res(again, 's').cached && again.warnings.some((w) => /clamped to 7/.test(w.message)), 'the clamp warning repeats on cache hits');
  check(engine.dryRun(g).warnings.some((w) => w.node === 's' && /clamped to 7/.test(w.message)), 'dryRun reports the clamp');
  const vec = await engine.cook({ nodes: { b: { type: 'box', params: { divisions: [1, 600, 1] } } } });
  check(vec.ok && vec.warnings.some((w) => /^param "divisions"\[1\] 600 clamped to 512/.test(w.message)), 'vector components clamp with the index');

  // strict: a value outside the range fails the node instead (graph-wide, or per node; the node's own strict wins)
  const sg = { strict: true, nodes: { s: { type: 'sphere', params: { type: 'ico', level: 9 } } } };
  const sr = await engine.cook(sg);
  const se = sr.errors.find((e) => e.node === 's');
  check(!sr.ok && !!se && /^param "level" 9 is above its range 0\.\.7 \(strict: not clamped\)$/.test(se.message) && /strict/.test(se.hint ?? ''), `strict graph: the out-of-range value is the node's error (${se?.message})`);
  check(engine.dryRun(sg).errors.some((e) => e.node === 's' && /above its range/.test(e.message)) && !engine.dryRun(sg).warnings.some((w) => w.node === 's'), 'strict: dryRun reports it as an error, not a warning');
  const loose = await engine.cook({ strict: true, nodes: { s: { type: 'sphere', strict: false, params: { type: 'ico', level: 9 } } } });
  check(loose.ok && loose.warnings.some((w) => /clamped to 7/.test(w.message)), 'strict: false on a node clamps it with a warning in a strict graph');
  const one = await engine.cook({ nodes: { b: { type: 'box', strict: true, params: { divisions: [1, 600, 1] } }, s: { type: 'sphere', params: { level: 9 } }, m: { type: 'merge', in: ['b', 's'] } }, output: 'm' });
  check(!one.ok && one.errors.some((e) => e.node === 'b' && /^param "divisions"\[1\] 600 is above its range/.test(e.message)) && !one.errors.some((e) => e.node === 's'), 'strict on one node: that node fails, the others clamp');
  const inRange = await engine.cook({ strict: true, nodes: { s: { type: 'sphere', params: { level: 3 } } } });
  check(inRange.ok && !inRange.warnings.length, 'strict: values inside the range cook as usual');
  // an asset whose var range is narrower than what its caller passes: the caller's strict catches it
  const narrow = { vars: { floors: 2 }, params: { floors: { type: 'int', min: 1, max: 4 } }, nodes: { b: { type: 'box', params: { size: [1, '=floors', 1] } } } };
  engine.registerAsset('test_strict_floors', narrow);
  const caller = await engine.cook({ strict: true, nodes: { h: { type: 'test_strict_floors', params: { floors: 6 } } } });
  check(!caller.ok && caller.errors.some((e) => e.node === 'h' && /"floors" 6 is above its range 1\.\.4/.test(e.message)), 'strict: an asset range narrower than its caller fails the caller');
  // the asset's own value past its declared range (typed past the slider in the viewer) is no caller's mistake: it cooks
  // as it does on its own, while a caller's value past the range still clamps
  engine.registerAsset('test_own_floors', { ...narrow, vars: { floors: 6 } });
  const own = await engine.cook({ strict: true, nodes: { h: { type: 'test_own_floors' } } });
  check(own.ok && !own.warnings.length && size3(own.geo)[1] === 6, `an asset's own value past its range is not clamped (${own.errors.map((e) => e.message).join('; ')})`);
  const past = await engine.cook({ nodes: { h: { type: 'test_own_floors', params: { floors: 9 } } } });
  check(past.ok && past.warnings.some((w) => /"floors" 9 clamped to 6 \(range 1\.\.6\)/.test(w.message)), `a caller's value past it still clamps, to the widened end (${past.warnings.map((w) => w.message).join('; ')})`);
  check(engine.validate({ strict: 'yes' as any, nodes: { s: { type: 'sphere' } } }).errors.some((e) => /"strict" must be true or false/.test(e.message))
    && engine.validate({ nodes: { s: { type: 'sphere', strict: 1 as any } } }).errors.some((e) => e.node === 's' && /"strict" must be true or false/.test(e.message)), 'strict must be a boolean (graph and node)');
}

section('declared params: desc and group');
{
  // desc is the control's hover text: a declared param without one warns (build, dry run and cook); group is a heading
  const g = { vars: { gap: 2, n: 3 }, params: { gap: { type: 'float', min: 0, max: 5, label: 'Gap between cliffs (m)', group: 'Layout' }, n: { type: 'int', desc: 'count', group: 'Layout' } }, nodes: { b: { type: 'box', params: { size: '=gap' } } } };
  const v = engine.validate(g as any);
  check(!v.errors.length && v.warnings.length === 1 && v.warnings[0].node === '(params)' && /^params "gap" has no "desc"/.test(v.warnings[0].message) && /unit/.test(v.warnings[0].hint ?? ''),
    `a declared param without desc warns, naming it (${v.warnings.map((w) => w.message).join('; ')})`);
  const c = await engine.cook(g as any);
  check(c.ok && c.warnings.some((w) => /"gap" has no "desc"/.test(w.message)) && engine.dryRun(g as any).warnings.some((w) => /"gap" has no "desc"/.test(w.message)), 'the cook and the dry run carry the warning');
  check(!engine.validate({ ...g, params: { ...g.params, gap: { ...g.params.gap, desc: 'gap between cliffs, metres' } } } as any).warnings.length, 'with a desc: no warning');
  check(engine.validate({ ...g, params: { n: { desc: 'count', group: 3 } } } as any).errors.some((e) => /params "n": "group" must be a heading/.test(e.message))
    && engine.validate({ ...g, params: { n: { desc: 'count', group: ' ' } } } as any).errors.some((e) => /"group" must be a heading/.test(e.message)), 'group must be a non-empty string');
}

// ------------------------------------------------------------------ CLI
section('CLI --frames');
{
  const out = path.join(tmp, 'cli');
  const run = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), path.join(root, 'test', 'scenes', 'solver_growth.json'), ...args], { cwd: root, encoding: 'utf8' });
  const p = run('--frames', '1-3', '--export', path.join(out, 'tower.obj'), '--render', path.join(out, 'r_{frame:04}.png'), '--views', 'persp');
  check(p.status === 0, `cli exit status ${p.status}${p.status ? ': ' + p.stderr.slice(0, 300) : ''}`);
  const want = ['tower.0001.obj', 'tower.0002.obj', 'tower.0003.obj', 'r_0001.png', 'r_0002.png', 'r_0003.png'];
  const have = fs.existsSync(out) ? fs.readdirSync(out) : [];
  check(want.every((f) => have.includes(f)), `numbered files written: ${have.sort().join(', ')}`);
  const lines = (f: string) => fs.readFileSync(path.join(out, f), 'utf8').split('\n').filter((l) => l.startsWith('f ')).length;
  check(lines('tower.0001.obj') < lines('tower.0003.obj'), `frames differ (${lines('tower.0001.obj')} vs ${lines('tower.0003.obj')} faces)`);
  check(/frame 3: out/.test(p.stdout) && /3\/3 ok/.test(p.stdout), 'per-frame log lines');
  const q = run('--frames', '2-4:2', '--export', path.join(out, 'step_{frame}.json'));
  check(q.status === 0 && fs.existsSync(path.join(out, 'step_2.json')) && fs.existsSync(path.join(out, 'step_4.json')) && !fs.existsSync(path.join(out, 'step_3.json')), '{frame} pattern with a step');
  const occupied = path.join(out, 'blocked_2.obj');
  fs.writeFileSync(occupied, 'saved by hand');
  const blocked = run('--frames', '1-2', '--export', path.join(out, 'clear.json'), '--export', path.join(out, 'blocked_{frame}.obj'));
  check(blocked.status === 1 && blocked.stderr.includes(`${occupied} was not written by TopoTopo`) && blocked.stderr.includes('--overwrite')
    && fs.readFileSync(occupied, 'utf8') === 'saved by hand' && !fs.existsSync(path.join(out, 'blocked_1.obj'))
    && !fs.existsSync(occupied + '.source.json') && !fs.existsSync(path.join(out, 'clear.0001.json')), 'an occupied second export in a later frame refuses all exports before the first frame is written');
  const single = run('--frame', '5');
  check(single.status === 0 && /at frame 5/.test(single.stdout), '--frame N');
  const badRange = run('--frames', '5-1');
  check(badRange.status !== 0 && /before start/.test(badRange.stderr), 'invalid range is rejected');
}

section('CLI arguments');
{
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const v = cli('--version');
  check(v.status === 0 && v.stdout.trim() === `topotopo ${pkg.version}`, `--version prints the package version (${v.stdout.trim()})`);
  check(cli('-v').stdout.trim() === `topotopo ${pkg.version}`, '-v is the short form');
  const unknown = cli('--no-such-flag');
  check(unknown.status === 1 && /unknown option "--no-such-flag"/.test(unknown.stderr) && !/at .*cli\.ts/.test(unknown.stderr), 'an unknown leading option fails without a stack trace');
  const missing = cli(path.join(tmp, 'nope.json'));
  check(missing.status === 1 && /no such graph file/.test(missing.stderr) && !/ENOENT/.test(missing.stderr), 'a missing graph file is reported plainly');
  const bad = path.join(tmp, 'bad.json'); fs.writeFileSync(bad, '{ nodes: ');
  const badJson = cli(bad);
  check(badJson.status === 1 && /not valid JSON/.test(badJson.stderr), 'invalid JSON is reported plainly');
  const cat = cli('--catalog');
  check(cat.status === 0 && /\[package\]/.test(cat.stdout) && /^\s+topotopo\/architecture\/house — House built from a footprint polygon/m.test(cat.stdout), `--catalog lists the outputs of TopoTopo's own packages (status ${cat.status}, ${cat.stdout.length} chars)`);
  const hn = cli('--help-node', 'topotopo/architecture/house');
  check(hn.status === 0 && /footprint/.test(hn.stdout) && /floors/.test(hn.stdout) && /\nin this folder: run node src\/cli\.ts init <folder> first: only a package can use packages \(this graph needs topotopo\/architecture\)/.test(hn.stdout),
    '--help-node documents one, and says what naming it does in a folder that is in no package');
  check(/unknown node "nope_node"/.test(cli('--help-node', 'nope_node').stdout), '--help-node names an unknown type');
  const topicNames = ['overview', 'examples', ...Object.keys(TOPICS)].join(', ');
  check(cat.stdout.includes(`--help-node <type or alias> for a node's params; --help-topic <name> for a topic: ${topicNames}; --help-example <name> for an example's card and graph`) && !/Use help \{nodes/.test(cat.stdout),
    '--catalog ends with the command line\'s help flags and the topic names');
  const topic = cli('--help-topic', 'export');
  check(topic.status === 0 && topic.stdout.trim() === TOPICS.export.trim(), '--help-topic prints an MCP help topic');
  check(/^TopoTopo: .*\n\nWORKFLOW/.test(cli('--help-topic', 'overview').stdout), '--help-topic overview prints the operating guide');
  for (const bench of ['0', '1']) {
    const guide = spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), '--help-topic', 'library'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, TOPOTOPO_BENCH: bench },
    });
    if (bench === '1') {
      check(guide.status === 1 && /unknown topic "library"/.test(guide.stderr) && !guide.stdout,
        '--help-topic hides the official Library guide in scored Bench sessions');
    } else {
      check(guide.status === 0 && /OFFICIAL LIBRARY/.test(guide.stdout) && /editable scene/.test(guide.stdout),
        '--help-topic documents the official Library outside scored Bench sessions');
    }
  }
  const badTopic = cli('--help-topic', 'exprt');
  check(badTopic.status === 1 && badTopic.stderr.includes(`unknown topic "exprt" (did you mean export?); topics: ${topicNames}`) && !badTopic.stdout,
    '--help-topic: an unknown name fails and lists the topics');
}

section('CLI --output, --var and export sources (replay from the manifest)');
{
  // tuning a terrain from the command line: vars for one run, a named output, and a record that makes it again
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const dir = path.join(tmp, 'replay');
  fs.mkdirSync(dir, { recursive: true });
  for (const [fmt, contents] of [['glb', 'glTF\x02\x00\x00\x00'], ['obj', 'v 0 0 0\n']]) {
    const model = path.join(dir, `part.${fmt}`);
    fs.writeFileSync(model, contents);
    const run = cli(model);
    check(run.status === 1 && run.stderr.includes(`${model} is a ${fmt} model, not a graph`)
      && run.stderr.includes('a file node') && !run.stderr.includes('is not valid JSON'),
      `a .${fmt} passed as the graph points to the file node (${run.stderr.trim()})`);
  }

  const previewGraph = path.join(dir, 'preview.json');
  const preview: GraphSpec = {
    nodes: { box: { type: 'box', params: { size: ['=n', 1, 1] } }, ball: { type: 'sphere' } },
    output: 'box', outputs: { wheel: { node: 'ball' } }, vars: { n: 1 },
    meta: { render: { views: ['top'], size: 200 } },
  };
  fs.writeFileSync(previewGraph, JSON.stringify(preview));
  const aPng = path.join(dir, 'a.png'), bPng = path.join(dir, 'b.png');
  const width = (png: string) => fs.existsSync(png) ? fs.readFileSync(png).readUInt32BE(16) : 0;
  const rendered = (r: ReturnType<typeof cli>) => r.stdout.split('\n').find((l) => l.startsWith('rendered '))?.trim() ?? r.stderr.trim();
  const fromMeta = cli(previewGraph, '--render', aPng);
  const fromFlags = cli(previewGraph, '--views', 'persp', '--render', bPng);
  check(fromMeta.status === 0 && width(aPng) === 200 && rendered(fromMeta).includes("(options from the graph's meta.render)")
    && fromFlags.status === 0 && width(bPng) === 800 && !rendered(fromFlags).includes('meta.render'),
    `flagless renders use meta.render and render flags replace it (${rendered(fromMeta)} | ${rendered(fromFlags)})`);
  const boxPng = fs.existsSync(aPng) ? sha(aPng) : '';
  preview.meta!.render.node = 'ball';
  fs.writeFileSync(previewGraph, JSON.stringify(preview));
  const metaNode = cli(previewGraph, '--render', aPng);
  check(metaNode.status === 0 && boxPng && fs.existsSync(aPng) && sha(aPng) === boxPng
    && rendered(metaNode).includes('meta.render.node "ball" is not followed: --node ball renders it'),
    `meta.render.node leaves the cooked target in the render and says how to render the other node (${rendered(metaNode)})`);

  const earlyRender = cli(previewGraph, '--views', 'top', '--size', '128', '--render', aPng, '--inspect', 'summary', '--output', 'wheel');
  const outputWarning = `warning: --render ${aPng} comes before --output wheel; with one --output every option applies to that output, so it renders "wheel" (the default output is not rendered or exported in this run)`;
  check(earlyRender.status === 0 && /output "wheel" \(ball\)/.test(earlyRender.stdout)
    && earlyRender.stderr.trim() === outputWarning,
    `a render before one --output warns once that it applies to the named output (${earlyRender.stderr.trim() || 'no warning'})`);
  const lateVar = cli(previewGraph, '--views', 'top', '--size', '128', '--render', aPng, '--render', bPng, '--var', 'n=30');
  check(lateVar.status === 0 && / with n=30 in /.test(lateVar.stdout) && (lateVar.stdout.match(/^rendered /gm) ?? []).length === 2
    && lateVar.stderr.trim() === 'warning: --var n=30 applies to the whole cook: every render and export of this run uses it, wherever it stands (for other values, run again)',
    `a var after the first --render warns once that it applies to the whole cook (${lateVar.stderr.trim() || 'no warning'})`);

  const g = path.join(dir, 'land.json');
  fs.writeFileSync(g, JSON.stringify({
    nodes: {
      hf: { type: 'heightfield', params: { size: [20, 20], resolution: 0.5 } },
      hills: { type: 'heightfield_noise', in: ['hf'], params: { amplitude: '=relief', element_size: 8, seed: '=seed' } },
      ground: { type: 'heightfield_to_mesh', in: ['hills'] },
      pts: { type: 'scatter', in: ['ground'], params: { count: '=count', seed: 2 } },
      out: { type: 'merge', in: ['ground', 'pts'] },
    },
    output: 'out',
    outputs: { mesh: { node: 'ground', label: 'Ground mesh', export: 'glb' }, field: { node: 'hills' } },
    vars: { relief: 2, seed: 1, count: 10 },
  }, null, 2));
  const obj = path.join(dir, 'a.obj'), binary = path.join(dir, 'b.glb');
  const both = cli(g, '--export', obj, '--export', binary);
  const missing = [obj, `${obj}.source.json`, binary, `${binary}.source.json`].filter((p) => !fs.existsSync(p)).map((p) => path.basename(p));
  const listed = both.stdout.split('\n').some((line) => line.startsWith(`exported ${obj}`) && line.includes(` | exported ${binary}`));
  check(both.status === 0 && !missing.length && listed,
    `repeated --export writes and lists both targets in order with their sources (exit ${both.status}, missing ${missing.join(', ') || 'none'})`);
  const formattedObj = path.join(dir, 'formatted.obj'), formattedGlb = path.join(dir, 'formatted.glb');
  const formatted = cli(g, '--scale', '2', '--export', formattedObj, '--format', 'obj', '--scale', '3', '--export', formattedGlb);
  const exportInfo = (p: string) => JSON.parse(fs.readFileSync(`${p}.source.json`, 'utf8')).source.export;
  check(formatted.status === 0 && fs.existsSync(`${formattedObj}.source.json`) && fs.existsSync(`${formattedGlb}.source.json`)
    && fs.readFileSync(formattedObj, 'utf8').includes('\nv ') && fs.readFileSync(formattedGlb).subarray(0, 4).toString() === 'glTF'
    && exportInfo(formattedObj).format === 'obj' && exportInfo(formattedObj).options.scale === 3
    && exportInfo(formattedGlb).format === 'glb' && exportInfo(formattedGlb).options.scale === 2,
    'a local --format and --scale apply to one export, and the earlier --scale applies to the rest');
  const fresh = path.join(dir, 'fresh.obj'), occupied = path.join(dir, 'occupied.glb');
  fs.writeFileSync(occupied, 'saved by hand');
  const blocked = cli(g, '--export', fresh, '--export', occupied);
  check(blocked.status === 1 && blocked.stderr.includes('occupied.glb was not written by TopoTopo') && blocked.stderr.includes('--overwrite')
    && fs.readFileSync(occupied, 'utf8') === 'saved by hand' && ![fresh, `${fresh}.source.json`, `${occupied}.source.json`].some((p) => fs.existsSync(p)),
    `an occupied second export is refused before either export is written (${blocked.stderr.trim().split('\n')[0] ?? ''})`);
  const replaced = cli(g, '--export', fresh, '--export', occupied, '--overwrite');
  check(replaced.status === 0 && fs.existsSync(`${fresh}.source.json`) && fs.existsSync(`${occupied}.source.json`)
    && fs.readFileSync(occupied).subarray(0, 4).toString() === 'glTF', '--overwrite lets the unit write both exports and their sources');
  const first = cli(g, '--output', 'mesh', '--var', 'relief=5', '--var', 'seed=3', '--export', path.join(dir, 'a', 'land.glb'));
  check(first.status === 0 && /cooked .*land\.json → output "mesh" \(ground\) with relief=5, seed=3/.test(first.stdout) && /; source: .*land\.glb\.source\.json/.test(first.stdout),
    `--output and --var: the named output cooked with the overrides (${first.status ? first.stderr.slice(0, 200) : first.stdout.split('\n')[0]})`);
  const manifestFile = path.join(dir, 'a', 'land.glb.source.json');
  const man = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : null;
  const s = man?.source;
  check(man?.format === 'topotopo-export-source' && JSON.stringify(man.files) === '["land.glb"]' && s.graph === 'land' && s.output === 'mesh' && s.node === 'ground'
    && s.frame === 1 && s.fps === 24 && JSON.stringify(s.vars) === '{"count":10,"relief":5,"seed":3}' && JSON.stringify(s.seeds) === '{"hills":"=seed","pts":2}'
    && JSON.stringify(s.export) === '{"format":"glb","options":{"compress":"none","custom_attribs":false,"instancing":"packed","maps":"embed","materials":true,"quantize":false,"scale":1,"split_by_name":true,"tangents":"auto","up_axis":"y","vertex_colors":false}}'
    && /^[0-9a-f]{64}$/.test(s.graph_sha256) && s.topotopo === pkg.version,
    `the export writes land.glb.source.json: graph, output, node, frame, fps, every var after overrides, seeds, format and every option with its default, graph hash, version (${JSON.stringify(s?.export)})`);
  const glb = fs.readFileSync(path.join(dir, 'a', 'land.glb'));
  const asset = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')).asset;
  check(JSON.stringify(asset.extras?.source) === JSON.stringify(s), 'the GLB carries the same block in asset.extras.source');
  // replay: the manifest's output, frame, fps, vars, format and every option on the command line give the same bytes
  const replay = replayArgs(s, path.join(dir, 'b', 'land.glb'), exportOptionFlags);
  const again = cli(g, ...replay);
  check(again.status === 0 && sha(path.join(dir, 'b', 'land.glb')) === sha(path.join(dir, 'a', 'land.glb'))
    && fs.readFileSync(path.join(dir, 'b', 'land.glb.source.json'), 'utf8') === fs.readFileSync(manifestFile, 'utf8'),
    `replaying the manifest (${replay.join(' ')}) writes the same GLB and a byte-identical manifest`);
  const dest = path.join(dir, 'a', 'land.glb'), samePath = replayArgs(s, dest, exportOptionFlags);
  const lastManifest = fs.readFileSync(manifestFile);
  check(cli(g, ...samePath).status === 0 && fs.readFileSync(dest).equals(glb), '--export can write its unchanged file again');
  fs.writeFileSync(dest, 'edited by hand');
  const refused = cli(g, ...samePath);
  check(refused.status === 1 && refused.stderr.includes('a/land.glb was changed after TopoTopo wrote it') && refused.stderr.includes('pass --overwrite')
    && fs.readFileSync(dest, 'utf8') === 'edited by hand' && fs.readFileSync(manifestFile).equals(lastManifest), '--export refuses an edited file without touching it or the manifest');
  check(cli(g, ...samePath, '--overwrite').status === 0 && fs.readFileSync(dest).equals(glb), '--overwrite replaces the edited file');
  const plain = cli(g, '--output', 'mesh', '--export', path.join(dir, 'c', 'land.glb'));
  const plainSource = JSON.parse(fs.readFileSync(path.join(dir, 'c', 'land.glb.source.json'), 'utf8')).source;
  check(plain.status === 0 && sha(path.join(dir, 'c', 'land.glb')) !== sha(path.join(dir, 'a', 'land.glb')) && plainSource.graph_sha256 !== s.graph_sha256 && plainSource.vars.relief === 2,
    'without the overrides the export and its graph hash differ (the file\'s own vars)');
  // the same output through its export target writes the same bytes
  const all = cli(g, '--var', 'relief=5', '--var', 'seed=3', '--export-all');
  check(all.status === 0 && sha(path.join(dir, 'exports', 'mesh.glb')) === sha(path.join(dir, 'a', 'land.glb'))
    && JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, 'exports', 'mesh.glb.source.json'), 'utf8')).source) === JSON.stringify(s),
    '--export-all with the same vars writes the same GLB and source through the output\'s export target');
  // a heightmap keeps the source in its sidecar
  // an export target with options of its own (custom attributes on, Z up, centimetres): its record replays on the CLI
  const tg = path.join(dir, 'target.json');
  fs.writeFileSync(tg, JSON.stringify({
    nodes: { b: { type: 'box', params: { divisions: [2, 2, 2] } }, h: { type: 'attrib_randomize', in: ['b'], params: { name: 'heat' } } },
    output: 'h', export: { format: 'glb', path: 'crate.glb', custom_attribs: true, up_axis: 'z', scale: 100 },
  }));
  const tAll = cli(tg, '--export-all');
  const tSrc = JSON.parse(fs.readFileSync(path.join(dir, 'exports', 'crate.glb.source.json'), 'utf8')).source;
  const tReplay = cli(tg, ...replayArgs(tSrc, path.join(dir, 'r', 'crate.glb'), exportOptionFlags));
  check(tAll.status === 0 && tSrc.export.options.custom_attribs === true && tSrc.export.options.materials === true && tReplay.status === 0
    && sha(path.join(dir, 'r', 'crate.glb')) === sha(path.join(dir, 'exports', 'crate.glb'))
    && JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, 'r', 'crate.glb.source.json'), 'utf8')).source) === JSON.stringify(tSrc),
    `an export target's record (custom attributes on, Z up, cm) replays on the CLI to the same bytes and record (${replayArgs(tSrc, 'crate.glb', exportOptionFlags).join(' ')})`);
  const on = cli(tg, '--custom-attribs', '--export', path.join(dir, 'r', 'on.glb')), off = cli(tg, '--no-custom-attribs', '--export', path.join(dir, 'r', 'off.glb'));
  const dflt = cli(tg, '--export', path.join(dir, 'r', 'default.glb'));
  check(on.status === 0 && off.status === 0 && dflt.status === 0 && sha(path.join(dir, 'r', 'on.glb')) !== sha(path.join(dir, 'r', 'off.glb')) && sha(path.join(dir, 'r', 'default.glb')) === sha(path.join(dir, 'r', 'off.glb'))
    && /"custom_attribs": false/.test(fs.readFileSync(path.join(dir, 'r', 'off.glb.source.json'), 'utf8')) && /_HEAT/.test(fs.readFileSync(path.join(dir, 'r', 'on.glb')).toString('latin1')),
    '--custom-attribs / --no-custom-attribs on the CLI export: off by default for glTF, and the record says which');
  const badFlag = cli(tg, '--up-axis', 'x', '--export', path.join(dir, 'r', 'bad.glb'));
  check(badFlag.status === 1 && /--up_axis must be one of y, z|--up-axis must be one of y, z/.test(badFlag.stderr), `an export flag with a value it does not take is refused (${badFlag.stderr.trim()})`);
  const field = cli(g, '--output', 'field', '--var', 'relief=5', '--export', path.join(dir, 'h', 'field.png'));
  const side = JSON.parse(fs.readFileSync(path.join(dir, 'h', 'field.json'), 'utf8'));
  check(field.status === 0 && side.source.output === 'field' && side.source.node === 'hills' && side.source.export.format === 'png16' && side.height_max > 0
    && fs.readdirSync(path.join(dir, 'h')).sort().join() === 'field.json,field.png', 'png16: the sidecar records the source, no separate manifest');
  // --output renders and inspects the named output
  const look = cli(g, '--output', 'field', '--views', 'top', '--size', '128', '--render', path.join(dir, 'field_top.png'));
  check(look.status === 0 && /heightfield "heightfield": 41×41 samples/.test(look.stdout) && fs.existsSync(path.join(dir, 'field_top.png')), '--output renders and inspects the named output');
  // mistakes are named
  const nodeAsOut = cli(g, '--output', 'ground'), outAsNode = cli(g, '--node', 'mesh');
  check(nodeAsOut.status === 1 && /has no output "ground", but a node of that name: --node ground/.test(nodeAsOut.stderr)
    && outAsNode.status === 1 && /has no node "mesh", but an output of that name: --output mesh/.test(outAsNode.stderr), `--output naming a node suggests --node, and the reverse (${nodeAsOut.stderr.trim()})`);
  const badOut = cli(g, '--output', 'mesj');
  check(badOut.status === 1 && /no output "mesj" \(did you mean mesh\?\); its outputs: mesh, field/.test(badOut.stderr), `--output: an unknown name lists the outputs (${badOut.stderr.trim()})`);
  const noOuts = path.join(dir, 'plain.json');
  fs.writeFileSync(noOuts, JSON.stringify({ nodes: { b: { type: 'box' } } }));
  check(/publishes no "outputs"/.test(cli(noOuts, '--output', 'x').stderr), '--output on a graph without outputs says so');
  const badVar = cli(g, '--var', 'relif=3');
  check(badVar.status === 1 && /unknown var "relif" \(did you mean relief\?\); the graph's vars: relief, seed, count/.test(badVar.stderr), `--var: an unknown var names the known ones (${badVar.stderr.trim()})`);
  check(/not valid JSON/.test(cli(g, '--var', 'relief=[1,').stderr) && /name=value/.test(cli(g, '--var', 'relief').stderr) && /name=value/.test(cli(g, '--var').stderr),
    '--var: malformed values fail with a plain message');
  check(/either --node or --output/.test(cli(g, '--node', 'ground', '--output', 'mesh').stderr), '--node and --output together are refused');

  // several outputs in one run: each --output takes the options after it; options before the first apply to all; the
  // graph loads once and the nodes the outputs share cook once
  const m = (f: string) => path.join(dir, 'm', f);
  const many = cli(g, '--var', 'relief=5', '--var', 'seed=3', '--output', 'mesh', '--export', m('land.glb'), '--export', m('land.obj'),
    '--output', 'field', '--export', m('field.png'), '--export', m('field-geo.json'), '--views', 'top', '--size', '128', '--render', m('field_top.png'));
  check(many.status === 0 && sha(m('land.glb')) === sha(path.join(dir, 'a', 'land.glb')) && JSON.parse(fs.readFileSync(m('field.json'), 'utf8')).source.output === 'field'
    && fs.existsSync(m('field_top.png')) && /2 of 2 outputs in one run/.test(many.stdout),
    `several --output: each output exported as its own run would (the same land.glb bytes), the field exported and rendered (${many.status ? many.stderr.trim() : many.stdout.split('\n').filter((l) => /outputs in one run/.test(l)).join('')})`);
  check(many.status === 0 && ['land.obj', 'field-geo.json'].every((f) => fs.existsSync(m(f)) && fs.existsSync(m(`${f}.source.json`)))
    && JSON.parse(fs.readFileSync(m('land.obj.source.json'), 'utf8')).source.output === 'mesh'
    && JSON.parse(fs.readFileSync(m('field-geo.json.source.json'), 'utf8')).source.output === 'field', 'each --output writes its own second export and source');
  check(/output "field" \(hills\) with relief=5, seed=3 in \d+ ms \(2 nodes reused from the outputs before\)/.test(many.stdout), `several --output: the second output reuses the nodes the first cooked (${many.stdout.split('\n').find((l) => /output "field"/.test(l))})`);
  const scaled = cli(g, '--scale', '100', '--output', 'mesh', '--export', m('x100.glb'), '--output', 'mesh', '--scale', '1', '--export', m('x1.glb'));
  const recScale = (f: string) => JSON.parse(fs.readFileSync(m(f + '.source.json'), 'utf8')).source.export.options.scale;
  check(scaled.status === 0 && recScale('x100.glb') === 100 && recScale('x1.glb') === 1 && sha(m('x1.glb')) === sha(path.join(dir, 'c', 'land.glb')),
    'several --output: an option before the first --output applies to every output, an output\'s own option wins');
  check(/--export before the first --output would write every output to one file/.test(cli(g, '--export', m('one.glb'), '--output', 'mesh', '--output', 'field').stderr)
    && /--var applies to the whole run: put it before the first --output/.test(cli(g, '--output', 'mesh', '--var', 'relief=3', '--output', 'field').stderr)
    && /use --frame N, not --frames/.test(cli(g, '--frames', '1-2', '--output', 'mesh', '--output', 'field').stderr),
    'several --output: options that cannot be split per output are refused with what to do');
  const mixed = path.join(dir, 'mixed.json');
  fs.writeFileSync(mixed, JSON.stringify({ nodes: { b: { type: 'box' }, w: { type: 'wrangle', in: ['b'], params: { code: '@P = ;' } } }, output: 'b', outputs: { good: { node: 'b' }, bad: { node: 'w' } } }));
  const part = cli(mixed, '--output', 'bad', '--export', m('bad.glb'), '--output', 'good', '--export', m('good.glb'));
  check(part.status === 1 && fs.existsSync(m('good.glb')) && !fs.existsSync(m('bad.glb')) && /1 of 2 outputs in one run, [\d.]+ s; did not cook: bad/.test(part.stdout),
    `several --output: an output that does not cook is named, the others are still written, and the run fails (${part.stdout.split('\n').filter((l) => /outputs in one run/.test(l)).join('')})`);
}

section('CLI export maps: embed, external (a shared folder, each map once), none');
{
  // a package whose outputs share one textured material: export targets with maps "external" share exports/maps/
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const validator = createRequire(import.meta.url)('gltf-validator');
  const dir = path.join(tmp, 'maps-pkg');
  fs.mkdirSync(path.join(dir, 'graphs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'maps-pkg.topo'), JSON.stringify({ title: 'maps', graph: 'kit' }));
  const g = path.join(dir, 'graphs', 'kit.json');
  const textured = (shape: string) => ({ [`${shape}_uv`]: { type: 'uv_project', in: [shape], params: { method: 'box' } }, [`${shape}_m`]: { type: 'material', in: [`${shape}_uv`, 'brick'], params: { from: 'brick' } } });
  fs.writeFileSync(g, JSON.stringify({
    nodes: {
      col: { type: 'tex_pattern', params: { resolution: 32, name: 'brick_color' } },
      nrm: { type: 'tex_normal_from_height', in: ['col'], params: { name: 'brick_normal' } },
      maps: { type: 'merge', in: ['col', 'nrm'] },
      brick: { type: 'texture_to_material', in: { images: 'maps' }, params: { material: 'brick', base_color: 'brick_color', normal: 'brick_normal', roughness_value: 0.7 } },
      box: { type: 'box' }, ball: { type: 'sphere' }, plain: { type: 'box' },
      ...textured('box'), ...textured('ball'), ...textured('plain'),
    },
    output: 'box_m',
    outputs: {
      crate: { node: 'box_m', export: { format: 'glb', maps: 'external' } },
      ball: { node: 'ball_m', export: { format: 'glb', path: 'round/ball.glb', maps: 'external' } },
      bare: { node: 'plain_m', export: { format: 'gltf', maps: 'none' } },
    },
  }));
  const ex = (...f: string[]) => path.join(dir, 'exports', ...f);
  const glbJSON = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + new DataView(b.buffer, b.byteOffset).getUint32(12, true))));
  const validate = async (file: string) => {
    const bytes = new Uint8Array(fs.readFileSync(file));
    const rep = await validator.validateBytes(bytes, { maxIssues: 50, writeTimestamp: false, externalResourceFunction: (uri: string) => {
      const at = path.resolve(path.dirname(file), decodeURIComponent(uri));
      return fs.existsSync(at) ? Promise.resolve(new Uint8Array(fs.readFileSync(at))) : Promise.reject(new Error(`no ${uri}`));
    } });
    return { errors: rep.issues.numErrors as number, codes: [...new Set(rep.issues.messages.filter((m: any) => m.severity === 0).map((m: any) => m.code))].join(',') };
  };
  const all = cli(g, '--export-all');
  const shared = fs.existsSync(ex('maps')) ? fs.readdirSync(ex('maps')).sort() : [];
  const crate = glbJSON(new Uint8Array(fs.readFileSync(ex('crate.glb')))), ball = glbJSON(new Uint8Array(fs.readFileSync(ex('round', 'ball.glb'))));
  check(all.status === 0 && shared.length === 2 && shared.every((f) => /^brick_(color|normal)-[0-9a-f]{12}\.png$/.test(f))
    && JSON.stringify(crate.images.map((i: any) => i.uri).sort()) === JSON.stringify(shared.map((f) => `maps/${f}`))
    && JSON.stringify(ball.images.map((i: any) => i.uri).sort()) === JSON.stringify(shared.map((f) => `../maps/${f}`))
    && crate.images.every((i: any) => i.bufferView === undefined),
    `--export-all with maps "external": both outputs reference the 2 maps of exports/maps/ by relative URI and none is inside a GLB (${all.status ? all.stderr.trim() : shared.join(', ')})`);
  const v1 = await validate(ex('crate.glb')), v2 = await validate(ex('round', 'ball.glb'));
  check(v1.errors === 0 && v2.errors === 0, `the glTF validator reads the external maps: 0 errors (${v1.errors} ${v1.codes}; ${v2.errors} ${v2.codes})`);
  const bare = JSON.parse(fs.readFileSync(ex('bare.gltf'), 'utf8'));
  const vb = await validate(ex('bare.gltf'));
  check(!bare.images && !bare.textures && bare.materials.some((m: any) => m.name === 'brick' && !m.normalTexture && !m.pbrMetallicRoughness.baseColorTexture && m.pbrMetallicRoughness.roughnessFactor === 0.7) && vb.errors === 0,
    `maps "none": material names and factors, no images or texture slots, validator clean (${vb.errors} ${vb.codes})`);
  const rec = (f: string) => JSON.parse(fs.readFileSync(f + '.source.json', 'utf8'));
  check(rec(ex('crate.glb')).source.export.options.maps === 'external' && rec(ex('bare.gltf')).source.export.options.maps === 'none'
    && JSON.stringify([rec(ex('crate.glb')).files[0], ...rec(ex('crate.glb')).files.slice(1).sort()]) === JSON.stringify(['crate.glb', ...crate.images.map((i: any) => i.uri).sort()])
    && JSON.stringify([rec(ex('round', 'ball.glb')).files[0], ...rec(ex('round', 'ball.glb')).files.slice(1).sort()]) === JSON.stringify(['ball.glb', ...ball.images.map((i: any) => i.uri).sort()]),
    `the source records say which maps mode, and list the shared maps by their path from the record (${JSON.stringify(rec(ex('round', 'ball.glb')).files)})`);
  const stamp = shared.map((f) => fs.statSync(ex('maps', f)).mtimeMs).join();
  const again = cli(g, '--export-all');
  check(again.status === 0 && fs.readdirSync(ex('maps')).length === 2 && shared.map((f) => fs.statSync(ex('maps', f)).mtimeMs).join() === stamp,
    'a second --export-all leaves the unchanged maps as they are');
  // the CLI flag on a plain --export: maps/ beside the file; embed stays the default and is the biggest
  const out = (f: string) => path.join(dir, 'out', f);
  const e1 = cli(g, '--output', 'crate', '--export', out('embed.glb')), e2 = cli(g, '--output', 'crate', '--maps', 'external', '--export', out('ext.glb')), e3 = cli(g, '--output', 'crate', '--maps', 'none', '--export', out('none.glb'));
  const size = (f: string) => fs.statSync(out(f)).size;
  check(e1.status === 0 && e2.status === 0 && e3.status === 0 && glbJSON(new Uint8Array(fs.readFileSync(out('embed.glb')))).images.length === 2 && fs.readdirSync(out('maps')).length === 2
    && size('ext.glb') < size('embed.glb') && size('none.glb') < size('ext.glb') && /\+ 2 maps in maps\//.test(e2.stdout),
    `--maps embed (default, ${size('embed.glb')} B) | external (${size('ext.glb')} B + maps/ beside it) | none (${size('none.glb')} B)`);
  const bad = cli(g, '--output', 'crate', '--maps', 'linked', '--export', out('bad.glb'));
  check(bad.status === 1 && /--maps must be one of embed, external, none/.test(bad.stderr), `--maps with another value is refused (${bad.stderr.trim()})`);
}

section('CLI --export-all: a line per output, the unchanged ones kept, --force');
{
  const root = path.join(import.meta.dirname, '..');
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  // a package with two outputs: a box of its own nodes, a triangle read from inputs/
  const dir = path.join(tmp, 'skip-pkg'), g = path.join(dir, 'graphs', 'parts.json'), ex = (f: string) => path.join(dir, 'exports', f);
  fs.mkdirSync(path.join(dir, 'graphs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'inputs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skip-pkg.topo'), JSON.stringify({ title: 'parts', graph: 'parts' }));
  fs.writeFileSync(path.join(dir, 'inputs', 'tri.obj'), 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  const graph = (height: number, ui?: unknown): any => ({
    nodes: {
      b: { type: 'box', params: { size: [1, '=h', 1] }, ...(ui ? { ui } : {}) }, lift: { type: 'transform', in: ['b'], params: { translate: [0, 1, 0] } },
      tri: { type: 'file', params: { path: 'inputs/tri.obj' } }, big: { type: 'transform', in: ['tri'], params: { scale: height } },
    },
    output: 'lift', vars: { h: 2 },
    outputs: { crate: { node: 'lift', export: 'glb' }, sign: { node: 'big', export: { format: 'obj' } }, look: { node: 'b' } },
  });
  fs.writeFileSync(g, JSON.stringify(graph(2)));
  const mtimes = () => ['crate.glb', 'sign.obj'].map((f) => fs.statSync(ex(f)).mtimeMs).join();
  const lines = (r: ReturnType<typeof cli>) => r.stdout.split('\n').filter((l) => /^\[\d+\/\d+\]|^--export-all:/.test(l));
  const first = cli(g, '--export-all');
  check(first.status === 0 && /^\[1\/3\] "crate" written: \S*crate\.glb — mesh, glb, [\d.]+ KB, \d+\.\d s/.test(lines(first)[0] ?? '') && /^\[2\/3\] "sign" written: \S*sign\.obj — mesh, obj/.test(lines(first)[1] ?? '')
    && /^\[3\/3\] "look" written: \S*look\.glb \(default format: glb\)/.test(lines(first)[2] ?? '')
    && lines(first)[3] === '--export-all: 3 written, 0 unchanged, 0 failed' && !/^cooked /m.test(first.stdout),
    `a line per output (name, file, kind, format, size, time; an output with no target in the editor's first format), then the count; the default output is not cooked first (${lines(first).join(' | ')})`);
  const stamp = mtimes();
  const second = cli(g, '--export-all');
  check(second.status === 0 && /^\[1\/3\] "crate" unchanged: \S*crate\.glb kept$/.test(lines(second)[0] ?? '') && /^\[2\/3\] "sign" unchanged/.test(lines(second)[1] ?? '')
    && /--export-all: 0 written, 3 unchanged, 0 failed/.test(second.stdout) && mtimes() === stamp,
    `run again, both are kept as they are (${lines(second).join(' | ')})`);
  // moving a node in an editor changes nothing it cooks; another value of a node only crate reads re-exports crate alone
  fs.writeFileSync(g, JSON.stringify(graph(2, { x: 40, y: 80 })));
  const moved = cli(g, '--export-all');
  fs.writeFileSync(g, JSON.stringify({ ...graph(2), nodes: { ...graph(2).nodes, lift: { type: 'transform', in: ['b'], params: { translate: [0, 2, 0] } } } }));
  const edited = cli(g, '--export-all');
  check(/--export-all: 0 written/.test(moved.stdout) && /^\[1\/3\] "crate" written/.test(lines(edited)[0] ?? '') && /^\[2\/3\] "sign" unchanged/.test(lines(edited)[1] ?? '') && /--export-all: 1 written, 2 unchanged/.test(edited.stdout),
    `a node moved: nothing exported; a node only crate reads changed: crate alone (${lines(edited).join(' | ')})`);
  // a file of inputs/, a var, a missing export file, another option: exported again
  fs.writeFileSync(path.join(dir, 'inputs', 'tri.obj'), 'v 0 0 0\nv 2 0 0\nv 0 2 0\nf 1 2 3\n');
  const input = cli(g, '--export-all');
  const withVar = cli(g, '--var', 'h=3', '--export-all');
  fs.rmSync(ex('sign.obj'));
  const missing = cli(g, '--var', 'h=3', '--export-all');
  const frame = cli(g, '--var', 'h=3', '--frame', '2', '--export-all');
  check(/--export-all: 3 written/.test(input.stdout) && /--export-all: 3 written/.test(withVar.stdout) && /^\[1\/3\] "crate" unchanged/.test(lines(missing)[0] ?? '') && /^\[2\/3\] "sign" written/.test(lines(missing)[1] ?? '')
    && /--export-all: 3 written/.test(frame.stdout),
    `an inputs/ file, a var, a deleted export file, another frame: exported again (${[input, withVar, missing, frame].map((r) => lines(r).slice(-1)[0]).join(' | ')})`);
  const forced = cli(g, '--var', 'h=3', '--frame', '2', '--export-all', '--force');
  check(/--export-all: 3 written, 0 unchanged/.test(forced.stdout) && !/" unchanged/.test(forced.stdout), '--force exports the unchanged outputs too');
  const rec = JSON.parse(fs.readFileSync(ex('crate.glb.source.json'), 'utf8')).source;
  check(/^[0-9a-f]{64}$/.test(rec.nodes_sha256) && /^[0-9a-f]{64}$/.test(rec.files_sha256) && /^[0-9a-f]{64}$/.test(rec.engine_sha256),
    `the record holds the hashes it is compared by: nodes_sha256, files_sha256, engine_sha256 (${rec.nodes_sha256.slice(0, 12)}, ${rec.files_sha256.slice(0, 12)}, ${String(rec.engine_sha256).slice(0, 12)})`);
  // the engine's code, not its version: a copy of this checkout (the same code elsewhere) keeps the exports, an edit
  // to one of its files under the same version exports again
  const copy = path.join(tmp, 'engine-copy');
  fs.cpSync(path.join(root, 'src'), path.join(copy, 'src'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(copy, 'package.json'));
  for (const d of ['node_modules', 'library', 'kernels', 'assets']) if (fs.existsSync(path.join(root, d))) fs.symlinkSync(path.join(root, d), path.join(copy, d), 'junction');
  const copyCli = (...args: string[]) => spawnSync(process.execPath, [path.join(copy, 'src', 'cli.ts'), ...args], { cwd: copy, encoding: 'utf8', maxBuffer: 64 << 20 });
  const sameCode = copyCli(g, '--var', 'h=3', '--frame', '2', '--export-all');
  fs.appendFileSync(path.join(copy, 'src', 'nodes', 'generate.ts'), '\n// an engine edit that keeps the version\n');
  const editedCode = copyCli(g, '--var', 'h=3', '--frame', '2', '--export-all');
  const after = copyCli(g, '--var', 'h=3', '--frame', '2', '--export-all');
  check(/--export-all: 0 written, 3 unchanged/.test(sameCode.stdout) && /--export-all: 3 written, 0 unchanged/.test(editedCode.stdout) && !/" unchanged/.test(editedCode.stdout) && /--export-all: 0 written/.test(after.stdout)
    && JSON.parse(fs.readFileSync(ex('crate.glb.source.json'), 'utf8')).source.engine_sha256 !== rec.engine_sha256,
    `the same engine code elsewhere keeps the exports; an engine file edited under the same version exports every output again (${[sameCode, editedCode, after].map((r) => lines(r).slice(-1)[0] ?? r.stderr.slice(0, 200)).join(' | ')})`);
  // the links first (unlinking leaves the checkout's folders alone), then the copy
  for (const d of ['node_modules', 'library', 'kernels', 'assets']) if (fs.lstatSync(path.join(copy, d), { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(path.join(copy, d));
  fs.rmSync(copy, { recursive: true, force: true });
  // a graph in no package: its files are not known, so every run exports
  const loose = path.join(tmp, 'skip-loose'), lg = path.join(loose, 'one.json');
  fs.mkdirSync(loose, { recursive: true });
  fs.writeFileSync(lg, JSON.stringify({ nodes: { b: { type: 'box' } }, output: 'b', export: 'glb' }));
  cli(lg, '--export-all');
  const looseAgain = cli(lg, '--export-all');
  check(/--export-all: 1 written/.test(looseAgain.stdout) && !JSON.parse(fs.readFileSync(path.join(loose, 'exports', 'one.glb.source.json'), 'utf8')).source.files_sha256,
    `a graph in no package exports every time (${lines(looseAgain).slice(-1)[0]})`);
  const stray = cli(g, '--export-all', path.join(tmp, 'stray-out'));
  check(stray.status === 1, `--export-all with a folder exits 1 (status ${stray.status})`);
  check(/^--export-all takes no folder \(".*stray-out" is not used\): it writes every published output into .*skip-pkg[\\/]exports; to write an output elsewhere, use --output <name> --export <path>/m.test(stray.stderr),
    `--export-all with a folder explains where to export (stderr ${JSON.stringify(stray.stderr)})`);
  check(!/^--export-all:/m.test(stray.stdout), `--export-all with a folder prints no export summary (${lines(stray).slice(-1)[0] ?? 'no summary'})`);
  check(!fs.existsSync(path.join(tmp, 'stray-out')), '--export-all with a folder leaves it absent');
}

section('CLI heightfield render resolution');
{
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const big = path.join(tmp, 'big_field.json');
  fs.writeFileSync(big, JSON.stringify({ nodes: { hf: { type: 'heightfield', params: { size: [64, 64], samples: [513, 513] } }, n: { type: 'heightfield_noise', in: ['hf'], params: { amplitude: 4, element_size: 16 } } } }));
  const sizeOf = (f: string) => { const d = fs.readFileSync(f); return [d.readUInt32BE(16), d.readUInt32BE(20)]; };
  const preview = cli(big, '--views', 'top', '--size', '160', '--render', path.join(tmp, 'hf_preview.png'));
  check(preview.status === 0 && /heightfield "heightfield" shown at 257×257 of 513×513 samples \(1 in 2 per side\); heightfield_res "full" \(CLI --heightfield-res full\)/.test(preview.stdout),
    `a 513 × 513 heightfield renders at 257 × 257 and the notes say so (${preview.stdout.split('\n').find((l) => l.startsWith('rendered')) ?? preview.stderr.slice(0, 200)})`);
  const full = cli(big, '--views', 'top', '--size', '160', '--heightfield-res', 'full', '--render', path.join(tmp, 'hf_full.png'));
  check(full.status === 0 && !/shown at/.test(full.stdout) && sizeOf(path.join(tmp, 'hf_preview.png')).join() === '160,160' && sizeOf(path.join(tmp, 'hf_full.png')).join() === '160,160',
    '--heightfield-res full draws every sample: no note; --size is the whole PNG either way');
  const bad = cli(big, '--heightfield-res', 'lots', '--render', path.join(tmp, 'hf_bad.png'));
  check(bad.status === 1 && /heightfield_res expects quads per side/.test(bad.stderr), '--heightfield-res rejects a value that is not a number or "full"');
}

section('CLI several renders per cook, triangle budget');
{
  // dogfood 2026-10-15: three layers cost three cooks; dense instancing previewed as a 10% subset
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const g = path.join(tmp, 'many.json');
  fs.writeFileSync(g, JSON.stringify({ nodes: {
    s: { type: 'sphere', params: { type: 'ico', level: 2 } },
    pts: { type: 'point_grid', params: { counts: [60, 1, 60], size: [60, 0, 60] } },
    h: { type: 'wrangle', in: ['pts'], params: { code: '@height = @P.x;' } },
    c: { type: 'copy_to_points', in: ['s', 'h'], params: { pack: true } },
  }, output: 'c' }));
  const a = path.join(tmp, 'r_a.png'), b = path.join(tmp, 'r_b.png');
  const two = cli(g, '--views', 'top', '--size', '200', '--render', a, '--color-by', 'height', '--render', b, '--size', '160');
  const sizeOf = (f: string) => { const d = fs.readFileSync(f); return [d.readUInt32BE(16), d.readUInt32BE(20)]; };
  check(two.status === 0 && (two.stdout.match(/^cooked /gm) ?? []).length === 1 && fs.existsSync(a) && fs.existsSync(b),
    `two --render flags: one cook, two files (${(two.stdout.match(/^cooked /gm) ?? []).length} cook line)`);
  check(/rendered .*r_a\.png.*color by height/.test(two.stdout) && !/rendered .*r_b\.png.*color by/.test(two.stdout) && sizeOf(a)[0] === 200 && sizeOf(b)[0] === 160,
    `per-render options: colour only on the first, size 200 / 160 (${sizeOf(a)[0]} / ${sizeOf(b)[0]}); shared --views top on both`);
  check(/warning: --size after the last --render apply to .*r_b\.png only; options before the first --render apply to every render/.test(two.stderr), `options after the last of several --render: a warning (${two.stderr.trim().slice(0, 120)})`);
  const one = cli(g, '--views', 'top', '--render', a, '--size', '120');
  check(one.status === 0 && !/warning/.test(one.stderr), 'one --render: options after it are its own, no warning');
  const capped = cli(g, '--views', 'top', '--size', '120', '--render', a);
  const lifted = cli(g, '--views', 'top', '--size', '120', '--render', a, '--max-triangles', '2000000');
  check(/rendering .* of 3\.6k instances/.test(capped.stdout) && lifted.status === 0 && !/rendering .* of/.test(lifted.stdout),
    '--max-triangles: 1.15M instance triangles draw as a subset by default and in full with a 2M budget');
}

section('relative paths read from the package folder');
{
  // a graph in a package's graphs/ reads "inputs/…" from the package, cooked from anywhere; export targets go to its exports/
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(proj, 'graphs'), { recursive: true });
  fs.mkdirSync(path.join(proj, 'inputs'), { recursive: true });
  const init = cli('init', proj);
  fs.writeFileSync(path.join(proj, 'inputs', 'tri.obj'), 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  const g = path.join(proj, 'graphs', 'piece.json');
  fs.writeFileSync(g, JSON.stringify({ nodes: { f: { type: 'file', params: { path: 'inputs/tri.obj' } } }, output: 'f', export: 'obj' }));
  const r = cli(g, '--export-all');
  const obj = path.join(proj, 'exports', 'piece.obj');
  check(init.status === 0 && r.status === 0 && fs.existsSync(obj) && fs.readFileSync(obj, 'utf8').match(/^v /gm)?.length === 3 && !fs.existsSync(path.join(proj, 'graphs', 'exports')),
    `a graph in graphs/ reads inputs/ of its package, and --export-all writes the package's exports/ (${r.status ? r.stderr.trim().slice(0, 160) : 'ok'})`);
  check(packageBaseDir(path.join(proj, 'graphs')) === proj && packageBaseDir(path.join(tmp, 'cli')) === path.resolve(tmp, 'cli'), 'packageBaseDir: the nearest folder with a .topo file, else the folder itself');
  const e = new Engine(createNodeHost({ baseDir: path.join(proj, 'graphs') }));
  check(e.host.resolvePath('inputs/tri.obj') === path.join(proj, 'inputs', 'tri.obj'), 'the node host resolves relative paths against the package folder');
}

section('progress and stop: CookOptions.onNode, signal, ctx.checkpoint');
{
  // test-only nodes: one holds the thread (a node cannot be interrupted), one waits in steps that check for a stop
  let busyCooks = 0;
  defineNode({
    type: 'test_progress_busy', category: 'flow', summary: 'test only: holds the thread for ms, then passes its input on', inputs: [{ name: 'in', desc: 'geometry', optional: true }],
    params: { ms: { type: 'int', default: 50, desc: 'ms' }, tag: { type: 'string', default: '', desc: 'signature tag' } },
    cook: (ctx) => { busyCooks++; const t = performance.now(); while (performance.now() - t < ctx.p.ms); return ctx.hasInput(0) ? ctx.input(0) : new Geometry(); },
  });
  defineNode({
    type: 'test_progress_steps', category: 'flow', summary: 'test only: waits for ms in 10 ms steps, checking for a stop', inputs: [{ name: 'in', desc: 'geometry', optional: true }],
    params: { ms: { type: 'int', default: 50, desc: 'ms' }, tag: { type: 'string', default: '', desc: 'signature tag' } },
    cook: async (ctx) => {
      for (let t = 0; t < ctx.p.ms; t += 10) { await ctx.checkpoint(); await new Promise((r) => setTimeout(r, 10)); }
      return ctx.hasInput(0) ? ctx.input(0) : new Geometry();
    },
  });
  const e = await newEngine();
  const chain = (tag: string, ms = 60): GraphSpec => ({
    nodes: {
      a: { type: 'test_progress_busy', params: { ms, tag } },
      b: { type: 'test_progress_busy', in: ['a'], params: { ms, tag } },
      c: { type: 'test_progress_busy', in: ['b'], params: { ms, tag } },
    }, output: 'c',
  });
  const seen: string[] = [];
  const onNode = (ev: any) => { seen.push(`${ev.phase}:${ev.node}${ev.depth ? `@${ev.depth}:${ev.within.join('/')}` : ''}`); };
  const r1 = await e.cook(chain('p'), { onNode });
  check(r1.ok && seen.join() === 'start:a,end:a,start:b,end:b,start:c,end:c', `onNode: each cooked node starts and ends, in cook order (${seen.join()})`);
  seen.length = 0;
  const r2 = await e.cook(chain('p'), { onNode });
  check(r2.ok && !seen.length, 'cache hits are not reported');

  // a stop while a node holds the thread: that node runs to its end, the next one does not cook
  const signal = { aborted: false };
  seen.length = 0;
  const r3 = await e.cook(chain('q'), { onNode: (ev) => { onNode(ev); if (ev.phase === 'end' && ev.node === 'a') signal.aborted = true; }, signal });
  check(!r3.ok && r3.stopped === 'b' && r3.errors.length === 1 && r3.errors[0].node === 'b' && r3.errors[0].message === STOPPED && seen.join() === 'start:a,end:a,start:b,end:b',
    `a stop at a node boundary: a finished, b is where it stopped, c is upstream-failed (${r3.stopped}; ${seen.join()})`);
  const before = busyCooks;
  const r4 = await e.cook(chain('q'));
  check(r4.ok && busyCooks - before === 2 && !r4.stopped, `nothing of the stopped cook is cached but what finished: the next cook cooks b and c only (${busyCooks - before} cooks)`);

  // a node that checks between its steps stops mid-way
  const steps: GraphSpec = { nodes: { s: { type: 'test_progress_steps', params: { ms: 3000, tag: 'x' } } }, output: 's' };
  const ac = new AbortController();
  const t0 = performance.now();
  setTimeout(() => ac.abort(), 150);
  const r5 = await e.cook(steps, { signal: ac.signal });
  const took = performance.now() - t0;
  check(!r5.ok && r5.stopped === 's' && r5.errors[0]?.message === STOPPED && took < 1500, `ctx.checkpoint stops a long node between its steps (${took.toFixed(0)} ms of 3000)`);
  const r6 = await e.cook(structuredClone(steps), { signal: { aborted: false } });
  check(r6.ok, 'and a cook without a stop runs it through');

  // nested cooks report their nodes inside the node that runs them, and stop with the cook
  const loop = (tag: string): GraphSpec => ({
    nodes: {
      seed: { type: 'box', params: { size: tag.length } },
      loop: { type: 'foreach', in: ['seed'], params: { mode: 'count', count: 3, body: { nodes: { i: { type: 'input', params: { index: 0 } }, w: { type: 'test_progress_busy', in: ['i'], params: { ms: 20, tag: `="${tag}" + iteration` } } }, output: 'w' } } },
    }, output: 'loop',
  });
  seen.length = 0;
  const r7 = await e.cook(loop('a'), { onNode });
  check(r7.ok && seen.filter((s) => s.startsWith('start:w@1:loop')).length === 3 && seen[0] === 'start:seed' && seen.includes('start:loop'),
    `nested cooks report depth 1 within "loop" (${seen.filter((s) => s.includes('@')).length / 2} body cooks)`);
  const ac2 = new AbortController();
  const r8 = await e.cook(loop('bb'), { signal: ac2.signal, onNode: (ev) => { if (ev.depth === 1) ac2.abort(); } });
  check(!r8.ok && r8.stopped === 'loop', `a stop inside a loop body stops the loop: the report names the loop node (${r8.stopped}: ${r8.errors[0]?.message})`);

  // an aborted signal from the start: cached results are still served, the first node to cook stops
  const r9 = await e.cook(chain('p'), { signal: { aborted: true } });
  const r10 = await e.cook(chain('fresh'), { signal: { aborted: true } });
  check(r9.ok && !r10.ok && r10.stopped === 'a', 'with a stop already asked for, cached results still come out and nothing new cooks');
}

section('CLI view');
{
  // `topotopo view <graph.json>`: serves the viewer and re-cooks when the file changes
  const { spawn } = await import('node:child_process');
  const gfile = path.join(tmp, 'view_graph.json');
  fs.writeFileSync(gfile, JSON.stringify({ nodes: { b: { type: 'box' } } }));
  const proc = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), 'view', gfile, '--port', '0'], { cwd: root });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const until = async (pred: () => boolean, ms: number) => { const t0 = Date.now(); while (!pred() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 100)); return pred(); };
  try {
    const up = await until(() => /view: http:\/\/127\.0\.0\.1:\d+\//.test(out), 30000);
    check(up, `view prints its URL (${out.trim().split('\n').pop()})`);
    if (up) {
      const url = /view: (http:\/\/127\.0\.0\.1:\d+)\//.exec(out)![1];
      const graphs = async () => (await (await fetch(url + '/api/graphs')).json()) as { name: string; version: number }[];
      const g1 = await graphs();
      check(g1.length === 1 && g1[0].name === 'view_graph' && g1[0].version >= 1, `view serves the graph file (${JSON.stringify(g1.map((g) => [g.name, g.version]))})`);
      const info1 = await (await fetch(`${url}/api/info?graph=view_graph`)).json() as any;
      check(/8 points/.test(JSON.stringify(info1)), 'view cooks it (a box: 8 points)');
      fs.writeFileSync(gfile, JSON.stringify({ nodes: { s: { type: 'sphere', params: { type: 'ico', level: 1 } } } }));
      const bumped = await until(() => /cooked view_graph.*\n.*cooked view_graph/s.test(out), 15000);
      const info2 = await (await fetch(`${url}/api/info?graph=view_graph`)).json() as any;
      check(bumped && /42 points/.test(JSON.stringify(info2)), 'view re-cooks when the file is saved (an ico sphere: 42 points)');
      // dropped files would go to inputs/ beside the graph file (test/viewer.ts drops one); the folder waits for a drop
      const listed = await (await fetch(`${url}/api/inputs`)).json() as any;
      check(Array.isArray(listed) && !listed.length && !fs.existsSync(path.join(tmp, 'inputs')), 'a view run without drops makes no inputs/ folder beside the graph');
    }
  } finally { proc.kill(); }
}

section('time limits from the environment in every host, and where the time went');
{
  const { limitsFromEnv } = await import('../src/host/node.ts');
  const { timingLines } = await import('../src/graph/timing.ts');
  check(JSON.stringify(limitsFromEnv({ TOPOTOPO_SCRIPT_TIMEOUT_MS: '120000', TOPOTOPO_SIM_TIMEOUT_MS: '5000' })) === '{"scriptMs":120000,"simMs":5000}'
    && JSON.stringify(limitsFromEnv({})) === '{}' && JSON.stringify(limitsFromEnv({ TOPOTOPO_SCRIPT_TIMEOUT_MS: ' ' })) === '{}', 'limits: read from the environment, unset ones absent');
  let bad = '';
  try { limitsFromEnv({ TOPOTOPO_SCRIPT_TIMEOUT_MS: '2min' }); } catch (e: any) { bad = e.message; }
  check(/TOPOTOPO_SCRIPT_TIMEOUT_MS must be a positive number of milliseconds .*got "2min"/.test(bad), `limits: a value that is not a positive number fails (${bad})`);
  const { cacheBytesFromEnv, createNodeHost } = await import('../src/host/node.ts');
  const { Engine } = await import('../src/graph/engine.ts');
  let badCache = '';
  try { cacheBytesFromEnv({ TOPOTOPO_CACHE_MB: 'lots' }, 8e9); } catch (e: any) { badCache = e.message; }
  check(cacheBytesFromEnv({}, 8e9) === 2e9 && cacheBytesFromEnv({ TOPOTOPO_CACHE_MB: '4000' }, 8e9) === 4e9 && /TOPOTOPO_CACHE_MB must be a positive number/.test(badCache),
    `cache budget: a quarter of the machine's memory, or TOPOTOPO_CACHE_MB; a bad value fails (${badCache})`);
  const cacheHost = createNodeHost({ workers: 0 });
  check(new Engine(cacheHost).cache.maxBytes === cacheHost.cacheBytes && cacheHost.cacheBytes === cacheBytesFromEnv(), 'cache budget: an engine on the Node host keeps what the host allows');
  const limited = new Engine({ ...createNodeHost({ baseDir: tmp }), limits: { scriptMs: 1234, simMs: 5678 } });
  check(limited.scriptTimeoutMs === 1234 && limited.simTimeoutMs === 5678 && new Engine(createNodeHost({ baseDir: tmp })).scriptTimeoutMs === 30000, 'an engine starts with its host\'s limits (default 30 s without)');

  // a script whose lib.run calls take time: the report keeps their time by node type, the timing text names them
  const busy = (ms: number) => `const parts = [];\nfor (let i = 0; i < 3; i++) parts.push(await lib.run('box', { size: i + 1 }));\nparts.push(await lib.run('sphere', { type: 'ico', level: 3 }));\nconst t0 = Date.now(); while (Date.now() - t0 < ${ms}) {}\nreturn lib.merge(parts);`;
  const e = new Engine(createNodeHost({ baseDir: tmp }));
  await e.init();
  const r = await e.cook({ nodes: { s: { type: 'script', params: { code: busy(80) } }, n: { type: 'noise', in: ['s'] } }, output: 'n' });
  const st = res(r, 's').stages;
  check(r.ok && st?.['lib.run box']?.calls === 3 && st?.['lib.run sphere']?.calls === 1 && st['lib.run box'].ms >= 0, `a script's lib.run time is kept by node type (${JSON.stringify(st)})`);
  const lines = timingLines(r, e.scriptTimeoutMs, { minMs: 0, nodes: Infinity });
  check(/^timing \(\d+ ms in all\): s \d+ ms, n \d+ ms/.test(lines[0] ?? '') && /^  s: lib\.run (box 3×|sphere) /.test(lines[1] ?? '') && !/script time limit/.test(lines[0]), `timing lines: nodes slowest first, the script's stages under it (${lines.join(' | ')})`);
  check(/the script time limit is 100 ms \(TOPOTOPO_SCRIPT_TIMEOUT_MS\)/.test(timingLines(r, 100)[0] ?? ''), 'timing lines say the script limit when the slowest node took half of it or more');
  const slowTexture: CookReport = {
    ...r, target: 'tex_noise', ms: 20_001,
    results: new Map([['tex_noise', { node: 'tex_noise', geo: null, sig: '', ms: 20_000, cached: false, warnings: [], timeDependent: false }]]),
  };
  const textureLine = timingLines(slowTexture, 30_000)[0];
  check(textureLine?.includes('tex_noise 20.0 s') && !textureLine.includes('the script time limit'),
    `a slow node without code gets no script time limit note (${textureLine})`);
  const again = await e.cook({ nodes: { s: { type: 'script', params: { code: busy(80) } }, n: { type: 'noise', in: ['s'] } }, output: 'n' });
  check(!timingLines(again, e.scriptTimeoutMs, { minMs: 0 }).length, 'a cook from the cache has no timing lines');

  // the CLI: the limit from the environment, its hint, and --timing
  const gfile = path.join(tmp, 'busy_script.json');
  fs.writeFileSync(gfile, JSON.stringify({ nodes: { s: { type: 'script', params: { code: busy(600) } } } }));
  const cli = (env: Record<string, string>, ...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), gfile, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
  const short = cli({ TOPOTOPO_SCRIPT_TIMEOUT_MS: '250' });
  check(short.status === 1 && /error \[s\] script exceeded 250 ms \(infinite loop\?\) \(hint: the script time limit is 250 ms: .*TOPOTOPO_SCRIPT_TIMEOUT_MS/.test(short.stderr), `CLI: TOPOTOPO_SCRIPT_TIMEOUT_MS stops the script, and the error says how to raise it (${short.stderr.trim().split('\n')[0]})`);
  const timed = cli({ TOPOTOPO_SCRIPT_TIMEOUT_MS: '20000' }, '--timing');
  check(timed.status === 0 && /^timing \(.* in all, nodes cooked one at a time for exact times\): s /m.test(timed.stdout) && /^  s: lib\.run box 3× .*lib\.run sphere|^  s: lib\.run sphere .*lib\.run box 3×/m.test(timed.stdout), `CLI --timing lists the nodes and the script's lib.run time (${timed.stdout.split('\n').filter((l) => /timing|lib\.run/.test(l)).join(' | ')})`);
  const nonsense = cli({ TOPOTOPO_SCRIPT_TIMEOUT_MS: 'abc' });
  check(nonsense.status === 1 && /TOPOTOPO_SCRIPT_TIMEOUT_MS must be a positive number/.test(nonsense.stderr) && !/at .*\.ts:\d+/.test(nonsense.stderr), 'CLI: a timeout that is not a number fails with a plain message');

  const textures = path.join(tmp, 'texture_timing.json');
  const resolution = [1024, 2048];
  fs.writeFileSync(textures, JSON.stringify({ nodes: {
    n: { type: 'tex_noise', params: { resolution } },
    c: { type: 'tex_cells', params: { resolution } },
    g: { type: 'tex_grunge', params: { resolution } },
    out: { type: 'merge', in: ['n', 'c', 'g'] },
  }, output: 'out' }));
  const textureRun = spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), textures, '--timing', '--no-cache'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, TOPOTOPO_NODE_CACHE_DIR: path.join(tmp, 'texture-node-cache') },
  });
  const timingLine = textureRun.stdout.split('\n').find((l) => l.startsWith('timing '))?.trim();
  const total = /^timing \(([\d.]+) (ms|s) in all(?:, [^)]+)?\):/.exec(timingLine ?? '');
  const nodes = [...(timingLine?.split('): ')[1] ?? '').matchAll(/\b(n|c|g|out) ([\d.]+) (ms|s)\b/g)];
  const ms = (value: string, unit: string) => Number(value) * (unit === 's' ? 1000 : 1);
  const sum = nodes.reduce((t, n) => t + ms(n[2], n[3]), 0);
  check(textureRun.status === 0 && total && new Set(nodes.map((n) => n[1])).size === 4 && sum <= ms(total[1], total[2]) * 1.05,
    `CLI --timing: node times add up to at most the cook time plus 5% (${timingLine ?? textureRun.stderr.trim()}; node sum ${sum} ms)`);

  // the live viewer (topotopo view) honours the same variable
  const { spawn } = await import('node:child_process');
  const proc = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), 'view', gfile, '--port', '0'], { cwd: root, env: { ...process.env, TOPOTOPO_SCRIPT_TIMEOUT_MS: '250' } });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const until = async (pred: () => boolean, ms: number) => { const t0 = Date.now(); while (!pred() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 100)); return pred(); };
  try {
    const up = await until(() => /view: http:\/\/127\.0\.0\.1:\d+\//.test(out), 30000);
    const url = up ? /view: (http:\/\/127\.0\.0\.1:\d+)\//.exec(out)![1] : '';
    const info = up ? await (await fetch(`${url}/api/info?graph=busy_script`)).json() as any : null;
    check(up && /script exceeded 250 ms/.test(String(info?.error)), `the viewer cooks under TOPOTOPO_SCRIPT_TIMEOUT_MS (${String(info?.error).split('\n')[0]})`);
  } finally { proc.kill(); }
}

section('refresh: a regenerated graph keeps what a person tuned on it');
{
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  // a generator's graph: three controls, an enum, a var without a control
  const gen = (o: { height?: number; hmax?: number; style?: string[]; floors?: 'int' | 'float' } = {}): GraphSpec => ({
    nodes: { b: { type: 'box', params: { size: ['=width', '=height', 1] } }, out: { type: 'transform', in: ['b'], params: { t: [0, 0, 0] } } },
    output: 'out',
    vars: { width: 2, height: o.height ?? 3, floors: 4, style: 'flat', seed: 1 },
    params: {
      width: { type: 'float', min: 0.5, max: 10, desc: 'width' },
      height: { type: 'float', min: 1, max: o.hmax ?? 20, desc: 'height' },
      floors: { type: o.floors ?? 'int', min: 1, max: 9 },
      style: { type: 'enum', options: o.style ?? ['flat', 'gable', 'hip'] },
    },
    meta: { render: { views: 'persp' } },
  });
  const first = refreshGraph({ nodes: {} }, gen());
  check(same(first.graph.meta?.generated_vars, { width: 2, height: 3, floors: 4, style: 'flat', seed: 1 }) && !first.kept.length && !first.reset.length, 'refresh: the first write records the generated values');

  // the person tunes it: values, a label and step, a control for seed, node ui, an editor meta key
  const tuned: GraphSpec = structuredClone(first.graph);
  Object.assign(tuned.vars!, { width: 4.5, floors: 7, style: 'hip', seed: 9 });
  tuned.params!.width = { ...tuned.params!.width, label: 'Width (m)', step: 0.25 };
  tuned.params!.seed = { type: 'int', min: 0, max: 99, label: 'Seed' };
  tuned.nodes.b.ui = { x: 120, y: 40 };
  tuned.meta!.layout = { zoom: 2 };

  // the generator runs again: height's value changed, nothing else
  const r = refreshGraph(tuned, gen({ height: 5 }));
  const g = r.graph;
  check(g.vars!.width === 4.5 && g.vars!.floors === 7 && g.vars!.style === 'hip' && g.vars!.seed === 9, `refresh keeps the values the person changed (${JSON.stringify(g.vars)})`);
  check(g.vars!.height === 5, 'refresh: a value nobody touched follows the generator');
  check(g.params!.width.label === 'Width (m)' && g.params!.width.step === 0.25 && g.params!.width.desc === 'width' && g.params!.seed?.label === 'Seed', 'refresh keeps control labels, steps and a control the person added');
  check(same(g.nodes.b.ui, { x: 120, y: 40 }) && same(g.meta?.layout, { zoom: 2 }) && same(g.meta?.render, { views: 'persp' }), 'refresh keeps node ui and the meta keys the generator does not set');
  check(r.kept.length === 4 && r.kept.includes('width=4.5 (generator: 2)') && !r.reset.length && !r.dropped.length, `refresh reports what it kept (${r.kept.join('; ')})`);
  check(same(g.meta?.generated_vars, { width: 2, height: 5, floors: 4, style: 'flat', seed: 1 }), 'refresh records what the generator gave this time');
  check(refreshNotes(r).some((n) => /^refresh kept 4 value\(s\) the person changed: /.test(n)) && refreshNotes(r).some((n) => /^refresh carried over: .*width label.*b ui.*meta\.layout/.test(n)), 'refresh notes say what was kept and carried over');

  // a kept value that no longer fits takes the generator's value; untouched values follow the generator either way
  const r2 = refreshGraph(g, { ...gen({ style: ['flat', 'gable'] }), vars: { ...gen().vars, width: 'wide' } });
  check(r2.graph.vars!.style === 'flat' && r2.reset.some((x) => /^style="hip" → "flat": not one of the options/.test(x)), `refresh resets a value that is no longer an option (${r2.reset.join('; ')})`);
  check(r2.graph.vars!.width === 'wide' && r2.reset.some((x) => /^width=4\.5 → "wide": a number where the generator gives a string/.test(x)), 'refresh resets a value of another kind');
  const r3 = refreshGraph(g, gen({ hmax: 4 }));
  check(r3.graph.vars!.floors === 7 && r3.graph.vars!.height === 3, 'refresh: an untouched value follows the generator back');
  const tall = structuredClone(g); tall.vars!.height = 8;
  const r4 = refreshGraph(tall, gen({ hmax: 6 }));
  check(r4.graph.vars!.height === 8 && !r4.reset.length, `refresh keeps a value past the new range: min/max are the slider's range, not a limit (${r4.reset.join('; ')})`);
  const frac = structuredClone(g); frac.params!.floors.type = 'float'; frac.vars!.floors = 6.5;
  const r5 = refreshGraph(frac, gen());
  check(r5.graph.vars!.floors === 4 && r5.reset.some((x) => /^floors=6\.5 → 4: not a whole number/.test(x)), `refresh resets a fraction for an int var (${r5.reset.join('; ')})`);
  const noSeed = gen(); delete noSeed.vars!.seed;
  const lr = refreshGraph(g, noSeed);
  check(!('seed' in lr.graph.vars!) && !lr.graph.params!.seed && same(lr.dropped, ['seed']), `refresh drops the vars the generator no longer has (${lr.dropped.join(', ')})`);

  // MCP build mode "refresh": the person's values stay, the report says so, and the graph cooks
  const rdir = path.join(tmp, 'refresh_ws');
  fs.mkdirSync(path.join(rdir, 'graphs'), { recursive: true });
  const rws = new Session(rdir, await newEngine());
  rws.load();
  const rtools = makeTools(rws);
  const rcall = async (name: string, a: any) => {
    const res = await rtools.find((t) => t.name === name)!.run(a);
    return { txt: res.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n'), isError: !!res.isError };
  };
  const rb0 = await rcall('build', { name: 'lot', graph: gen(), mode: 'refresh' });
  const saved = structuredClone(rws.getGraph('lot'));
  saved.vars!.width = 6;
  rws.setGraph('lot', saved);
  const rb = await rcall('build', { name: 'lot', graph: gen({ height: 5 }), mode: 'refresh' });
  const after = rws.getGraph('lot');
  check(!rb0.isError && !rb.isError && after.vars!.width === 6 && after.vars!.height === 5 && /note: refresh kept 1 value\(s\) the person changed: width=6 \(generator: 2\)/.test(rb.txt), `MCP build mode "refresh" keeps the person's values and says so (${rb.txt.split('\n').find((l) => /refresh|✗/.test(l))})`);
  const rd = await rcall('build', { name: 'lot', graph: gen({ hmax: 4 }), mode: 'refresh', dry_run: true });
  check(!rd.isError && /✓ valid/.test(rd.txt) && /note: refresh kept 1 value/.test(rd.txt) && rws.getGraph('lot').vars!.height === 5, 'a refresh dry run reports what it would keep and saves nothing');
  const plain = await rcall('build', { name: 'lot', graph: gen() });
  check(!plain.isError && rws.getGraph('lot').vars!.width === 2, 'build without mode "refresh" still replaces the values');

  // CLI: topotopo refresh graph.json generated.json | -
  const gfile = path.join(tmp, 'refresh_lot.json'), genFile = path.join(tmp, 'refresh_gen.json');
  const cli = (args: string[], input?: string) => spawnSync(process.execPath, [path.join(root, 'src', 'cli.ts'), 'refresh', ...args], { cwd: root, encoding: 'utf8', input });
  fs.writeFileSync(genFile, JSON.stringify(gen()));
  const w = cli([gfile, genFile]);
  check(w.status === 0 && /^wrote /.test(w.stdout) && JSON.parse(fs.readFileSync(gfile, 'utf8')).meta.generated_vars.height === 3, `CLI refresh writes a new graph file (${w.stdout.trim() || w.stderr.trim()})`);
  const onDisk = JSON.parse(fs.readFileSync(gfile, 'utf8'));
  onDisk.vars.style = 'gable';
  fs.writeFileSync(gfile, JSON.stringify(onDisk));
  const piped = cli([gfile, '-'], JSON.stringify(gen({ height: 5 })));
  const back = JSON.parse(fs.readFileSync(gfile, 'utf8'));
  check(piped.status === 0 && back.vars.style === 'gable' && back.vars.height === 5 && /refresh kept 1 value\(s\) the person changed: style="gable"/.test(piped.stdout), `CLI refresh from stdin keeps the person's values (${piped.stdout.trim().split('\n').join(' | ') || piped.stderr.trim()})`);
  const cooked = await (await newEngine()).cook(back);
  check(cooked.ok, 'the refreshed graph file cooks');
  const notGraph = cli([gfile, '-'], '{"vars": {}}');
  check(notGraph.status === 1 && /is not a graph/.test(notGraph.stderr) && JSON.parse(fs.readFileSync(gfile, 'utf8')).vars.style === 'gable', 'CLI refresh refuses input that is not a graph and leaves the file');
}

console.log(`\n${passes} passed, ${failures} failed${failures ? ` — temp ${tmp}` : ''}`);
if (!failures) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e: any) { if (e?.code !== 'EPERM' && e?.code !== 'EBUSY') throw e; }
process.exit(failures ? 1 : 0);
