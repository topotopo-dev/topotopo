// Renderer overlays: every option renders at the expected size, and pixel probes confirm each feature
// (edge overlays, section caps incl. inside-out, clip, glyphs, labels, legends, shading, views, footer).
//   node test/render.ts
import { createHash } from 'node:crypto';
import '../src/nodes/index.ts';
import { Engine } from '../src/graph/engine.ts';
import { createNodeHost } from '../src/host/node.ts';
import { Geometry } from '../src/core/geometry.ts';
import { dist, length, scale } from '../src/core/math.ts';
import { packedFromMatrices } from '../src/core/packed.ts';
import { curvatureCombs, parseViews, readUnderlay, renderGeometry } from '../src/render/raster.ts';
import type { RenderOptions, RenderResult, UnderlayImage as UnderlayImageT } from '../src/render/raster.ts';
import { renderArgs } from '../src/render/options.ts';
import { windingGrid } from '../src/render/section.ts';
import { LabelPlacer } from '../src/render/overlay.ts';
import type { GraphSpec } from '../src/graph/types.ts';

const engine = new Engine(createNodeHost());
await engine.init();
let fail = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fail++; };
const cook = async (nodes: GraphSpec['nodes'], output = 'out') => {
  const r = await engine.cook({ nodes, output });
  if (!r.ok || !r.geo) throw new Error(`cook failed: ${r.errors.map((e) => `[${e.node}] ${e.message}`).join('; ')}`);
  return r.geo;
};
const render = (g: Geometry, o: RenderOptions) => renderGeometry(g, o);
type RGB = [number, number, number];
const px = (r: RenderResult, x: number, y: number): RGB => { const i = (y * r.width + x) * 4; return [r.rgba[i], r.rgba[i + 1], r.rgba[i + 2]]; };
const count = (r: RenderResult, pred: (c: RGB) => boolean, x0 = 0, y0 = 0, x1 = r.width, y1 = r.height) => {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (pred(px(r, x, y))) n++;
  return n;
};
/** pixels where b differs from a by more than t (sum of channel differences) */
const diff = (a: RenderResult, b: RenderResult, t = 30, x0 = 0, y0 = 0, x1 = a.width, y1 = a.height) => {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = px(a, x, y), q = px(b, x, y);
    if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > t) n++;
  }
  return n;
};
const same = (a: RenderResult, b: RenderResult) => a.width === b.width && a.height === b.height && Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0;
const isCut = ([r, g, b]: RGB) => r > 150 && r - g > 60 && r - b > 80 && g - b > 10; // not the grid's red axis
const isFlipCut = ([r, g, b]: RGB) => b > 140 && b - r > 80 && b - g > 50;
const isCyan = ([r, g, b]: RGB) => b > 190 && g > 190 && r < 150;
const isPink = ([r, g, b]: RGB) => r > 200 && g < 140 && b > 110;
const isYellow = ([r, g, b]: RGB) => r > 200 && g > 170 && b < 140;
const note = (r: RenderResult, re: RegExp) => r.notes.some((n) => re.test(n));
const T = 200, FOOT = 22, FOOT2 = 38; // tile size used below; footer height without / with the overlay line

const box = await cook({ out: { type: 'box' } });
const grid = await cook({ out: { type: 'grid', params: { size: [2, 2], divisions: [2, 2] } } });
const sphere = await cook({ s: { type: 'sphere', params: { type: 'ico', level: 2 } }, out: { type: 'normal', in: ['s'], params: { class: 'point' } } });

// ---------------------------------------------------------------- defaults untouched
{
  const a = render(box, { size: 160 });
  const b = render(box, { size: 160, views: 'quad' as any, wireframe: 'auto', shading: 'default', glyphs: 'none', scale: 1, clip: null, labelAttrib: null });
  check(same(a, b) && a.height === 2 * 160 + 2 + FOOT, `defaults: neutral values of the new options give the same bytes (${a.width}×${a.height})`);
  const c = render(box, { views: ['persp'], size: 160, wireframe: false }), d = render(box, { views: ['persp'], size: 160, wireframe: 'none' });
  check(same(c, d), 'wireframe "none" = wireframe false');
  check(!note(a, /overlays:/), 'no overlay footer line without overlay options');
}

// ---------------------------------------------------------------- views, presets, size, scale, ortho_scale, look_at
{
  const tt = render(box, { views: parseViews('turntable'), size: 150 });
  check(tt.width === 302 && tt.height === 302 + FOOT, `turntable: 4 persp tiles (${tt.width}×${tt.height})`);
  const az = render(box, { azimuth: 90 }), el = render(box, { elevation: 60 });
  check(az.width === 800 && az.height === 800 + FOOT, `azimuth alone gives one 800 px perspective tile (${az.width}×${az.height})`);
  check(el.width === 800 && el.height === 800 + FOOT, `elevation alone gives one 800 px perspective tile (${el.width}×${el.height})`);
  const quad = render(box, { views: parseViews('quad'), azimuth: 90, size: T });
  check(quad.width === 2 * T + 2 && quad.height === 2 * T + 2 + FOOT, `explicit quad with azimuth still gives four tiles (${quad.width}×${quad.height})`);
  const v = parseViews('persp@90,section,quad_uv')!;
  check(v.join(' ') === 'persp@90 section persp uv', `parseViews expands presets inside lists (${v.join(' ')})`);
  let threw = '';
  try { parseViews('sideways'); } catch (e: any) { threw = e.message; }
  check(/unknown view "sideways"/.test(threw), `parseViews rejects unknown views: ${threw.slice(0, 60)}`);
  const s2 = render(box, { views: ['persp'], size: 150, scale: 2 });
  check(s2.width === 300 && s2.height === 300 + 2 * FOOT, `scale 2: 2× tile and footer (${s2.width}×${s2.height})`);
  const s2a = render(box, { views: ['persp'], size: 150, scale: 2, wireframe: 'all' });
  check(s2a.height === 300 + 2 * FOOT2, `scale 2 with an overlay: 2× two-line footer (${s2a.height})`);
  const isObj = (c: RGB) => c[0] > 120 && c[0] - c[2] > 8; // warm grey surface, not the blue-grey background
  const fit = render(box, { views: ['top'], size: T }), wide = render(box, { views: ['top'], size: T, orthoScale: 4 });
  const nf = count(fit, isObj, 0, 0, T, T), nw = count(wide, isObj, 0, 0, T, T);
  check(nf > 3 * nw && nw > 1000, `ortho_scale 4 shows the unit box ~${T / 4} px wide (${nf} → ${nw} pixels)`);
  const longBox = await cook({ out: { type: 'box', params: { size: [1, 1, 6] } } });
  const cropped = render(longBox, { views: ['top'], size: [800, 300], orthoScale: 6.5 });
  const cropNote = cropped.notes.find((s) => s.includes('top view is cropped'));
  check(!!cropNote && /6\.50 m wide × 2\.44 m high.*6\.00 m vertically.*taller size.*ortho_scale of at least 16\b/.test(cropNote),
    `ortho_scale reports vertical cropping in the top view (${cropNote ?? 'no crop note'})`);
  const look = render(box, { views: ['top'], size: T, target: [0.5, 0, 0] });
  let sx = 0, n = 0;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) if (isObj(px(look, x, y))) { sx += x; n++; }
  check(n > 0 && sx / n < T / 2 - 20, `look_at [0.5,0,0] moves the box left of centre (mean x ${(sx / n).toFixed(0)})`);
}

