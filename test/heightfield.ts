// Behavioural tests for heightfields: the volume model, the heightfield_* nodes, erosion, heightmap export, the
// PNG decoder, rendering/inspection hooks and fingerprints.
//   node test/heightfield.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import '../src/nodes/index.ts';
import { Engine } from '../src/graph/engine.ts';
import { createNodeHost } from '../src/host/node.ts';
import { Geometry } from '../src/core/geometry.ts';
import { Heightfield, blurGrid, distanceTransform, heightfieldsOf } from '../src/core/heightfield.ts';
import { imagesOf } from '../src/core/image.ts';
import { DEFAULT_EROSION, dropletParams, erodeStep, makeErosionField } from '../src/core/erosion.ts';
import { fractal, makeNoise, makeWarp } from '../src/core/noise.ts';
import { rng } from '../src/core/random.ts';
import { decodePNG, inflateZlib, pngChannel } from '../src/io/png-decode.ts';
import { encodeGreyPNG, heightmapExport, heightmapPaths, quantize16, zlibStored } from '../src/io/heightmap.ts';
import { exportGeometry } from '../src/io/export.ts';
import { importGeometry } from '../src/io/import.ts';
import { encodePNG } from '../src/render/png.ts';
import { renderGeometry } from '../src/render/raster.ts';
import { summarize } from '../src/inspect.ts';
import { topologyReport } from '../src/core/topology.ts';
import { TriBVH } from '../src/core/spatial.ts';
import { Session } from '../src/session.ts';
import { makeTools } from '../src/mcp/tools.ts';
import { fingerprint } from './fingerprint.ts';
import type { NodeSpec } from '../src/graph/types.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-hf-'));
const engine = new Engine(createNodeHost({ baseDir: tmp }));
await engine.init();

let fail = 0, pass = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (ok) pass++; else fail++;
};
const section = (s: string) => console.log(`\n== ${s}`);

async function geo(nodes: Record<string, NodeSpec>, output?: string): Promise<Geometry> {
  const r = await engine.cook({ nodes, output });
  if (!r.ok || !r.geo) throw new Error(`cook failed: ${r.errors.map((e) => `[${e.node}] ${e.message}`).join('; ')}`);
  return r.geo;
}
async function field(nodes: Record<string, NodeSpec>, output?: string): Promise<Heightfield> {
  const g = await geo(nodes, output);
  const hfs = heightfieldsOf(g);
  if (hfs.length !== 1) throw new Error(`expected one heightfield, got ${hfs.length}`);
  return hfs[0];
}
async function cookErr(nodes: Record<string, NodeSpec>, output?: string): Promise<string> {
  const r = await engine.cook({ nodes, output });
  return r.ok ? '' : r.errors.map((e) => e.message).join('; ');
}
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return Infinity;
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};
const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const variance = (a: ArrayLike<number>) => { const m = sum(a) / a.length; let v = 0; for (let i = 0; i < a.length; i++) v += (a[i] - m) ** 2; return v / a.length; };
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => maxDiff(a, b) === 0;
const sameBytes = (a: Float32Array, b: Float32Array | undefined) =>
  b !== undefined && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

const HF: NodeSpec = { type: 'heightfield', params: { size: [4, 4], resolution: 0.1 } };
const NOISE = (seed = 1, extra: any = {}): NodeSpec => ({ type: 'heightfield_noise', in: ['hf'], params: { amplitude: 0.8, element_size: 1.5, seed, ...extra } });
const TAN20 = Math.tan((20 * Math.PI) / 180);
const TILT: Record<string, NodeSpec> = { hf: HF, t: { type: 'heightfield_layer', in: ['hf'], params: { expression: `x * ${TAN20}` } } };

// ---------------------------------------------------------------- model
section('create and the volume model');
{
  const hf = await field({ hf: { type: 'heightfield', params: { size: [4, 2], resolution: 0.5, center: [1, 0.5, -1], height: 0.25 } } });
  check(hf.width === 9 && hf.height === 5 && hf.cellSize === 0.5, `size 4 × 2 at 0.5 m → 9 × 5 samples (got ${hf.width} × ${hf.height})`);
  check(hf.layer('height')!.length === 45 && hf.layer('mask')!.length === 45, 'height and mask layers have width × height entries');
  check(hf.origin[0] === -1 && hf.origin[1] === -2 && hf.center[0] === 1 && hf.center[1] === -1, 'origin and centre from center param');
  check(hf.layer('height')!.every((v) => v === 0.75) && hf.layer('mask')!.every((v) => v === 0), 'height = height + center.y, mask = 0');
  const b = hf.bounds;
  check(b.min[0] === -1 && b.max[0] === 3 && b.min[2] === -2 && b.max[2] === 0 && b.min[1] === 0.75, 'bounds: XZ extent and the height range');
  const s = await field({ hf: { type: 'heightfield', params: { size: [10, 5], samples: [11, 0] } } });
  check(s.width === 11 && s.height === 6 && s.cellSize === 1, `samples [11, 0] over 10 × 5 m → cell 1, 11 × 6 (got ${s.width} × ${s.height}, ${s.cellSize})`);
  const err = await cookErr({ hf: { type: 'heightfield', params: { size: [1000, 1000], resolution: 0.01 } } });
  check(/too large/.test(err), 'oversized grids fail with a hint');
  const g = new Geometry();
  const h = new Heightfield(3, 3, 1, [0, 0]);
  h.layers.set('height', Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]));
  g.volumes = [h];
  check(Math.abs(h.sample(0.5, 0.5) - 2) < 1e-9 && h.sample(-5, -5) === 0 && h.sample(9, 9) === 8, 'bilinear sample, clamped at the border');
  const c = g.clone();
  const hc = heightfieldsOf(c)[0];
  hc.layers.set('mask', new Float32Array(9));
  check(!h.layers.has('mask') && hc.layer('height') === h.layer('height'), 'clone() copies the layer map, shares the arrays');
  const m = Geometry.merge([g, g]);
  check(m.volumes.length === 2 && m.bbox(true).max[1] === 8 && m.bbox(true).max[0] === 2, 'merge keeps heightfields; bbox(true) includes them');
}

// ---------------------------------------------------------------- noise, from mesh, to mesh
section('noise, from_mesh, to_mesh');
{
  const a = await field({ hf: HF, n: NOISE(1) });
  engine.cache.clear();
  const b = await field({ hf: HF, n: NOISE(1) });
  const c = await field({ hf: HF, n: NOISE(2) });
  check(a.layer('height') !== b.layer('height') && same(a.layer('height')!, b.layer('height')!), 'noise is deterministic per seed (fresh cook, identical values)');
  check(maxDiff(a.layer('height')!, c.layer('height')!) > 0.05, 'another seed gives another field');
  const pos = await field({ hf: HF, n: NOISE(1, { range: 'positive' }) });
  check(pos.layer('height')!.every((v) => v >= 0 && v <= 0.8 + 1e-6), 'range positive: values in [0, amplitude]');
  const mul = await field({ hf: HF, base: { type: 'heightfield_layer', in: ['hf'], params: { operation: 'fill', value: 2 } }, n: { type: 'heightfield_noise', in: ['base'], params: { mode: 'multiply', amplitude: 1, range: 'positive', seed: 3 } } }, 'n');
  check(mul.layer('height')!.every((v) => v >= 0 && v <= 2 + 1e-6), 'mode multiply scales the layer');

  // from_mesh of a tilted plane: height = tan(20°) x
  const plane: Record<string, NodeSpec> = {
    g: { type: 'grid', params: { size: [4, 4], divisions: [8, 8] } },
    t: { type: 'transform', in: ['g'], params: { rotate: [0, 0, 20] } },
    hf: { type: 'heightfield_from_mesh', in: ['t'], params: { resolution: 0.1 } },
  };
  const tp = await field(plane, 'hf');
  let err = 0, hits = 0;
  const H = tp.layer('height')!, M = tp.layer('mask')!;
  for (let j = 0; j < tp.height; j++) for (let i = 0; i < tp.width; i++) { const k = j * tp.width + i; if (M[k]) { hits++; err = Math.max(err, Math.abs(H[k] - TAN20 * tp.x(i))); } }
  // the field rounds the mesh extent up to whole cells, so the outermost samples may lie just outside the plane
  check(hits > tp.count * 0.9 && err < 1e-3, `from_mesh of a tilted plane matches its heights (max error ${err.toExponential(1)}, ${hits}/${tp.count} hit)`);
  const sph = await field({ s: { type: 'sphere', params: { radius: 1 } }, hf: { type: 'heightfield_from_mesh', in: ['s'], params: { resolution: 0.1, direction: 'up', miss: 'background', background: 7 } } }, 'hf');
  const mid = sph.layer('height')![Math.floor(sph.height / 2) * sph.width + Math.floor(sph.width / 2)];
  check(Math.abs(mid + 1) < 0.02 && sph.layer('height')![0] === 7, 'direction up takes the lowest surface; misses get the background');

  // to_mesh → from_mesh round trip
  const nodes: Record<string, NodeSpec> = { hf: HF, n: NOISE(4), m: { type: 'heightfield_to_mesh', in: ['n'] }, back: { type: 'heightfield_from_mesh', in: ['m'], params: { resolution: 0.1 } } };
  const orig = await field(nodes, 'n');
  const mesh = await geo(nodes, 'm');
  const back = await field(nodes, 'back');
  check(mesh.numPoints === orig.count && mesh.numPrims === (orig.width - 1) * (orig.height - 1) && mesh.points.has('height') && mesh.points.has('mask') && mesh.points.has('N') && mesh.points.has('uv'), 'to_mesh: a point per sample, a quad per cell, layers/N/uv as point attributes');
  check(mesh.volumes.length === 0, 'to_mesh drops the heightfield by default');
  const N = mesh.points.get('N')!.data as Float64Array;
  let up = true;
  for (let i = 1; i < N.length; i += 3) if (N[i] <= 0) up = false;
  check(up, 'to_mesh normals point up');
  check(back.width === orig.width && back.height === orig.height && maxDiff(back.layer('height')!, orig.layer('height')!) < 1e-5, `from_mesh(to_mesh(hf)) ≈ hf (max diff ${maxDiff(back.layer('height')!, orig.layer('height')!).toExponential(1)})`);
  const dec = await geo({ ...nodes, m2: { type: 'heightfield_to_mesh', in: ['n'], params: { step: 4, color: 'terrain' } } }, 'm2');
  check(dec.numPoints === 11 * 11 && dec.points.has('Cd'), 'to_mesh step 4 decimates (41 → 11 per side) and colours');
}

// ---------------------------------------------------------------- domain warp
section('noise domain warp');
{
  const WARPED = (extra: any = {}, resolution = 0.25): Record<string, NodeSpec> => ({
    hf: { type: 'heightfield', params: { size: [16, 12], resolution } },
    n: { type: 'heightfield_noise', in: ['hf'], params: { fractal: 'ridged', amplitude: 3, element_size: 6, seed: 2, ...extra } },
  });
  const W = { warp_amplitude: 2.5, warp_element_size: 8, warp_seed: 4 };
  const plain = (await field(WARPED(), 'n')).layer('height')!;
  const zero = (await field(WARPED({ warp_amplitude: 0, warp_element_size: 3, warp_octaves: 5, warp_seed: 9 }), 'n')).layer('height')!;
  check(same(zero, plain), 'warp_amplitude 0 leaves the noise bit for bit, whatever the other warp params');
  const a = await field(WARPED(W), 'n');
  engine.cache.clear();
  const b = await field(WARPED(W), 'n');
  const c = await field(WARPED({ ...W, warp_seed: 5 }), 'n');
  const A = a.layer('height')!;
  check(A !== b.layer('height') && same(A, b.layer('height')!) && maxDiff(A, plain) > 0.3 && maxDiff(A, c.layer('height')!) > 0.1,
    `the warp is deterministic, bends the field (max change ${maxDiff(A, plain).toFixed(2)} m) and warp_seed picks another warp`);
  check(same(A, (await field(WARPED({ ...W, warp_element_size: 50, warp_frequency: 0.125 }), 'n')).layer('height')!), 'warp_frequency 1/8 per metre = warp_element_size 8 m');
  // each sample is the noise looked up at its position moved by warp_amplitude × the warp noise (core/noise.ts makeWarp)
  const base = fractal(makeNoise('simplex', 2), { octaves: 6, roughness: 0.5, lacunarity: 2.01, fractal: 'ridged' }), warp = makeWarp(4, 3);
  let err = 0, reach = 0;
  for (let j = 0; j < a.height; j++) for (let i = 0; i < a.width; i++) {
    const x = a.x(i), z = a.z(j), wx = warp.x(x / 8, 0, z / 8), wz = warp.z(x / 8, 0, z / 8);
    reach = Math.max(reach, Math.abs(wx), Math.abs(wz));
    err = Math.max(err, Math.abs(A[j * a.width + i] - base((x + 2.5 * wx) / 6, 0, (z + 2.5 * wz) / 6) * 3));
  }
  check(err < 1e-5 && reach <= 1 && reach > 0.3, `warped(x, z) = noise(x + 2.5 wx, z + 2.5 wz) with the warp noise |w| ≤ 1 (max error ${err.toExponential(1)}, largest offset ${(2.5 * reach).toFixed(2)} m)`);
  // world positions: the 0.25 m grid's samples are the 0.125 m grid's samples at the same X/Z (dyadic cells: same bits)
  const fine = await field(WARPED(W, 0.125), 'n');
  let grids = fine.width === 2 * a.width - 1;
  for (let j = 0; j < a.height && grids; j++) for (let i = 0; i < a.width; i++) if (A[j * a.width + i] !== fine.layer('height')![2 * j * fine.width + 2 * i]) { grids = false; break; }
  check(grids, 'the warp works in metres: a 0.25 m and a 0.125 m field agree bit for bit where their samples coincide');
  const mask = await field({ ...WARPED(), m: { type: 'heightfield_mask_noise', in: ['n'], params: { warp_amplitude: 3, warp_element_size: 10 } } }, 'm');
  const mask0 = await field({ ...WARPED(), m: { type: 'heightfield_mask_noise', in: ['n'] } }, 'm');
  check(mask.layer('mask')!.every((v) => v >= 0 && v <= 1) && maxDiff(mask.layer('mask')!, mask0.layer('mask')!) > 0.05, 'heightfield_mask_noise takes the same warp and stays in 0..1');
}