// ---------------------------------------------------------------- edge overlays
{
  const none = render(grid, { views: ['top'], size: T, wireframe: 'none' });
  const all = render(grid, { views: ['top'], size: T, wireframe: 'all' });
  check(all.height === T + FOOT2, `wireframe all: overlay footer line (${all.width}×${all.height})`);
  // the grid's middle edge x = 0 runs down the tile centre: darker there than without the overlay
  let darker = 0;
  for (let y = 30; y < T - 30; y++) for (const x of [T / 2 - 1, T / 2]) { const a = px(none, x, y), b = px(all, x, y); if (a[0] - b[0] > 25) darker++; }
  check(darker > 100, `wireframe all: dark 1 px line along the centre edge (${darker} pixels darker)`);
  let side = 0;
  for (let y = 30; y < T - 30; y++) { const a = px(none, T / 2 + 20, y), b = px(all, T / 2 + 20, y); if (a[0] - b[0] > 25) side++; }
  check(side < 5, `wireframe all: lines are crisp, nothing 20 px off the edge (${side})`);
  const hard = render(box, { views: ['persp'], size: T, wireframe: 'hard' });
  const smooth = render(sphere, { views: ['persp'], size: T, wireframe: 'hard' });
  const cyan = (r: RenderResult) => count(r, isCyan, 0, 40, T, T); // below the legend
  check(cyan(hard) > 150 && cyan(smooth) === 0, `wireframe hard: box edges cyan (${cyan(hard)} px), smooth sphere none (${cyan(smooth)})`);
  check(note(hard, /wire hard>30 12 edges/), `wireframe hard counts the 12 box edges: ${hard.notes.find((x) => x.startsWith('overlays'))}`);
  const crease = await cook({ b: { type: 'box' }, out: { type: 'group', in: ['b'], params: { class: 'edge', name: 'crease_main', pattern: 'p0-1' } } });
  const hc = render(crease, { views: ['persp'], size: T, wireframe: 'hard', hardAngle: 120 });
  check(note(hc, /0 edges \+ 1 crease group/), `wireframe hard: crease edge groups drawn above any angle (${hc.notes.find((x) => x.startsWith('overlays'))})`);
  const open = render(grid, { views: ['persp'], size: T, wireframe: 'boundary' });
  const closed = render(box, { views: ['persp'], size: T, wireframe: 'boundary' });
  check(count(open, isPink, 0, 40, T, T) > 100 && count(closed, isPink, 0, 40, T, T) === 0, `wireframe boundary: open grid border pink (${count(open, isPink, 0, 40, T, T)} px), closed box none`);
  check(note(open, /wire boundary 8 open/), 'wireframe boundary: 8 open edges on a 2×2 grid');
  const eg = await cook({ b: { type: 'box' }, out: { type: 'group', in: ['b'], params: { class: 'edge', name: 'seam', pattern: 'p2-3 p3-7' } } });
  const gplain = render(eg, { views: ['persp'], size: T, wireframe: 'none' }), groups = render(eg, { views: ['persp'], size: T, wireframe: 'groups' });
  check(diff(gplain, groups, 60, 0, 30, T, T) > 40 && note(groups, /wire edge groups \(1\)/), `wireframe groups: edge group drawn (${diff(gplain, groups, 60, 0, 30, T, T)} px) with legend`);
  const nog = render(box, { views: ['persp'], size: T, wireframe: 'groups' });
  check(note(nog, /no edge groups/), 'wireframe groups without edge groups: note');
  let bad = '';
  try { render(box, { wireframe: 'diagonal' as any }); } catch (e: any) { bad = e.message; }
  check(/unknown wireframe "diagonal"/.test(bad), `unknown wireframe mode rejected: ${bad.slice(0, 50)}`);
}

// ---------------------------------------------------------------- points by pscale, point / prim numbers
{
  const pts = (ps: number) => {
    const g = new Geometry({ positions: [0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1] });
    (g.points.add('pscale', 'float', 1).data as Float64Array).fill(ps);
    return g;
  };
  const small = render(pts(0.05), { views: ['top'], size: T, points: true }), big = render(pts(0.2), { views: ['top'], size: T, points: true });
  check(count(big, isYellow) > 3 * count(small, isYellow) && count(small, isYellow) > 20, `points: true sizes markers by pscale (${count(small, isYellow)} → ${count(big, isYellow)} px)`);
  const plain = render(box, { views: ['persp'], size: T });
  const nums = render(box, { views: ['persp'], size: T, pointNumbers: true });
  check(count(nums, isYellow, 0, 24) > 40 && count(plain, isYellow, 0, 24) === 0, `point numbers: yellow labels drawn (${count(nums, isYellow, 0, 24)} px)`);
  const few = render(box, { views: ['persp'], size: T, pointNumbers: true, maxLabels: 3 });
  check(note(few, /point numbers: first 3 of 8 points/) && count(few, isYellow, 0, 24) < count(nums, isYellow, 0, 24), 'max_labels caps point numbers with a note');
  const isLightCyan = ([r, g, b]: RGB) => b > 200 && g > 190 && r > 100 && r < 175;
  const prims = render(box, { views: ['persp'], size: T, primNumbers: true });
  check(count(prims, isLightCyan, 0, 24) > 30, `prim numbers: labels at visible prim centroids (${count(prims, isLightCyan, 0, 24)} px)`);
}

// ---------------------------------------------------------------- section view and clip
{
  const sec = render(box, { views: ['section'], size: T });
  check(sec.width === T && sec.height === T + FOOT2, `section view: ${sec.width}×${sec.height}`);
  check(isCut(px(sec, T / 2, T / 2)), `section: solid box cut colour at the centre ${px(sec, T / 2, T / 2)}`);
  const hollow = await cook({ o: { type: 'box', params: { size: [2, 2, 2] } }, i0: { type: 'box', params: { size: [1.6, 1.6, 1.6] } }, i: { type: 'reverse', in: ['i0'] }, out: { type: 'merge', in: ['o', 'i'] } });
  const hs = render(hollow, { views: ['section'], size: T });
  // section y looks down like the top view: 0.86 × 100 px per unit, the wall spans x 0.8 .. 1.0
  check(!isCut(px(hs, T / 2, T / 2)) && isCut(px(hs, Math.round(T / 2 + 0.9 * 86), T / 2)), `section: hollow box keeps the cavity empty ${px(hs, T / 2, T / 2)} and fills the wall ${px(hs, Math.round(T / 2 + 0.9 * 86), T / 2)}`);
  const inv = await cook({ b: { type: 'box' }, out: { type: 'reverse', in: ['b'] } });
  const is = render(inv, { views: ['section'], size: T });
  check(isFlipCut(px(is, T / 2, T / 2)) && note(is, /inside-out/), `section: inside-out box cut in blue ${px(is, T / 2, T / 2)} with a note`);
  const zsec = render(box, { views: ['section'], size: T, sectionAxis: 'z', sectionOffset: 0.9 });
  check(isCut(px(zsec, T / 2, T / 2)) && note(zsec, /section z=0\.40/), 'section_axis z, section_offset 0.9 → plane z = 0.40');
  const miss = render(box, { views: ['section'], size: T, sectionOffset: 3, sectionAbsolute: true });
  check(!isCut(px(miss, T / 2, T / 2)) && note(miss, /section y=3\.00/), 'section_absolute: plane outside the bbox cuts nothing');
  const pipe = await cook({ out: { type: 'tube', params: { caps: false, height: 2 } } });
  const ps = render(pipe, { views: ['section'], size: T });
  check(!isCut(px(ps, T / 2, T / 2)) && count(ps, isYellow, 0, 24) > 60, `section: open sheet cut drawn as a yellow outline (${count(ps, isYellow, 0, 24)} px), not filled`);
  const two = render(box, { views: ['persp', 'section'], size: T });
  check(two.width === 2 * T + 2 && count(two, isCut, T + 2, 24, 2 * T + 2, T) > 3000 && count(two, isCut, 0, 40, T, T) === 0, 'views persp + section: cut only in the section tile');
  const clip = render(box, { views: ['persp'], size: T, clip: { axis: 'x', offset: 0.5 } });
  const nocap = render(box, { views: ['persp'], size: T, clip: { axis: 'x', offset: 0.5, cap: false } });
  const isBack = ([r, g, b]: RGB) => b - r > 40 && b > 110;
  check(count(clip, isCut) > 1500 && count(nocap, isCut) === 0, `clip: cut capped red (${count(clip, isCut)} px), cap:false leaves it open`);
  check(count(nocap, isBack) > 800, `clip cap:false: the inside shows back faces in blue (${count(nocap, isBack)} px)`);
  const fullBox = render(box, { views: ['persp'], size: T });
  const isSurf = (c: RGB) => c[0] > 100 && c[0] - c[2] > 5;
  check(count(clip, isSurf) < count(fullBox, isSurf), 'clip removes the camera side of the box');
  const xClip = { axis: 'x', offset: 0.5 } as const;
  const rightClip = render(box, { views: ['right'], size: T, clip: xClip });
  const red = count(rightClip, isCut, 0, 0, T, T);
  check(red > T * T / 2, `clip x: a red cap fills most of the right tile (${red} px)`);
  const frontClip = render(box, { views: ['front'], size: T, clip: xClip });
  const frontPlain = render(box, { views: ['front'], size: T });
  const tileBytes = T * T * 4;
  const sameTile = Buffer.compare(frontClip.rgba.subarray(0, tileBytes), frontPlain.rgba.subarray(0, tileBytes)) === 0;
  const noClipNote = frontClip.notes.includes('clip x: cuts the persp views and the views along x (right, left); none is in this render');
  check(sameTile && noClipNote, `clip x: front tile stays identical and explains why (same pixels: ${sameTile}, note: ${noClipNote})`);
  let ax = '';
  try { render(box, { clip: { axis: 'w' as any } }); } catch (e: any) { ax = e.message; }
  check(/unknown clip axis/.test(ax), 'unknown clip axis rejected');
}

// ---------------------------------------------------------------- glyphs
{
  const plain = render(sphere, { views: ['top'], size: T });
  const n = render(sphere, { views: ['top'], size: T, glyphs: 'N', glyphScale: 0.5 });
  // top view: unit sphere radius ≈ 86 px; normals of the rim stick out to ~1.4 → glyph pixels in the ring 1.1R .. 1.4R
  let ring = 0;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const d = Math.hypot(x + 0.5 - T / 2, y + 0.5 - T / 2) / 86;
    if (d > 1.1 && d < 1.4) { const a = px(plain, x, y), b = px(n, x, y); if (Math.abs(a[2] - b[2]) + Math.abs(a[0] - b[0]) > 40) ring++; }
  }
  check(ring > 40, `glyphs N: normals stick out of the silhouette (${ring} px in the ring)`);
  check(note(n, /glyphs n 162\/162/), `glyphs N: one per point: ${n.notes.find((x) => x.startsWith('overlays'))}`);
  const sub = render(sphere, { views: ['top'], size: T, glyphs: 'N', maxGlyphs: 40 });
  check(note(sub, /40 of 162 points shown/), 'max_glyphs subsamples with a note');
  const nofn = render(box, { views: ['persp'], size: T, glyphs: 'N' });
  check(note(nofn, /computed face normals/), 'glyphs N without N: computed face normals');
  const v = await cook({ g: { type: 'grid', params: { size: [2, 2], divisions: [4, 4] } }, out: { type: 'wrangle', in: ['g'], params: { code: '@v = [@P.x * 3, 0, 0]; @orient = [0, 0.3826834, 0, 0.9238795];' } } });
  const vr = render(v, { views: ['top'], size: T, glyphs: 'v' });
  check(note(vr, /glyphs v 25\/25/) && diff(render(v, { views: ['top'], size: T }), vr, 40, 0, 40) > 30, 'glyphs v: drawn, scaled by magnitude');
  const orient = render(v, { views: ['top'], size: T, glyphs: 'orient' });
  const isRed = ([r, g, b]: RGB) => r > 180 && g < 110 && b < 110;
  const isBlue = ([r, g, b]: RGB) => b > 200 && r < 120 && g < 160;
  check(count(orient, isRed, 0, 24) > 10 && count(orient, isBlue, 0, 24) > 10, `glyphs orient: red X and blue Z axes (${count(orient, isRed, 0, 24)}, ${count(orient, isBlue, 0, 24)} px)`);
  const custom = render(v, { views: ['top'], size: T, glyphAttrib: 'v' });
  check(note(custom, /glyphs v/), 'glyph_attrib alone implies glyphs "custom"');
  const missing = render(v, { views: ['top'], size: T, glyphs: 'up' });
  check(note(missing, /no attribute "up"/), 'glyphs on a missing attribute: note');
}

// ---------------------------------------------------------------- curvature combs
{
  const h = Math.SQRT1_2, radius = 2, glyphScale = 0.42;
  const circle = await cook({ out: { type: 'nurbs', params: {
    points: [[2, 0, 0], [2, 2, 0], [0, 2, 0], [-2, 2, 0], [-2, 0, 0], [-2, -2, 0], [0, -2, 0], [2, -2, 0], [2, 0, 0]],
    order: 3, knots: [0, 0, 0, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75, 1, 1, 1], weights: [1, h, 1, h, 1, h, 1, h, 1],
  } } });
  const { curves: [circleComb], peak } = curvatureCombs(circle);
  const step = 2 * radius * Math.sin(Math.PI / 64);
  check(circleComb.samples.length === 65 && Math.abs(peak - 1 / radius) < 1e-10 &&
    circleComb.samples.every(({ point, offset }, i, samples) =>
      offset !== null && dist(scale(offset, glyphScale), scale(point, glyphScale / radius)) < 1e-6 * glyphScale &&
      (i === 0 || Math.abs(dist(point, samples[i - 1].point) - step) < 1e-10)),
  'comb: exact NURBS circle has equal arc-length spacing and equal outward teeth');

  const s = await cook({ out: { type: 'nurbs', params: {
    points: [[-1, -1, 0], [-1 / 3, 1, 0], [1 / 3, -1, 0], [1, 1, 0]], order: 4,
  } } });
  const { curves: [{ samples: sSamples }] } = curvatureCombs(s);
  const mid = sSamples[8];
  check(sSamples.length === 17 && length(mid.point) < 1e-10 && mid.offset === null &&
    sSamples.slice(0, 8).every(({ offset }) => offset && offset[1] > 0) &&
    sSamples.slice(9).every(({ offset }) => offset && offset[1] < 0),
  'comb: NURBS S-curve flips side and has zero tooth at the inflection');

  const opts = { views: ['front' as const], size: T, footer: false, orthoScale: 6, glyphScale };
  const straight = new Geometry({ positions: [0, 0, 0, 1, 0, 0, 2, 0, 0], prims: [[0, 1, 2]], closed: false });
  const { curves: [straightComb] } = curvatureCombs(straight);
  const straightRender = render(straight, { ...opts, glyphs: 'comb' });
  check(straightComb.samples.length === 3 && straightComb.samples.every(({ offset }) => offset === null) &&
    straightRender.notes.includes('glyphs comb: 1 curve, longest tooth 0.00 m = curvature 0.00 /m'),
  'comb: straight polyline is counted and draws no teeth');

  const arc = new Geometry({ positions: Array.from({ length: 7 }, (_, i) => {
    const angle = (i - 3) * 0.015;
    return [radius * Math.sin(angle), radius * Math.cos(angle) + (i === 3 ? 0.001 : 0), 0];
  }).flat(), prims: [[0, 1, 2, 3, 4, 5, 6]], closed: false });
  const { curves: [{ samples: arcSamples }] } = curvatureCombs(arc);
  const teeth = arcSamples.map(({ offset }) => offset ? length(offset) : 0);
  check(teeth[2] > 0 && teeth[4] > 0 && teeth[3] >= 3 * Math.max(teeth[2], teeth[4]),
    'comb: 1 mm nudge in a polyline arc gives a tooth at least three times its neighbours');

  const mesh = render(box, { ...opts, ...renderArgs({ glyphs: 'comb' }) });
  let invalid = '';
  try { render(box, { ...opts, ...renderArgs({ glyphs: 'bogus' }) }); } catch (e) { invalid = (e as Error).message; }
  check(mesh.notes.includes('glyphs comb: no curves to comb (Bezier, NURBS or polylines)') &&
    invalid === 'unknown glyphs "bogus" (use none, N, up, orient, v, custom, comb)',
  'comb: a mesh gives the no-curves note, and an unknown mode lists comb');

  const plain = render(circle, opts), drawn = render(circle, { ...opts, glyphs: 'comb' });
  check(diff(plain, drawn) > 50 && count(drawn, ([r, g, b]) => r === 255 && g === 184 && b === 102) > 50 &&
    count(drawn, ([r, g, b]) => r === 240 && g === 107 && b === 31) > 50 &&
    drawn.notes.includes('glyphs comb: 1 curve, longest tooth 0.42 m = curvature 0.50 /m'),
  'comb: raster shows orange teeth and envelope and reports the curve count and scale');

  const ring = await cook({ out: { type: 'circle', params: { open: true, segments: 24 } } });
  const limited = curvatureCombs(Geometry.merge([ring, circle]), 12);
  check(limited.curves.length === 2 && limited.curves[0].closed &&
    limited.curves[0].samples.every(({ offset }) => offset && Math.abs(length(offset) - 1) < 1e-10) &&
    limited.curves[1].samples.every(({ offset }) => offset && Math.abs(length(offset) - 0.5) < 1e-10) &&
    limited.curves.reduce((sum, c) => sum + c.samples.length, 0) === 12,
  'comb: polyline loop closes, two curves share one scale, and the sample limit is global');

  const packed = packedFromMatrices(circle, [[2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]]);
  check(note(render(packed, { ...opts, orthoScale: 10, glyphs: 'comb' }), /1 curve, longest tooth 0\.42 m = curvature 0\.25 \/m/),
    'comb: packed NURBS curvature is evaluated after the instance transform');
}