{
  const nodes: Record<string, NodeSpec> = {
    hf: { type: 'heightfield', params: { size: [8, 6], resolution: 0.25 } },
    ramp: { type: 'heightfield_layer', in: ['hf'], params: { layer: 'ramp', expression: '0.5 + 0.025 * x + 0.1 * z' } },
    img: { type: 'heightfield_to_tex', in: ['ramp'], params: { layer: 'ramp' } },
    mesh: { type: 'heightfield_to_mesh', in: ['ramp'] },
    back: { type: 'tex_to_heightfield', in: ['img'], params: { layer_name: 'ramp' } },
  };
  const ramp = (await field(nodes, 'ramp')).layer('ramp')!;
  const img = imagesOf(await geo(nodes, 'img'))[0];
  const png = path.join(tmp, 'ramp.png');
  fs.writeFileSync(png, encodeGreyPNG(Uint8Array.from(img.layers.get('C')!, (v) => Math.round(255 * v)), img.width, img.height, 8));
  const mesh = await geo({ ...nodes, sampled: { type: 'attribute_from_map', in: ['mesh'], params: { path: png, name: 'sampled' } } }, 'sampled');
  const error = maxDiff(mesh.points.get('sampled')!.data as Float64Array, ramp);
  check(error <= 0.5 * 0.25 * (0.025 + 0.1) + 0.5 / 255,
    `heightfield texture agrees with mesh UVs (max sample error ${error.toFixed(4)})`);
  check(same((await field(nodes, 'back')).layer('ramp')!, ramp), 'tex_to_heightfield keeps heightfield_to_tex sample order');
  const imported = await field({ im: { type: 'heightfield_from_image', params: { path: png, resolution: 0.25, height_min: 0, height_max: 1 } } }, 'im');
  check(maxDiff(imported.layer('height')!, ramp) <= 0.5 / 255 + 1e-7, 'heightfield_from_image keeps heightfield_to_tex sample order through PNG');
}

// ---------------------------------------------------------------- filters
section('remap, blur, terrace, clip, cutout, layer');
{
  const nodes: Record<string, NodeSpec> = { hf: HF, n: NOISE(5) };
  const n = await field(nodes, 'n');
  const H = n.layer('height')!;
  const r = await field({ ...nodes, r: { type: 'heightfield_remap', in: ['n'], params: { input_min: -1, input_max: 1, output_min: 2, output_max: 4, clamp: false } } }, 'r');
  check(maxDiff(r.layer('height')!, Array.from(H, (v) => 3 + v)) < 1e-5, 'remap fits the explicit input range to the output range (-1..1 → 2..4)');
  const ra = await field({ ...nodes, r: { type: 'heightfield_remap', in: ['n'], params: { auto_range: true, output_min: 2, output_max: 4 } } }, 'r');
  const rs = ra.layer('height')!;
  check(Math.abs(Math.min(...rs) - 2) < 1e-5 && Math.abs(Math.max(...rs) - 4) < 1e-5, 'remap auto_range fits the layer\'s own min..max to the output range');
  const b = await field({ ...nodes, b: { type: 'heightfield_blur', in: ['n'], params: { radius: 0.4 } } }, 'b');
  check(variance(b.layer('height')!) < variance(H) * 0.95, `blur reduces variance (${variance(H).toFixed(4)} → ${variance(b.layer('height')!).toFixed(4)})`);
  check(Math.abs(sum(b.layer('height')!) / H.length - sum(H) / H.length) < 0.02, 'blur keeps the mean');
  const bb = await field({ ...nodes, b: { type: 'heightfield_blur', in: ['n'], params: { radius: 0.4, mode: 'box', iterations: 3 } } }, 'b');
  check(variance(bb.layer('height')!) < variance(b.layer('height')!), 'box blur × 3 iterations blurs more');
  const t = await field({ ...nodes, t: { type: 'heightfield_terrace', in: ['n'], params: { step_height: 0.25, rounding: 0 } } }, 't');
  let quant = true;
  for (const v of t.layer('height')!) if (Math.abs(v / 0.25 - Math.round(v / 0.25)) > 1e-4) quant = false;
  check(quant, 'terrace rounding 0 quantises heights to multiples of the step');
  const levels = new Set(Array.from(t.layer('height')!, (v) => Math.round(v * 1000)));
  check(levels.size >= 3 && levels.size <= 12, `terrace makes a few levels (${levels.size})`);
  const tb = await field({ ...nodes, t: { type: 'heightfield_terrace', in: ['n'], params: { step_height: 0.25, base: 0.1, rounding: 0 } } }, 't');
  check(Array.from(tb.layer('height')!).every((v, k) => Math.abs((v - 0.1) / 0.25 - Math.round((v - 0.1) / 0.25)) < 1e-4 && v <= H[k] + 1e-6 && v > H[k] - 0.25 - 1e-6), 'terrace levels sit at base + n × step_height, each sample on the level at or below it');
  const tr = await field({ ...nodes, t: { type: 'heightfield_terrace', in: ['n'], params: { levels: 'range', range_min: -1, range_max: 1, steps: 8, rounding: 0 } } }, 't');
  check(Array.from(tr.layer('height')!).every((v) => Math.abs((v + 1) / 0.25 - Math.round((v + 1) / 0.25)) < 1e-4), 'terrace levels range: steps equal terraces from range_min to range_max (8 over -1..1 = 0.25 m)');
  const st = { lo: Math.min(...H), hi: Math.max(...H) }, sl = (st.hi - st.lo) / 4;
  const tl = await field({ ...nodes, t: { type: 'heightfield_terrace', in: ['n'], params: { levels: 'layer', steps: 4, rounding: 0 } } }, 't');
  check(Array.from(tl.layer('height')!).every((v) => Math.abs((v - st.lo) / sl - Math.round((v - st.lo) / sl)) < 1e-3), 'terrace levels layer: steps terraces between the layer\'s own min and max');
  check(/step_height is 0/.test((await engine.cook({ nodes: { ...nodes, t: { type: 'heightfield_terrace', in: ['n'], params: { step_height: 0 } } }, output: 't' })).warnings.map((w) => w.message).join()), 'terrace with step_height 0 warns and leaves the layer');
  const c = await field({ ...nodes, c: { type: 'heightfield_clip', in: ['n'], params: { min: -0.1, max: 0.2 } } }, 'c');
  check(c.layer('height')!.every((v) => v >= -0.1 - 1e-6 && v <= 0.2 + 1e-6), 'clip clamps to [min, max]');
  const cut = await field({ ...nodes, circ: { type: 'circle', params: { radius: 1, segments: 48 } }, cut: { type: 'heightfield_cutout', in: ['n', 'circ'], params: { value: -5 } } }, 'cut');
  const ch = cut.layer('height')!;
  check(ch[0] === -5 && Math.abs(ch[20 * 41 + 20] - H[20 * 41 + 20]) < 1e-6, 'cutout: outside the shape set to value, inside kept');
  const lay = await field({ ...nodes, m: { type: 'heightfield_mask_noise', in: ['n'], params: { seed: 2 } }, l: { type: 'heightfield_layer', in: ['m'], params: { expression: 'height * mask + 2' } } }, 'l');
  const lh = lay.layer('height')!, lm = lay.layer('mask')!;
  let le = 0;
  for (let k = 0; k < lh.length; k++) le = Math.max(le, Math.abs(lh[k] - (H[k] * lm[k] + 2)));
  check(le < 1e-5, 'layer expression "height * mask + 2"');
  const cp = await field({ ...nodes, cp: { type: 'heightfield_layer', in: ['n'], params: { operation: 'copy', source: 'height', layer: 'h0' } }, rn: { type: 'heightfield_layer', in: ['cp'], params: { operation: 'rename', source: 'h0', layer: 'base' } }, del: { type: 'heightfield_layer', in: ['rn'], params: { operation: 'delete', layer: 'mask' } } }, 'del');
  check(!cp.layers.has('h0') && !cp.layers.has('mask') && same(cp.layer('base')!, H), 'layer copy, rename, delete');
  const two = await field({ ...nodes, other: { type: 'heightfield', params: { size: [4, 4], resolution: 0.2, height: 3 } }, l2: { type: 'heightfield_layer', in: ['n', 'other'], params: { expression: 'height + b_height' } } }, 'l2');
  check(maxDiff(two.layer('height')!, Array.from(H, (v) => v + 3)) < 1e-5, 'layer expression reads input 1 layers as b_<name>');
  check(/expected a number/.test(await cookErr({ ...nodes, l: { type: 'heightfield_layer', in: ['n'], params: { expression: '[1, 2]' } } }, 'l')), 'layer expression returning an array fails clearly');
  check(/no layer "nope"/.test(await cookErr({ ...nodes, b: { type: 'heightfield_blur', in: ['n'], params: { layer: 'nope' } } }, 'b')), 'missing layer: clear error listing the layers');
  check(/no heightfield/.test(await cookErr({ s: { type: 'sphere' }, b: { type: 'heightfield_blur', in: ['s'] } }, 'b')), 'a non-heightfield input fails with a hint');
  // immutability: the noise result is untouched by everything downstream
  check(same(n.layer('height')!, (await field(nodes, 'n')).layer('height')!) && n.layer('height') === H, 'inputs are never written');
}

{
  const cookExpression = (expression: string) => engine.cook({ vars: { mask: 9 }, nodes: {
    hf: HF, out: { type: 'heightfield_layer', in: ['hf'], params: { expression } },
  }, output: 'out' });
  const direct = await cookExpression('mask + 1');
  check(direct.ok && direct.warnings.some((w) => /mask in the expression/.test(w.message))
    && heightfieldsOf(direct.geo!)[0].layer('height')![0] === 1, 'layer expression warns when code reads a shadowed name');
  for (const expression of ['// raise where the mask is high\n1', '/* mask */ 1', "'mask'.length", '"mask".length', '`mask`.length']) {
    const result = await cookExpression(expression);
    check(result.ok && result.warnings.length === 0, `layer expression ignores shadowed names in ${JSON.stringify(expression)} (${result.warnings.length} warnings)`);
  }
  const interpolation = await cookExpression('Number(`${mask}`)');
  check(interpolation.ok && interpolation.warnings.some((w) => /mask in the expression/.test(w.message)), 'layer expression warns when a template substitution reads a shadowed name');

  const nodes: Record<string, NodeSpec> = {
    hf: HF,
    m1: { type: 'heightfield_layer', in: ['hf'], params: { operation: 'fill', layer: 'm1' } },
    m2: { type: 'heightfield_layer', in: ['m1'], params: { operation: 'fill', layer: 'm2' } },
  };
  const remove = (layer: string) => engine.cook({ nodes: { ...nodes, out: { type: 'heightfield_layer', in: ['m2'], params: { operation: 'delete', layer } } }, output: 'out' });
  for (const layer of ['m1 m2', 'm1,m2', 'm*', 'm?']) {
    const result = await remove(layer);
    const layers = result.geo ? heightfieldsOf(result.geo)[0].layers : new Map();
    check(result.ok && !layers.has('m1') && !layers.has('m2') && layers.has('height') && layers.has('mask') === (layer !== 'm*') && result.warnings.length === 0,
      `layer delete accepts ${JSON.stringify(layer)} (remaining layers: ${[...layers.keys()].join(', ')})`);
  }
  const missing = await remove('m1 nope');
  const remaining = missing.geo && heightfieldsOf(missing.geo)[0].layers;
  check(missing.ok && !!remaining && !remaining.has('m1') && remaining.has('m2') && missing.warnings.some(({ message }) =>
    message.includes('"nope"') && message.includes('height, mask, m2')), 'layer delete removes matching names and warns about nope with the available layers');
  const protectedLayer = await remove('hei*');
  check(!protectedLayer.ok && protectedLayer.errors.some(({ message }) => message.includes('the height layer cannot be deleted (fill it instead)')), 'layer delete protects height from wildcard deletion');
}

// ---------------------------------------------------------------- crop, tiles
section('crop and tiles: a tile cooked on its own matches the same area of the whole map');
{
  // a 10 × 6 m map at 0.5 m: 21 × 13 samples, 20 × 12 cells
  const MAP: Record<string, NodeSpec> = {
    hf: { type: 'heightfield', params: { size: [10, 6], resolution: 0.5 } },
    n: { type: 'heightfield_noise', in: ['hf'], params: { amplitude: 2, element_size: 3, seed: 4 } },
    m: { type: 'heightfield_mask_noise', in: ['n'], params: { seed: 2 } },
  };
  const src = await field(MAP, 'm');
  const crop = (params: any, input = 'm') => geo({ ...MAP, c: { type: 'heightfield_crop', in: [input], params } }, 'c');
  const detail = (g: Geometry, name: string) => g.detail.get(name)?.get(0);
  const covered = new Uint8Array(src.count);
  let exact = true, grid = true;
  const ranges: number[][][] = [[], []];
  for (let tj = 0; tj < 2; tj++) for (let ti = 0; ti < 3; ti++) {
    const g = await crop({ tiles: [3, 2], tile: [ti, tj] });
    const t = heightfieldsOf(g)[0], [oi, oj] = detail(g, 'crop_offset') as number[];
    if (t.cellSize !== src.cellSize || t.origin[0] !== src.x(oi) || t.origin[1] !== src.z(oj) || t.layers.size !== src.layers.size) grid = false;
    for (const [name, a] of src.layers) for (let j = 0; j < t.height; j++) for (let i = 0; i < t.width; i++) {
      if (t.layer(name)![j * t.width + i] !== a[(oj + j) * src.width + oi + i]) exact = false;
      covered[(oj + j) * src.width + oi + i] = 1;
    }
    if (tj === 0) ranges[0].push([oi, oi + t.width - 1]);
    if (ti === 0) ranges[1].push([oj, oj + t.height - 1]);
  }
  check(grid && exact, 'crop tiles keep the cell size, the sample positions and every layer\'s values exactly (no resampling)');
  check(covered.every((v) => v === 1) && JSON.stringify(ranges) === '[[[0,6],[6,13],[13,20]],[[0,6],[6,12]]]', `3 × 2 tiles split the 20 × 12 cells evenly, neighbours sharing their border samples (${JSON.stringify(ranges)})`);
  const mt = await crop({ tiles: [3, 2], tile: [0, 1], margin: 1 });
  const mf = heightfieldsOf(mt)[0];
  check(mf.width === 7 + 2 && mf.height === 7 + 2 && JSON.stringify(detail(mt, 'crop_margin')) === '[0,2,2,0]' && JSON.stringify(detail(mt, 'crop_offset')) === '[0,4]',
    `margin 1 m = 2 samples on each side, fewer at the map border (margin ${JSON.stringify(detail(mt, 'crop_margin'))}, ${mf.width} × ${mf.height})`);
  check(JSON.stringify(detail(mt, 'crop_core_min')) === '[-5,0]' && JSON.stringify(detail(mt, 'crop_core_max')) === '[-2,3]' && JSON.stringify(detail(mt, 'crop_tile')) === '[0,1]'
    && JSON.stringify(detail(mt, 'crop_tiles')) === '[3,2]' && JSON.stringify(detail(mt, 'crop_source_samples')) === '[21,13]', 'detail attributes record the core bounds, tile, tile count and source grid');
  const ms = await crop({ tiles: [3, 2], tile: [1, 0], margin: 3, margin_unit: 'samples' });
  check(JSON.stringify(detail(ms, 'crop_margin')) === '[3,3,0,3]' && heightfieldsOf(ms)[0].width === 8 + 6, 'margin in samples');
  const back = await geo({ ...MAP, c: { type: 'heightfield_crop', in: ['m'], params: { tiles: [3, 2], tile: [0, 1], margin: 1 } }, core: { type: 'heightfield_crop', in: ['c'], params: { mode: 'bounds', min: [-5, 0], max: [-2, 3] } } }, 'core');
  const plain = heightfieldsOf(await crop({ tiles: [3, 2], tile: [0, 1] }))[0], bf = heightfieldsOf(back)[0];
  check(bf.width === plain.width && bf.height === plain.height && bf.origin.join() === plain.origin.join() && [...plain.layers].every(([k, a]) => same(bf.layer(k)!, a)) && JSON.stringify(detail(back, 'crop_tile')) === '[0,1]',
    'cropping a margin tile to its core bounds gives the tile without margin (and keeps the tile index)');
  const cov = heightfieldsOf(await crop({ mode: 'bounds', min: [-1.2, -0.1], max: [2.1, 10] }))[0];
  check(cov.origin[0] === -1.5 && cov.origin[1] === -0.5 && cov.sizeX === 4 && cov.z(cov.height - 1) === 3, `bounds: the samples covering them, clamped to the field (X ${cov.origin[0]}..${cov.x(cov.width - 1)}, Z ${cov.origin[1]}..${cov.z(cov.height - 1)})`);
  check(/cover no samples/.test(await cookErr({ ...MAP, c: { type: 'heightfield_crop', in: ['m'], params: { mode: 'bounds', min: [20, 20], max: [30, 30] } } }, 'c')), 'bounds off the field fail clearly');
  check(/more than the 20 × 12 cells/.test(await cookErr({ ...MAP, c: { type: 'heightfield_crop', in: ['m'], params: { tiles: [21, 2] } } }, 'c'))
    && /outside the 3 × 2 tiles/.test(await cookErr({ ...MAP, c: { type: 'heightfield_crop', in: ['m'], params: { tiles: [3, 2], tile: [3, 0] } } }, 'c')), 'too many tiles or a tile index past the grid fail clearly');

  // the whole map against one tile cooked on its own: crop the flat map first, build the tile, compare the same samples.
  // A dyadic cell (0.25 m) puts both grids' samples at bit-identical positions.
  const BASE: Record<string, NodeSpec> = { map: { type: 'heightfield', params: { size: [32, 24], resolution: 0.25 } } };
  const CHAIN = (input: string, extra: Record<string, any> = {}): Record<string, NodeSpec> => ({
    noise: { type: 'heightfield_noise', in: [input], params: { fractal: 'ridged', amplitude: 6, element_size: 9, range: 'positive', seed: 3, warp_amplitude: 3, warp_element_size: 14, warp_seed: 1 } },
    hills: { type: 'heightfield_noise', in: ['noise'], params: { amplitude: 0.8, element_size: 2.5, seed: 8 } },
    terrace: { type: 'heightfield_terrace', in: ['hills'], params: { step_height: 0.75, base: 0.2, rounding: 0.4, ...extra.terrace } },
    remap: { type: 'heightfield_remap', in: ['terrace'], params: { input_min: 0, input_max: 7, output_min: -1, output_max: 9, ramp: [[0, 0], [0.5, 0.3], [1, 1]], ...extra.remap } },
    rock: { type: 'heightfield_layer', in: ['remap'], params: { layer: 'rock', expression: 'smoothstep(2, 5, height) * (0.5 + 0.5 * sin(x * 0.7 + z * 0.3))' } },
    high: { type: 'heightfield_mask_by_feature', in: ['rock'], params: { feature: 'height', min_height: 3, max_height: 6 } },
    mnoise: { type: 'heightfield_mask_noise', in: ['high'], params: { layer: 'grass', element_size: 4, seed: 6 } },
    clip: { type: 'heightfield_clip', in: ['mnoise'], params: { min: 0, max: 7.5 } },
    local: { type: 'heightfield_to_tex', in: ['clip'], params: { input_min: -1, input_max: 9, keep: true } },
  });
  const FILTERS: Record<string, NodeSpec> = {
    blur: { type: 'heightfield_blur', in: ['local'], params: { radius: 0.6 } },
    slope: { type: 'heightfield_mask_by_feature', in: ['blur'], params: { feature: 'slope', min_angle: 25, mode: 'max' } },
    curv: { type: 'heightfield_mask_by_feature', in: ['slope'], params: { layer: 'valley', feature: 'curvature', curvature_radius: 0.5 } },
    out: { type: 'heightfield_mask_blur', in: ['curv'], params: { layer: 'valley', radius: 0.4 } },
  };
  const TILE = { tiles: [4, 3], tile: [2, 1] };
  const whole = await geo({ ...BASE, ...CHAIN('map'), ...FILTERS, cut: { type: 'heightfield_crop', in: ['out'], params: TILE } }, 'cut');
  const ref = heightfieldsOf(whole)[0];
  const compare = (t: Heightfield) => {
    if (t.width !== ref.width || t.height !== ref.height || t.origin.join() !== ref.origin.join() || t.layers.size !== ref.layers.size) return Infinity;
    let d = 0;
    for (const [k, a] of ref.layers) d = Math.max(d, maxDiff(t.layer(k)!, a));
    return d;
  };
  // the world-position nodes (noise, terrace, remap, expressions in x z, height masks, clip, to_tex): exact without margin
  const localRef = heightfieldsOf(await geo({ ...BASE, ...CHAIN('map'), cut: { type: 'heightfield_crop', in: ['local'], params: TILE } }, 'cut'))[0];
  const tileGeo = await geo({ ...BASE, tile: { type: 'heightfield_crop', in: ['map'], params: TILE }, ...CHAIN('tile') }, 'local');
  const localTile = heightfieldsOf(tileGeo)[0];
  let localSame = localTile.width === localRef.width && localTile.height === localRef.height && localTile.origin.join() === localRef.origin.join();
  for (const [k, a] of localRef.layers) localSame &&= same(localTile.layer(k)!, a);
  // to_tex images: the tile's pixels are the map's pixels at the tile's offset
  const localImg = tileGeo.volumes.find((v) => v.kind === 'image') as any, wholeImg = (await geo({ ...BASE, ...CHAIN('map') }, 'local')).volumes.find((v) => v.kind === 'image') as any;
  const [oi, oj] = tileGeo.detail.get('crop_offset')!.get(0) as number[];
  let imgSame = !!localImg && !!wholeImg;
  if (imgSame) for (let j = 0; j < localImg.height; j++) for (let i = 0; i < localImg.width; i++) if (localImg.layers.get('C')[j * localImg.width + i] !== wholeImg.layers.get('C')[(oj + j) * wholeImg.width + oi + i]) imgSame = false;
  check(localSame && imgSame, `noise (domain warp included), terrace (step), remap (input range), x z expressions, height masks, mask noise, clip and to_tex: the tile equals the map's samples bit for bit (${localTile.width} × ${localTile.height} samples, ${localTile.layers.size} layers)`);
  // filters read neighbours: with a margin of their reach the core matches, without one the tile edges differ
  const tiled = (margin: number) => geo({ ...BASE, tile: { type: 'heightfield_crop', in: ['map'], params: { ...TILE, margin } }, ...CHAIN('tile'), ...FILTERS,
    core: { type: 'heightfield_crop', in: ['out'], params: { mode: 'bounds', min: [ref.origin[0], ref.origin[1]], max: [ref.x(ref.width - 1), ref.z(ref.height - 1)] } } }, 'core');
  const withMargin = compare(heightfieldsOf(await tiled(1.5))[0]), noMargin = compare(heightfieldsOf(await tiled(0))[0]);
  check(withMargin < 1e-5 && noMargin > 1e-3, `blur, slope and curvature masks, mask blur: with a 1.5 m margin the tile core matches the map (max difference ${withMargin.toExponential(1)}; without a margin ${noMargin.toFixed(3)})`);
  // the extent-dependent options, when asked for, do depend on the extent: that is what the defaults avoid
  const extent = async (extra: Record<string, any>) => {
    const a = heightfieldsOf(await geo({ ...BASE, ...CHAIN('map', extra), cut: { type: 'heightfield_crop', in: ['remap'], params: TILE } }, 'cut'))[0];
    const b = heightfieldsOf(await geo({ ...BASE, tile: { type: 'heightfield_crop', in: ['map'], params: TILE }, ...CHAIN('tile', extra) }, 'remap'))[0];
    return maxDiff(a.layer('height')!, b.layer('height')!);
  };
  const dLayer = await extent({ terrace: { levels: 'layer', steps: 8 } }), dAuto = await extent({ remap: { auto_range: true } });
  check(dLayer > 0.01 && dAuto > 0.01, `terrace levels layer and remap auto_range follow the field's own range: tile and map differ (by ${dLayer.toFixed(3)} and ${dAuto.toFixed(3)} m)`);
}

// ---------------------------------------------------------------- masks
section('masks');
{
  const slope = async (min: number, max = 90, falloff = 2) => (await field({ ...TILT, m: { type: 'heightfield_mask_by_feature', in: ['t'], params: { feature: 'slope', min_angle: min, max_angle: max, angle_falloff: falloff } } }, 'm')).layer('mask')!;
  check((await slope(15)).every((v) => v === 1), 'slope mask of a 20° plane: all 1 for min 15°');
  check((await slope(25)).every((v) => v === 0), 'slope mask of a 20° plane: all 0 for min 25°');
  check((await slope(0, 10)).every((v) => v === 0), 'slope mask of a 20° plane: all 0 for max 10°');
  const ht = (await field({ ...TILT, m: { type: 'heightfield_mask_by_feature', in: ['t'], params: { feature: 'height', min_height: 0, max_height: 10, height_falloff: 0 } } }, 'm'));
  let okH = true;
  for (let i = 0; i < ht.width; i++) if ((ht.layer('mask')![i] === 1) !== (ht.x(i) * TAN20 >= 0)) okH = false;
  check(okH, 'height mask: 1 exactly where height >= min_height');
  const dir = await field({ ...TILT, m: { type: 'heightfield_mask_by_feature', in: ['t'], params: { feature: 'direction', direction: 180, direction_spread: 30 } } }, 'm');
  const dir0 = await field({ ...TILT, m: { type: 'heightfield_mask_by_feature', in: ['t'], params: { feature: 'direction', direction: 0, direction_spread: 30 } } }, 'm');
  check(dir.layer('mask')!.every((v) => v > 0.99) && dir0.layer('mask')!.every((v) => v === 0), 'direction mask: a plane rising along +X faces −X (180°)');
  const valley: Record<string, NodeSpec> = { hf: HF, v: { type: 'heightfield_layer', in: ['hf'], params: { expression: 'abs(x) * 0.5' } } };
  const cc = await field({ ...valley, m: { type: 'heightfield_mask_by_feature', in: ['v'], params: { feature: 'curvature', curvature_radius: 0.3, curvature_threshold: 0.02 } } }, 'm');
  const cv = await field({ ...valley, m: { type: 'heightfield_mask_by_feature', in: ['v'], params: { feature: 'curvature', curvature_type: 'convex', curvature_radius: 0.3, curvature_threshold: 0.02 } } }, 'm');
  check(cc.layer('mask')![20 * 41 + 20] > 0.9 && cc.layer('mask')![20 * 41 + 5] < 0.01 && cv.layer('mask')![20 * 41 + 20] === 0, 'curvature mask: concave finds the valley floor, convex does not');
  const occ = await field({ ...valley, m: { type: 'heightfield_mask_by_feature', in: ['v'], params: { feature: 'occlusion', occlusion_radius: 1 } } }, 'm');
  check(occ.layer('mask')![20 * 41 + 20] > occ.layer('mask')![20 * 41 + 2] + 0.1, 'occlusion: the valley floor is more occluded than the slope');
  const comb = await field({ ...TILT, a: { type: 'heightfield_mask_by_feature', in: ['t'], params: { feature: 'slope', min_angle: 15 } }, b: { type: 'heightfield_mask_by_feature', in: ['a'], params: { feature: 'height', min_height: 0, height_falloff: 0, mode: 'multiply' } } }, 'b');
  check(sum(comb.layer('mask')!) === sum((await field({ ...TILT, b: { type: 'heightfield_mask_by_feature', in: ['t'], params: { feature: 'height', min_height: 0, height_falloff: 0 } } }, 'b')).layer('mask')!), 'mode multiply combines features');

  const obj = await field({ hf: HF, c: { type: 'curve', params: { points: [[-2, 0, 0], [2, 0, 0]] } }, m: { type: 'heightfield_mask_by_object', in: ['hf', 'c'], params: { distance: 0.5, falloff: 0 } } }, 'm');
  let okO = true;
  for (let j = 0; j < obj.height; j++) for (let i = 0; i < obj.width; i++) if ((obj.layer('mask')![j * obj.width + i] === 1) !== (Math.abs(obj.z(j)) <= 0.5 + 1e-9)) okO = false;
  check(okO, 'mask_by_object distance: 1 within 0.5 m of a line');
  const fp = await field({ hf: HF, b: { type: 'box', params: { size: [1, 1, 1] } }, m: { type: 'heightfield_mask_by_object', in: ['hf', 'b'], params: { distance: 0, falloff: 0 } } }, 'm');
  check(sum(fp.layer('mask')!) === 121, `mask_by_object footprint of a 1 m box: 11 × 11 samples (${sum(fp.layer('mask')!)})`);
  const lin = await field({ hf: HF, c: { type: 'curve', params: { points: [[-2, 0, 0], [2, 0, 0]] } }, m: { type: 'heightfield_mask_by_object', in: ['hf', 'c'], params: { distance: 0, falloff: 2, falloff_shape: 'linear' } } }, 'm');
  const sm = await field({ hf: HF, c: { type: 'curve', params: { points: [[-2, 0, 0], [2, 0, 0]] } }, m: { type: 'heightfield_mask_by_object', in: ['hf', 'c'], params: { distance: 0, falloff: 2 } } }, 'm');
  const jz = Math.round((0.5 - lin.origin[1]) / lin.cellSize), kz = jz * lin.width + Math.round((0 - lin.origin[0]) / lin.cellSize);
  check(Math.abs(lin.layer('mask')![kz] - 0.75) < 1e-6 && Math.abs(sm.layer('mask')![kz] - 0.84375) < 1e-6, `mask_by_object falloff_shape: linear gives 0.75 and smooth 0.84375 at 0.5 m of a 2 m falloff (${lin.layer('mask')![kz]}, ${sm.layer('mask')![kz]})`);
  const exp = await field({ hf: HF, one: { type: 'heightfield_layer', in: ['hf'], params: { layer: 'mask', expression: 'i == 20 && j == 20 ? 1 : 0' } }, e: { type: 'heightfield_mask_expand', in: ['one'], params: { distance: 0.5, falloff: 0 } } }, 'e');
  const disc = sum(exp.layer('mask')!);
  check(disc >= 69 && disc <= 89, `mask_expand grows a point into a 0.5 m disc (${disc} samples, π·5² ≈ 79)`);
  const shr = await field({ hf: HF, sq: { type: 'heightfield_layer', in: ['hf'], params: { layer: 'mask', expression: 'abs(x) <= 1.0001 && abs(z) <= 1.0001 ? 1 : 0' } }, e: { type: 'heightfield_mask_expand', in: ['sq'], params: { distance: -0.35, falloff: 0 } } }, 'e');
  check(sum(shr.layer('mask')!) === 15 * 15, `mask_expand −0.35 m shrinks a 21 × 21 square by 3 samples per side (${sum(shr.layer('mask')!)})`);
  const mn = await field({ hf: HF, m: { type: 'heightfield_mask_noise', in: ['hf'], params: { contrast: 3 } } }, 'm');
  check(mn.layer('mask')!.every((v) => v >= 0 && v <= 1) && variance(mn.layer('mask')!) > 0.01, 'mask_noise stays in 0..1');
  const mb = await field({ hf: HF, m: { type: 'heightfield_mask_noise', in: ['hf'], params: { contrast: 3, element_size: 0.5 } }, b: { type: 'heightfield_mask_blur', in: ['m'], params: { radius: 0.3 } } }, 'b');
  check(variance(mb.layer('mask')!) < variance((await field({ hf: HF, m: { type: 'heightfield_mask_noise', in: ['hf'], params: { contrast: 3, element_size: 0.5 } } }, 'm')).layer('mask')!), 'mask_blur smooths the mask');
}