// ---------------------------------------------------------------- labels and legends
{
  const g = await cook({ b: { type: 'box', params: { divisions: [2, 2, 2] } }, t: { type: 'group', in: ['b'], params: { name: 'lid', normal: [0, 1, 0], spread_angle: 10 } }, out: { type: 'group', in: ['t'], params: { name: 'corner', class: 'point', pattern: '0' } } });
  const plain = render(g, { views: ['persp'], size: T });
  const lab = render(g, { views: ['persp'], size: T, labelGroups: true });
  check(note(lab, /labels groups \(2\)/), 'label_groups: both groups labelled');
  // legend box: translucent dark panel in the top-right corner
  const dark = count(lab, ([r, gg, b]) => r < 45 && gg < 45 && b < 50, T - 70, 4, T - 4, 30);
  check(dark > 300, `label_groups: legend panel in the top-right corner (${dark} dark px)`);
  check(diff(plain, lab, 60, 0, 40, T, T) > 150, `label_groups: names, borders and points drawn (${diff(plain, lab, 60, 0, 40, T, T)} px)`);
  const nog = render(box, { views: ['persp'], size: T, labelGroups: true });
  check(note(nog, /no point or prim groups/), 'label_groups without groups: note');
  const twoBoxes = await cook({ a: { type: 'box', params: { center: [-2, 0, 0] } }, b: { type: 'box', params: { center: [2, 0, 0] } }, out: { type: 'merge', in: ['a', 'b'] } });
  const p0 = render(twoBoxes, { views: ['front'], size: T }), p1 = render(twoBoxes, { views: ['front'], size: T, labelPieces: true });
  check(diff(p0, p1, 60, 0, 24, T / 2, T) > 20 && diff(p0, p1, 60, T / 2, 24, T, T) > 20 && note(p1, /labels pieces \(2\)/), 'label_pieces: a number on each of the two pieces');
  const named = await cook({ g: { type: 'grid', params: { size: [2, 2], divisions: [4, 4] } }, out: { type: 'wrangle', in: ['g'], params: { run_over: 'prims', code: '@name = @P.x > 0 ? "east" : "west";' } } });
  const la = render(named, { views: ['top'], size: T, labelAttrib: 'name' });
  check(note(la, /labels name \(2\)/) && diff(render(named, { views: ['top'], size: T }), la, 60, 0, 24) > 60, 'label_attrib name: one label per distinct value');
  const lbad = render(named, { views: ['top'], size: T, labelAttrib: 'P' });
  check(note(lbad, /use a string or int attribute/), 'label_attrib on a float vector: note');
  // overlapping labels are skipped, never drawn on top of each other
  const crowd = render(sphere, { views: ['persp'], size: 128, pointNumbers: true });
  check(note(crowd, /labels: \d+ not drawn to avoid overlaps/), `crowded point numbers: skipped with a note (${crowd.notes.find((x) => x.startsWith('labels'))})`);
  // colour legend: gradient bar (viridis purple → yellow) for a numeric color_by
  const h = await cook({ g: { type: 'grid', params: { size: [2, 2], divisions: [8, 8] } }, out: { type: 'wrangle', in: ['g'], params: { code: '@height = @P.x;' } } });
  const leg = render(h, { views: ['top'], size: T, colorBy: 'height', legend: true, zoom: 0.5 });
  const purple = count(leg, ([r, gg, b]) => r < 110 && gg < 60 && b > 60, T - 130, 4, T - 4, 40);
  const yellow = count(leg, ([r, gg, b]) => r > 190 && gg > 180 && b < 90, T - 130, 4, T - 4, 40);
  check(purple > 3 && yellow > 3, `legend: gradient bar from purple (${purple} px) to yellow (${yellow} px)`);
  const noLeg = render(h, { views: ['top'], size: T, colorBy: 'height', zoom: 0.5 });
  check(count(noLeg, ([r, gg, b]) => r > 190 && gg > 180 && b < 90, T - 130, 4, T - 4, 40) === 0, 'no legend without legend:true');
  const cat = render(named, { views: ['top'], size: T, colorBy: 'name', legend: true, zoom: 0.5 });
  check(count(cat, ([r, gg, b]) => r < 45 && gg < 45 && b < 50, T - 80, 4, T - 4, 30) > 200, 'legend: categorical swatches for a string color_by');
}

// ---------------------------------------------------------------- shading
{
  const base = render(sphere, { views: ['persp'], size: T });
  const flat = render(sphere, { views: ['persp'], size: T, shading: 'flat' });
  const mat = render(sphere, { views: ['persp'], size: T, shading: 'matcap' });
  check(diff(base, flat, 12, 0, 24) > 500 && diff(base, mat, 12, 0, 24) > 500, `flat (${diff(base, flat, 12, 0, 24)} px) and matcap (${diff(base, mat, 12, 0, 24)} px) shade differently`);
  // flat: neighbouring pixels inside one facet are identical, smooth shading varies
  let flatSame = 0, smoothSame = 0;
  for (let x = 80; x < 120; x++) { if (px(flat, x, 100).join() === px(flat, x + 1, 100).join()) flatSame++; if (px(base, x, 100).join() === px(base, x + 1, 100).join()) smoothSame++; }
  check(flatSame > smoothSame, `flat shading: constant within facets (${flatSame} vs ${smoothSame} equal neighbours)`);
  const L = await cook({ f: { type: 'box', params: { size: [2, 0.2, 2], center: [0, 0.1, 0] } }, w: { type: 'box', params: { size: [0.2, 1.2, 2], center: [-0.9, 0.6, 0] } }, out: { type: 'merge', in: ['f', 'w'] } });
  const plainL = render(L, { views: ['persp'], size: T }), ao = render(L, { views: ['persp'], size: T, shading: 'ao' });
  let darker = 0, brighter = 0;
  for (let y = 24; y < T; y++) for (let x = 0; x < T; x++) { const a = px(plainL, x, y), b = px(ao, x, y); if (a[0] - b[0] > 12) darker++; if (b[0] - a[0] > 2) brighter++; }
  check(darker > 150 && brighter === 0, `ao: darkens the inner corner of an L (${darker} px darker, ${brighter} brighter)`);
  let sh = '';
  try { render(box, { shading: 'toon' as any }); } catch (e: any) { sh = e.message; }
  check(/unknown shading/.test(sh), 'unknown shading rejected');
}

{
  const dark = await cook({ b: { type: 'box' }, out: { type: 'material', in: ['b'], params: { name: 'paint', base_color: [0.035, 0.09, 0.045] } } });
  const o = { views: ['persp'], size: T, shading: 'matcap', wireframe: false, viewLabels: false, footer: false, grid: false } satisfies RenderOptions;
  const bareClay = render(box, o), paintedClay = render(dark, o);
  const greyClay = render(dark, { ...o, grey: true });
  check(same(greyClay, bareClay), 'matcap grey gives a painted box the same clay as a bare box');
  const hash = createHash('sha256').update(paintedClay.rgba).digest('hex');
  check(hash === 'aee1af8c347e0e074d92042eaac6022bb5801ad9dff004046d95173d740f8b9b', `matcap without grey keeps the painted box pixels (${hash})`);

  const z = { ...o, shading: 'zebra', transparent: true } satisfies RenderOptions;
  const bands = render(sphere, z);
  let black = 0, white = 0;
  for (let i = 0; i < bands.rgba.length; i += 4) {
    if (bands.rgba[i + 3] !== 255) continue;
    if (bands.rgba[i] < 12) black++;
    if (bands.rgba[i] > 243) white++;
  }
  // the bands are horizontal rows of a striped sky, so each column down the sphere crosses several of them
  const columnChanges: number[] = [];
  for (let x = 0; x < bands.width; x++) {
    let height = 0, changes = 0, previous: boolean | undefined;
    for (let y = 0; y < bands.height; y++) {
      const i = (y * bands.width + x) * 4;
      if (bands.rgba[i + 3] !== 255) continue;
      const light = bands.rgba[i] >= 188;
      if (previous !== undefined && light !== previous) changes++;
      previous = light;
      height++;
    }
    if (height > T / 2) columnChanges.push(changes);
  }
  check(black > 2000 && white > 2000, `zebra sphere has broad black and white bands (${black} black, ${white} white pixels)`);
  check(columnChanges.length > 60 && columnChanges.every((n) => n >= 4 && n <= 40),
    `zebra sphere has continuous bands down central columns (${Math.min(...columnChanges)} to ${Math.max(...columnChanges)} changes per column)`);
  const quad = await cook({ out: { type: 'grid', params: { divisions: [1, 1] } } });
  const face = render(quad, { ...z, views: ['top'] });
  const center = px(face, T / 2, T / 2);
  check((center[0] === 0 || center[0] === 255) && count(face, (c) => c[0] === center[0], 60, 60, 140, 140) === 80 * 80,
    'zebra on a face-on quad has one value across the surface');
  const light = await cook({ b: { type: 'box' }, out: { type: 'material', in: ['b'], params: { name: 'paint', base_color: [0.9, 0.15, 0.4] } } });
  check(same(render(dark, z), render(light, z)), 'zebra ignores material base colours');
  const reversed = await cook({ s: { type: 'sphere' }, out: { type: 'reverse', in: ['s'] } });
  const back = render(reversed, z);
  const [r, g, b] = px(back, T / 2, T / 2);
  check(r === g && r === b && r > 32 && r < 210 && note(back, /back faces of closed pieces \(grey\)/), 'zebra shows reversed faces in grey');
}