{
  const nodes: Record<string, NodeSpec> = {
    map: { type: 'heightfield', params: { size: [38.4, 28.8], resolution: 0.3 } },
    tile: { type: 'heightfield_crop', in: ['map'], params: { tiles: [4, 3], tile: [2, 1] } },
  };
  const params = { amplitude: 6, element_size: 9, seed: 3, warp_amplitude: 3, warp_element_size: 14, warp_seed: 1 };
  const whole = await field({ ...nodes, noise: { type: 'heightfield_noise', in: ['map'], params }, cut: { ...nodes.tile, in: ['noise'] } }, 'cut');
  const tile = await field({ ...nodes, noise: { type: 'heightfield_noise', in: ['tile'], params } }, 'noise');
  const error = maxDiff(whole.layer('height')!, tile.layer('height')!);
  check(error <= 1e-6, `warped noise matches a tile at 0.3 m spacing (max difference ${error.toExponential(2)} m)`);
}

// ---------------------------------------------------------------- erosion
section('erosion');
{
  const rough: Record<string, NodeSpec> = { hf: { type: 'heightfield', params: { size: [8, 8], resolution: 0.1 } }, n: { type: 'heightfield_noise', in: ['hf'], params: { amplitude: 1.5, element_size: 3, octaves: 7, roughness: 0.65, range: 'positive', seed: 9 } } };
  const base = await field(rough, 'n');
  const run = async (params: any) => field({ ...rough, e: { type: 'heightfield_erode', in: ['n'], params: { iterations: 25, ...params } } }, 'e');
  const e1 = await run({ seed: 1 });
  engine.cache.clear();
  const e2 = await run({ seed: 1 });
  const e3 = await run({ seed: 2 });
  check(e1.layer('height') !== e2.layer('height') && same(e1.layer('height')!, e2.layer('height')!) && same(e1.layer('flow')!, e2.layer('flow')!), 'erosion is deterministic (fresh cook, identical layers)');
  check(maxDiff(e1.layer('height')!, e3.layer('height')!) > 1e-3, 'another seed erodes differently');
  check(['flow', 'sediment', 'debris', 'water'].every((n) => e1.layers.has(n)), 'erosion writes flow, sediment, debris, water');
  check(e1.layer('flow')!.every((v) => v >= 0 && v <= 1) && e1.layer('water')!.every((v) => v >= 0 && v <= 1), 'flow and water are 0..1');
  check(e1.layer('sediment')!.every((v) => v >= 0) && Math.max(...e1.layer('sediment')!) > 0.01 && e1.layer('debris')!.every((v) => v >= 0), 'sediment and debris are non-negative thicknesses');
  const changed = maxDiff(e1.layer('height')!, base.layer('height')!);
  check(changed > 0.01, `erosion changes the terrain (max ${changed.toFixed(3)} m)`);
  const m0 = sum(base.layer('height')!), noEvap = await run({ evaporation: 0, boundary: 'closed' });
  const m1 = sum(noEvap.layer('height')!);
  check(Math.abs(m1 - m0) / m0 < 0.01, `mass is conserved with closed boundaries, no evaporation (${m0.toFixed(2)} → ${m1.toFixed(2)}, ${(((m1 - m0) / m0) * 100).toFixed(4)} %)`);
  const mDef = sum(e1.layer('height')!);
  check(Math.abs(mDef - m0) / m0 < 0.01, `mass is conserved with the default (closed) boundary (${(((mDef - m0) / m0) * 100).toFixed(4)} %)`);
  const open = await run({ boundary: 'open' });
  check(sum(open.layer('height')!) <= m0 + 1e-6, 'open boundaries lose material at the border');
  const roughness = (h: Float32Array, w: number) => { const b = blurGrid(h, w, h.length / w, 2, 'box'); let s = 0; for (let k = 0; k < h.length; k++) s += Math.abs(h[k] - b[k]); return s / h.length; };
  const r0 = roughness(base.layer('height')!, base.width), r1 = roughness(e1.layer('height')!, e1.width);
  check(r1 < r0, `erosion reduces roughness (mean |h − blur(h)| ${r0.toFixed(4)} → ${r1.toFixed(4)})`);
  const th = await run({ rain_density: 0, thermal_rate: 0.5, thermal_talus_angle: 30 });
  const twice = await field({ ...rough,
    wet: { type: 'heightfield_erode', in: ['n'], params: { iterations: 25, seed: 1 } },
    dry: { type: 'heightfield_erode', in: ['wet'], params: { rain_density: 0, iterations: 8, thermal_rate: 0.5, thermal_talus_angle: 0 } },
  }, 'dry');
  for (const name of ['flow', 'water', 'sediment']) {
    check(sameBytes(e1.layer(name)!, twice.layer(name)), `JS thermal erosion preserves ${name} byte for byte after rain`);
  }
  check(['flow', 'water', 'sediment'].every((name) => !th.layers.has(name)), 'JS thermal erosion does not create rain layers');
  const slopeMax = (hf: Heightfield) => { let m = 0; const H = hf.layer('height')!; for (let j = 0; j < hf.height; j++) for (let i = 0; i + 1 < hf.width; i++) m = Math.max(m, Math.abs(H[j * hf.width + i + 1] - H[j * hf.width + i]) / hf.cellSize); return m; };
  check(slopeMax(th) < slopeMax(base) && sum(th.layer('debris')!) > 0, `thermal erosion alone flattens the steepest slopes (${slopeMax(base).toFixed(2)} → ${slopeMax(th).toFixed(2)}) and writes debris`);
  const frozen = await field({ ...rough, f: { type: 'heightfield_layer', in: ['n'], params: { layer: 'rock', expression: 'x < 0 ? 1 : 0' } }, e: { type: 'heightfield_erode', in: ['f'], params: { iterations: 10, freeze_layer: 'rock' } } }, 'e');
  let frozenOk = true;
  const F = frozen.layer('rock')!, FH = frozen.layer('height')!, BH = base.layer('height')!;
  for (let k = 0; k < F.length; k++) if (F[k] === 1 && Math.abs(FH[k] - BH[k]) > 1e-6) {
    // a frozen sample may still receive the final load of a droplet that dies on it; erosion itself never touches it
    if (FH[k] < BH[k] - 1e-6) frozenOk = false;
  }
  check(frozenOk, 'freeze_layer: frozen samples are never eroded');
  const hard = await field({ ...rough, f: { type: 'heightfield_layer', in: ['n'], params: { layer: 'rock', operation: 'fill', value: 1 } }, e: { type: 'heightfield_erode', in: ['f'], params: { iterations: 10, hardness_layer: 'rock', thermal_rate: 0 } } }, 'e');
  check(sum(hard.layer('sediment')!) < sum((await run({ iterations: 10, thermal_rate: 0 })).layer('sediment')!) * 0.2, 'hardness 1 stops hydraulic erosion');

  // droplet settings are in metres: dropletParams turns them into the kernels' per-sample params
  const metres = { rainDensity: 2, rainAmount: 1, erosionRate: 0.3, depositionRate: 0.3, sedimentCapacity: 1, evaporation: 0.1, inertia: 0.1, gravity: 4, minSlope: 0.01, erosionRadius: 0.3, maxDistance: 3, talusAngle: 40, thermalRate: 0.1, boundary: 'closed' as const };
  const at01 = dropletParams(metres, 0.1).params;
  check(Object.entries(DEFAULT_EROSION).every(([k, v]) => k === 'rainDensity' ? Math.abs(at01.rainDensity - v) < 1e-15 : (at01 as any)[k] === v), 'the default settings in metres at 0.1 m cells are the kernel defaults (3-sample brush, 30 steps, 0.02 droplets per sample) bit for bit');
  const at04 = dropletParams(metres, 0.4).params;
  check(at04.erosionRadius === 1 && at04.maxLifetime === 8 && Math.abs(at04.rainDensity - 0.32) < 1e-12 && Math.abs(at04.erosionRate - (1 - 0.7 ** 4)) < 1e-12 && Math.abs(at04.sedimentCapacity - 1 / 64) < 1e-12 && at04.gravity === 16 && Math.abs(at04.thermalRate - 0.025) < 1e-12,
    'at 0.4 m cells (four droplet steps per cell): brush one sample, 8 steps, 0.32 droplets per sample, per-step fractions compounded, capacity ÷ 64, gravity × 4, thermal rate ÷ 4');
  const capped = dropletParams({ ...metres, rainDensity: 1000, erosionRadius: 30, maxDistance: 1000 }, 0.1);
  check(capped.params.rainDensity === 1 && capped.params.erosionRadius === 64 && capped.params.maxLifetime === 4096 && capped.limited.density === 1 && capped.limited.radius === 64 && capped.limited.steps === 4096, 'kernel limits: one droplet per sample, a 64-sample brush, 4096 steps (reported)');
  const dense = await engine.cook({ nodes: { hf: { type: 'heightfield', params: { size: [8, 8], resolution: 0.5 } }, n: { type: 'heightfield_noise', in: ['hf'], params: { amplitude: 1 } }, e: { type: 'heightfield_erode', in: ['n'], params: { iterations: 2, rain_density: 10 } } }, output: 'e' });
  check(dense.ok && dense.warnings.some((w) => /rain_density 10 per m² is more than one droplet per sample .*using one per sample \(4 per m²\)/.test(w.message)), 'a rain_density above one droplet per sample warns and uses one per sample');

  // the same terrain at 0.4, 0.2 and 0.1 m spacing erodes alike. Statistics: eroded volume per m², and gully depth as
  // the 99th percentile of the lowering on the coarse 0.4 m grid (finer results averaged over each coarse cell). Why
  // the tolerances: a coarser grid cannot resolve the terrain's smallest slopes, so it erodes a little less; its
  // deposits spread over 2 × 2 of its cells and its brush cannot be narrower than one cell (0.4 m against 0.3 m); its
  // droplets start at other random positions. Measured: about 5 % apart at twice the spacing, 10–20 % at four times;
  // the old per-sample settings (the defaults read as 3 samples, 30 steps, 0.02 droplets per sample) erode twice as
  // much at 0.4 m.
  const TERRAIN = (resolution: number): Record<string, NodeSpec> => ({
    hf: { type: 'heightfield', params: { size: [25.6, 25.6], resolution } },
    massif: { type: 'heightfield_layer', in: ['hf'], params: { expression: '2.2 * (1 - smoothstep(1, 11, sqrt(x * x + z * z)))' } },
    ridges: { type: 'heightfield_noise', in: ['massif'], params: { fractal: 'ridged', amplitude: 2.4, element_size: 8, octaves: 4, range: 'positive', seed: 11 } },
    detail: { type: 'heightfield_noise', in: ['ridges'], params: { amplitude: 0.35, element_size: 2.5, octaves: 2, seed: 5 } },
    ground: { type: 'heightfield_layer', in: ['detail'], params: { expression: 'height * (0.35 + 0.65 * (1 - smoothstep(3, 10.5, sqrt(x * x + z * z))))' } },
  });
  const erosionStats = async (resolution: number, params: Record<string, any> = {}) => {
    const nodes = { ...TERRAIN(resolution), e: { type: 'heightfield_erode', in: ['ground'], params: { iterations: 40, seed: 1, ...params } } };
    const before = await field(nodes, 'ground'), after = await field(nodes, 'e');
    const n = before.width, c = before.cellSize, h0 = before.layer('height')!, h1 = after.layer('height')!;
    const depth = Float64Array.from(h0, (v, k) => v - h1[k]);
    let eroded = 0;
    for (const d of depth) if (d > 0) eroded += d;
    const ratio = 0.4 / c, avg = ratio > 1 ? blurGrid(depth, n, n, ratio / 2, 'box') : depth, coarse: number[] = [];
    for (let j = 0; j <= 64; j++) for (let i = 0; i <= 64; i++) coarse.push(avg[Math.round(j * ratio) * n + Math.round(i * ratio)]);
    coarse.sort((a, b) => a - b);
    return { volume: (eroded * c * c) / (25.6 * 25.6), gully: coarse[Math.floor(0.99 * coarse.length)] };
  };
  const s1 = await erosionStats(0.1), s2 = await erosionStats(0.2), s4 = await erosionStats(0.4);
  const old4 = await erosionStats(0.4, { erosion_radius: 1.2, max_distance: 12, rain_density: 0.125 });
  const pct = (a: number, b: number) => `${a / b >= 1 ? '+' : ''}${((a / b - 1) * 100).toFixed(0)} %`;
  console.log(`     eroded volume per m²: ${s1.volume.toFixed(4)} m at 0.1 m, ${s2.volume.toFixed(4)} at 0.2 m, ${s4.volume.toFixed(4)} at 0.4 m (old per-sample settings at 0.4 m: ${old4.volume.toFixed(4)}); gully depth ${s1.gully.toFixed(3)}, ${s2.gully.toFixed(3)}, ${s4.gully.toFixed(3)} m (old ${old4.gully.toFixed(3)})`);
  const within = (a: number, b: number, t: number) => a / b > 1 - t && a / b < 1 + t;
  check(within(s2.volume, s1.volume, 0.15) && within(s2.gully, s1.gully, 0.15), `the same settings at 0.2 and 0.1 m erode alike within 15 % (volume ${pct(s2.volume, s1.volume)}, gully depth ${pct(s2.gully, s1.gully)})`);
  check(within(s4.volume, s1.volume, 0.3) && within(s4.gully, s1.gully, 0.3), `… at 0.4 and 0.1 m within 30 % (volume ${pct(s4.volume, s1.volume)}, gully depth ${pct(s4.gully, s1.gully)})`);
  check(old4.volume / s1.volume > 1.6 && old4.gully / s1.gully > 1.6, `the old per-sample settings did not: at 0.4 m they erode ${pct(old4.volume, s1.volume)} volume, gullies ${pct(old4.gully, s1.gully)}`);

  // the kernel interface directly, and its speed target: 512² × 100 iterations
  const N = 512, cell = 0.1;
  const nz = fractal(makeNoise('simplex', 1), { octaves: 6 });
  const h = new Float64Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = (nz(i * cell * 0.1, 0, j * cell * 0.1) * 0.5 + 0.5) * 5;
  const f = makeErosionField(N, N, cell, h);
  const t0 = performance.now();
  const r = rng(1);
  for (let it = 0; it < 100; it++) erodeStep(f, DEFAULT_EROSION, r);
  const ms = performance.now() - t0;
  console.log(`     erosion 512² × 100 iterations: ${ms.toFixed(0)} ms (${Math.round(DEFAULT_EROSION.rainDensity * N * N * 100).toLocaleString('en-US')} droplets)`);
  check(Math.abs(sum(f.h) - sum(h)) / sum(h) < 1e-9, 'erodeStep conserves mass exactly (closed boundary)');
  check(ms < 20000, `erosion 512² × 100 finishes (target < 3 s; ${ms.toFixed(0)} ms here)`);
}

// ---------------------------------------------------------------- depression filling and drainage
section('depression filling, lakes and drainage');
{
  const source: Record<string, NodeSpec> = {
    hf: { type: 'heightfield', params: { size: [8, 8], resolution: 1 } },
    bowl: { type: 'heightfield_layer', in: ['hf'], params: { expression: 'min(3, (x*x + z*z) / 8)' } },
  };
  const before = await field(source, 'bowl'), saved = before.layer('height')!.slice();
  const filled = await field({ ...source, out: { type: 'heightfield_fill_sinks', in: ['bowl'] } }, 'out');
  check(['height', 'fill', 'lake'].every(name => filled.layers.has(name)), 'fill_sinks cooks and writes height, fill and lake');
  check(filled.layer('fill')!.some(v => v > 0) && filled.layer('fill')!.every(v => v >= 0), 'fill is nonnegative added terrain thickness');
  check(filled.layer('height')!.every((v, i) => v === Math.fround(saved[i] + filled.layer('fill')![i])), 'fill accounts for the changed terrain height');
  check(same(before.layer('height')!, saved) && !before.layers.has('fill'), 'fill_sinks preserves its cooked input arrays and layer map');
  const sloped = await field({ ...source, out: { type: 'heightfield_fill_sinks', in: ['bowl'], params: { epsilon: 0.01 } } }, 'out');
  const H = sloped.layer('height')!, w = sloped.width, h = sloped.height;
  let descending = true;
  for (let z = 1; z < h - 1; z++) for (let x = 1; x < w - 1; x++) {
    const i = z * w + x;
    descending &&= [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1].some(d => H[i + d] < H[i]);
  }
  check(descending, 'epsilon gives every interior sample a strictly lower neighbour');
  const omitted = await field({ ...source, out: { type: 'heightfield_fill_sinks', in: ['bowl'], params: { write_fill: false, write_lake: false } } }, 'out');
  check(!omitted.layers.has('fill') && !omitted.layers.has('lake'), 'optional fill and lake layers can be omitted');
  const masked = await field({ ...source,
    rock: { type: 'heightfield_layer', in: ['bowl'], params: { layer: 'rock', expression: 'x == 0 && z == 0 ? 1 : 0' } },
    out: { type: 'heightfield_fill_sinks', in: ['rock'], params: { mask_layer: 'rock', epsilon: 0.01 } },
  }, 'out');
  check(masked.layer('height')![40] === saved[40] && masked.layer('fill')![40] === 0, 'mask_layer keeps protected terrain untouched');
  check(/no layer/.test(await cookErr({ ...source, out: { type: 'heightfield_fill_sinks', in: ['bowl'], params: { mask_layer: 'missing' } } }, 'out')), 'missing no-fill mask fails clearly');
  const incision = (fill_sinks: boolean) => field({ ...source, out: { type: 'heightfield_erode', in: ['bowl'], params: {
    method: 'stream_power', backend: 'kernel', fill_sinks, iterations: 1, rain_amount: 0.03,
    thermal_rate: 0, erosion_rate: 0, stream_power_k: 0.1, time_step: 0.1,
  } } }, 'out');
  const stopped = await incision(false), incised = await incision(true);
  check(stopped.layer('wear')![40] === 0 && incised.layer('wear')![40] > 0, 'filled stream-power routing enables incision at the closed pit');
  for (const method of ['d8', 'dinf']) {
    const route = (fill_sinks: boolean) => field({ ...source, out: { type: 'heightfield_flow', in: ['bowl'], params: { method, fill_sinks, normalise: false, log_scale: false } } }, 'out');
    const raw = await route(false), routed = await route(true), direction = routed.layer('direction')!;
    check(raw.layer('direction')![40] === 255 && direction[40] < 8, `${method}: filling routes the closed pit instead of retaining its drainage`);
    check(same(routed.layer('height')!, saved), `${method}: filled routing preserves actual terrain heights`);
    let reachesBorder = true;
    const offsets = [1, w + 1, w, w - 1, -1, -w - 1, -w, -w + 1];
    for (let start = 0; start < direction.length; start++) {
      let i = start, steps = 0;
      while (i % w > 0 && i % w < w - 1 && Math.floor(i / w) > 0 && Math.floor(i / w) < h - 1) {
        if (direction[i] >= 8 || ++steps > direction.length) { reachesBorder = false; break; }
        i += offsets[direction[i]];
      }
    }
    check(reachesBorder, `${method}: every filled route reaches the border without a cycle`);
  }
  const lakes: Record<string, NodeSpec> = {
    hf: { type: 'heightfield', params: { size: [8, 6], resolution: 1 } },
    pits: { type: 'heightfield_layer', in: ['hf'], params: { expression: 'abs(z) <= 1 && abs(x+2) <= 1 ? 2 : (abs(z) <= 1 && abs(x-2) <= 1 ? 0 : 3)' } },
    filled: { type: 'heightfield_fill_sinks', in: ['pits'], params: { max_depth: 1.5 } },
  };
  const lakeField = await field(lakes, 'filled'), lake = lakeField.layer('lake')!, fill = lakeField.layer('fill')!;
  check(lake.filter(v => v === 3).length === 9 && fill.filter(v => v === 1).length === 9, 'max_depth retains the whole deep lake and fills the separate shallow depression');
  check(lakeField.layer('height')!.every((v, i) => lake[i] > 0 ? v === 0 && fill[i] === 0 : v === 3), 'retained lake bed stays unchanged; lake records its physical depth');
  const routedLake = await field({ ...lakes, out: { type: 'heightfield_flow', in: ['filled'], params: { fill_sinks: true } } }, 'out');
  check(same(routedLake.layer('lake')!, lake), 'flow routing preserves retained lake depths');
  for (const method of ['pipe', 'stream_power']) {
    const still = await field({ ...lakes, out: { type: 'heightfield_erode', in: ['filled'], params: { method, backend: 'kernel', iterations: 0, fill_sinks: true } } }, 'out');
    check(same(still.layer('water')!, lake) && same(still.layer('lake')!, lake), `${method}: retained lake depth becomes initial physical water depth`);
    const evaporated = await field({ ...lakes, out: { type: 'heightfield_erode', in: ['filled'], params: { method, backend: 'kernel', iterations: 1, rain_amount: 0, gravity: 0.0001, thermal_rate: 0, erosion_rate: 0, stream_power_k: 0, evaporation: 0.5, time_step: 0.1 } } }, 'out');
    check(evaporated.layer('lake')!.every((v, i) => v === evaporated.layer('water')![i]) && sum(evaporated.layer('lake')!) < sum(lake), `${method}: lake and water remain metre depths as initial lake water evaporates`);
  }
}