// ---------------------------------------------------------------- footer and notes
{
  const r = render(box, { views: ['persp'], size: T, wireframe: 'hard' });
  const line2 = count(r, ([rr, g, b]) => b > 150 && b > rr + 30, 0, T + FOOT, T, T + FOOT2);
  check(line2 > 30, `footer line 2 names the overlays (${line2} text px): ${r.notes.find((x) => x.startsWith('overlays'))}`);
  check(note(r, /1 piece {2}· {2}no open edges/), 'footer notes pieces and open edges');
  const flipped = await cook({ s: { type: 'sphere', params: { type: 'ico', level: 2 } }, out: { type: 'reverse', in: ['s'] } });
  const fr = render(flipped, { views: ['persp'], size: T, annotate: true });
  check(note(fr, /back faces of closed pieces/) && note(fr, /back-facing \d+\.\d% of pixels/), 'annotate: back-facing pixels of a flipped sphere reported');
  const off = render(box, { views: ['persp'], size: T, wireframe: 'hard', annotate: false });
  check(off.height === T + FOOT, 'annotate:false drops the second footer line');
  // view_labels:false: no view label (top left) and no axis gizmo (bottom left); everything else is the same
  const on = render(box, { views: ['persp'], size: T, shading: 'matcap' });
  const nl = render(box, { ...renderArgs({ views: 'persp', size: T, shading: 'matcap', view_labels: false }) });
  const white = ([rr, g, b]: RGB) => rr > 240 && g > 240 && b > 240;
  check(count(on, white, 0, 0, T, 24) > 30 && count(nl, white, 0, 0, T, 24) === 0, `view_labels:false hides the view label (${count(on, white, 0, 0, T, 24)} → ${count(nl, white, 0, 0, T, 24)} white px)`);
  check(diff(on, nl, 30, 0, T - 64, 64, T) > 20 && diff(on, nl, 30, 0, 24, T, T - 64) === 0 && diff(on, nl, 30, 64, T - 64, T, T) === 0,
    'view_labels:false hides the axis gizmo and leaves the rest of the tile unchanged');
  const quadNl = render(box, { size: 160, viewLabels: false });
  check(quadNl.width === 2 * 160 + 2 && quadNl.height === 2 * 160 + 2 + FOOT && count(quadNl, white, 162, 0, 322, 20) === 0, 'view_labels:false on the quad view: same size, no ortho view labels');
  // bounds + footer:false: a sequence shares one camera and the image is exactly the tile
  const fixed: RenderOptions = { size: T, bounds: [[-2, -2, -2], [2, 2, 2]], footer: false, viewLabels: false, grid: false };
  const fa = render(box, { ...fixed, views: ['persp@0'] }), fb = render(box, { ...fixed, views: ['persp@90'] });
  check(fa.width === fb.width && fa.height === fb.height && fa.height === T && fa.width === T, `bounds + footer:false: both azimuths ${fa.width}×${fa.height}, no footer`);
  // the background is a gradient: covered pixels are those that differ from the empty frame at the same camera
  const emptyFrame = render(new Geometry(), { ...fixed, views: ['persp@0'] });
  const inked = (r: RenderResult) => { let n = 0; for (let i = 0; i < r.rgba.length; i += 4) if (r.rgba[i] !== emptyFrame.rgba[i] || r.rgba[i + 1] !== emptyFrame.rgba[i + 1] || r.rgba[i + 2] !== emptyFrame.rgba[i + 2]) n++; return n; };
  const tight = render(box, { ...fixed, bounds: [[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]], views: ['persp@0'] });
  const wide = render(box, { ...fixed, bounds: [[-1, -1, -1], [1, 1, 1]], views: ['persp@0'] });
  check(inked(wide) > 0 && inked(wide) < inked(tight), `bounds twice as large: the box covers fewer pixels (${inked(tight)} → ${inked(wide)})`);
  check(emptyFrame.width === T && emptyFrame.height === T && inked(fa) > 0, 'bounds: an empty geometry renders the empty frame at the same size, and the box differs from it');
  let eb = '';
  try { renderArgs({ bounds: [[0, 0, 0], [1, 1]] }); } catch (e: any) { eb = e.message; }
  let eb2 = '';
  try { renderArgs({ bounds: [[0, 0, 0], [-1, 1, 1]] }); } catch (e: any) { eb2 = e.message; }
  const rb = renderArgs({ bounds: '0,0,0,1,2,3', footer: 'false' });
  check(/bounds expects/.test(eb) && /bounds expects/.test(eb2) && JSON.stringify(rb.bounds) === '[[0,0,0],[1,2,3]]' && rb.footer === false, 'renderArgs: bounds and footer map; a malformed or inverted bounds throws');
}

// ---------------------------------------------------------------- heightfields: the layer drawn in red
{
  // a flat field (seen from the top: +X to the right): the mask on its -X half, a flow layer (0..3) on its +X half
  const field = await cook({
    hf: { type: 'heightfield', params: { size: 20, resolution: 1 } },
    m: { type: 'heightfield_layer', in: ['hf'], params: { layer: 'mask', expression: 'x < -1 ? 1 : 0' } },
    out: { type: 'heightfield_layer', in: ['m'], params: { layer: 'flow', expression: 'x > 1 ? 3 : 0' } },
  });
  const top: RenderOptions = { views: ['top'], size: T, viewLabels: false };
  const red = ([r, g, b]: RGB) => r > 150 && r - g > 60 && r - b > 60;
  const halves = (r: RenderResult) => [count(r, red, 0, 0, T / 2 - 10, T), count(r, red, T / 2 + 10, 0, T, T)];
  const [dl, dr] = halves(render(field, top));
  const flow = render(field, { ...top, heightfieldLayer: 'flow' }), [fl, fr] = halves(flow);
  const [nl, nr] = halves(render(field, { ...top, heightfieldLayer: 'none' }));
  check(dl > 4000 && dr === 0, `default: the mask in red (${dl} red px on its half, ${dr} on the other)`);
  check(fl === 0 && fr > 4000, `heightfield_layer "flow": that layer in red instead (${fl} / ${fr} red px), from its min to its max`);
  check(nl === 0 && nr === 0, 'heightfield_layer "none": no layer in red');
  check(diff(render(field, { ...top, heightfieldLayer: 'mask' }), render(field, top), 0, 0, 0, T, T) === 0, 'heightfield_layer "mask" draws the default view (its legend aside)');
  check(note(flow, /^heightfield flow in red \[0\.00 \.\. 3\.00\]$/) && !note(render(field, top), /in red/), `the legend names a chosen layer and its range (${flow.notes.find((x) => /in red/.test(x))})`);
  check(note(render(field, { ...top, heightfieldLayer: 'flw' }), /heightfield "heightfield" has no layer "flw" \(layers: height, mask, flow\)/), 'a layer the field lacks gets a note naming its layers');
  check(note(render(box, { views: ['persp'], size: 64, heightfieldLayer: 'flow' }), /no heightfield/), 'heightfield_layer without a heightfield gets a note');
  check(renderArgs({ heightfield_layer: 'flow' }).heightfieldLayer === 'flow' && renderArgs({ heightfieldLayer: 'none' }).heightfieldLayer === 'none' && renderArgs({}).heightfieldLayer === undefined,
    'renderArgs: heightfield_layer (MCP render, CLI --heightfield-layer)');
}