// ---------------------------------------------------------------- project, path, scatter
section('project, path, scatter, resample, transform, to_sdf');
{
  const nodes: Record<string, NodeSpec> = { hf: HF, n: NOISE(6) };
  const n = await field(nodes, 'n');
  const pr = await field({ ...nodes, b: { type: 'box', params: { size: [1, 1, 1], center: [0, 1.5, 0] } }, p: { type: 'heightfield_project', in: ['n', 'b'], params: { radius: 0.5, mask_layer: 'stamp' } } }, 'p');
  const k0 = 20 * 41 + 20;
  check(Math.abs(pr.layer('height')![k0] - 2) < 1e-6 && pr.layer('stamp')![k0] === 1, 'project replace: the footprint takes the box top (2 m)');
  check(Math.abs(pr.layer('height')![0] - n.layer('height')![0]) < 1e-9 && pr.layer('stamp')![0] === 0, 'project leaves samples beyond the radius alone');
  const lo = await field({ ...nodes, b: { type: 'box', params: { size: [1, 1, 1], center: [0, -3, 0] } }, p: { type: 'heightfield_project', in: ['n', 'b'], params: { mode: 'max', radius: 0 } } }, 'p');
  check(same(lo.layer('height')!, n.layer('height')!), 'project max never lowers');
  const ridge = await field({ ...nodes, c: { type: 'curve', params: { points: [[-1, 1, 0], [1, 1, 0]] } }, p: { type: 'heightfield_project', in: ['n', 'c'], params: { width: 0.4, radius: 0 } } }, 'p');
  check(Math.abs(ridge.layer('height')![k0] - 1) < 1e-6, 'project stamps curves at their own height');
  {
    const flatHF: Record<string, NodeSpec> = { hf: { type: 'heightfield', params: { size: [20, 20], resolution: 0.5 } } };
    const boxAt = (x: number, r: number): Record<string, NodeSpec> => ({
      [`b${x}`]: { type: 'box', params: { size: [2, 1, 2], center: [x, 1.5, 0] } },
      [`r${x}`]: { type: 'wrangle', in: [`b${x}`], params: { run_over: 'prims', code: `f@radius = ${r};` } },
    });
    const two = await field({ ...flatHF, ...boxAt(-6, 0.5), ...boxAt(6, 3), m: { type: 'merge', in: ['r-6', 'r6'] }, p: { type: 'heightfield_project', in: ['hf', 'm'], params: { radius: 1 } } }, 'p');
    const at = (x: number, z: number) => two.layer('height')![Math.round((z - two.origin[1]) / two.cellSize) * two.width + Math.round((x - two.origin[0]) / two.cellSize)];
    check(at(-3, 0) === 0 && at(3, 0) > 0.05, `project radius attribute: 2 m outside the radius 0.5 box is untouched (${at(-3, 0)}), outside the radius 3 box it is stamped (${at(3, 0).toFixed(3)})`);
  }

  const tip = 4 - Math.SQRT2;
  const stamp = (slope: number) => field({
    grid: { type: 'heightfield', params: { size: [12, 12], resolution: 1 } },
    square: { type: 'curve', params: { closed: true, points: [[-tip, 4 - slope * tip, 0], [0, 4, -tip], [tip, 4 + slope * tip, 0], [0, 4, tip]] } },
    projected: { type: 'heightfield_project', in: ['grid', 'square'], params: { radius: 3, offset: 1 } },
  }, 'projected');
  const flatStamp = await stamp(0);
  const line = [0, 1, 2, 3, 4];
  const across = line.map((x) => flatStamp.sample(x, 2));
  const expected = line.map((x) => {
    const t = Math.max(0, Math.min(1, (x + 2 - tip) / Math.SQRT2 / 3));
    return 5 * (1 - t * t * (3 - 2 * t));
  });
  check(across.every((v, i) => i === 0 || v < across[i - 1]) && maxDiff(across, expected) < 1e-6,
    `diagonal polygon stamp falls off from the outline (${across.map((v) => v.toFixed(3)).join(', ')})`);
  // The tip is placed so that (5, 0) is as far from the corner as (4, 2) is from the diagonal side.
  const a = flatStamp.sample(5, 0), b = flatStamp.sample(4, 2);
  check(Math.abs(a - b) < 1e-6, `diagonal polygon stamp gives equal heights at equal distances (${a.toFixed(3)}, ${b.toFixed(3)})`);
  const slopedStamp = await stamp(0.5), t = (3 - tip) / Math.SQRT2 / 3;
  const expectedSlope = (5 + 0.5 * (2 - (3 - tip) / 2)) * (1 - t * t * (3 - 2 * t));
  check(Math.abs(slopedStamp.sample(2, 1) - expectedSlope) < 1e-6, 'polygon falloff uses the height at the nearest point on the outline plus offset');
  // level mean (dogfood 2026-10-15: house pads at their centre height cut deep banks on slopes): each piece sits at
  // the mean of the terrain it covers, whatever its own Y
  const tilt = { hf: HF, t: { type: 'heightfield_layer', in: ['hf'], params: { expression: '0.5 * x' } } } as Record<string, NodeSpec>;
  const pads = await field({
    ...tilt,
    a: { type: 'box', params: { size: [0.6, 0.2, 0.6], center: [-0.6, 9, 0] } },
    b: { type: 'box', params: { size: [0.6, 0.2, 0.6], center: [0.6, -9, 0] } },
    ab: { type: 'merge', in: ['a', 'b'] },
    p: { type: 'heightfield_project', in: ['t', 'ab'], params: { level: 'mean', radius: 0, mask_layer: 'pad' } },
  }, 'p');
  const hp = pads.layer('height')!, pad = pads.layer('pad')!;
  const padHeights = (side: number) => { const v: number[] = []; for (let j = 0; j < pads.height; j++) for (let i = 0; i < pads.width; i++) { const k = j * pads.width + i; if (pad[k] === 1 && Math.sign(pads.x(i)) === side) v.push(hp[k]); } return v; };
  const left = padHeights(-1), right = padHeights(1);
  check(left.length > 4 && right.length > 4 && Math.max(...left) - Math.min(...left) < 1e-9 && Math.abs(left[0] - 0.5 * -0.6) < 0.02 && Math.abs(right[0] - 0.5 * 0.6) < 0.02,
    `project level mean: each pad is flat at the terrain mean under it (${left[0]?.toFixed(3)}, ${right[0]?.toFixed(3)}), not at the boxes' tops (±9)`);

  const road = await field({ ...nodes, c: { type: 'curve', params: { points: [[-1.5, 1, 0], [1.5, 1, 0]] } }, r: { type: 'heightfield_path', in: ['n', 'c'], params: { height_mode: 'curve', width: 0.6, shoulder: 0.3, smooth: 0 } } }, 'r');
  let flat = 0, inPath = 0;
  for (let j = 0; j < road.height; j++) for (let i = 0; i < road.width; i++) {
    const x = road.x(i), z = road.z(j), k = j * road.width + i;
    if (Math.abs(z) <= 0.29 && Math.abs(x) <= 1.5) { inPath++; flat = Math.max(flat, Math.abs(road.layer('height')![k] - 1)); }
  }
  check(inPath > 0 && flat < 1e-5, `path (curve height): flat at the curve's Y across the road (max error ${flat.toExponential(1)})`);
  check(road.layer('path')![k0] === 1 && road.layer('path')![0] === 0, 'path writes the road into the "path" mask');
  check(Math.abs(road.layer('height')![0] - n.layer('height')![0]) < 1e-9, 'path leaves the terrain beyond the shoulder');
  const along = await field({ ...nodes, c: { type: 'curve', params: { points: [[-1.8, 0, 0.3], [1.8, 0, 0.3]] } }, r: { type: 'heightfield_path', in: ['n', 'c'], params: { width: 0.4, shoulder: 0.3, smooth: 1.5 } } }, 'r');
  const prof = (hf: Heightfield) => Array.from({ length: hf.width }, (_, i) => hf.layer('height')![23 * hf.width + i]);
  const rough1 = (a: number[]) => a.slice(1).reduce((s, v, i) => s + Math.abs(v - a[i]), 0);
  check(rough1(prof(along)) < rough1(prof(n)) * 0.7, `path (terrain): the road profile is smoothed along the curve (${rough1(prof(n)).toFixed(3)} → ${rough1(prof(along)).toFixed(3)})`);
  const bank = await field({ ...nodes, c: { type: 'circle', params: { radius: 1.2, segments: 64, open: true } }, r: { type: 'heightfield_path', in: ['n', 'c'], params: { width: 0.6, shoulder: 0.2, height_mode: 'curve', bank: 10, smooth: 0 } } }, 'r');
  const inner = bank.sample(0, 1.0), outer = bank.sample(0, 1.4);
  check(outer - inner > 0.03, `bank raises the outer edge of a bend (inner ${inner.toFixed(3)}, outer ${outer.toFixed(3)})`);
  const bankRev = await field({ ...nodes, c: { type: 'circle', params: { radius: 1.2, segments: 64, open: true } }, rv: { type: 'reverse', in: ['c'] }, r: { type: 'heightfield_path', in: ['n', 'rv'], params: { width: 0.6, shoulder: 0.2, height_mode: 'curve', bank: 10, smooth: 0 } } }, 'r');
  check(bankRev.sample(0, 1.4) - bankRev.sample(0, 1.0) > 0.03, 'bank raises the outer edge whichever way the curve runs');

  // per-curve width and shoulder (prim attributes), crossing rule: the nearest road edge wins
  {
    const big: Record<string, NodeSpec> = { hf: { type: 'heightfield', params: { size: [16, 16], resolution: 0.5 } }, n: NOISE(6, { element_size: 3 }) };
    const wideCurve: NodeSpec = { type: 'curve', params: { points: [[-7, 2, 0], [7, 2, 0]] } };
    const narrowCurve: NodeSpec = { type: 'curve', params: { points: [[0, 0, -7], [0, 0, 7]] } };
    const crossing = (wideW: number | null, narrowW: number | null): Record<string, NodeSpec> => ({
      ...big, wide: wideCurve, narrow: narrowCurve,
      ...(wideW === null ? {} : { ww: { type: 'wrangle', in: ['wide'], params: { run_over: 'prims', code: `f@width = ${wideW};` } }, nw: { type: 'wrangle', in: ['narrow'], params: { run_over: 'prims', code: `f@width = ${narrowW};` } } }),
      both: { type: 'merge', in: wideW === null ? ['wide', 'narrow'] : ['ww', 'nw'] },
      r: { type: 'heightfield_path', in: ['n', 'both'], params: { height_mode: 'curve', width: 1, shoulder: 0.5, smooth: 0 } },
    });
    const noAttr = await field(crossing(null, null), 'r'), withAttr = await field(crossing(6, 1), 'r'), ones = await field(crossing(1, 1), 'r');
    const terrain = await field(big, 'n');
    const kk = (hf: Heightfield, x: number, z: number) => Math.round((z - hf.origin[1]) / hf.cellSize) * hf.width + Math.round((x - hf.origin[0]) / hf.cellSize);
    const k2 = kk(withAttr, 4, 2);
    check(Math.abs(withAttr.layer('height')![k2] - 2) < 1e-5, `path width attribute: the 6 m wide curve is flat at its own height 2 m from its centre line (${withAttr.layer('height')![k2].toFixed(4)})`);
    check(same(noAttr.layer('height')!, ones.layer('height')!) && noAttr.layer('height')![k2] === terrain.layer('height')![k2], 'path without a width attribute keeps the node-wide width (1 m: 2 m from the line is untouched)');
  }

  const half: Record<string, NodeSpec> = { ...nodes, m: { type: 'heightfield_layer', in: ['n'], params: { layer: 'mask', expression: 'x < 0 ? 1 : 0' } }, s: { type: 'heightfield_scatter', in: ['m'], params: { density: 6, seed: 3 } } };
  const pts = await geo(half, 's');
  const hm = await field(half, 'm');
  let onSurface = 0, inMask = true, unit = true;
  const P = pts.P, NN = pts.points.get('N')!.data as Float64Array;
  for (let i = 0; i < pts.numPoints; i++) {
    onSurface = Math.max(onSurface, Math.abs(P[i * 3 + 1] - hm.sample(P[i * 3], P[i * 3 + 2])));
    if (P[i * 3] > hm.cellSize * 0.5 + 1e-9) inMask = false;
    if (Math.abs(Math.hypot(NN[i * 3], NN[i * 3 + 1], NN[i * 3 + 2]) - 1) > 1e-6 || NN[i * 3 + 1] <= 0) unit = false;
  }
  const expect = 6 * 2 * 4;
  check(pts.numPoints > expect * 0.85 && pts.numPoints < expect * 1.15, `scatter count ≈ density × masked area (${pts.numPoints}, expected ~${expect})`);
  check(onSurface < 1e-3, `scatter points lie on the surface (max |y − sample| ${onSurface.toExponential(1)})`);
  check(inMask, 'scatter respects the mask (no points where mask = 0)');
  check(unit && pts.points.has('slope') && pts.points.has('height') && pts.points.has('mask'), 'scatter writes unit up-facing N, height, slope, mask');
  const cnt = await geo({ ...half, s: { type: 'heightfield_scatter', in: ['m'], params: { count: 25, relax: false } } }, 's');
  check(cnt.numPoints === 25, 'scatter count overrides density');
  // dogfood 2026-10-15: copied trees lay down on slopes (copy_to_points aims +Z along N) and building lots overlapped.
  // Where does each copy's +Y (a tree's trunk) end up after copy_to_points?
  const { pointTransform } = await import('../src/nodes/copy.ts');
  const trunkDirs = async (align: string) => {
    const g = await geo({ ...half, s: { type: 'heightfield_scatter', in: ['m'], params: { density: 6, seed: 3, align } } }, 's');
    const N = g.points.get('N')!.data as Float64Array;
    let minUp = 1, maxErrN = 0;
    for (let i = 0; i < g.numPoints; i++) {
      const M = pointTransform(g, i), y = [M[4], M[5], M[6]], l = Math.hypot(y[0], y[1], y[2]);
      minUp = Math.min(minUp, y[1] / l);
      maxErrN = Math.max(maxErrN, Math.hypot(y[0] / l - N[i * 3], y[1] / l - N[i * 3 + 1], y[2] / l - N[i * 3 + 2]));
    }
    return { g, minUp, maxErrN };
  };
  const none = await trunkDirs('none'), upright = await trunkDirs('upright'), slope = await trunkDirs('slope');
  check(none.minUp < 0.5 && !none.g.points.has('orient'), `align none (default, Houdini convention): no orient, trunks lie far from vertical (min up ${none.minUp.toFixed(2)})`);
  check(upright.minUp > 1 - 1e-12 && upright.g.numPoints === pts.numPoints, `align upright: every trunk vertical (min up ${upright.minUp.toFixed(6)}), same points`);
  check(slope.maxErrN < 1e-9 && slope.minUp < 1 && slope.minUp > 0.3, `align slope: every trunk along the surface normal (max error ${slope.maxErrN.toExponential(1)}, min up ${slope.minUp.toFixed(2)})`);
  const spaced = await geo({ ...half, s: { type: 'heightfield_scatter', in: ['m'], params: { count: 10, min_distance: 0.6, seed: 5 } } }, 's');
  const SP = spaced.P;
  let minD = Infinity;
  for (let i = 0; i < spaced.numPoints; i++) for (let j = i + 1; j < spaced.numPoints; j++) minD = Math.min(minD, Math.hypot(SP[i * 3] - SP[j * 3], SP[i * 3 + 2] - SP[j * 3 + 2]));
  check(spaced.numPoints === 10 && minD >= 0.6, `scatter min_distance: 10 points, closest pair ${minD.toFixed(3)} m ≥ 0.6 in XZ`);
  const full = await engine.cook({ nodes: { ...half, s: { type: 'heightfield_scatter', in: ['m'], params: { count: 500, min_distance: 0.6, seed: 5 } } }, output: 's' });
  check(full.ok && full.geo!.numPoints < 500 && full.warnings.some((w) => /min_distance 0\.6 m fits \d+ of 500/.test(w.message)), `scatter min_distance on a full mask: fewer points and a warning (${full.geo?.numPoints})`);

  const rs = await field({ ...nodes, r: { type: 'heightfield_resample', in: ['n'], params: { factor: 2 } } }, 'r');
  let rsErr = 0;
  for (let j = 0; j < n.height; j++) for (let i = 0; i < n.width; i++) rsErr = Math.max(rsErr, Math.abs(rs.layer('height')![(2 * j) * rs.width + 2 * i] - n.layer('height')![j * n.width + i]));
  check(rs.width === 81 && rs.height === 81 && rs.cellSize === 0.05 && rsErr < 1e-6, 'resample ×2 keeps the extent and the original samples');
  const ue = await field({ hf: { type: 'heightfield', params: { size: [50, 50], resolution: 0.25 } }, r: { type: 'heightfield_resample', in: ['hf'], params: { samples: [253, 253] } } }, 'r');
  check(ue.width === 253 && ue.height === 253 && Math.abs(ue.sizeX - 50) < 1e-9, 'resample to an Unreal size (253 × 253) over the same 50 m');

  const tr = await field({ ...nodes, t: { type: 'heightfield_transform', in: ['n'], params: { translate: [5, 1, -2], height_scale: 2 } } }, 't');
  check(Math.abs(tr.center[0] - 5) < 1e-9 && Math.abs(tr.center[1] + 2) < 1e-9 && Math.abs(tr.sample(5.3, -1.6) - (2 * n.sample(0.3, 0.4) + 1)) < 1e-5, 'transform: translate moves the grid and raises; height_scale scales');
  const rot = await field({ ...nodes, t: { type: 'heightfield_transform', in: ['n'], params: { rotate: 90 } } }, 't');
  // R_y(90°): (x, z) → (z, −x); a point p of the result samples the source at R⁻¹ p = (−z, x)
  check(Math.abs(rot.sample(0.7, -0.4) - n.sample(0.4, 0.7)) < 1e-6, 'transform rotate 90° re-grids the layers');
  const gen = await field({ ...nodes, t: { type: 'transform', in: ['n'], params: { translate: [1, 2, 3], scale: [2, 1, 2] } } }, 't');
  check(Math.abs(gen.cellSize - 0.2) < 1e-12 && Math.abs(gen.center[0] - 1) < 1e-9 && Math.abs(gen.sample(1 + 0.6, 3 + 0.8) - (n.sample(0.3, 0.4) + 2)) < 1e-5, 'the generic transform node moves and scales heightfields');
  const mir = await field({ ...nodes, t: { type: 'transform', in: ['n'], params: { scale: [-1, 1, 1] } } }, 't');
  check(Math.abs(mir.sample(0.7, 0.3) - n.sample(-0.7, 0.3)) < 1e-6, 'a mirroring transform mirrors the heightfield (volumes are no longer skipped)');
  const sdfMir = await geo({ s: { type: 'sdf_shape', params: { shape: 'sphere', radius: 0.5, center: [1, 0, 0] } }, t: { type: 'transform', in: ['s'], params: { scale: [-1, 1, 1] } } }, 't');
  const sv = sdfMir.volumes[0];
  check(sv.kind === 'sdf' && sv.sample(-1, 0, 0) < -0.4 && sv.sample(1, 0, 0) > 0.4, 'a mirroring transform mirrors SDF volumes too');

  const sdf = await geo({ ...nodes, s: { type: 'heightfield_to_sdf', in: ['n'] } }, 's');
  const vol = sdf.volumes[0];
  const above = vol.kind === 'sdf' ? vol.sample(0.3, n.sample(0.3, 0.2) + 0.5, 0.2) : NaN, below = vol.kind === 'sdf' ? vol.sample(0.3, n.sample(0.3, 0.2) - 0.5, 0.2) : NaN;
  const onSurf = vol.kind === 'sdf' ? vol.sample(0.3, n.sample(0.3, 0.2), 0.2) : NaN;
  check(above > 0.05 && below < -0.05 && Math.abs(onSurf) < 1e-6, `to_sdf: positive above the surface, negative below, 0 on it (${above.toFixed(3)}, ${below.toFixed(3)})`);
  const solid = await geo({ ...nodes, s: { type: 'heightfield_to_sdf', in: ['n'] }, m: { type: 'sdf_to_mesh', in: ['s'], params: { divisions: 48 } } }, 'm');
  check(topologyReport(solid).closed && solid.bbox().max[1] > 0.2, 'to_sdf → sdf_to_mesh gives a watertight terrain block');
}