// ---------------------------------------------------------------- framing, size W×H, transparent, named views, underlay, sockets
{
  const isObj = (c: RGB) => c[0] > 120 && c[0] - c[2] > 8;
  /** horizontal and vertical extent of object pixels in the first tile */
  const extent = (r: RenderResult, w: number, h: number) => {
    let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (isObj(px(r, x, y))) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1, x0, x1, y0, y1 };
  };
  const rod = await cook({ out: { type: 'box', params: { size: [4, 0.25, 0.25] } } });
  for (const v of ['persp', 'front', 'top', 'front_left'] as const) {
    const e = extent(render(rod, { views: [v], size: T, wireframe: 'none', grid: false, viewLabels: false }), T, T);
    check(e.w > T * 0.82 && e.w < T * 0.95 && e.x0 > 2 && e.x1 < T - 3 && e.y0 > 2 && e.y1 < T - 3, `fit: a 4 m rod fills the ${v} view without cropping (${e.w}/${T} px wide, x ${e.x0}..${e.x1})`);
  }
  const fitted = render(rod, { views: ['persp'], size: T });
  const held = render(rod, { views: ['persp'], size: T, zoom: 2 });
  check(same(fitted, held) && note(held, /zoom 2\.00: held at 1/), 'zoom above 1 without look_at is held at the fit (never crops) and a note says so');
  const half = extent(render(rod, { views: ['persp'], size: T, wireframe: 'none', grid: false, viewLabels: false, zoom: 0.5 }), T, T);
  check(half.w > T * 0.38 && half.w < T * 0.5, `zoom 0.5 is half the fit (${half.w} px)`);
  const zin = extent(render(rod, { views: ['front'], size: T, wireframe: 'none', target: [2, 0, 0], zoom: 4 }), T, T);
  check(zin.x0 < 3 && zin.x1 > T / 2 - 10 && zin.x1 < T / 2 + 10, `zoom 4 with look_at [2,0,0] zooms into the rod's end (x ${zin.x0}..${zin.x1})`);
  const wide = render(rod, { views: ['front'], size: [400, 140], wireframe: 'none' });
  const ew = extent(wide, 400, 140);
  check(wide.width === 400 && wide.height === 140 + FOOT && ew.w > 400 * 0.82, `size [400, 140]: a 400×140 view the rod fills (${wide.width}×${wide.height}, ${ew.w} px)`);
  check(renderArgs({ size: '1600x600' }).size?.toString() === '1600,600' && renderArgs({ size: '800' }).size === 800 && renderArgs({ size: [300, 200] }).size?.toString() === '300,200', 'renderArgs: size n, "WxH" or [w, h]');
  let eSize = '';
  try { renderArgs({ size: '12xx' }); } catch (e: any) { eSize = e.message; }
  check(/size expects pixels per view/.test(eSize), 'renderArgs: a bad size is rejected');
  const quadWide = render(box, { size: [200, 150] });
  check(quadWide.width === 402 && quadWide.height === 302 + FOOT, `quad with size [200, 150]: 2 × 2 views of 200×150 (${quadWide.width}×${quadWide.height})`);
  // transparent: background alpha 0, the object and the footer opaque
  const tr = render(box, { views: ['persp'], size: T, transparent: true });
  const alpha = (r: RenderResult, x: number, y: number) => r.rgba[(y * r.width + x) * 4 + 3];
  check(alpha(tr, 3, T - 3) === 0 && alpha(tr, T / 2, T / 2) === 255 && alpha(tr, 3, T + 5) === 255, `transparent: background alpha 0, surface and footer 255 (${alpha(tr, 3, T - 3)}, ${alpha(tr, T / 2, T / 2)}, ${alpha(tr, 3, T + 5)})`);
  check(alpha(render(box, { views: ['persp'], size: T }), 3, T - 3) === 255, 'opaque by default');
  let edge = 0;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const a = alpha(tr, x, y); if (a > 0 && a < 255) edge++; }
  check(edge > 20, `transparent: silhouette pixels are partly covered (${edge} with 0 < alpha < 255)`);
  // named views
  check(parseViews('front_left,back_right')!.join() === 'front_left,back_right', 'parseViews accepts the three-quarter views');
  const fl = render(box, { views: ['front_left'], size: T }), p45 = render(box, { views: ['persp'], size: T, azimuth: -45 });
  check(diff(fl, p45, 30, 0, 30, T, T) === 0, 'front_left is the persp view at azimuth -45 (label aside)');
  // underlay: an opaque red image drawn behind the view
  const red: UnderlayImageT = { width: 4, height: 2, rgba: new Uint8Array(4 * 2 * 4).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)) };
  const isRed = ([r, g, b]: RGB) => r > 200 && g < 60 && b < 60;
  const ulView = render(box, { views: ['front'], size: T, underlayImage: red, underlayOpacity: 1, underlayFit: 'view' });
  const ulBounds = render(rod, { views: ['front'], size: T, underlayImage: red, underlayOpacity: 1, underlayFit: 'width', wireframe: 'none' });
  const er = extent(render(rod, { views: ['front'], size: T, wireframe: 'none' }), T, T);
  check(count(ulView, isRed, 0, 0, T, T) > 2000 && isRed(px(ulView, 4, T / 2)) && !isRed(px(ulView, 4, 20)), `underlay fit "view": the 2:1 image fitted into the whole view, behind the object (${count(ulView, isRed, 0, 0, T, T)} red px)`);
  check(isRed(px(ulBounds, er.x0 + 2, T / 2 - Math.round(er.w / 8) + 1)) && !isRed(px(ulBounds, Math.max(0, er.x0 - 4), T / 2)), 'underlay fit "width" spans the bounds\' width');
  check(count(render(box, { views: ['front'], size: T, underlayImage: red, underlayOpacity: 0 }), isRed, 0, 0, T, T) === 0, 'underlay opacity 0 shows nothing');
  let eUl = '';
  try { await readUnderlay('x.jpg', async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])); } catch (e: any) { eUl = e.message; }
  check(/is not a PNG/.test(eUl), `readUnderlay: a JPEG is refused with what to do (${eUl.slice(0, 70)})`);
  // sockets: scene empties as labelled dots, hidden from pbr renders unless asked
  const withEmpty = await cook({ b: { type: 'box' }, out: { type: 'scene_null', in: ['b'], params: { name: 'hook', translate: [0, 0.8, 0] } } });
  const isMint = ([r, g, b]: RGB) => g > 200 && r < 140 && b > 130 && b < 220;
  const sk = render(withEmpty, { views: ['front'], size: T, sockets: true });
  check(count(sk, isMint, 0, 0, T, T) > 10 && note(sk, /overlays: .*sockets 1/), `sockets: the empty drawn as a dot with its name (${count(sk, isMint, 0, 0, T, T)} px)`);
  const noSk = render(withEmpty, { views: ['front'], size: T });
  check(count(noSk, isMint, 0, 0, T, T) === 0, 'without sockets no socket dots');
  check(note(render(box, { views: ['front'], size: T, sockets: true }), /no scene empties/), 'sockets without empties: a note');
}