// ---------------------------------------------------------------- sampling: bilinear vs Unreal Landscape triangles
section('sampling: bilinear and unreal_triangles');
{
  // 4 × 3 samples (rows j = 0..2, columns i = 0..3), cell 2 m: cell (0,0) twisted, cell (1,0) planar, the rest random
  // cell (0,0): 0 + 0 − 1 − 4 = −5; cell (1,0): 1 + 2 − 3 − 0 = 0
  const hf = new Heightfield(4, 3, 2, [10, -5]);
  hf.writable('height').set([0, 1, 3, 2, 4, 0, 2, 5, 2, 2, 0, 1]);
  const H = hf.layer('height')!;
  const at = (i: number, j: number) => H[j * 4 + i];
  const tw = (i: number, j: number) => at(i, j) + at(i + 1, j + 1) - at(i + 1, j) - at(i, j + 1);
  const X = (fx: number) => 10 + fx * 2, Z = (fz: number) => -5 + fz * 2;
  let samples = 0, edges = 0, centres = 0, diag = 0;
  for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) if (hf.sample(X(i), Z(j)) === at(i, j) && hf.sample(X(i), Z(j), 'unreal_triangles') === at(i, j)) samples++;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) {
    for (const t of [0.1, 0.37, 0.5, 0.9]) for (const [u, v] of [[t, 0], [t, 1], [0, t], [1, t]]) {
      if (Math.abs(hf.sample(X(i + u), Z(j + v)) - hf.sample(X(i + u), Z(j + v), 'unreal_triangles')) < 1e-12) edges++;
    }
    const c = hf.sample(X(i + 0.5), Z(j + 0.5), 'unreal_triangles') - hf.sample(X(i + 0.5), Z(j + 0.5));
    if (Math.abs(c - tw(i, j) / 4) < 1e-12) centres++;
    // Unreal's diagonal runs (i, j) → (i+1, j+1): linear along it
    const d = hf.sample(X(i + 0.3), Z(j + 0.3), 'unreal_triangles');
    if (Math.abs(d - (at(i, j) + (at(i + 1, j + 1) - at(i, j)) * 0.3)) < 1e-12) diag++;
  }
  check(samples === 12, `bilinear and unreal_triangles agree exactly at all 12 samples (${samples})`);
  check(edges === 6 * 16, `… and along every cell edge (${edges}/96 points)`);
  check(centres === 6 && Math.abs(tw(0, 0)) > 1 && tw(1, 0) === 0, 'cell centres differ by exactly a quarter of the cell twist h00 + h11 − h10 − h01 (0 in the planar cell (1,0), not in the twisted cell (0,0))');
  check(diag === 6, 'unreal_triangles is linear along the (i, j) → (i+1, j+1) diagonal of every cell');
  // the triangle below the diagonal (u ≥ v) is (0,0) (1,0) (1,1), above it (0,0) (0,1) (1,1)
  const lo = hf.sample(X(0.75), Z(0.25), 'unreal_triangles'), up = hf.sample(X(0.25), Z(0.75), 'unreal_triangles');
  check(Math.abs(lo - (at(0, 0) + (at(1, 0) - at(0, 0)) * 0.75 + (at(1, 1) - at(1, 0)) * 0.25)) < 1e-12 && Math.abs(up - (at(0, 0) + (at(0, 1) - at(0, 0)) * 0.75 + (at(1, 1) - at(0, 1)) * 0.25)) < 1e-12,
    'below the diagonal the triangle (0,0)(1,0)(1,1), above it (0,0)(0,1)(1,1)');

  // heightfield_scatter: same XZ in both modes; Y differs only in twisted cells; unreal_triangles Y = vertical rays on
  // heightfield_to_mesh (its quads are triangulated along the same diagonal)
  const base = { h: { type: 'heightfield', params: { size: [20, 20], resolution: 1 } }, n: { type: 'heightfield_noise', in: ['h'], params: { amplitude: 3, element_size: 6 } } };
  const sb = await geo({ ...base, s: { type: 'heightfield_scatter', in: ['n'], params: { count: 3000, mask_layer: '' } } }, 's');
  const su = await geo({ ...base, s: { type: 'heightfield_scatter', in: ['n'], params: { count: 3000, mask_layer: '', sample: 'unreal_triangles' } } }, 's');
  const nf = await field(base, 'n');
  const mesh = await geo({ ...base, m: { type: 'heightfield_to_mesh', in: ['n'] } }, 'm');
  const bvh = new TriBVH(mesh), NH = nf.layer('height')!;
  let sameXZ = sb.numPoints === su.numPoints, onMesh = 0, offMesh = 0, outside = 0, diffInPlanar = 0;
  for (let k = 0; k < su.numPoints; k++) {
    const x = su.P[k * 3], y = su.P[k * 3 + 1], z = su.P[k * 3 + 2];
    if (x !== sb.P[k * 3] || z !== sb.P[k * 3 + 2]) sameXZ = false;
    const hit = bvh.raycast(x, 100, z, 0, -1, 0, Infinity, 0);
    if (hit) { onMesh = Math.max(onMesh, Math.abs(100 - hit.t - y)); offMesh = Math.max(offMesh, Math.abs(100 - hit.t - sb.P[k * 3 + 1])); } else outside++;
    const fx = nf.fx(x), fz = nf.fz(z), i = Math.min(nf.width - 2, Math.floor(fx)), j = Math.min(nf.height - 2, Math.floor(fz)), q = j * nf.width + i;
    if (Math.abs(NH[q] + NH[q + nf.width + 1] - NH[q + 1] - NH[q + nf.width]) < 1e-9 && Math.abs(y - sb.P[k * 3 + 1]) > 1e-9) diffInPlanar++;
  }
  check(sameXZ, 'heightfield_scatter: unreal_triangles moves no point sideways (same XZ as bilinear)');
  check(outside === 0 && onMesh < 1e-9 && offMesh > 1e-3, `unreal_triangles Y = the triangulated heightfield_to_mesh surface (max ${onMesh.toExponential(1)} m); bilinear is off it by up to ${offMesh.toFixed(4)} m`);
  check(diffInPlanar === 0, 'the modes differ only in twisted cells');
  // project_curve onto the heightfield (vertical rays) follows the chosen surface too
  const crv = { c: { type: 'curve', params: { points: [[-7.3, 10, -6.1], [6.7, 10, 5.2]] } } };
  const pu = await geo({ ...base, ...crv, p: { type: 'project_curve', in: ['c', 'n'], params: { spacing: 0.37, sample: 'unreal_triangles' } } }, 'p');
  let curveErr = 0;
  for (let k = 0; k < pu.numPoints; k++) curveErr = Math.max(curveErr, Math.abs(pu.P[k * 3 + 1] - nf.sample(pu.P[k * 3], pu.P[k * 3 + 2], 'unreal_triangles')));
  check(pu.numPoints > 30 && curveErr < 1e-12, `project_curve sample unreal_triangles puts the curve on the Unreal surface (${pu.numPoints} points)`);
}

// ---------------------------------------------------------------- PNG decoder, export, import
section('heightmap export and PNG decoding');
{
  const g = await geo({ hf: HF, n: NOISE(8, { range: 'positive' }), m: { type: 'heightfield_mask_by_feature', in: ['n'], params: { min_angle: 15 } } }, 'm');
  const hf = heightfieldsOf(g)[0];
  const H = hf.layer('height')!;
  const st = { min: Math.min(...H), max: Math.max(...H) };
  const res = heightmapExport(g, 'png16', { deflate: (d) => zlib.deflateSync(d) });
  const img = decodePNG(res.files[0].bytes);
  check(img.width === hf.width && img.height === hf.height && img.channels === 1 && img.bitDepth === 16, 'png16: a 16-bit grey PNG of the field size');
  const span = st.max - st.min;
  let rt = 0;
  for (let k = 0; k < H.length; k++) rt = Math.max(rt, Math.abs(st.min + (img.data[k] / 65535) * span - H[k]));
  check(rt <= span / 65535 + 1e-6, `png16 round trip within 1/65535 of the range (max error ${rt.toExponential(2)}, step ${(span / 65535).toExponential(2)})`);
  const side = JSON.parse(new TextDecoder().decode(res.files[1].bytes));
  check(res.files[1].kind === 'sidecar' && side.height_min === st.min && side.height_max === st.max, 'sidecar records height_min / height_max');
  check(Math.abs(side.unreal.scale[2] - (span * 12800) / 65535) < 1e-5 && side.unreal.scale[0] === 10, `sidecar Unreal Z scale = range × 12800 / 65535 (${side.unreal.scale[2]}), XY = cell × 100 cm`);
  const zcm = (v: number) => side.unreal.location_cm[2] + ((v - 32768) * side.unreal.scale[2]) / 128;
  check(Math.abs(zcm(0) - st.min * 100) < 0.01 && Math.abs(zcm(65535) - st.max * 100) < 0.01, 'Unreal location/scale map 0 → height_min and 65535 → height_max (cm)');
  const stored = heightmapExport(g, 'png16');
  check(same(decodePNG(stored.files[0].bytes).data, img.data), 'png16 without a compressor (stored zlib blocks) decodes the same');
  const fixed = heightmapExport(g, 'png16', { heightMin: -1, heightMax: 3 });
  check(JSON.parse(new TextDecoder().decode(fixed.files[1].bytes)).height_min === -1, 'a fixed height range is honoured');
  const r16 = heightmapExport(g, 'r16');
  check(r16.files[0].bytes.length === hf.width * hf.height * 2, `r16 size = w × h × 2 (${r16.files[0].bytes.length})`);
  const q = quantize16(H, st.min, st.max), rb = r16.files[0].bytes;
  let r16ok = true;
  for (let k = 0; k < q.length; k++) if ((rb[k * 2] | (rb[k * 2 + 1] << 8)) !== q[k]) r16ok = false;
  check(r16ok, 'r16 is little-endian uint16, row-major');
  const masks = heightmapExport(g, 'mask_png', { layers: ['mask', 'height'] });
  const mi = decodePNG(masks.files[0].bytes);
  check(masks.files.length === 2 && mi.bitDepth === 8 && mi.channels === 1 && mi.data[0] === Math.round(Math.max(0, Math.min(1, hf.layer('mask')![0])) * 255), 'mask_png: one 8-bit grey PNG per layer');
  check(heightmapPaths('out/t.png', masks.files).join() === 'out/t_mask.png,out/t_height.png' && heightmapPaths('out/t.png', res.files).join() === 'out/t.png,out/t.json', 'output paths: sidecar .json, one file per mask layer');
  check(exportGeometry(g, 'png16').length === stored.files[0].bytes.length, 'exportGeometry png16 wiring');
  const js = heightfieldsOf(importGeometry(exportGeometry(g, 'json'), 'json'));
  check(js.length === 1 && js[0].width === hf.width && js[0].cellSize === hf.cellSize && [...hf.layers].every(([k, a]) => same(js[0].layer(k)!, a)), 'json export/import keeps heightfields losslessly');
  let msg = '';
  try { exportGeometry(new Geometry({ positions: [0, 0, 0] }), 'png16'); } catch (e: any) { msg = e.message; }
  check(/no heightfield/.test(msg), `export of a geometry without a heightfield gives a clear error ("${msg.slice(0, 60)}…")`);

  // PNG decoder on other encodings
  const rgba = new Uint8Array(7 * 5 * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37) & 255;
  for (const level of [0, 1, 9]) {
    const png = encodePNG(rgba, 7, 5, (d) => zlib.deflateSync(d, { level }));
    const d = decodePNG(png);
    check(d.channels === 4 && same(d.data, rgba), `decode RGBA8 PNG (zlib level ${level})`);
  }
  check(same(inflateZlib(zlib.deflateSync(Buffer.from('heightfield '.repeat(500)))), new TextEncoder().encode('heightfield '.repeat(500))), 'inflate: repeated text (back references)');
  check(same(inflateZlib(zlibStored(rgba)), rgba), 'inflate: stored blocks');
  const big = new Uint8Array(200000);
  for (let i = 0; i < big.length; i++) big[i] = (i * i) >> 7 & 255;
  check(same(inflateZlib(zlibStored(big)), big) && same(inflateZlib(zlib.deflateSync(big)), big), 'inflate: multi-block stored and dynamic Huffman data');
  const g8 = new Uint8Array(9 * 3);
  for (let i = 0; i < g8.length; i++) g8[i] = i * 9;
  check(same(pngChannel(decodePNG(encodeGreyPNG(g8, 9, 3, 8)), 'luminance'), Array.from(g8, (v) => Math.fround(v / 255))), 'decode 8-bit grey; pngChannel → 0..1');
  let bad = '';
  try { decodePNG(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])); } catch (e: any) { bad = e.message; }
  check(/not a PNG/.test(bad), 'decoder rejects non-PNG data');

  // from_image round trip through a file, using the sidecar numbers
  const file = path.join(tmp, 'hm.png');
  fs.writeFileSync(file, res.files[0].bytes);
  const back = await field({ im: { type: 'heightfield_from_image', params: { path: file, resolution: hf.cellSize, height_min: side.height_min, height_max: side.height_max } } }, 'im');
  check(back.width === hf.width && back.height === hf.height && maxDiff(back.layer('height')!, H) <= span / 65535 + 1e-5, 'heightfield_from_image(export png16) reproduces the field');
  const into = await field({ hf: HF, im: { type: 'heightfield_from_image', in: ['hf'], params: { path: file, layer: 'snow', height_min: 0, height_max: 1, size: [4, 4] } } }, 'im');
  check(into.layer('snow')!.length === into.count && into.layers.has('height') && maxDiff(into.layer('snow')!, Array.from(H, (v) => (v - st.min) / span)) < 1e-4, 'from_image into an existing field writes the named layer (the image lying at size/center: here exactly over the field)');
  const stretched = await field({ hf: HF, im: { type: 'heightfield_from_image', in: ['hf'], params: { path: file, layer: 'snow', height_min: 0, height_max: 1, fit: 'field' } } }, 'im');
  check(maxDiff(stretched.layer('snow')!, into.layer('snow')!) < 1e-6, 'from_image fit field stretches the image over the connected field whatever size says');
  // a field larger than the image: samples outside it keep the layer, inside they read the image at their world X/Z
  const wide = await field({ hf: { type: 'heightfield', params: { size: [6, 6], resolution: 0.1 } }, base: { type: 'heightfield_layer', in: ['hf'], params: { layer: 'snow', operation: 'fill', value: 7 } }, im: { type: 'heightfield_from_image', in: ['base'], params: { path: file, layer: 'snow', height_min: 0, height_max: 1, size: [4, 4], center: [0.5, 0, 0] } } }, 'im');
  let placedErr = 0, kept = true;
  for (let j = 0; j < wide.height; j++) for (let i = 0; i < wide.width; i++) {
    const x = wide.x(i), z = wide.z(j), v = wide.layer('snow')![j * wide.width + i];
    if (Math.abs(x - 0.5) <= 2 + 1e-9 && Math.abs(z) <= 2 + 1e-9) placedErr = Math.max(placedErr, Math.abs(v - (hf.sample(x - 0.5, z) - st.min) / span));
    else if (v !== 7) kept = false;
  }
  check(placedErr < 1e-3 && kept, `from_image fit world: inside the image each sample reads it at its X/Z (max error ${placedErr.toExponential(1)}), outside the layer is kept`);
  check(/does not overlap/.test((await engine.cook({ nodes: { hf: HF, im: { type: 'heightfield_from_image', in: ['hf'], params: { path: file, layer: 'snow', center: [100, 0, 0], size: [4, 4] } } }, output: 'im' })).warnings.map((w) => w.message).join()), 'from_image warns when the image lies off the field');
  check(/cannot read/.test(await cookErr({ im: { type: 'heightfield_from_image', params: { path: path.join(tmp, 'missing.png') } } }, 'im')), 'from_image: a missing file is a clear error');
}