// ---------------------------------------------------------------- notes name the part and a position
{
  const named = { b: { type: 'box' }, n: { type: 'attrib_create', in: ['b'], params: { name: 'name', class: 'prim', value: 'crate' } } } as GraphSpec['nodes'];
  const holed = await cook({ ...named, out: { type: 'delete', in: ['n'], params: { group: '0' } } });
  const r = render(holed, { views: ['persp'], size: T, annotate: true });
  check(note(r, /^4 open edges \(after welding seam splits\), first edge .* of "crate" \(prim \d+\) at \(/), `open edges: count after welding, part and position (${r.notes.find((x) => /open edges/.test(x))})`);
  const inward = await cook({ ...named, out: { type: 'reverse', in: ['n'] } });
  const ri = render(inward, { views: ['persp'], size: T, annotate: true });
  check(note(ri, /back faces of closed pieces \(blue\): flipped normals\? First prim \d+ of "crate" at \(.*\); parts: "crate" \d+ prims; reverse/), `back faces: the parts and where (${ri.notes.find((x) => /back faces/.test(x))?.slice(0, 150)})`);
  // the uv view of tiling uv (a repeating texture over several tiles): no red overlap, said as tiling
  const tiled = await cook({ b: { type: 'box', params: { size: [3, 3, 3] } }, out: { type: 'uv_project', in: ['b'], params: { method: 'box', scale: [0.5, 0.5] } } });
  const uvr = render(tiled, { views: ['uv'], size: T });
  const isRedOv = ([r, g, b]: RGB) => r > 200 && g < 90 && b < 90;
  check(note(uvr, /tiling uv: \d+ triangles lie in charts that run across tile borders/) && !note(uvr, /overlaps \(red/) && count(uvr, isRedOv, 0, 0, T, T) === 0, 'uv view of tiling uv: no red overlap, a tiling note');
}

// ---------------------------------------------------------------- helpers: tool arguments, winding fill, label placement
{
  const o = renderArgs({ views: 'turntable', section: 'z:0.25', wireframe: 'hard', hard_angle: '40', labels: 'groups,pieces,points,attrib:name', look_at: '1,2,3', clip: 'x:2:abs', shading: 'ao' });
  check(o.views?.length === 5 && o.views[4] === 'section' && o.sectionAxis === 'z' && o.sectionOffset === 0.25 && o.hardAngle === 40, 'renderArgs: section shorthand adds the section view');
  check(!!(o.labelGroups && o.labelPieces && o.pointNumbers && o.labelAttrib === 'name' && o.target?.join() === '1,2,3' && o.clip?.absolute && o.clip.offset === 2), 'renderArgs: labels, look_at and clip shorthands');
  let e1 = '';
  try { renderArgs({ section_axis: 'w' }); } catch (e: any) { e1 = e.message; }
  check(/section_axis expects/.test(e1), 'renderArgs: bad axis rejected');
  let e2 = '';
  try { renderArgs({ heightfield_res: 0 }); } catch (e: any) { e2 = e.message; }
  check(renderArgs({ heightfield_res: 'full' }).heightfieldRes === Infinity && renderArgs({ heightfield_res: '512' }).heightfieldRes === 512 && renderArgs({}).heightfieldRes === undefined
    && /heightfield_res expects quads per side/.test(e2), 'renderArgs: heightfield_res takes quads per side or "full"');
  // winding: a CCW square fills +1, a CW one -1, a CCW square with a CW hole leaves the hole empty
  const sq = (x0: number, y0: number, x1: number, y1: number, ccw: boolean) => {
    const p = ccw ? [x0, y0, x1, y0, x1, y1, x0, y1] : [x0, y0, x0, y1, x1, y1, x1, y0];
    const s: number[] = [];
    for (let i = 0; i < 4; i++) s.push(p[i * 2], p[i * 2 + 1], p[((i + 1) % 4) * 2], p[((i + 1) % 4) * 2 + 1]);
    return s;
  };
  const g1 = windingGrid(Float64Array.from(sq(2, 2, 17, 17, true)), 4, 20, 20);
  const g2 = windingGrid(Float64Array.from(sq(2, 2, 17, 17, false)), 4, 20, 20);
  const g3 = windingGrid(Float64Array.from([...sq(2, 2, 17, 17, true), ...sq(7, 7, 12, 12, false)]), 8, 20, 20);
  check(g1[10 * 20 + 10] === 1 && g1[0] === 0 && g2[10 * 20 + 10] === -1, 'windingGrid: CCW +1 inside, CW -1, outside 0');
  check(g3[10 * 20 + 10] === 0 && g3[4 * 20 + 4] === 1, 'windingGrid: a reversed inner loop leaves a hole');
  const pl = new LabelPlacer(200, 200);
  const rects: number[][] = [];
  for (let i = 0; i < 60; i++) { const s = pl.find(100, 100, 30, 12, 3); if (s) { pl.reserve(s.x, s.y, s.x + 30, s.y + 12); rects.push([s.x, s.y, s.x + 30, s.y + 12]); } }
  let overlaps = 0;
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) { const a = rects[i], b = rects[j]; if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) overlaps++; }
  check(rects.length >= 20 && rects.length < 60 && overlaps === 0, `LabelPlacer: ${rects.length} of 60 labels around one anchor placed without overlap`);
}