// ---------------------------------------------------------------- render, inspect, fingerprint, MCP
section('render, inspect, fingerprints, MCP export');
{
  const nodes: Record<string, NodeSpec> = { hf: HF, n: NOISE(2), m: { type: 'heightfield_mask_by_feature', in: ['n'], params: { min_angle: 20 } } };
  const g = await geo(nodes, 'm');
  const img = renderGeometry(g, { views: ['top'], size: 128 });
  let lo = 255, hi = 0;
  for (let y = 40; y < 90; y++) for (let x = 40; x < 90; x++) { const v = img.rgba[(y * img.width + x) * 4]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  check(!img.notes.some((n) => /SDF/.test(n)) && hi - lo > 40, 'render draws a heightfield as its shaded preview mesh (mask in red)');
  const lay = renderGeometry(g, { views: ['top'], size: 128, colorBy: 'mask' });
  check(lay.notes.some((n) => /color by mask/.test(n)), 'render color_by a layer');
  // a field larger than heightfieldRes (256 quads per side) is drawn decimated, and the render says so
  check(img.height === 128 + 22 && !img.notes.some((n) => /shown at/.test(n)), 'a 41 × 41 field renders in full: one footer line, no note');
  const big = await geo({ hf: { type: 'heightfield', params: { size: [64, 32], samples: [513, 257] } } }, 'hf');
  const dec = renderGeometry(big, { views: ['top'], size: 128 });
  const all = renderGeometry(big, { views: ['top'], size: 128, heightfieldRes: Infinity });
  const half = renderGeometry(big, { views: ['top'], size: 128, heightfieldRes: 128 });
  check(dec.notes[0] === 'heightfield "heightfield" shown at 257×129 of 513×257 samples (1 in 2 per side); heightfield_res "full" (CLI --heightfield-res full) draws every sample'
    && dec.height === 128 + 22 + 16, `decimated heightfield: a note and a second footer line (${dec.notes[0]})`);
  check(!all.notes.some((n) => /shown at/.test(n)) && all.height === 128 + 22 && half.notes.some((n) => /shown at 129×65 of 513×257 samples \(1 in 4 per side\)/.test(n)),
    'heightfieldRes: Infinity draws every sample, a smaller value decimates further');
  const quiet = renderGeometry(big, { views: ['top'], size: 128, annotate: false });
  check(quiet.notes.some((n) => /shown at 257×129/.test(n)) && quiet.height === 128 + 22, 'annotate: false keeps the single footer line (the note stays in the notes)');
  const s = summarize(g);
  check(/1 heightfield\(s\)/.test(s) && /heightfield "heightfield": 41×41 samples, cell 0.10 m/.test(s) && /mask \[/.test(s), 'inspect summary lists the heightfield and its layers');
  const fp1 = fingerprint(g), fp2 = fingerprint(g.clone());
  check(JSON.stringify(fp1) === JSON.stringify(fp2) && !!fp1.volumes?.[0].layers?.mask, 'fingerprint: grid + per-layer hashes, stable over clone');
  const c = g.clone();
  const hf = heightfieldsOf(c)[0];
  hf.writable('mask')[100] += 0.5;
  const fp3 = fingerprint(c);
  check(fp3.volumes![0].layers!.mask !== fp1.volumes![0].layers!.mask && fp3.volumes![0].layers!.height === fp1.volumes![0].layers!.height, 'fingerprint changes when (only) a layer changes');

  const wsDir = path.join(tmp, 'ws');
  const ws = new Session(wsDir, engine);
  ws.load();
  const tools = makeTools(ws);
  const call = async (name: string, a: any) => {
    const r = await tools.find((t) => t.name === name)!.run(a);
    return { txt: r.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n'), isError: !!r.isError };
  };
  const b = await call('build', { graph: { nodes, output: 'm' } });
  check(!b.isError && /heightfield "heightfield"/.test(b.txt), 'MCP build summary lists the heightfield');
  const ex = await call('export', { path: 'exports/terrain.png' });
  check(!ex.isError && fs.existsSync(path.join(wsDir, 'exports', 'terrain.png')) && fs.existsSync(path.join(wsDir, 'exports', 'terrain.json')) && /Unreal: scale/.test(ex.txt), 'MCP export .png → png16 + JSON sidecar with the Unreal numbers');
  const exr = await call('export', { path: 'exports/terrain.r16' });
  check(!exr.isError && fs.statSync(path.join(wsDir, 'exports', 'terrain.r16')).size === 41 * 41 * 2, 'MCP export .r16');
  const exm = await call('export', { path: 'exports/w.png', format: 'mask_png', layers: ['mask', 'height'] });
  check(!exm.isError && fs.existsSync(path.join(wsDir, 'exports', 'w_mask.png')) && fs.existsSync(path.join(wsDir, 'exports', 'w_height.png')), 'MCP export mask_png writes one PNG per layer');
  await call('build', { graph: { nodes: { s: { type: 'sphere' } } } });
  let threw = '';
  try { await call('export', { path: 'exports/nope.png' }); } catch (e: any) { threw = e.message; }
  check(/no heightfield/.test(threw), 'MCP export png16 of a mesh: clear error');
  const dt = distanceTransform(Uint8Array.from([0, 0, 1, 0, 0]), 5, 1);
  check(same(dt.d2, [4, 1, 0, 1, 4]) && same(dt.nearest, [2, 2, 2, 2, 2]), 'distance transform (exact, with nearest site)');
}

section('heightfield_to_mesh base');
{
  const { primNormals, triangulate } = await import('../src/core/topology.ts');
  const nodes: Record<string, NodeSpec> = {
    hf: { type: 'heightfield', params: { size: [17, 10], resolution: 1 } },
    n: NOISE(4, { element_size: 6 }),
    low: { type: 'heightfield_layer', in: ['n'], params: { expression: 'value - (x === 0.5 && z === 0 ? 3 : 0)' } },
    field: { type: 'heightfield_layer', in: ['low'], params: { layer: 'pscale', expression: 'x + z + 15' } },
  };
  const mesh = (params: NodeSpec['params'], input = 'field'): NodeSpec =>
    ({ type: 'heightfield_to_mesh', in: [input], params: { color: 'terrain', ...params } });
  const omitted = await geo({ ...nodes, m: mesh({}) }, 'm');
  const open = await geo({ ...nodes, m: mesh({ base: 0 }) }, 'm');
  check(JSON.stringify(fingerprint(omitted)) === JSON.stringify(fingerprint(open)), 'base 0 and the omitted parameter give identical geometry');

  const hf = await field(nodes, 'field');
  const bottomY = Math.min(...hf.read('height')) - 5;
  const block = await geo({ ...nodes, m: mesh({ base: 5 }) }, 'm');
  const np = hf.width * hf.height, nq = open.numPrims, walls = 2 * (hf.width + hf.height - 2);
  const baseGroup = block.primGroups.get('base');
  check(open.numPoints === np && open.points.names().every((name) => {
    const a = open.points.get(name)!, b = block.points.get(name)!;
    const data = a.data as Float64Array;
    return a.type === b.type && a.size === b.size && same(data, (b.data as Float64Array).subarray(0, data.length));
  }) && same(open.vertexPoint, block.vertexPoint.subarray(0, open.numVertices)) &&
    same(open.primStart, block.primStart.subarray(0, nq + 1)) &&
    same(open.primClosed, block.primClosed.subarray(0, nq)), 'the first points, their attributes and the quads match the open sheet');
  check(Math.abs(block.bbox().min[1] - bottomY) < 1e-6, 'the base sits 5 m below the lowest sample');
  check(block.numPrims === nq + walls + 1 && !!baseGroup && baseGroup.every((on, p) => on === Number(p >= nq)) &&
    block.vertexPoint.subarray(open.numVertices).every((p) => p >= np), 'only the added prims are in group base and they have their own points');

  const normals = primNormals(block), pointNormals = block.points.get('N')!.data as Float64Array;
  const uv = block.points.get('uv')!.data as Float64Array, layer = block.points.get('pscale')!.data as Float64Array;
  const [cx, cz] = hf.center;
  const sourceByXZ = new Map<string, number>();
  const xz = (g: Geometry, p: number) => `${g.P[p * 3]},${g.P[p * 3 + 2]}`;
  for (let p = 0; p < np; p++) sourceByXZ.set(xz(open, p), p);
  let wallNormals = true, wallUVs = true, wallLayers = true;
  for (let prim = nq; prim < nq + walls; prim++) {
    const pts = block.primPoints(prim), normal = normals.subarray(prim * 3, prim * 3 + 3);
    const first = pts[0] * 3;
    wallNormals &&= normal[1] === 0 && normal[0] * (block.P[first] - cx) + normal[2] * (block.P[first + 2] - cz) > 0 &&
      pts.every((p) => same(normal, pointNormals.subarray(p * 3, p * 3 + 3)));
    wallUVs &&= uv[first] < uv[pts[1] * 3] && pts.every((p) =>
      uv[p * 3] >= 0 && uv[p * 3] <= 1 && uv[p * 3 + 1] === (block.P[p * 3 + 1] === bottomY ? 0 : 1));
    wallLayers &&= pts.every((p) => layer[p] === layer[sourceByXZ.get(xz(block, p))!]);
  }
  const cap = block.primPoints(nq + walls);
  check(wallNormals && same(normals.subarray((nq + walls) * 3), [0, -1, 0]) &&
    cap.every((p) => block.P[p * 3 + 1] === bottomY && same(pointNormals.subarray(p * 3, p * 3 + 3), [0, -1, 0])),
    'all wall face and point normals face horizontally outward and the flat bottom faces down');
  check(wallLayers && cap.every((p) => layer[p] === 0), 'wall layers match the rim samples and bottom layers are zero');
  check(wallUVs && cap.every((p) => {
    const t = sourceByXZ.get(xz(block, p))! * 3;
    return same(uv.subarray(p * 3, p * 3 + 3), uv.subarray(t, t + 3));
  }), 'wall UVs run around the rim and up from the floor, and cap UVs span the field extent');

  // Check all triangle edges by position so the split normals at the rim, corners and floor can meet.
  const closed = (g: Geometry) => {
    const { tris } = triangulate(g);
    const edges = new Map<string, { count: number; direction: number }>();
    for (let k = 0; k < tris.length; k += 3) {
      const pts = [0, 1, 2].map((i) => {
        const p = g.vertexPoint[tris[k + i]] * 3;
        return g.P.subarray(p, p + 3).join(',');
      });
      for (let i = 0; i < 3; i++) {
        const a = pts[i], b = pts[(i + 1) % 3];
        if (a === b) return false;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        const edge = edges.get(key) ?? { count: 0, direction: 0 };
        edge.count++;
        edge.direction += a < b ? 1 : -1;
        edges.set(key, edge);
      }
    }
    return edges.size > 0 && [...edges.values()].every((e) => e.count === 2 && e.direction === 0);
  };
  check(closed(block), 'every terrain border edge meets a wall at the same positions and the triangulated block is closed');
  const decimated = await geo({ ...nodes, m: mesh({ base: 5, step: 4 }) }, 'm');
  check(decimated.primGroups.get('base')?.filter(Boolean).length === 17 && closed(decimated) &&
    Math.abs(decimated.bbox().min[1] - bottomY) < 1e-6, 'step 4 closes the decimated rim and uses the lowest full-resolution sample');

  const colour = block.points.get('Cd')!.data as Float64Array, earth = colour.subarray(np * 3, np * 3 + 3);
  check(colour.subarray(0, np * 3).some((v, i) => v !== earth[i % 3]) &&
    colour.subarray(np * 3).every((v, i) => v === earth[i % 3]), 'the base has one cut-earth Cd distinct from the terrain');
  const plainBlock = await geo({ ...nodes, m: mesh({ base: 5, layers: false, normals: false, uv: false, color: 'none' }) }, 'm');
  check(plainBlock.points.names().join() === 'P' && closed(plainBlock), 'a closed block also works with all optional attributes disabled');

  const two: Record<string, NodeSpec> = {
    ...nodes,
    other: { type: 'heightfield', params: { size: [2, 3], resolution: 1, center: [30, 0, 4], height: 12 } },
    both: { type: 'merge', in: ['field', 'other'] },
    m: mesh({ base: 5 }, 'both'),
  };
  const pair = await geo(two, 'm');
  check(pair.primGroups.get('base')?.filter(Boolean).length === walls + 1 + 11 && closed(pair) &&
    pair.P[np * 3 + 4] === bottomY && pair.P[(block.numPoints + 12) * 3 + 4] === 7,
    'two input heightfields each get a closed block at their own height');
}

console.log(`\nheightfield: ${pass} passed, ${fail} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