// ---------------------------------------------------------------- camera by position (from, to, fov)
// A concept's camera decides proportions: the persp view stands exactly where it is put, with fov across the width,
// nothing fitted.
{
  const S = 400;
  const alphaOf = (r: RenderResult, x: number, y: number) => r.rgba[(y * r.width + x) * 4 + 3];
  /** columns and rows holding covered pixels (alpha above half) in a transparent render without footer */
  const cover = (r: RenderResult) => {
    let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1;
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) if (alphaOf(r, x, y) > 127) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1, cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2 };
  };
  const clean: RenderOptions = { transparent: true, footer: false, wireframe: 'none', viewLabels: false };
  const shot = (camera: RenderOptions['camera'], o: RenderOptions = {}) => render(box, { camera, size: S, ...clean, ...o });
  // a unit box seen straight on from 5 m: its front face (0.5 m half width at 4.5 m) spans 2 · 0.5 / 4.5 · focal
  // pixels, focal = (S / 2) / tan(fov / 2)
  const faceW = (fov: number, w = S) => ((2 * 0.5) / 4.5) * (w / 2) / Math.tan((fov * Math.PI) / 360);
  for (const fov of [90, 45]) {
    const r = shot({ from: [0, 0, 5], to: [0, 0, 0], fov }), c = cover(r);
    check(r.width === S && r.height === S && Math.abs(c.w - faceW(fov)) <= 2 && Math.abs(c.h - faceW(fov)) <= 2 && Math.abs(c.cx - S / 2) <= 1 && Math.abs(c.cy - S / 2) <= 1,
      `camera fov ${fov}: the front face is ${c.w}×${c.h} px, centred, as a pinhole of that fov gives (${faceW(fov).toFixed(1)}); one view, no fit`);
  }
  const cw = cover(render(box, { camera: { from: [0, 0, 5], to: [0, 0, 0], fov: 90 }, size: [800, 400], ...clean }));
  check(Math.abs(cw.w - faceW(90, 800)) <= 2, `camera fov is across the width: an 800×400 view at fov 90 draws the face ${cw.w} px wide (${faceW(90, 800).toFixed(1)})`);
  const def = cover(shot({ from: [0, 0, 5], to: [0, 0, 0] }));
  check(Math.abs(def.w - faceW(40)) <= 2, `camera without fov uses 40 degrees (${def.w} px, ${faceW(40).toFixed(1)})`);
  // looking at a point beside the box puts the box off centre, to the left
  const aside = cover(shot({ from: [0, 0, 5], to: [1, 0, 0] }));
  check(aside.cx < S / 2 - 40, `camera to [1, 0, 0]: the box sits left of centre (${aside.cx.toFixed(0)} px of ${S})`);
  // straight down: screen up is -Z, as in the top view
  const pair = await cook({ a: { type: 'box', params: { size: [0.5, 0.3, 0.5], center: [0, 0, -1] } }, b: { type: 'box', params: { size: [0.3, 0.3, 0.3] } }, out: { type: 'merge', in: ['a', 'b'] } });
  const down = render(pair, { camera: { from: [0, 6, -0.5], to: [0, 0, -0.5], fov: 50 }, size: S, ...clean });
  let top = 0, bottom = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (alphaOf(down, x, y) > 127) { if (y < S / 2) top++; else bottom++; }
  check(bottom > 100 && top > bottom * 2, `camera looking straight down: both boxes drawn, the big one at -Z in the upper half (${top} / ${bottom} px)`);
  // the label names it; other framing options do not move it and a note says so
  const plain = render(box, { camera: { from: [0, 0, 5], to: [0, 0, 0] }, size: S });
  const moved = render(box, { camera: { from: [0, 0, 5], to: [0, 0, 0] }, size: S, azimuth: 90, zoom: 2 });
  check(note(moved, /camera: azimuth, zoom do not move a camera by position/) && diff(plain, moved, 0, 0, 0, S, S) === 0, 'camera: azimuth and zoom leave the camera view as it is, and a note says so');
  // standing inside a big box: the walls that reach behind the camera are lost, a note counts them
  const room = await cook({ out: { type: 'box', params: { size: [10, 4, 10] } } });
  const inside = render(room, { camera: { from: [0, 0, 3], to: [0, 0, 0], fov: 90 }, size: S });
  check(note(inside, /camera: \d+ triangles reach behind the camera/), `a camera among the geometry says what it cannot draw (${inside.notes.find((n) => /camera/.test(n))})`);
  // ortho views beside it still fit
  const both = render(box, { camera: { from: [0, 0, 5], to: [0, 0, 0] }, views: ['persp', 'front'], size: T });
  check(both.width === 2 * T + 2, `camera with views [persp, front]: two views (${both.width} px wide)`);
  // arguments: tool keys, CLI strings, errors
  const ra = renderArgs({ camera: { from: '1,2,3', to: [0, 1, 0], fov: '55' } });
  check(JSON.stringify(ra.camera) === '{"from":[1,2,3],"to":[0,1,0],"fov":55}', `renderArgs: camera from "x,y,z" strings and arrays (${JSON.stringify(ra.camera)})`);
  const err = (f: () => unknown) => { try { f(); return ''; } catch (e: any) { return e.message as string; } };
  check(/from and to are the same point/.test(err(() => renderArgs({ camera: { from: [1, 1, 1], to: [1, 1, 1] } }))), 'camera: from equal to to is refused');
  check(/fov is degrees across the view's width, above 0 and below 180/.test(err(() => renderArgs({ camera: { from: [0, 0, 5], to: [0, 0, 0], fov: 180 } }))), 'camera: fov 180 is refused');
  check(/camera expects \{from/.test(err(() => renderArgs({ camera: { from: [0, 0], to: [0, 0, 0] } }))), 'camera: a from without three numbers is refused');
}

// --- huge renders: a JS Map or Set holds at most 2^24 entries (RangeError "Map maximum size exceeded"), so nothing on
// the render path may key one by edge, point, prim or piece. With the limit shrunk to 5,000, one render of ~157k packed
// triangles (closed balls and open cards) fails where per-edge / per-point / per-piece Maps are built.
{
  const scene = await cook({
    pts: { type: 'grid', params: { size: [40, 40], rows: 20, cols: 20 } },
    ball: { type: 'sphere', params: { type: 'ico', level: 2, radius: 0.4 } },
    card: { type: 'grid', params: { size: [0.6, 0.6], rows: 6, cols: 6, center: [0, 0.8, 0] } },
    parts: { type: 'merge', in: ['ball', 'card'] },
    out: { type: 'copy_to_points', in: ['parts', 'pts'], params: { pack: true } },
  });
  const LIMIT = 5000, RealMap = globalThis.Map, RealSet = globalThis.Set;
  let biggest = 0;
  class SmallMap<K, V> extends RealMap<K, V> {
    set(k: K, v: V) { super.set(k, v); biggest = Math.max(biggest, this.size); if (this.size > LIMIT) throw new RangeError('Map maximum size exceeded'); return this; }
  }
  class SmallSet<T> extends RealSet<T> {
    add(v: T) { super.add(v); biggest = Math.max(biggest, this.size); if (this.size > LIMIT) throw new RangeError('Set maximum size exceeded'); return this; }
  }
  const big: RenderResult[] = [];
  let failed = '';
  globalThis.Map = SmallMap as MapConstructor; globalThis.Set = SmallSet as SetConstructor;
  try {
    for (const o of [{ wireframe: true, annotate: true }, { views: ['section' as const], wireframe: 'hard' as const }, { clip: { axis: 'x' as const } }]) big.push(render(scene, { size: 200, maxTriangles: 1e6, ...o }));
  } catch (e: any) { failed = `${e.message} ${String(e.stack).split('\n')[2]?.trim()}`; } finally { globalThis.Map = RealMap; globalThis.Set = RealSet; }
  check(!failed && big.length === 3, `renders of ${scene.numPrims} packed instances (wire, section, clip) keep every Map and Set under ${LIMIT} entries (largest ${biggest})${failed ? `: ${failed}` : ''}`);
  const openOf = (r?: RenderResult) => Number(/^(\d+) open edges?/.exec(r?.notes.find((n) => /open edge/.test(n)) ?? '')?.[1] ?? NaN);
  const one = openOf(render(await cook({ out: { type: 'grid', params: { size: [0.6, 0.6], rows: 6, cols: 6 } } }), { size: 64, annotate: true }));
  check(one > 0 && openOf(big[0]) === scene.numPrims * one, `the open edges of the ${scene.numPrims} cards are still counted: ${openOf(big[0])} = ${scene.numPrims} × ${one}`);
}

// ---------------------------------------------------------------- environment
{
  const { renderGeometryAsync: shot } = await import('../src/render/raster.ts');
  check(same(render(box, {}), render(box, { environment: 'plain' })), 'environment plain preserves the default quad');
  const width = 360;
  const opts: RenderOptions = { views: ['persp'], size: [width, 240], shading: 'pbr', footer: false, viewLabels: false };
  for (const transparent of [false, true]) {
    check(same(await shot(box, { ...opts, transparent }), await shot(box, { ...opts, transparent, environment: 'plain' })),
      `environment plain preserves perspective PBR with transparent ${transparent}`);
  }
  const camera = (az: 0 | 90): NonNullable<RenderOptions['camera']> =>
    ({ from: az === 0 ? [0, 2.35, 5] : [5, 2.35, 0], to: [0, 0, 0], fov: 49 });
  const studio: RenderOptions = { ...opts, camera: camera(0), environment: 'studio' };
  const a = await shot(box, studio), empty = await shot(new Geometry(), studio);
  check(same(a, await shot(box, studio)), 'studio is byte-identical on repeat');
  check(same(a, await shot(box, { ...studio, shading: undefined, grid: false })), 'studio implies PBR and defaults to grid off');
  const x = 10;
  let maxStep = 0;
  for (let y = 1; y < empty.height; y++) for (let c = 0; c < 3; c++) {
    maxStep = Math.max(maxStep, Math.abs(px(empty, x, y)[c] - px(empty, x, y - 1)[c]));
  }
  check(px(empty, x, 0)[0] !== px(empty, x, empty.height - 1)[0] && maxStep <= 2,
    `studio backdrop varies vertically and changes by at most two levels per pixel (largest step ${maxStep})`);
  const transparent = await shot(box, { ...studio, transparent: true });
  const mask = await shot(box, { ...studio, environment: 'plain', transparent: true });
  check(transparent.rgba.every((v, i) => i % 4 !== 3 || v === mask.rgba[i]) && transparent.rgba[3] === 0,
    'studio with transparency preserves the box coverage and keeps the backdrop and floor at alpha zero');
  for (const shading of ['pbr', undefined] as const) {
    const mix: RenderOptions = { ...opts, shading, views: ['persp', 'front'] };
    const s = await shot(box, { ...mix, environment: 'studio' }), p = await shot(box, mix);
    check(diff(s, p, 0, width + 2, 0, s.width, s.height) === 0,
      `the front tile matches plain when shading is ${shading ?? 'omitted'}`);
  }
  // Project world-space floor probes into two cameras a quarter turn apart.
  const ground = (r: RenderResult, az: 0 | 90, x: number, z: number) => {
    const right = az === 0 ? x : -z, forward = az === 0 ? z : x;
    const l = Math.hypot(2.35, 5), up = (-2.5 - forward * 2.35) / l;
    const depth = l - (5 * forward - 0.5 * 2.35) / l;
    const focal = r.width / (2 * Math.tan(49 * Math.PI / 360));
    return px(r, Math.floor(r.width / 2 + right * focal / depth), Math.floor(r.height / 2 - up * focal / depth))[0];
  };
  const near = ground(a, 0, 0.78, 0), far = ground(a, 0, 1.5, 0);
  check(near + 10 < far, `a floor pixel in the cast shadow is darker than one far from the box (${near} < ${far})`);
  const s90 = await shot(box, { ...studio, camera: camera(90) });
  check(ground(a, 0, 0.78, 0) + 10 < ground(a, 0, -0.78, 0) &&
    ground(s90, 90, 0, -0.78) + 10 < ground(s90, 90, 0, 0.78), 'studio keeps the cast shadow on the same screen side through a 90-degree turn');
  const d0 = await shot(box, { ...studio, environment: 'daylight' });
  const d90 = await shot(box, { ...studio, environment: 'daylight', camera: camera(90) });
  check([d0, d90].every((r, i) => {
    const az = i === 0 ? 0 : 90;
    return ground(r, az, 0.9, -0.77) + 10 < ground(r, az, 1.8, -0.77);
  }), 'daylight keeps the cast shadow at the same world-space probe through a 90-degree orbit');
  // An empty scene with fixed bounds exposes every backdrop pixel at a known world horizon.
  const pitch = 8 * Math.PI / 180, fov = 64;
  const low = await shot(new Geometry(), {
    ...opts, environment: 'daylight', bounds: [[-1, 0, -1], [1, 1, 1]],
    camera: { from: [0, 6 * Math.tan(pitch), 6], to: [0, 0, 0], fov },
  });
  const horizon = low.height / 2 - (low.width / (2 * Math.tan(fov * Math.PI / 360))) * Math.tan(pitch);
  const blueBias = ([r, , b]: RGB) => b - r;
  const above = Math.floor(horizon / 3), below = Math.ceil(horizon + 20);
  const rowBias = (y: number) => {
    let sum = 0;
    for (let x = 0; x < low.width; x++) sum += blueBias(px(low, x, y));
    return sum / low.width;
  };
  check(rowBias(above) > 8 && rowBias(above) > rowBias(below) + 12,
    'daylight at 8 degrees has a bluer sky row above the world horizon');
  check(count(low, (c) => blueBias(c) > 3, 0, Math.ceil(horizon), low.width, low.height) === 0,
    'daylight at 8 degrees has no sky-coloured backdrop pixels below the world horizon');
  let unknown = '', incompatible = '';
  try { render(box, { environment: 'outside' as any }); } catch (e: any) { unknown = e.message; }
  try { render(box, { environment: 'studio', shading: 'matcap' }); } catch (e: any) { incompatible = e.message; }
  check(unknown.includes('plain, studio, studio_dark, daylight'), 'an unknown environment lists the four presets');
  check(incompatible.includes('environment "studio" needs shading "pbr"'), 'studio rejects explicit matcap and says it needs PBR');
  check(renderArgs({ environment: 'studio' }).environment === 'studio', 'renderArgs passes through environment');
}

console.log(fail ? `\n${fail} render check(s) failed` : '\nrender: all checks passed');
process.exit(fail ? 1 : 0);
