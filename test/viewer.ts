// Live viewer tests (src/viewer/server.ts): the routes behind the human's control surface. The page (a shell and its
// ES modules under /app/), exposed vars in /api/graphs, POST /api/vars (and how it coalesces bursts), the last cook in
// /api/report, tuned values over a graph file (`topotopo view`: session values that survive exports and reloads, Save
// values as minimal edits of the file), cook progress events, Stop and the latest value winning, the inputs/ drop
// target (under `topotopo view`, beside the graph file), reference-layer GLBs (a PNG as a textured quad), markers
// (POST /api/markers → inputs/markers.json, read back through a file node), the preview GLB of many packed sources and
// their edge cases (its layout checked byte for byte, loaded by the page's parseGLB and the importer; a GLB that cannot
// be written says "preview failed"), and the Host/Origin checks. The page's
// browser-free logic is tested in test/viewer-logic.ts.
//   node test/viewer.ts
import './cache-guard.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import '../src/nodes/index.ts';
import { Engine } from '../src/graph/engine.ts';
import { defineNode } from '../src/graph/registry.ts';
import { createNodeHost } from '../src/host/node.ts';
import { primNormals } from '../src/core/topology.ts';
import { encodePNG } from '../src/render/png.ts';
import { summarize } from '../src/inspect.ts';
import { Session, graphFiles, varDeclaration } from '../src/session.ts';
import type { EditOp } from '../src/session.ts';
import { openPackage } from '../src/open.ts';
import { inputFileName, markersFromGeometry, startViewer } from '../src/viewer/server.ts';
import { viewGraphFile } from '../src/viewer/graph-file.ts';
import { boxPoints, shouldReloadGuides } from '../src/viewer/app/markers.js';
import { Geometry, GeoBuilder } from '../src/core/geometry.ts';
import { packedFromMatrices } from '../src/core/packed.ts';
import { previewGLB, heightfieldRes, HEIGHTFIELD_PREVIEW_RES } from '../src/render/preview.ts';
import { importGeometryAsync } from '../src/io/import.ts';
import { MeshObject, parseGLB } from '../src/viewer/app/scene.js';
import { CLI_PATH } from '../src/host/godot.ts';
import { connectionPanel } from '../src/viewer/app/connect-panel.js';
import { decode } from '../src/host/portable-zip.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-viewer-'));

let failures = 0, passes = 0;
const check = (cond: any, msg: string) => {
  if (cond) passes++;
  else failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`);
};
const section = (s: string) => console.log(`\n== ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (pred: () => boolean, ms: number) => { const t0 = Date.now(); while (!pred() && Date.now() - t0 < ms) await sleep(50); return pred(); };
// Retry once if a local connection drops while the machine is busy.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  try { return await originalFetch(input, init); } catch (e: any) {
    const code = e?.cause?.code;
    if (init?.signal || e?.name === 'AbortError' || (code !== 'ECONNRESET' && code !== 'UND_ERR_SOCKET')) throw e;
    await sleep(200);
    return originalFetch(input, init);
  }
};
const stopped = (e: any) => `this section stopped: ${e?.cause?.code ?? e?.code ?? ''} ${e?.message ?? e}`.trim();
const sizeOf = (summary: string) => /size ([\d.]+) × ([\d.]+) × ([\d.]+)/.exec(summary)?.slice(1).map(Number) ?? [];
const TRI_OBJ = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';

section('input file names');
{
  check(inputFileName('scan.obj') === 'scan.obj' && inputFileName('my scan.points.json') === 'my scan.points.json', 'plain names and double extensions are kept');
  check(inputFileName('a:b?.obj') === 'a_b_.obj' && inputFileName('CON.obj') === '_CON.obj' && inputFileName('name.obj. ') === 'name.obj', 'characters and names Windows cannot store are made safe');
  const bad = ['../x.obj', 'a/b.obj', 'a\\b.obj', '..', '.hidden', '', 'x'.repeat(201)].filter((n) => { try { inputFileName(n); return true; } catch { return false; } });
  check(bad.length === 0, `folders, "..", dotfiles, empty and over-long names are refused (accepted: ${JSON.stringify(bad)})`);
}

section('topotopo view: exposed vars, POST /api/vars, inputs');
{
  const gfile = path.join(tmp, 'boxes.json');
  fs.writeFileSync(gfile, JSON.stringify({
    nodes: { b: { type: 'box', params: { size: '=s' } } },
    vars: { s: 1, extra: 'x' },
    params: { s: { type: 'float', default: 1, min: 0.1, max: 10, desc: 'box size' } },
  }));
  const proc = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), 'view', gfile, '--port', '0'], { cwd: root });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  try {
    const up = await until(() => /view: http:\/\/127\.0\.0\.1:\d+\//.test(out), 30000);
    check(up, `view prints its URL (${out.trim().split('\n').pop()})`);
    if (up) {
      const url = /view: (http:\/\/127\.0\.0\.1:\d+)\//.exec(out)![1];
      const getJSON = async (p: string) => { const r = await fetch(url + p); return { status: r.status, j: await r.json() as any }; };
      const postVars = async (body: unknown, graph = 'boxes', headers: Record<string, string> = {}) => {
        const r = await fetch(`${url}/api/vars?graph=${graph}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
        return { status: r.status, j: await r.json() as any };
      };
      const upload = async (name: string, body: string, overwrite = false) => {
        const r = await fetch(`${url}/api/inputs?name=${encodeURIComponent(name)}&overwrite=${overwrite ? 1 : 0}`, { method: 'POST', body });
        return { status: r.status, j: await r.json() as any };
      };
      const box = async () => sizeOf((await getJSON('/api/info?graph=boxes')).j.summary);

      // the page: a shell that loads ES modules from /app/ and three.js from /vendor/three/
      const page = await fetch(url + '/');
      const shell = await page.text();
      check(page.status === 200 && /text\/html/.test(page.headers.get('content-type') ?? '') && /<script type="module" src="\/app\/main\.js">/.test(shell) && /href="\/app\/style\.css"/.test(shell),
        'GET / serves the shell, which loads /app/main.js and /app/style.css');
      check(!shell.includes('id="preset"'), 'the viewer shell has no keymap menu');
      check(shell.includes('/app/studio.css') && ['project-files', 'save-portable', 'export-current', 'perspective'].every(id => shell.includes(`id="${id}"`)),
        'the editor shell includes Studio navigation, real save and export actions and camera controls');
      check(shell.includes('id="hint"'), 'the viewer shell has the placement hint line');
      check(['tool-strip', 'view-strip', 'undo', 'redo'].every((id) => shell.includes(`id="${id}"`))
        && ['guide-tools', 'view-cam', 'edge-check', 'mode'].every((id) => !shell.includes(`id="${id}"`)),
        'the viewer shell has the viewport strips and undo and redo buttons, and omits the removed controls');
      const appFiles = fs.readdirSync(path.join(root, 'src', 'viewer', 'app'));
      const served = await Promise.all(appFiles.map(async (f) => { const r = await fetch(`${url}/app/${f}`); return { f, status: r.status, type: r.headers.get('content-type') ?? '', len: (await r.arrayBuffer()).byteLength }; }));
      const wrong = served.filter((x) => x.status !== 200 || !x.len || !(x.f.endsWith('.js') ? /^text\/javascript/ : x.f.endsWith('.css') ? /^text\/css/ : /./).test(x.type));
      check(appFiles.includes('main.js') && !wrong.length, `every file of src/viewer/app is served under /app/ with its MIME type (${served.length} files${wrong.length ? `; wrong: ${JSON.stringify(wrong)}` : ''})`);
      const three = await fetch(url + '/vendor/three/build/three.module.js');
      const addon = await fetch(url + '/vendor/three/examples/jsm/lines/LineMaterial.js');
      check(three.status === 200 && addon.status === 200 && /javascript/.test(three.headers.get('content-type') ?? ''), 'three.js and its addons are served from /vendor/three/');
      const escapes = await Promise.all(['/app/../server.ts', '/app/%2e%2e/server.ts', '/app/', '/app/nope.js', '/app/..%5cserver.ts'].map(async (p) => (await fetch(url + p)).status));
      check(escapes.every((s) => s === 404), `/app/ serves nothing outside src/viewer/app, nor folders or missing files (${escapes.join(', ')})`);

      const g = (await getJSON('/api/graphs')).j[0];
      check(g.params?.s?.max === 10 && g.params.s.desc === 'box size' && g.vars?.s === 1 && g.vars.extra === 'x',
        `/api/graphs carries params and vars (${JSON.stringify({ params: g.params, vars: g.vars })})`);
      const rep0 = (await getJSON('/api/report?graph=boxes')).j, noRep = await getJSON('/api/report?graph=nope');
      check(rep0.cooked === true && rep0.ok === true && rep0.graph === 'boxes' && rep0.target === 'b' && typeof rep0.ms === 'number' && Array.isArray(rep0.errors) && !rep0.errors.length && noRep.status === 404,
        `GET /api/report gives the last cook of a graph: target, ok, ms, errors (${JSON.stringify(rep0)}); an unknown graph is 404`);

      const r1 = await postVars({ vars: { s: 2 } });
      check(r1.status === 200 && r1.j.ok === true && typeof r1.j.ms === 'number' && Array.isArray(r1.j.errors) && !r1.j.errors.length, `POST /api/vars answers { ok, ms, errors } (${JSON.stringify(r1.j)})`);
      check((await box()).join() === '2,2,2', 'the "=s" param reads the new var: GET /api/info shows a 2 m box');

      const burst = await Promise.all([3, 4, 5].map((s) => postVars({ vars: { s } })));
      check(burst.every((r) => r.status === 200 && r.j.ok), `a burst of three POSTs: all answered ok (${burst.map((r) => r.j.vars?.s).join(', ')})`);
      check((await box()).join() === '5,5,5' && (await getJSON('/api/graphs')).j[0].vars.s === 5, 'the burst ends with the last value applied (a 5 m box)');

      const rep1 = (await getJSON('/api/report?graph=boxes')).j;
      check(rep1.version > rep0.version && rep1.ok, `the report follows the edits (version ${rep0.version} → ${rep1.version})`);

      const bad = await postVars({ vars: [1] });
      const noGraph = await postVars({ vars: { s: 1 } }, 'nope');
      const get = await fetch(`${url}/api/vars?graph=boxes`);
      const rejected = await postVars({ vars: { s: "=npoints('b')" } });
      check(bad.status === 400 && noGraph.status === 404 && get.status === 405 && rejected.status === 400 && /node reference/.test(rejected.j.errors.join()),
        `bad bodies 400, unknown graph 404, GET 405, a var reading a node 400 (${rejected.j.errors.join()})`);
      check((await getJSON('/api/graphs')).j[0].vars.s === 5, 'a rejected edit leaves the graph unchanged');
      const cross = await postVars({ vars: { s: 9 } }, 'boxes', { origin: 'http://evil.example' });
      // fetch cannot set Host (a forbidden header): a DNS-rebound page would send its own name
      const host = await new Promise<number>((resolve, reject) => {
        http.get(`${url}/api/graphs`, { headers: { host: 'evil.example:80' } }, (r) => { r.resume(); resolve(r.statusCode ?? 0); }).on('error', reject);
      });
      check(cross.status === 403 && host === 403 && (await getJSON('/api/graphs')).j[0].vars.s === 5, `cross-origin writes and foreign Host headers are refused (${cross.status}, ${host})`);

      // the inputs/ drop target, watched over the event stream
      const ac = new AbortController();
      let events = '';
      const stream = fetch(url + '/api/events', { signal: ac.signal }).then(async (r) => {
        const rd = r.body!.getReader(), dec = new TextDecoder();
        for (;;) { const { value, done } = await rd.read(); if (done) break; events += dec.decode(value); }
      }).catch(() => { /* aborted */ });
      await until(() => events.includes(': hello'), 5000);
      const u1 = await upload('tri.obj', TRI_OBJ);
      check(u1.status === 200 && u1.j.ok && u1.j.path === 'tri.obj', `POST /api/inputs stores the file (${JSON.stringify(u1.j)})`);
      check(await until(() => /data: \{"inputs":\d+\}/.test(events), 5000), 'and broadcasts an {inputs: n} event');
      const list = (await getJSON('/api/inputs')).j;
      check(Array.isArray(list) && list.some((f: any) => f.path === 'tri.obj' && f.kind === 'geometry' && f.size === TRI_OBJ.length), `GET /api/inputs lists it (${JSON.stringify(list)})`);
      const glb = new Uint8Array(await (await fetch(`${url}/api/input?path=tri.obj`)).arrayBuffer());
      check(new TextDecoder().decode(glb.slice(0, 4)) === 'glTF', `GET /api/input returns a GLB (${glb.length} bytes)`);
      const info = (await getJSON('/api/input_info?path=tri.obj')).j;
      check(/3 points, 1 prims/.test(info.summary) && /size 1\.000 × 1\.000 × 0\.000 m/.test(info.summary), 'GET /api/input_info summarises it (counts, bbox)');
      const again = await upload('tri.obj', TRI_OBJ + 'v 0 0 1\n');
      const forced = await upload('tri.obj', TRI_OBJ + 'v 0 0 1\nf 1 2 4\n', true);
      const info2 = (await getJSON('/api/input_info?path=tri.obj')).j;
      check(again.status === 409 && again.j.exists && forced.status === 200 && /4 points, 2 prims/.test(info2.summary),
        `a repeated upload is 409 without overwrite=1 and replaces the file with it (${again.status}, ${forced.status})`);
      const evil = await upload('../evil.obj', TRI_OBJ);
      const traversal = await fetch(`${url}/api/input?path=${encodeURIComponent('../boxes.json')}`);
      const missing = await fetch(`${url}/api/input?path=nope.obj`);
      check(evil.status === 400 && traversal.status === 400 && missing.status === 404, `names with folders and paths leaving inputs/ are refused (${evil.status}, ${traversal.status}, ${missing.status})`);
      await upload('notes.txt', 'hello');
      const txt = await getJSON('/api/input?path=notes.txt');
      check(txt.status === 500 && /unsupported import format "txt"/.test(txt.j.error), `an unsupported file is a JSON 500 like /api/geo (${txt.j.error})`);
      check(!(await getJSON('/api/inputs')).j.some((f: any) => /\.part$/.test(f.path)), 'no upload leftovers in inputs/');

      // markers through `topotopo view`: written to the inputs/ beside the graph file
      const postMarkers = (markers: unknown[]) => fetch(`${url}/api/markers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ markers }) });
      const markerFiles = () => ['markers.json', '.markers.json'].filter((f) => fs.existsSync(path.join(tmp, 'inputs', f)));
      const pm = await postMarkers([{ id: 's', kind: 'site', name: 'camp', points: [[0.5, 0, 0.5]] }]);
      const mi = (await getJSON('/api/input_info?path=markers.json')).j;
      check(pm.status === 200 && markerFiles().length === 2 && (await getJSON('/api/inputs')).j.some((f: any) => f.path === 'markers.json') && /1 points, 0 prims/.test(mi.summary ?? ''),
        `view: POST /api/markers writes markers.json and .markers.json into inputs/ beside boxes.json; a file node reads it (${String(mi.summary ?? mi.error).split('\n')[0]})`);
      const pe = await postMarkers([]);
      check(pe.status === 200 && !markerFiles().length && !(await getJSON('/api/inputs')).j.some((f: any) => f.path === 'markers.json') && !(await getJSON('/api/markers')).j.markers.length,
        'view: an empty marker list removes both again');
      ac.abort();
      await stream;
    }
  } finally { proc.kill(); }
}

section('topotopo view: tuned values survive an export and reloads of the graph file');
{
  // the reported loss: the first Export wrote a target into the graph file, the file watch read it again and the
  // controls went back to the file's vars. Values a person tunes are session values over the file now.
  const gfile = path.join(tmp, 'tuned.json');
  const write = (max: number, t: number) => fs.writeFileSync(gfile,
    `{\n  "nodes": { "b": { "type": "box", "params": { "size": "=s" } } },\n  "vars": { "s": 2.0, "t": ${t} },\n  "params": { "s": { "type": "float", "min": 0.1, "max": ${max}, "desc": "box size" } }\n}\n`);
  write(10, 1);
  const proc = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), 'view', gfile, '--port', '0'], { cwd: root });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const cooked = () => (out.match(/cooked tuned/g) ?? []).length;
  try {
    const up = await until(() => /view: http:\/\/127\.0\.0\.1:\d+\//.test(out), 30000);
    check(up, 'view starts');
    if (up) {
      const url = /view: (http:\/\/127\.0\.0\.1:\d+)\//.exec(out)![1];
      const getJSON = async (p: string) => (await (await fetch(url + p)).json()) as any;
      const post = async (p: string, body: unknown) => { const r = await fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json() as any }; };
      const graph = async () => (await getJSON('/api/graphs'))[0];
      const set = await post('/api/vars?graph=tuned', { vars: { s: 5 } });
      const g1 = await graph();
      check(set.status === 200 && set.j.ok && g1.mode === 'file' && g1.vars.s === 5 && g1.graphVars.s === 2 && JSON.stringify(g1.overrides) === '["s"]',
        `a tuned value is a session value: shown 5, the file's 2, marked (${JSON.stringify({ vars: g1.vars, graphVars: g1.graphVars, overrides: g1.overrides })})`);
      const main = (await getJSON('/api/outputs')).items.find((x: any) => x.exportable && x.output === null);
      const exp = await post('/api/output/export', { id: main.id, export: 'glb' });
      const written = await until(() => /"export"/.test(fs.readFileSync(gfile, 'utf8')), 5000);
      await sleep(900); // the file watch reads the file again (or sees its own write)
      const g2 = await graph();
      check(exp.status === 200 && written && g2.vars.s === 5 && g2.graphVars.s === 2 && JSON.stringify(g2.overrides) === '["s"]' && (await box()).join() === '5,5,5',
        `the first Export writes its target into the file and the tuned value stays: 5 shown and cooked (${JSON.stringify(g2.vars)})`);
      // a save of the file by hand: another value changes, the tuned one stays
      const before = cooked();
      write(10, 3);
      const reloaded = await until(() => cooked() > before, 15000);
      const g3 = await graph();
      check(reloaded && g3.vars.s === 5 && g3.vars.t === 3 && JSON.stringify(g3.overrides) === '["s"]', `a reload of the file keeps the session value and takes the file's others (${JSON.stringify(g3.vars)})`);
      // a new declaration of the var (its range): the session value goes, the file's applies
      const before2 = cooked();
      write(20, 3);
      const reloaded2 = await until(() => cooked() > before2, 15000);
      const g4 = await graph();
      check(reloaded2 && g4.vars.s === 2 && !g4.overrides.length && (await box()).join() === '2,2,2', `a changed declaration (max 10 → 20) resets the value to the file's (${JSON.stringify(g4.vars)})`);
      async function box() { return sizeOf((await getJSON('/api/info?graph=tuned')).summary); }
    }
  } finally { proc.kill(); }
}

section('viewGraphFile: the viewer\'s writes change only what they change');
{
  const gfile = path.join(tmp, 'minimal.json');
  const original = '{\n  "nodes": { "b": { "type": "box", "params": { "size": "=s" } } },\n  "vars": { "s": 2.0, "t": 1.50, "label": "x\\u2026y" },\n' +
    '  "params": { "s": { "type": "float", "min": 0.1, "max": 10, "desc": "box size" }, "t": { "type": "float", "desc": "unused" } }\n}\n';
  fs.writeFileSync(gfile, original);
  const lines: string[] = [];
  const v = await viewGraphFile(gfile, { name: 'minimal', port: 0, log: (l) => lines.push(l) });
  const post = async (p: string, body: unknown) => { const r = await fetch(v.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json() as any }; };
  const graph = async () => ((await (await fetch(v.url + 'api/graphs')).json()) as any[])[0];
  const unread = async () => ((await (await fetch(v.url + 'api/package')).json()) as any).unread;
  try {
    check(/^cooked minimal in \d+ ms$/.test(lines[0] ?? '') && /^view: http:\/\/127\.0\.0\.1:\d+\/ {2}\(watching /.test(lines[1] ?? ''), `it prints what topotopo view prints (${lines.join(' | ')})`);
    await post('api/vars?graph=minimal', { vars: { s: 5 } });
    const main = ((await (await fetch(v.url + 'api/outputs')).json()) as any).items.find((x: any) => x.exportable && x.output === null);
    const exp = await post('api/output/export', { id: main.id, export: 'glb' });
    const withTarget = original.replace('\n}\n', ',\n  "export": "glb"\n}\n');
    await sleep(700);
    check(exp.status === 200 && fs.readFileSync(gfile, 'utf8') === withTarget, 'an export target set on the page is one more line in the file: 2.0, 1.50, \\u2026 and the inline objects stay');
    const g1 = await graph();
    check(g1.vars.s === 5 && g1.file === 'minimal.json' && lines.filter((l) => l.startsWith('cooked')).length === 1, `the viewer's own write is no reload: the session value stays, nothing cooks again (${lines.length} lines)`);
    const saved = await post('api/vars/save?graph=minimal', {});
    await sleep(700);
    const g2 = await graph();
    check(saved.status === 200 && JSON.stringify(saved.j.saved) === '["s"]' && fs.readFileSync(gfile, 'utf8') === withTarget.replace('"s": 2.0', '"s": 5') && g2.graphVars.s === 5 && !g2.overrides.length,
      'Save values writes the session values into "vars", in place: only "s": 2.0 → "s": 5 changes, and the marks go');
    // a value saved with the request (still on its way from the page) is set first
    const saved2 = await post('api/vars/save?graph=minimal', { vars: { t: 2.25 } });
    check(saved2.status === 200 && fs.readFileSync(gfile, 'utf8') === withTarget.replace('"s": 2.0', '"s": 5').replace('"t": 1.50', '"t": 2.25'), 'a save carries the values the page shows');
    const unknown = await post('api/vars?graph=minimal', { vars: { nope: 1 } });
    check(unknown.status === 400 && /has no var "nope"/.test(unknown.j.errors.join()), `only the graph's own vars are set (${unknown.j.errors})`);
    // a hand edit that breaks the JSON keeps the last good graph; saving into it is refused rather than guessed
    await post('api/vars?graph=minimal', { vars: { s: 6 } });
    const lastGood = fs.readFileSync(gfile);
    fs.writeFileSync(gfile, '{ "nodes": ');
    await until(() => lines.some((l) => /keeping the last good version/.test(l)), 5000);
    const errors = await unread();
    check(errors.length === 1 && errors[0].file === 'minimal.json' && errors[0].graph === 'minimal' && /JSON/.test(errors[0].error), 'GET /api/package names the unreadable file, the error and its graph');
    const g3 = await graph();
    const refused = await post('api/vars/save?graph=minimal', {});
    check(g3.vars.s === 6 && refused.status === 500 && /not valid JSON now/.test(refused.j.error) && fs.readFileSync(gfile, 'utf8') === '{ "nodes": ',
      `a file that is not JSON: the last good graph stays and Save says why it cannot write (${refused.j.error})`);
    fs.unlinkSync(gfile);
    await until(() => !!v.source.unread?.error.includes('ENOENT'), 5000);
    check((await unread())[0]?.error.includes('ENOENT'), 'the notice also reports a removed file');
    fs.writeFileSync(gfile, lastGood);
    await until(() => v.source.unread === null, 5000);
    check((await unread()).length === 0, 'restoring the exact last good text clears the unread notice');
  } finally { v.close(); }
}

section('session values: kept by var name, dropped when their declaration changes');
{
  const engine = new Engine(createNodeHost({ baseDir: tmp, workers: 0 }));
  await engine.init();
  const ws = new Session(path.join(tmp, 'session_ws'), engine);
  ws.load();
  const spec = (over: any = {}): any => ({
    nodes: { b: { type: 'box', params: { size: '=s' } } },
    vars: { s: 1, n: 2, c: [1, 0, 0], ...over.vars },
    params: { s: { type: 'float', min: 0, max: 10, label: 'size', desc: 'box size' }, n: { type: 'int', min: 0, max: 5, desc: 'count' }, ...over.params },
  });
  ws.setGraph('g', spec());
  ws.setSessionVars('g', { s: 4, n: 3, c: [0, 1, 0] });
  check(JSON.stringify(ws.sessionVars('g')) === '{"s":4,"n":3,"c":[0,1,0]}' && ws.effectiveGraph('g').vars!.s === 4 && ws.getGraph('g').vars!.s === 1, 'session values shadow the vars; the graph keeps its own');
  const r = await ws.cook('g');
  check(r.ok && /size 4\.000 × 4\.000 × 4\.000 m/.test(summarize(r.geo!)) && ws.lastReport.get('g') === r && ws.lastCook.get('g')?.ok, 'cooks use them (a 4 m box)');
  ws.setGraph('g', spec({ params: { s: { type: 'float', min: 0, max: 10, label: 'Size', desc: 'the size of the box', step: 0.5 } } }));
  check(JSON.stringify(ws.sessionVars('g')) === '{"s":4,"n":3,"c":[0,1,0]}', 'a reload with a new label, desc or step keeps them');
  ws.setGraph('g', spec({ params: { n: { type: 'int', min: 0, max: 9, desc: 'count' } } }));
  check(!('n' in ws.sessionVars('g')) && ws.sessionVars('g').s === 4, 'a new range drops that one');
  ws.setGraph('g', spec({ vars: { c: [1, 0, 0, 1] } }));
  check(!('c' in ws.sessionVars('g')), 'an undeclared var whose value changes kind (3 → 4 numbers) drops');
  ws.setGraph('g', spec({ vars: { s: 4 } }));
  check(!('s' in ws.sessionVars('g')), 'a value the graph now holds itself is no session value');
  ws.setSessionVars('g', { n: 4 });
  const { s: _s, ...noS } = spec().vars;
  ws.setGraph('g', { ...spec(), vars: { ...noS }, params: { n: spec().params.n } });
  check(JSON.stringify(ws.sessionVars('g')) === '{"n":4}', 'other vars stay when one goes');
  ws.setGraph('g', { nodes: { b: { type: 'box' } } });
  check(!Object.keys(ws.sessionVars('g')).length, 'a var the graph no longer has drops');
  check(varDeclaration(spec(), 'zz') === null && varDeclaration(spec(), 's') !== varDeclaration(spec({ params: { s: { type: 'int', min: 0, max: 10 } } }), 's'), 'varDeclaration: none for a missing var, a new type is a new declaration');
}

section('cooks over HTTP: progress events, Stop, the latest value wins');
{
  // test-only nodes: "hold" keeps the thread (a node cannot be interrupted), "steps" waits in steps that check for a stop
  const counts = { steps: 0, stepsDone: 0 };
  defineNode({
    type: 'test_view_hold', category: 'flow', summary: 'test only: holds the thread for ms', inputs: [],
    params: { ms: { type: 'int', default: 100, desc: 'ms' }, tag: { type: 'float', default: 0, desc: 'signature tag' } },
    cook: (ctx) => { const t = performance.now(); while (performance.now() - t < ctx.p.ms); return new GeoBuilder().build(); },
  });
  defineNode({
    type: 'test_view_steps', category: 'flow', summary: 'test only: waits for ms in 20 ms steps, then makes a box of size tag', inputs: [{ name: 'in', desc: 'geometry', optional: true }],
    params: { ms: { type: 'int', default: 100, desc: 'ms' }, tag: { type: 'float', default: 1, desc: 'box size' } },
    cook: async (ctx) => {
      counts.steps++;
      for (let t = 0; t < ctx.p.ms; t += 20) { await ctx.checkpoint(); await sleep(20); }
      counts.stepsDone++;
      const b = new GeoBuilder();
      for (const [x, y, z] of [[0, 0, 0], [ctx.p.tag, ctx.p.tag, ctx.p.tag]]) b.addPoint(x, y, z);
      return b.build();
    },
  });
  const gfile = path.join(tmp, 'slow.json');
  fs.writeFileSync(gfile, JSON.stringify({
    nodes: { a: { type: 'test_view_hold', params: { ms: 400, tag: '=s' } }, b: { type: 'test_view_steps', in: ['a'], params: { ms: 1200, tag: '=s' } } },
    output: 'b', vars: { s: 1 }, params: { s: { type: 'float', min: 0, max: 100, desc: 'size' } },
  }, null, 2));
  const v = await viewGraphFile(gfile, { name: 'slow', port: 0, log: () => {} });
  const ac = new AbortController();
  const events: any[] = [];
  const stream = fetch(`${v.url}api/events`, { signal: ac.signal }).then(async (r) => {
    const rd = r.body!.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      buf += dec.decode(value);
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const m = buf.slice(0, i); buf = buf.slice(i + 2); if (m.startsWith('data: ')) events.push({ at: performance.now(), ...JSON.parse(m.slice(6)) }); }
    }
  }).catch(() => { /* aborted */ });
  const postVars = (vars: object) => fetch(`${v.url}api/vars?graph=slow`, { method: 'POST', body: JSON.stringify({ vars }) }).then(async (r) => ({ status: r.status, j: await r.json() as any }));
  const stop = () => fetch(`${v.url}api/cook/stop?graph=slow`, { method: 'POST' }).then((r) => r.json() as Promise<any>);
  const cookEvents = () => events.filter((e) => e.cook);
  const runningOn = (node: string) => cookEvents().some((e) => e.cook.running?.node === node);
  try {
    await until(() => events.length > 0 || v.viewer.clients() > 0, 3000);
    // progress: the node cooking and the time, then how it ended
    const t0 = performance.now();
    const one = await postVars({ s: 2 });
    const took = performance.now() - t0;
    check(one.j.ok && one.j.vars.s === 2 && runningOn('a') && runningOn('b'), `a cook is reported node by node while it runs (${[...new Set(cookEvents().map((e) => e.cook.running?.node).filter(Boolean))].join(' → ')})`);
    await until(() => !cookEvents().at(-1)?.cook.running, 3000);
    const end = cookEvents().at(-1)?.cook;
    check(end && !end.running && end.last.ok && end.last.ms > 1000 && end.last.ms <= took, `and its end: ok, the cook time (${Math.round(end?.last.ms)} ms of ${Math.round(took)} ms for the request)`);
    // latest wins: a value that comes while a cook runs stops it at the next node boundary; both are answered by the newer cook
    events.length = 0;
    const done0 = counts.stepsDone;
    const first = postVars({ s: 3 });
    await until(() => runningOn('b'), 5000);
    const second = postVars({ s: 4 });
    const [r1, r2] = await Promise.all([first, second]);
    check(r1.j.ok && r2.j.ok && r1.j.vars.s === 4 && r2.j.vars.s === 4 && counts.stepsDone - done0 === 1, `a newer value supersedes the cook: one cook runs through, with the latest value, and answers both (${counts.stepsDone - done0} finished)`);
    check(!cookEvents().some((e) => e.cook.last?.stopped) && cookEvents().some((e) => e.cook.running?.superseded || e.cook.running?.elapsed > 0),
      'a superseded cook is not reported as stopped');
    const info = await (await fetch(`${v.url}api/info?graph=slow`)).json() as any;
    check(/size 4\.000 × 4\.000 × 4\.000 m/.test(info.summary), 'the latest value is what the view shows');
    // Stop while a node that checks between its steps cooks: it ends at once
    events.length = 0;
    const third = postVars({ s: 5 });
    await until(() => runningOn('b'), 5000);
    const tStop = performance.now();
    const st = await stop();
    const r3 = await third;
    const tookStop = performance.now() - tStop;
    const g = ((await (await fetch(`${v.url}api/graphs`)).json()) as any[])[0];
    check(st.stopping && r3.j.stopped === 'b' && tookStop < 600 && g.cook.last.stopped === 'b' && g.vars.s === 5 && JSON.stringify(g.overrides) === '["s"]',
      `Stop ends the cook (in ${tookStop.toFixed(0)} ms, at b); the value stays set (${g.vars.s})`);
    // after a stop nothing cooks it again on its own; the output asked for is the last finished one
    const steps0 = counts.steps;
    const info2 = await (await fetch(`${v.url}api/info?graph=slow`)).json() as any;
    await sleep(1800); // the outputs panel's refresh
    check(/size 4\.000 × 4\.000 × 4\.000 m/.test(info2.summary) && counts.steps === steps0, `after a stop, the view's output is the last finished cook and nothing cooks on its own (${counts.steps - steps0} cooks)`);
    // Stop while a node holds the thread: it runs to its end, the cook stops at the next node
    events.length = 0;
    const fourth = postVars({ s: 6 });
    await until(() => runningOn('a'), 5000);
    const st2 = await stop();
    const r4 = await fourth;
    check(st2.stopping && r4.j.stopped === 'b' && cookEvents().some((e) => e.cook.running?.node === 'a'), `a node that holds the thread runs to its end; the cook stops at the next node (${r4.j.stopped})`);
    // the next value cooks again
    const fifth = await postVars({ s: 7 });
    check(fifth.j.ok && !fifth.j.stopped && /size 7\.00/.test(((await (await fetch(`${v.url}api/info?graph=slow`)).json()) as any).summary), 'a value after a stop cooks as usual');
  } finally {
    ac.abort();
    await stream;
    v.close();
  }
}

section('topotopo view: drops go to inputs/ beside the graph file');
{
  // the graph file's folder gets inputs/ with the first drop, and the graph reads the file as "inputs/<name>"
  const site = path.join(tmp, 'site');
  fs.mkdirSync(site);
  const gfile = path.join(site, 'house.json'), inputs = path.join(site, 'inputs');
  fs.writeFileSync(gfile, JSON.stringify({ nodes: { b: { type: 'box' } } }));
  const proc = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), 'view', gfile, '--port', '0'], { cwd: root });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  try {
    const up = await until(() => /view: http:\/\/127\.0\.0\.1:\d+\//.test(out), 30000);
    check(up && out.includes(`go to ${inputs}${path.sep}`), `view says where dropped files go (${out.trim().split('\n').pop()})`);
    if (up) {
      const url = /view: (http:\/\/127\.0\.0\.1:\d+)\//.exec(out)![1];
      const getJSON = async (p: string) => { const r = await fetch(url + p); return { status: r.status, j: await r.json() as any }; };
      const where = (await getJSON('/api/inputs_dir')).j, listed = (await getJSON('/api/inputs')).j;
      check(where.dir === inputs && where.where === 'beside house.json' && Array.isArray(listed) && !listed.length && !fs.existsSync(inputs),
        `GET /api/inputs_dir names inputs/ beside the graph file, not made before a drop (${JSON.stringify(where)})`);
      const r = await fetch(`${url}/api/inputs?name=tri.obj`, { method: 'POST', body: TRI_OBJ });
      const j = await r.json() as any;
      check(r.status === 200 && j.path === 'tri.obj' && fs.readFileSync(path.join(inputs, 'tri.obj'), 'utf8') === TRI_OBJ,
        `the first drop makes the folder and stores the file at <graph folder>/inputs/tri.obj (${JSON.stringify(j)})`);
      // the viewer re-cooks when the graph file is saved
      fs.writeFileSync(gfile, JSON.stringify({ nodes: { f: { type: 'file', params: { path: 'inputs/tri.obj' } } } }));
      const recooked = await until(() => (out.match(/cooked house/g) ?? []).length >= 2, 15000);
      const info = (await getJSON('/api/info?graph=house')).j;
      check(recooked && /3 points, 1 prims/.test(info.summary ?? ''), `a file node reading "inputs/tri.obj" cooks the dropped file (${String(info.summary ?? info.error).split('\n')[0]})`);
    }
  } finally { proc.kill(); }
}

section('topotopo view on a graph in a package: guides go to the package\'s inputs/, and a markers.json written by hand is listed');
{
  // the graph reads "inputs/markers.json" from its package folder (host/node.ts packageBaseDir), so that is where the
  // viewer must keep the guides; graphs/inputs/ beside the file would never be read
  const pkg = path.join(tmp, 'cliffpkg'), graphs = path.join(pkg, 'graphs'), inputs = path.join(pkg, 'inputs');
  fs.mkdirSync(graphs, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'cliffs.topo'), JSON.stringify({ title: 'Cliffs', graph: 'cliffs' }));
  const gfile = path.join(graphs, 'cliffs.json');
  fs.writeFileSync(gfile, JSON.stringify({ nodes: { m: { type: 'file', params: { path: 'inputs/markers.json', missing: 'empty' } } }, output: 'm' }));
  const open = async () => {
    const v = await viewGraphFile(gfile, { name: 'cliffs', port: 0, log: () => {} });
    const getJSON = async (p: string) => { const r = await fetch(v.url + p); return { status: r.status, j: await r.json() as any }; };
    return { v, getJSON };
  };
  let s = await open();
  try {
    const where = (await s.getJSON('api/inputs_dir')).j;
    check(where.dir === inputs && where.where === 'in the package', `GET /api/inputs_dir: the package's inputs/ (${JSON.stringify(where)})`);
    const r = await fetch(`${s.v.url}api/markers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ markers: [{ id: 's', kind: 'site', name: 'camp', points: [[-834, 12, 2567]] }] }) });
    let cooked: any = {};
    for (let i = 0; i < 100 && !/1 points/.test(cooked.summary ?? ''); i++) { await sleep(100); cooked = (await s.getJSON('api/info?graph=cliffs')).j; }
    check(r.status === 200 && fs.existsSync(path.join(inputs, 'markers.json')) && !fs.existsSync(path.join(graphs, 'inputs')) && /1 points/.test(cooked.summary ?? ''),
      `a guide is saved to <package>/inputs/markers.json, not graphs/inputs/, and the graph reads it (${String(cooked.summary ?? cooked.error).split('\n')[0]})`);
  } finally { s.v.close(); }
  // written by hand (or by an agent) as geometry, without the page's list: listed under GUIDES after a restart
  const kinds = [
    { id: 'a', kind: 'site', name: 'village', points: [[-834, 2, 2567]], radius: 7 },
    { id: 'b', kind: 'path', name: 'road', points: [[0, 0, 0], [20, 1, 0], [20, 2, 30]] },
    { id: 'c', kind: 'zone', name: 'keep empty', points: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]] },
    { id: 'd', kind: 'volume', name: 'no trees', points: [[20, 1, 30], [30, 1, 40]], height: 8 },
  ];
  const { markersGeometry } = await import('../src/viewer/server.ts');
  const { exportGeometry } = await import('../src/io/export.ts');
  fs.rmSync(path.join(inputs, '.markers.json'));
  fs.writeFileSync(path.join(inputs, 'markers.json'), exportGeometry(markersGeometry(kinds as any), 'json'));
  s = await open();
  try {
    const got = (await s.getJSON('api/markers')).j.markers ?? [];
    const same = (m: any, k: any) => m.kind === k.kind && m.name === k.name && JSON.stringify(m.points) === JSON.stringify(k.points) && (k.radius === undefined || m.radius === k.radius) && (k.height === undefined || m.height === k.height);
    const zoneCCW = got.find((m: any) => m.kind === 'zone');
    check(got.length === 4 && same(got.find((m: any) => m.kind === 'site'), kinds[0]) && same(got.find((m: any) => m.kind === 'path'), kinds[1])
      && same(got.find((m: any) => m.kind === 'volume'), kinds[3]) && zoneCCW?.name === 'keep empty' && zoneCCW.points.length === 4,
      `a markers.json written as geometry, without .markers.json: its site, path, zone and volume are listed (${got.map((m: any) => `${m.kind} ${m.name}`).join(', ')})`);
    // the page's own list format written into markers.json: listed, and markers.json is made geometry again for agents
    await sleep(50);
    fs.writeFileSync(path.join(inputs, 'markers.json'), JSON.stringify({ markers: [{ kind: 'site', name: 'well', points: [[1, 2, 3]] }] }));
    const later = (await s.getJSON('api/markers')).j.markers ?? [];
    const info = (await s.getJSON('api/input_info?path=markers.json')).j;
    check(later.length === 1 && later[0].name === 'well' && /1 points, 0 prims/.test(info.summary ?? ''),
      `a markers.json in the page's list format (newer than the list) is listed and stored as geometry again (${String(info.summary ?? info.error).split('\n')[0]})`);
  } finally { s.v.close(); }
}

section('GET /api/input: "inputs/<rel>" through the host, the path a graph uses');
{
  // the engine's base folder holds inputs/ under the MCP server and under `topotopo view`; an engine that resolves paths
  // elsewhere (an embedding app) gets the absolute path
  const cookedPath = async (wsDir: string, baseDir: string, inputs?: string) => {
    const engine = new Engine(createNodeHost({ baseDir }));
    await engine.init();
    const ws = new Session(wsDir, engine, { inputs });
    ws.load();
    const seen: unknown[] = [];
    const cook = engine.cook.bind(engine);
    engine.cook = ((g: any, o?: any) => { seen.push(g.nodes?.f?.params?.path); return cook(g, o); }) as typeof engine.cook;
    const v = await startViewer(ws, 0);
    try {
      const where = ((await (await fetch(`${v.url}api/inputs_dir`)).json()) as any).where;
      await fetch(`${v.url}api/inputs?name=tri.obj`, { method: 'POST', body: TRI_OBJ });
      const r = await fetch(`${v.url}api/input_info?path=tri.obj`);
      const ok = r.status === 200 && /3 points, 1 prims/.test(((await r.json()) as any).summary);
      return { ok, path: seen[seen.length - 1], where };
    } finally { v.close(); }
  };
  const graphDir = path.join(tmp, 'graphs_here');
  const view = await cookedPath(path.join(tmp, 'scratch'), graphDir, path.join(graphDir, 'inputs'));
  const mcp = await cookedPath(path.join(tmp, 'mcp_ws'), path.join(tmp, 'mcp_ws'));
  const other = await cookedPath(path.join(tmp, 'embedded_ws'), path.join(tmp, 'elsewhere'));
  check(view.ok && view.path === 'inputs/tri.obj' && mcp.ok && mcp.path === 'inputs/tri.obj',
    `inputs/ beside the graph file (view) and in an MCP package: cooked as "inputs/tri.obj" (${view.path}, ${mcp.path})`);
  check(other.ok && other.path === path.join(tmp, 'embedded_ws', 'inputs', 'tri.obj'), `an engine based elsewhere: the absolute path (${other.path})`);
  check(mcp.where === 'in this folder' && view.where === `in ${graphDir}`,
    `the page's default words for the folder: "${mcp.where}", or the folder holding a given one ("${view.where}")`);
}

section('inputs/ watch: files copied in by hand, also after the folder was deleted and a drop made it again');
{
  const base = path.join(tmp, 'watched'), inputs = path.join(base, 'inputs');
  const engine = new Engine(createNodeHost({ baseDir: base }));
  await engine.init();
  const ws = new Session(path.join(tmp, 'watched_scratch'), engine, { inputs });
  ws.load();
  const v = await startViewer(ws, 0);
  const ac = new AbortController();
  let hello = false, events = 0;
  const stream = fetch(`${v.url}api/events`, { signal: ac.signal }).then(async (r) => {
    const rd = r.body!.getReader(), dec = new TextDecoder();
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      const s = dec.decode(value);
      hello ||= s.includes(': hello');
      events += (s.match(/"inputs":\d+/g) ?? []).length;
    }
  }).catch(() => { /* aborted */ });
  const drop = (name: string) => fetch(`${v.url}api/inputs?name=${name}`, { method: 'POST', body: TRI_OBJ }).then((r) => r.status);
  /** a file copied into inputs/ by hand once the viewer is quiet: true when an {inputs} event follows */
  const byHand = async (name: string) => {
    await sleep(600);
    const before = events;
    fs.writeFileSync(path.join(inputs, name), TRI_OBJ);
    return until(() => events > before, 5000);
  };
  try {
    await until(() => hello, 5000);
    const first = await drop('a.obj') === 200 && await byHand('b.obj');
    // Windows reports a watched folder's deletion with a stream of events and no error, and the stream outlives a new
    // folder of the same name: the old watch must go, or files copied into the new folder pass unseen
    fs.rmSync(inputs, { recursive: true });
    await sleep(600);
    const again = await drop('c.obj') === 200 && await byHand('d.obj');
    check(first && again, `a file copied into inputs/ is announced, also after the folder was deleted and a drop made it again (${first}, ${again})`);
  } finally {
    ac.abort();
    await stream;
    v.close();
  }
}

section('POST /api/vars: a burst during a cook is applied by one more cook');
{
  const engine = new Engine(createNodeHost({ baseDir: tmp }));
  await engine.init();
  const ws = new Session(path.join(tmp, 'ws'), engine);
  ws.load();
  ws.setGraph('g', { nodes: { b: { type: 'box', params: { size: '=s' } } }, vars: { s: 1 } });
  // every edit takes a while, so the next requests arrive while one runs
  const edits: Record<string, any>[] = [];
  const edit = ws.edit.bind(ws);
  ws.edit = async (name: string, ops: EditOp[], opts?: { frame?: number }) => {
    edits.push({ ...ops[0].vars });
    await sleep(300);
    return edit(name, ops, opts);
  };
  const v = await startViewer(ws, 0);
  const post = async (body: unknown) => (await fetch(`${v.url}api/vars?graph=g`, { method: 'POST', body: JSON.stringify(body) })).json() as Promise<any>;
  try {
    const first = post({ vars: { s: 2 } });
    await sleep(100);
    const replies = await Promise.all([first, post({ vars: { s: 3 } }), post({ vars: { s: 4, t: 1 } }), post({ vars: { s: 5 } })]);
    check(edits.length === 2 && edits[0].s === 2 && edits[1].s === 5 && edits[1].t === 1, `four requests, two edits: the first, then the merged rest (${JSON.stringify(edits)})`);
    check(replies.every((r) => r.ok) && replies[0].vars.s === 2 && replies.slice(1).every((r) => r.vars.s === 5 && r.vars.t === 1),
      `every request is answered after its values are applied (${replies.map((r) => r.vars.s).join(', ')})`);
    const g = ws.getGraph('g');
    check(g.vars?.s === 5 && g.vars?.t === 1, 'the latest values are stored');
    const stored = JSON.parse(fs.readFileSync(path.join(ws.graphDir, 'g.json'), 'utf8'));
    check(stored.vars.s === 5 && stored.vars.t === 1, 'and persisted in the package');
  } finally { v.close(); }
}

section('package values: write time, failed rename, and Stop with values waiting');
{
  const seen: number[] = [];
  let release = () => {};
  let hold = new Promise<void>((resolve) => { release = resolve; });
  defineNode({
    type: 'test_view_saved', category: 'flow', summary: 'test only: waits while a value cook runs', inputs: [],
    params: { value: { type: 'float', default: 1, desc: 'value' } },
    cook: async (ctx) => {
      seen.push(ctx.p.value);
      if ([2, 3, 5].includes(ctx.p.value)) await hold;
      return new GeoBuilder().build();
    },
  });
  const dir = path.join(tmp, 'saved');
  const engine = new Engine(createNodeHost({ baseDir: dir }));
  await engine.init();
  const ws = new Session(dir, engine);
  ws.load();
  ws.setGraph('g', { nodes: { a: { type: 'test_view_saved', params: { value: '=s' } } }, vars: { s: 1 } });
  const v = await startViewer(ws, 0);
  const post = async (s: number) => {
    const res = await fetch(`${v.url}api/vars?graph=g`, { method: 'POST', body: JSON.stringify({ vars: { s } }) });
    return { status: res.status, j: await res.json() as any };
  };
  const file = ws.graphFile('g');
  try {
    const saving = post(2);
    const cooking = await until(() => seen.includes(2), 5000);
    const written = fs.statSync(file);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')).vars.s;
    // A different mtime at the end of the cook distinguishes the original save from a later stat.
    fs.utimesSync(file, written.atime, new Date(written.mtimeMs - 60_000));
    release();
    const saved = await saving;
    check(cooking && stored === 2 && saved.j.ok && saved.j.savedAt === Math.trunc(written.mtimeMs),
      'the value is on disk during its cook and the answer gives the original write time');

    const before = ws.getGraph('g'), disk = fs.readFileSync(file, 'utf8');
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === file) throw new Error('could not replace the graph file');
      return rename(from, to);
    };
    try {
      const { j } = await post(8);
      check(!j.ok && j.savedAt === undefined && /^graphs\/g\.json could not be written: it may be read-only/.test(j.notSaved ?? '') && !/\.part/.test(j.notSaved) && j.vars.s === 2,
        `a failed rename answers that the value was not saved, naming the graph file and not its temporary file, and returns the stored value (${j.notSaved})`);
      check(ws.getGraph('g') === before && fs.readFileSync(file, 'utf8') === disk && !fs.readdirSync(path.dirname(file)).some((f) => f.endsWith('.part')),
        'a failed rename keeps the previous graph in memory and on disk and removes the temporary file');
    } finally { fs.renameSync = rename; }

    hold = new Promise<void>((resolve) => { release = resolve; });
    const active = post(3);
    const running = await until(() => seen.includes(3), 5000);
    const waiting = post(4);
    const queued = await until(() => ws.activity('g')?.superseded === true, 5000);
    const stopped = await (await fetch(`${v.url}api/cook/stop?graph=g`, { method: 'POST' })).json() as any;
    release();
    const [, last] = await Promise.all([active, waiting]);
    check(running && queued && stopped.stopping && last.j.stopped === 'a' && Number.isFinite(last.j.savedAt) && last.j.vars.s === 4
      && JSON.parse(fs.readFileSync(file, 'utf8')).vars.s === 4 && !seen.includes(4) && ws.held('g'),
      'Stop saves the queued value, returns its write time and holds the graph without running the node for that value');

    hold = new Promise<void>((resolve) => { release = resolve; });
    const next = new Session(path.join(tmp, 'other'), engine);
    next.load();
    next.setGraph('g', { ...ws.getGraph('g'), vars: { s: 10 } });
    const oldActive = post(5);
    const oldRunning = await until(() => seen.includes(5), 5000);
    const oldWaiting = post(6);
    const oldQueued = await until(() => ws.activity('g')?.superseded === true, 5000);
    v.setSession(next);
    release();
    const [previous, dropped] = await Promise.all([oldActive, oldWaiting]);
    check(oldRunning && oldQueued && Number.isFinite(previous.j.savedAt) && previous.j.vars.s === 5
      && dropped.j.notSaved === 'the package changed' && next.getGraph('g').vars?.s === 10,
      'a package switch answers the old write and keeps its queued value out of the new package');
  } finally { release(); v.close(); }
}

section('a dropped PNG and an image-only graph show as textured quads');
{
  const engine = new Engine(createNodeHost({ baseDir: path.join(tmp, 'wspng') }));
  await engine.init();
  const ws = new Session(path.join(tmp, 'wspng'), engine);
  ws.load();
  ws.setGraph('tex', { nodes: { noise: { type: 'tex_noise', params: { resolution: [32, 16] } } } });
  const v = await startViewer(ws, 0);
  /** The JSON chunk of a GLB response. */
  const glbJSON = async (p: string) => {
    const b = new Uint8Array(await (await fetch(v.url + p)).arrayBuffer());
    return new TextDecoder().decode(b.slice(0, 4)) === 'glTF' ? JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + new DataView(b.buffer).getUint32(12, true)))) : null;
  };
  const quad = (j: any, name: string) => !!j && j.meshes?.length === 1 && j.images?.length === 1 && j.materials?.[0]?.name === `image:${name}`
    && !!j.materials[0].extensions?.KHR_materials_unlit && !!j.materials[0].pbrMetallicRoughness?.baseColorTexture;
  try {
    // a 4 × 2 RGBA PNG, as the page uploads a dropped file
    const png = encodePNG(new Uint8Array(32).fill(200), 4, 2, (d) => zlib.deflateSync(d));
    const up = await fetch(`${v.url}api/inputs?name=albedo.png`, { method: 'POST', body: png });
    check(up.status === 200, `POST /api/inputs stores a PNG (${up.status})`);
    const list = await (await fetch(v.url + 'api/inputs')).json() as any[];
    check(list.some((f) => f.path === 'albedo.png' && f.kind === 'image'), 'GET /api/inputs lists it as an image');
    const j = await glbJSON('api/input?path=albedo.png');
    check(quad(j, 'albedo'), `GET /api/input returns one flat quad with the image as an unlit base colour map (${JSON.stringify(j?.materials?.map((m: any) => m.name))})`);
    const info = await (await fetch(v.url + 'api/input_info?path=albedo.png')).json() as any;
    check(/images \(1\): "albedo" 4×2/.test(info.summary), `GET /api/input_info summarises the image (${info.summary?.split('\n')[1]})`);
    check(quad(await glbJSON('api/geo?graph=tex'), 'noise'), 'a graph whose output is only an image shows it the same way (GET /api/geo)');
  } finally { v.close(); }
}

section('GET /api/geo: the terrain detail (heightfield_res) draws a heightfield finer or coarser');
{
  const engine = new Engine(createNodeHost({ baseDir: path.join(tmp, 'wshf') }));
  await engine.init();
  const ws = new Session(path.join(tmp, 'wshf'), engine);
  ws.load();
  // 129 × 129 samples: the default preview (512 quads per side) draws every one; 64 quads per side every 2nd
  ws.setGraph('land', { nodes: { hf: { type: 'heightfield', params: { size: [128, 128], resolution: 1 } }, n: { type: 'heightfield_noise', in: ['hf'], params: { amplitude: 5 } } } });
  const v = await startViewer(ws, 0);
  const positions = async (q: string) => {
    const b = new Uint8Array(await (await fetch(`${v.url}api/geo?graph=land${q}`)).arrayBuffer());
    const j = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + new DataView(b.buffer).getUint32(12, true))));
    return j.meshes.flatMap((m: any) => m.primitives).reduce((s: number, p: any) => s + j.accessors[p.attributes.POSITION].count, 0);
  };
  try {
    const def = await positions(''), coarse = await positions('&heightfield_res=64'), full = await positions('&heightfield_res=full'), junk = await positions('&heightfield_res=nope');
    check(def === 129 * 129 && coarse === 65 * 65 && full === def && junk === def, `the default draws every sample of a small field, 64 quads per side every 2nd, "full" every one, junk the default (${def}, ${coarse}, ${full}, ${junk})`);
  } finally { v.close(); }
  check(heightfieldRes(null) === HEIGHTFIELD_PREVIEW_RES && heightfieldRes('preview') === 512 && heightfieldRes('full') === Infinity && heightfieldRes('2048') === 2048 && heightfieldRes('3') === 512,
    'the setting as quads per side: preview 512, a number, full every sample; nonsense the preview');
}

section('GET /api/geo: the preview GLB of many packed sources and their edge cases, byte for byte');
{
  // the problems of a GLB's layout: chunks, every buffer view inside its buffer (the BIN chunk), every accessor inside
  // its view and aligned, EXT_meshopt_compression views inside the BIN chunk and as long as count × stride
  const glbProblems = (b: Uint8Array): string[] => {
    const out: string[] = [], dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (b.byteLength < 28 || dv.getUint32(0, true) !== 0x46546c67) return ['not a GLB'];
    if (dv.getUint32(8, true) !== b.byteLength) out.push(`header length ${dv.getUint32(8, true)} != ${b.byteLength} bytes`);
    const jsonLen = dv.getUint32(12, true), binAt = 20 + jsonLen;
    const json = JSON.parse(new TextDecoder().decode(b.subarray(20, binAt)));
    const binLen = binAt + 8 <= b.byteLength ? dv.getUint32(binAt, true) : 0;
    if (jsonLen % 4 || binLen % 4) out.push('chunk lengths not 4-byte aligned');
    if (binAt + 8 + binLen > b.byteLength) out.push(`BIN chunk (${binLen} bytes) runs past the file`);
    const buffers: any[] = json.buffers ?? [];
    if ((buffers[0]?.byteLength ?? 0) > binLen) out.push(`buffer 0 (${buffers[0].byteLength} bytes) is longer than the BIN chunk (${binLen})`);
    // the bytes a buffer holds: the BIN chunk for the GLB's own buffer, none for a meshopt fallback
    const held = (i: number) => (buffers[i]?.extensions?.EXT_meshopt_compression?.fallback ? 0 : i === 0 && !buffers[0]?.uri ? binLen : 0);
    (json.bufferViews ?? []).forEach((v: any, i: number) => {
      if ((v.byteOffset ?? 0) + v.byteLength > (buffers[v.buffer]?.byteLength ?? 0)) out.push(`bufferView ${i} ends past buffer ${v.buffer}`);
      if (v.byteStride !== undefined && v.byteStride % 4) out.push(`bufferView ${i}: stride ${v.byteStride}`);
      const m = v.extensions?.EXT_meshopt_compression;
      if (m) {
        if ((m.byteOffset ?? 0) + m.byteLength > held(m.buffer)) out.push(`bufferView ${i}: compressed data ends past the BIN chunk`);
        if (m.count * m.byteStride !== v.byteLength) out.push(`bufferView ${i}: decodes to ${m.count} × ${m.byteStride} bytes, not ${v.byteLength}`);
      } else if ((v.byteOffset ?? 0) + v.byteLength > held(v.buffer)) out.push(`bufferView ${i} ends past the BIN chunk`);
    });
    const CS: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
    const NC: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
    (json.accessors ?? []).forEach((a: any, i: number) => {
      const v = json.bufferViews?.[a.bufferView];
      if (!v) { out.push(`accessor ${i} has no bufferView`); return; }
      const cs = CS[a.componentType], es = cs * NC[a.type], stride = v.byteStride ?? es, at = a.byteOffset ?? 0;
      if (!(a.count >= 1)) out.push(`accessor ${i}: count ${a.count}`);
      else if (at + (a.count - 1) * stride + es > v.byteLength) out.push(`accessor ${i} ends past bufferView ${a.bufferView}`);
      if (((v.byteOffset ?? 0) + at) % cs) out.push(`accessor ${i} is not aligned to its ${cs}-byte components`);
    });
    return out;
  };
  const instancesIn = (root: any) => { let n = 0; root.traverse((o: any) => { if (o.isInstancedMesh) n += o.count; }); return n; };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 3, 1];
  // test only: instances of an empty source and of a source with points but no prims, as an edit can leave them
  defineNode({
    type: 'test_view_odd_instances', category: 'copy', summary: 'test only: instances of an empty source and of points without prims', inputs: [], params: {},
    cook: () => Geometry.merge([packedFromMatrices(new Geometry(), [I, I]), packedFromMatrices(new Geometry({ positions: [0, 0, 0, 1, 1, 1] }), [I])]),
  });
  // test only: a packed prim whose source is missing, which no GLB can be written for
  defineNode({
    type: 'test_view_bad_source', category: 'copy', summary: 'test only: a packed prim without its source', inputs: [], params: {},
    cook: () => { const g = packedFromMatrices(new GeoBuilder().build(), [I]); g.packedSource![0] = 7; return g; },
  });
  const engine = new Engine(createNodeHost({ baseDir: path.join(tmp, 'wsglb') }));
  await engine.init();
  const ws = new Session(path.join(tmp, 'wsglb'), engine);
  ws.load();
  const named = (src: string, prefix: string) => ({ type: 'wrangle', in: [src], params: { run_over: 'prims', code: `s@name = '${prefix}' + i@copynum;` } });
  ws.setGraph('dress', {
    nodes: {
      terrain: { type: 'heightfield', params: { size: [60, 60] } },
      hills: { type: 'heightfield_noise', in: ['terrain'], params: { amplitude: 3 } },
      lots: { type: 'grid', params: { size: [15, 10], rows: 10, cols: 15 } },
      box: { type: 'box', params: { size: [0.5, 1, 0.5] } },
      tube: { type: 'tube', params: { radius: 0.3, height: 2 } },
      boxes: { type: 'copy_to_points', in: ['box', 'lots'] },
      tubes: { type: 'copy_to_points', in: ['tube', 'lots'] },
      box_names: named('boxes', 'b'),
      tube_names: named('tubes', 't'),
      rail: { type: 'line', params: { length: 2, points: 5 } },
      rail_name: { type: 'attrib_create', in: ['rail'], params: { name: 'name', class: 'prim', value: 'rail' } },
      parts: { type: 'merge', in: ['box_names', 'tube_names', 'rail_name'] },
      wood: { type: 'material', in: ['parts'], params: { name: 'wood', group: '@copynum<50', base_color: '#884422' } },
      // a material group that matches no prim, on the sources and on the instances
      library: { type: 'material', in: ['wood'], params: { name: 'unused', group: '@copynum<0' } },
      ground: { type: 'grid', params: { size: [50, 50] } },
      spots: { type: 'scatter', in: ['ground'], params: { count: 1000 } },
      tinted: { type: 'color', in: ['spots'], params: { mode: 'random' } },
      dressing: { type: 'copy_to_points', in: ['library', 'tinted'], params: { pack: true, variants: 'name' } },
      leaves: { type: 'material', in: ['dressing'], params: { name: 'leaf', group: '@P.x>10' } },
      nowhere: { type: 'material', in: ['leaves'], params: { name: 'nowhere', group: '@P.x>1000' } },
      // instances of a points-only source (scattered points copied as they are)
      dots: { type: 'scatter', in: ['ground'], params: { count: 20 } },
      dot_spots: { type: 'scatter', in: ['ground'], params: { count: 5 } },
      dot_instances: { type: 'copy_to_points', in: ['dots', 'dot_spots'], params: { pack: true } },
      odd: { type: 'test_view_odd_instances' },
      dressed: { type: 'merge', in: ['hills', 'nowhere', 'dot_instances', 'odd'] },
    },
    output: 'dressed',
  });
  ws.setGraph('broken', { nodes: { bad: { type: 'test_view_bad_source' } } });
  const v = await startViewer(ws, 0);
  try {
    const info = await (await fetch(`${v.url}api/info?graph=dress&node=dressed`)).json() as any;
    const res = await fetch(`${v.url}api/geo?graph=dress&node=dressed`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const sources = Number(/instances of ([\d,]+) sources/.exec(info.summary ?? '')?.[1].replace(/,/g, '') ?? 0);
    check(res.status === 200 && sources > 300 && /1 heightfield/.test(info.summary ?? ''), `the edge-case dressing cooks and serves a GLB (${String(info.summary).split('\n')[1]})`);
    const problems = glbProblems(bytes);
    check(!problems.length, `its chunks, buffer views and accessors are in bounds and aligned (${problems.slice(0, 3).join('; ') || `${bytes.byteLength} bytes`})`);
    const root = await parseGLB(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const instances = instancesIn(root), pieces = new MeshObject('out', root).pieceCount();
    // three.js instances triangle meshes only: the instanced meshes hold polygons, and sources of lines (the rail) or
    // points alone are written as copies, so every instance three.js sees is an instance the importer reads back
    check(instances >= 990 && pieces > instances, `the page's parseGLB loads it: ${instances} instances, ${pieces} pieces`);
    const back = await importGeometryAsync(bytes, 'glb');
    check(back.numPacked === instances && back.volumes.length === 0, `the glTF importer reads the instanced meshes back as packed prims (${back.numPacked} of ${instances})`);
    // the web app's baked preview.glb: the same result with EXT_meshopt_compression
    const r = await ws.cook('dress', 'dressed');
    const mo = await previewGLB(r.geo!, { compress: 'meshopt' }), moProblems = glbProblems(mo);
    const moInstances = instancesIn(await parseGLB(mo.buffer.slice(mo.byteOffset, mo.byteOffset + mo.byteLength)));
    check(!moProblems.length && moInstances === instances,
      `with meshopt: compressed views in the BIN chunk, decoded sizes consistent, ${moInstances} instances (${moProblems.slice(0, 3).join('; ') || `${mo.byteLength} bytes`})`);
    // a result whose GLB cannot be written: the cook is good, the route says the preview failed
    const binfo = await fetch(`${v.url}api/info?graph=broken`);
    const bres = await fetch(`${v.url}api/geo?graph=broken`), bj = await bres.json() as any;
    check(binfo.status === 200 && bres.status === 500 && bj.preview === true && /^preview failed: a packed prim names packed source 7, and the geometry has 1 /.test(bj.error ?? ''), `a GLB that cannot be written answers 500 "preview failed: …", saying why (${bj.error})`);
  } catch (e: any) {
    check(false, stopped(e));
  } finally { v.close(); }
}

section('markers: POST /api/markers writes inputs/markers.json, read back through a file node');
{
  // the engine the CLI and the MCP server use, its base directory the package: agents read "inputs/markers.json"
  const dir = path.join(tmp, 'mk');
  const engine = new Engine(createNodeHost({ baseDir: dir }));
  await engine.init();
  const ws = new Session(dir, engine);
  ws.load();
  const v = await startViewer(ws, 0);
  const api = async (method: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${v.url}api/markers`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, j: await r.json() as any };
  };
  const listed = async () => ((await (await fetch(`${v.url}api/inputs`)).json()) as any[]).map((f) => f.path);
  const geoFile = path.join(ws.inputDir, 'markers.json'), listFile = path.join(ws.inputDir, '.markers.json');
  const ac = new AbortController();
  let events = '';
  const stream = fetch(v.url + 'api/events', { signal: ac.signal }).then(async (r) => {
    const rd = r.body!.getReader(), dec = new TextDecoder();
    for (;;) { const { value, done } = await rd.read(); if (done) break; events += dec.decode(value); }
  }).catch(() => { /* aborted */ });
  try {
    await until(() => events.includes(': hello'), 5000);
    check(JSON.stringify((await api('GET')).j) === '{"markers":[]}', 'GET /api/markers is an empty list before any marker');

    const markers = [
      { id: 'a', kind: 'site', name: 'village', points: [[10, 2, -5]], radius: 5 },
      { id: 'b', kind: 'site', name: 'well', points: [[-4, 1, 3]] }, // radius: the default 5
      { id: 'c', kind: 'path', name: 'road', points: [[0, 0, 0], [20, 1, 0], [20, 2, 30]] },
      { id: 'd', kind: 'zone', name: 'keep empty', points: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]] }, // clockwise seen from above
      { id: 'e', kind: 'volume', name: 'no trees', points: [[30, 1, 30], [20, 2, 40]], height: 8 },
    ];
    const startedAt = Date.now();
    const r = await api('POST', { markers });
    check(Number.isFinite(r.j.savedAt) && r.j.savedAt >= startedAt && r.j.savedAt <= Date.now(), 'the guides answer gives a write time between the request and its answer');
    check(r.status === 200 && r.j.ok && r.j.count === 5 && r.j.path === 'markers.json' && r.j.points === 17 && r.j.prims === 8,
      `POST /api/markers with two sites, a path, a zone and a volume: 200 (${JSON.stringify(r.j)})`);
    check(await until(() => /data: \{"inputs":\d+\}/.test(events), 5000), 'and broadcasts an {inputs: n} event');
    const names = await listed();
    check(fs.existsSync(geoFile) && fs.existsSync(listFile) && names.includes('markers.json') && !names.includes('.markers.json') && !fs.readdirSync(ws.inputDir).some((f) => f.endsWith('.part')),
      `inputs/markers.json is listed, the editable inputs/.markers.json is stored but hidden (${JSON.stringify(names)})`);
    const expected = markers.map((m) => (m.id === 'b' ? { ...m, radius: 5 } : m));
    check(JSON.stringify((await api('GET')).j.markers) === JSON.stringify(expected), 'GET /api/markers returns the same list (defaults filled in)');

    const cooked = await engine.cook({ nodes: { f: { type: 'file', params: { path: 'inputs/markers.json' } } }, output: 'f' });
    const g = cooked.geo!;
    check(cooked.ok && g.numPoints === 17 && g.numPrims === 8, `a file node reads inputs/markers.json (${cooked.errors.map((e) => e.message).join('; ') || `${g.numPoints} points, ${g.numPrims} prims`})`);
    if (cooked.ok) {
      const pt = (a: string) => g.points.get(a), pr = (a: string) => g.prims.get(a);
      const sites = [...Array(g.numPoints).keys()].filter((i) => pt('role')?.get(i) === 'site');
      check(sites.length === 2 && sites.map((i) => pt('name')?.get(i)).join() === 'village,well' && sites.every((i) => pt('pscale')?.get(i) === 5 && JSON.stringify(pt('orient')?.get(i)) === '[0,0,0,1]'),
        `2 points with role site, pscale 5, orient identity and their names (${sites.map((i) => `${pt('name')?.get(i)} ${pt('pscale')?.get(i)}`).join(', ')})`);
      const ofRole = (role: string) => [...Array(g.numPrims).keys()].filter((p) => pr('role')?.get(p) === role);
      const [road] = ofRole('path'), [zone] = ofRole('zone'), vol = ofRole('volume');
      check(ofRole('path').length === 1 && g.primClosed[road] === 0 && g.primSize(road) === 3 && pr('name')?.get(road) === 'road', 'one open polyline (3 points) with role path, named road');
      const N = primNormals(g);
      check(ofRole('zone').length === 1 && g.primClosed[zone] === 1 && g.primSize(zone) === 4 && pr('name')?.get(zone) === 'keep empty' && N[zone * 3 + 1] > 0.99,
        `one closed polyline (4 points) with role zone, named "keep empty", turned to face up (normal y ${N[zone * 3 + 1]?.toFixed(2)})`);
      // the box: 6 closed quads on 8 points, each edge shared by two faces in opposite directions, faces pointing out
      const P = g.P, corners = new Set(vol.flatMap((p) => g.primPoints(p)));
      const lo = [0, 1, 2].map((a) => Math.min(...[...corners].map((i) => P[i * 3 + a]))), hi = [0, 1, 2].map((a) => Math.max(...[...corners].map((i) => P[i * 3 + a])));
      const edges = new Map<string, number>();
      for (const p of vol) { const q = g.primPoints(p); q.forEach((a, k) => { const key = `${a}>${q[(k + 1) % q.length]}`; edges.set(key, (edges.get(key) ?? 0) + 1); }); }
      const closed = edges.size === 24 && [...edges].every(([k, n]) => { const [a, b] = k.split('>'); return n === 1 && edges.get(`${b}>${a}`) === 1; });
      const outward = vol.every((p) => {
        const q = g.primPoints(p), c = [0, 1, 2].map((a) => q.reduce((s, i) => s + P[i * 3 + a], 0) / q.length);
        return [0, 1, 2].reduce((s, a) => s + N[p * 3 + a] * (c[a] - (lo[a] + hi[a]) / 2), 0) > 0;
      });
      check(vol.length === 6 && vol.every((p) => g.primClosed[p] && g.primSize(p) === 4 && pr('name')?.get(p) === 'no trees') && corners.size === 8 && closed && outward
        && [lo, hi].map((x) => x.join()).join(' ') === '20,1,30 30,9,40',
        `one closed box of 6 quads with role volume, named "no trees", facing out, from the lower corner up 8 m (${lo.join()} → ${hi.join()})`);
    }

    const before = fs.readFileSync(geoFile, 'utf8');
    const bad: [unknown, RegExp][] = [
      [{ markers: 'x' }, /"markers"/],
      [{ markers: [{ kind: 'lake', name: 'x', points: [[0, 0, 0]] }] }, /kind "lake"/],
      [{ markers: [{ kind: 'path', name: 'x', points: [[0, 0, 0]] }] }, /2 or more points/],
      [{ markers: [{ kind: 'zone', name: 'x', points: [[0, 0, 0], [1, 0, 0]] }] }, /3 or more points/],
      [{ markers: [{ kind: 'site', name: 'A', points: [[0, 0, 0]] }, { kind: 'site', name: ' a', points: [[1, 0, 0]] }] }, /unique/],
      [{ markers: [{ kind: 'site', name: 'x', points: [[0, 'y', 0]] }] }, /\[x, y, z\]/],
      [{ markers: [{ kind: 'site', name: 'x', points: [[0, 0, 0]], radius: 0 }] }, /radius/],
      [{ markers: [{ kind: 'volume', name: 'x', points: [[0, 0, 0], [0, 0, 5]] }] }, /differ in x and in z/],
      [{ markers: [{ kind: 'site', name: '  ', points: [[0, 0, 0]] }] }, /name/],
    ];
    const replies = await Promise.all(bad.map(([b]) => api('POST', b)));
    check(replies.every((x, i) => x.status === 400 && x.j.ok === false && bad[i][1].test(x.j.error)), `invalid bodies are 400 with a message (${replies.map((x) => x.j.error).join(' | ')})`);
    const notJSON = await fetch(`${v.url}api/markers`, { method: 'POST', body: '{nope' });
    const cross = await api('POST', { markers: [] }, { origin: 'http://evil.example' });
    const del = await fetch(`${v.url}api/markers`, { method: 'DELETE' });
    check(notJSON.status === 400 && cross.status === 403 && del.status === 405 && fs.readFileSync(geoFile, 'utf8') === before && (await api('GET')).j.markers.length === 5,
      `no JSON 400, cross-origin 403, DELETE 405, and none of them changes the files (${notJSON.status}, ${cross.status}, ${del.status})`);

    fs.writeFileSync(listFile, '{"markers": [{"kind": "site"}]}');
    const broken = (await api('GET')).j;
    check(Array.isArray(broken.markers) && !broken.markers.length && /unreadable/.test(broken.error), `a broken stored list reads as empty, with the reason (${broken.error})`);
    const cleared = await api('POST', { markers: [] });
    check(cleared.status === 200 && cleared.j.count === 0 && cleared.j.path === null && !fs.existsSync(geoFile) && !fs.existsSync(listFile) && !(await listed()).includes('markers.json') && !(await api('GET')).j.markers.length,
      'an empty list removes inputs/markers.json and inputs/.markers.json');

    // as after an upload, a markers write that makes inputs/ again watches the new folder
    const announced = () => (events.match(/"inputs":\d+/g) ?? []).length;
    fs.rmSync(ws.inputDir, { recursive: true, force: true });
    await sleep(600);
    const remade = await api('POST', { markers: [markers[0]] });
    await sleep(600);
    const seen = announced();
    fs.writeFileSync(path.join(ws.inputDir, 'by-hand.obj'), TRI_OBJ);
    check(remade.status === 200 && fs.existsSync(geoFile) && await until(() => announced() > seen, 5000),
      'a markers write that makes inputs/ again watches it: a file copied in by hand is announced');

    const readList = async () => (await api('GET')).j.markers;
    let first = await readList();
    const second = [...await readList(), { ...markers[1], radius: 5 }];
    const beforeSave = announced();
    const savedBySecond = await api('POST', { markers: second });
    const heardSecond = await until(() => announced() > beforeSave, 5000);
    if (heardSecond && shouldReloadGuides(false, false)) first = await readList();
    const savedByFirst = await api('POST', { markers: [...first, { ...markers[0], id: 'f', name: 'camp' }] });
    const readBack = (await readList()).map((m: any) => m.name).join(', ');
    const disk = markersFromGeometry(await importGeometryAsync(fs.readFileSync(geoFile), 'json')).map((m: any) => m.name).join(', ');
    check(savedBySecond.status === 200 && heardSecond && savedByFirst.status === 200 && readBack === 'village, well, camp' && disk === readBack,
      `the first page keeps the second page's guide when it saves after an inputs event (API: ${readBack}, file: ${disk})`);

    const site = { ...markers[0], rotate: [0, 90, 0] };
    const box = { ...markers[4], points: [[0, 0, 0], [4, 0, 2]], height: 3, rotate: [0, 30, 0] };
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const turned = await api('POST', { markers: [site, box] });
    check(turned.status === 200 && turned.j.ok, 'POST /api/markers accepts a turned null and volume');
    const stored = await readList();
    check(same(stored.map((m: any) => m.rotate), [site.rotate, box.rotate]), 'GET /api/markers returns both rotations');
    const geometry = await importGeometryAsync(fs.readFileSync(geoFile), 'json');
    const orient = geometry.points.get('orient')?.get(0), quat = [0, 0.7071068, 0, 0.7071068];
    check(Array.isArray(orient) && orient.length === 4 && orient.every((v, i) => Math.abs(Number(v) - quat[i]) <= 1e-6),
      'the turned null is written with its quaternion');
    const points = geometry.P.subarray(3), expectedPoints = boxPoints(box).flat();
    check(points.length === 24 && points.every((v, i) => Math.abs(v - expectedPoints[i]) <= 1e-9), 'the turned volume is written with its eight world corners');
    const [siteBack, boxBack] = markersFromGeometry(geometry);
    check(same(siteBack?.rotate, site.rotate) && same(boxBack?.rotate, box.rotate) && same(boxBack?.points, box.points),
      'both rotations and the local volume corners read back from the geometry');
    const badSite = await api('POST', { markers: [{ ...site, rotate: [1, 2] }] });
    const badBox = await api('POST', { markers: [{ ...box, rotate: [10, 0, 0] }] });
    check(badSite.status === 400 && /rotate must be \[rx, ry, rz\]/.test(badSite.j.error), 'POST /api/markers rejects a malformed null rotation');
    check(badBox.status === 400 && /turns about Y only/.test(badBox.j.error), 'POST /api/markers rejects a volume rotation about X');
  } catch (e: any) {
    check(false, stopped(e));
  } finally {
    ac.abort();
    await stream;
    v.close();
  }
}

section('two packages on one folder (Session.watch)');
{
  const dir = path.join(tmp, 'shared');
  const open = async () => {
    const e = new Engine(createNodeHost({ baseDir: dir }));
    await e.init();
    const w = new Session(dir, e);
    w.load();
    w.watch();
    return w;
  };
  const a = await open(), b = await open();
  const heard: string[] = [];
  b.listeners.add((ev) => heard.push(`${ev.graph}@${ev.version}`));
  try {
    a.setGraph('main', { nodes: { box: { type: 'box' } }, output: 'box' });
    check(await until(() => b.graphs.get('main')?.output === 'box', 5000) && heard.length === 1, `a graph saved by one is read by the other, which notifies once (${heard})`);
    const before = heard.length;
    await sleep(500);
    check(heard.length === before, 'reading it back does not echo (equal content is no change)');
    await b.edit('main', [{ op: 'set', node: 'box', params: { size: [2, 2, 2] } }]);
    check(await until(() => JSON.stringify(a.graphs.get('main')?.nodes.box.params) === JSON.stringify({ size: [2, 2, 2] }), 5000), 'and the other way round');
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets', 'peg.json'), JSON.stringify({ nodes: { c: { type: 'tube' } }, output: 'c' }));
    check(await until(() => b.engine.root.assets.has('peg'), 5000), 'an asset written by another process, which makes assets/ for it, is registered');
    fs.rmSync(path.join(dir, 'graphs', 'main.json'));
    check(await until(() => !b.graphs.has('main'), 5000), 'a removed graph file removes the graph');
  } catch (e: any) {
    check(false, stopped(e));
  } finally { a.unwatch(); b.unwatch(); }
}

section('a package\'s graph files beside its manifest (examples/ keeps its graphs there)');
{
  const dir = path.join(tmp, 'beside');
  fs.mkdirSync(path.join(dir, 'graphs'), { recursive: true });
  const box = (s: number) => JSON.stringify({ nodes: { b: { type: 'box', params: { size: [s, s, s] } } }, output: 'b' });
  fs.writeFileSync(path.join(dir, 'tower.json'), box(1));
  fs.writeFileSync(path.join(dir, 'notes.json'), JSON.stringify({ title: 'not a graph' }));
  fs.writeFileSync(path.join(dir, 'twice.json'), box(3));
  fs.writeFileSync(path.join(dir, 'graphs', 'twice.json'), box(4));
  fs.mkdirSync(path.join(dir, 'more'));
  fs.writeFileSync(path.join(dir, 'more', 'deep.json'), box(5));
  check(!graphFiles(dir).has('tower'), 'a folder that is no package: only graphs/ holds graphs');
  fs.writeFileSync(path.join(dir, 'beside.topo'), JSON.stringify({ title: 'Beside', graph: 'tower' }));
  const files = graphFiles(dir);
  check([...files.keys()].sort().join() === 'tower,twice' && files.get('twice') === path.join(dir, 'graphs', 'twice.json') && files.get('tower') === path.join(dir, 'tower.json'),
    `in a package: graph files beside its manifest too, not below it, not other JSON; graphs/ wins a name both have (${[...files].map(([k, f]) => `${k}=${path.relative(dir, f)}`).join(', ')})`);
  const open = async () => { const e = new Engine(createNodeHost({ baseDir: dir })); await e.init(); const w = new Session(dir, e); w.load(); w.watch(); return w; };
  const a = await open(), b = await open();
  try {
    check(a.graphs.has('tower') && a.graphs.has('twice') && !a.graphs.has('notes') && !a.graphs.has('deep'), 'a package on the package loads them');
    await a.edit('tower', [{ op: 'set', node: 'b', params: { size: [2, 2, 2] } }]);
    check(JSON.parse(fs.readFileSync(path.join(dir, 'tower.json'), 'utf8')).nodes.b.params.size[0] === 2 && !fs.existsSync(path.join(dir, 'graphs', 'tower.json')),
      'an edit is saved into the graph\'s own file, not into graphs/');
    check(await until(() => b.graphs.get('tower')?.nodes.b.params?.size?.[0] === 2, 5000), 'another package on the package follows the file');
    fs.writeFileSync(path.join(dir, 'gate.json'), box(6));
    check(await until(() => b.graphs.has('gate'), 5000), 'a graph file saved beside the manifest appears');
    fs.rmSync(path.join(dir, 'gate.json'));
    check(await until(() => !b.graphs.has('gate'), 5000), 'and goes when its file is removed');
    a.setGraph('fresh', JSON.parse(box(1)));
    check(fs.existsSync(path.join(dir, 'graphs', 'fresh.json')), 'a new graph goes into graphs/');
    const v = await startViewer(a, 0);
    try {
      const info: any = await (await fetch(v.url + 'api/package')).json();
      check(info.package?.id === 'beside' && info.package.graph === 'tower' && info.folder === dir && Array.isArray(info.builtin),
        `GET /api/package: the package, its default graph and the folder (${JSON.stringify({ ...info, builtin: info.builtin?.length })})`);
      check(info.builtin.some((k: any) => k.name === 'topotopo/street' && /outputs: bench/.test(k.outputs)), 'and TopoTopo\'s built-in packages with their outputs');
    } finally { v.close(); }
  } catch (e: any) {
    check(false, stopped(e));
  } finally { a.unwatch(); b.unwatch(); }
}

section('saving an editable .topo copy from Studio');
{
  const dir = path.join(tmp, 'studio');
  fs.mkdirSync(path.join(dir, 'graphs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'exports'));
  fs.writeFileSync(path.join(dir, 'studio.topo'), JSON.stringify({ title: 'Studio', graph: 'main' }));
  fs.writeFileSync(path.join(dir, 'graphs', 'main.json'), JSON.stringify({ nodes: { box: { type: 'box' } }, output: 'box' }));
  fs.writeFileSync(path.join(dir, 'exports', 'box.glb'), 'baked');
  const e = new Engine(createNodeHost({ baseDir: dir }));
  await e.init();
  const ws = new Session(dir, e);
  ws.load();
  const browser = await startViewer(ws, 0);
  try {
    const url = browser.url + 'api/portable', origin = new URL(browser.url).origin;
    const key = (await (await fetch(browser.url + 'api/package')).json() as any).connect.addKey;
    const headers = { origin, 'x-topotopo-copy': key };
    check((await fetch(url)).status === 405
      && (await fetch(url, { method: 'POST', headers: { origin } })).status === 403
      && (await fetch(url, { method: 'POST', headers: { 'x-topotopo-copy': key } })).status === 403
      && (await fetch(url, { method: 'POST', headers: { ...headers, origin: 'https://other.invalid' } })).status === 403,
      'only a same-origin POST with the editor token can download a project');
    const read = async (suffix: string) => {
      const response = await fetch(url + suffix, { method: 'POST', headers });
      return decode(Buffer.from(await response.arrayBuffer()));
    };
    const regular = await read(''), baked = await read('?bakes=1');
    check(regular.has('studio.topo') && regular.has('graphs/main.json') && !regular.has('exports/box.glb')
      && baked.has('exports/box.glb'), 'Save includes editable graphs and leaves exports out unless requested');
  } finally { browser.close(); }
}

section('connecting Claude Code from a package');
{
  const dir = path.join(tmp, 'Agent & %Path% Package'), bin = path.join(tmp, 'test commands');
  fs.mkdirSync(dir);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(dir, 'agent.topo'), JSON.stringify({ title: 'Agent', graph: 'main' }));
  const e = new Engine(createNodeHost({ baseDir: dir }));
  await e.init();
  const ws = new Session(dir, e);
  ws.load();
  const oldPath = process.env.PATH, oldSession = process.env.TOPOTOPO_EDITOR_SESSION;
  const windows = process.platform === 'win32';
  const config = path.join(dir, '.mcp.json'), ignore = path.join(dir, '.gitignore');
  const marker = path.join(dir, 'claude-ran.txt');
  const writeCommand = (name: string, command: string) =>
    fs.writeFileSync(path.join(bin, name + (windows ? '.cmd' : '')), command, { mode: 0o755 });
  let browser = await startViewer(ws, 0);
  const info = async () => (await (await fetch(browser.url + 'api/package')).json() as any).connect;
  const add = (origin: string | null, key?: string, method = 'POST', body?: string) => fetch(browser.url + 'api/connect/claude', {
    method, headers: { ...(origin ? { origin } : {}), ...(key ? { 'x-topotopo-connect': key } : {}) }, body,
  });
  const readConfig = () => fs.existsSync(config) ? JSON.parse(fs.readFileSync(config, 'utf8')) : null;
  try {
    process.env.PATH = bin;
    delete process.env.TOPOTOPO_EDITOR_SESSION;
    browser.close();
    browser = await startViewer(ws, 0);
    const origin = new URL(browser.url).origin;
    const fallback = await info();
    check(fallback.addKey && connectionPanel(fallback).includes('Add to Claude Code'),
      'without claude on PATH, the panel still offers Add to Claude Code');
    check((await add('https://other.invalid', fallback.addKey)).status === 403
      && (await add(null, fallback.addKey)).status === 403 && (await add(origin)).status === 403
      && (await add(origin, 'invalid')).status === 403 && (await add(origin, fallback.addKey, 'GET')).status === 405
      && !fs.existsSync(config) && !fs.existsSync(ignore), 'cross-origin, unguarded and GET requests cannot write either file');
    fs.writeFileSync(ignore, '# My existing rules\nexports/');
    for (const launch of [['npx', '-y', 'topotopo'], ['topotopo']]) {
      if (launch[0] === 'topotopo') {
        writeCommand('topotopo', windows ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n');
        writeCommand('claude', windows ? '@echo off\r\necho ran>claude-ran.txt\r\n' : '#!/bin/sh\necho ran >claude-ran.txt\n');
      }
      const current = await info();
      const prefix = windows ? ['cmd', '/c', ...launch] : launch;
      const [command, ...args] = [...prefix, 'mcp', '--package', dir];
      check(current.commandLine === `claude mcp add topotopo -- ${prefix.join(' ')} mcp --package "${dir}"`,
        `${launch[0]} has the right Claude Code command text`);
      const block = /<details>[\s\S]*?<code>([\s\S]*?)<\/code>/.exec(connectionPanel(current))?.[1];
      const json = JSON.parse(block!.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      check(JSON.stringify(json.mcpServers.topotopo) === JSON.stringify({ command, args }),
        `${launch[0]} has the same launcher and arguments in the MCP JSON block`);
      const result = await add(origin, current.addKey, 'POST', '{"command":"ignored"}');
      check(result.ok && JSON.stringify(readConfig()?.mcpServers.topotopo) === JSON.stringify({ command, args })
        && (await result.json() as any).message === "TopoTopo is set up for Claude Code in this package folder. Open this folder in Claude Code (in the Claude app: Code, then choose the folder; in a terminal: run claude there) and allow the topotopo server if it asks.",
        `Add writes the ${launch[0]} command and arguments from the panel to the package’s .mcp.json`);
    }
    check(!fs.existsSync(marker), 'Add does not start claude even when a command is on PATH');
    check(fs.readFileSync(ignore, 'utf8') === '# My existing rules\nexports/\n.mcp.json\n',
      'Add preserves .gitignore and adds one .mcp.json line across repeated writes');

    process.env.TOPOTOPO_EDITOR_SESSION = '1';
    browser.close();
    browser = await startViewer(ws, 0);
    const desktop = await info();
    const engineArgs = [CLI_PATH, 'mcp', '--package', dir];
    check(desktop.commandLine === `claude mcp add topotopo -- "${process.execPath}" "${CLI_PATH}" mcp --package "${dir}"`
      && desktop.server.command === process.execPath && JSON.stringify(desktop.server.args) === JSON.stringify(engineArgs)
      && connectionPanel(desktop).includes('Add to Claude Code'), 'the desktop editor quotes both bundled engine paths and the package folder');
    const desktopOrigin = new URL(browser.url).origin;
    const other = { notes: { enabled: true }, mcpServers: { other: { url: 'https://other.invalid' }, topotopo: { command: 'old' } } };
    fs.writeFileSync(config, JSON.stringify(other));
    const merged = await add(desktopOrigin, desktop.addKey);
    check(merged.ok && JSON.stringify(readConfig()) === JSON.stringify({ ...other, mcpServers: { ...other.mcpServers, topotopo: desktop.server } }),
      'Add replaces topotopo and preserves the other servers and keys');

    const already = JSON.stringify({ mcpServers: { topotopo: { args: engineArgs, command: process.execPath } } }, null, 4);
    fs.writeFileSync(config, already);
    const repeat = await add(desktopOrigin, desktop.addKey);
    check(repeat.ok && (await repeat.json() as any).message === 'TopoTopo is already set up for Claude Code in this folder.'
      && fs.readFileSync(config, 'utf8') === already, 'Add reports an identical entry and leaves its formatting alone');

    for (const bad of ['{', '[]', '{"mcpServers":null}', '{"mcpServers":[]}']) {
      fs.writeFileSync(config, bad);
      const result = await add(desktopOrigin, desktop.addKey);
      check(!result.ok && (await result.json() as any).message === "This folder's .mcp.json could not be read. Fix or remove it, then try again."
        && fs.readFileSync(config, 'utf8') === bad, `Add refuses ${bad} and leaves .mcp.json as it is`);
    }
  } finally {
    browser.close();
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    if (oldSession === undefined) delete process.env.TOPOTOPO_EDITOR_SESSION; else process.env.TOPOTOPO_EDITOR_SESSION = oldSession;
  }
}

section('the editor on a package with an unreadable graph file');
{
  const dir = path.join(tmp, 'unreadable');
  fs.mkdirSync(path.join(dir, 'graphs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'unreadable.topo'), JSON.stringify({ title: 'Unreadable', graph: 'main' }));
  fs.writeFileSync(path.join(dir, 'graphs', 'main.json'), '}');
  const engine = new Engine(createNodeHost({ baseDir: dir }));
  await engine.init();
  const { session, loaded } = openPackage(engine, dir, { watch: true });
  const v = await startViewer(session, 0);
  try {
    const r = await fetch(v.url + 'api/package'), info = await r.json() as any;
    const unread = info.unread?.[0];
    check(r.ok && info.unread?.length === 1 && unread?.file === 'graphs/main.json' && !!unread.error
      && loaded.graphErrors[0] === `${unread.file}: ${unread.error}` && !session.graphs.size,
      'GET /api/package carries the unreadable graph path and parser error');
  } catch (e: any) {
    check(false, stopped(e));
  } finally { v.close(); session.unwatch(); }
}

section('opening a package leaves its folder as it was; the package editor makes inputs/');
{
  const manifest = (dir: string) => fs.writeFileSync(path.join(dir, path.basename(dir) + '.topo'), JSON.stringify({ title: 'Quiet', graph: 'main' }));
  const listing = (dir: string) => (fs.readdirSync(dir, { recursive: true }) as string[]).map(String).sort().join(', ');
  const engineOn = async (dir: string) => { const e = new Engine(createNodeHost({ baseDir: dir })); await e.init(); return e; };
  const spec = { nodes: { b: { type: 'box' } }, output: 'b' };
  // a package that holds only its manifest and graphs/main.json, as one in a downloads folder does
  const quiet = path.join(tmp, 'quiet');
  fs.mkdirSync(path.join(quiet, 'graphs'), { recursive: true });
  manifest(quiet);
  fs.writeFileSync(path.join(quiet, 'graphs', 'main.json'), JSON.stringify(spec));
  const before = listing(quiet);
  const plain = openPackage(await engineOn(quiet), quiet);
  check(plain.loaded.graphs === 1 && listing(quiet) === before, `openPackage reads the package and makes no folder (${listing(quiet)})`);
  const watched = openPackage(await engineOn(quiet), quiet, { watch: true });
  check(listing(quiet) === before, `nor does opening it with a watch (${listing(quiet)})`);
  watched.session.unwatch();
  // a package with nothing but its manifest: the first graph made makes graphs/, and a session that watches hears it
  const bare = path.join(tmp, 'bare');
  fs.mkdirSync(bare, { recursive: true });
  manifest(bare);
  const writer = openPackage(await engineOn(bare), bare);
  const listener = openPackage(await engineOn(bare), bare, { watch: true });
  check(listing(bare) === 'bare.topo', `a package of its manifest only stays so (${listing(bare)})`);
  writer.session.setGraph('main', spec);
  check(listing(bare) === ['bare.topo', 'graphs', path.join('graphs', 'main.json')].join(', '), `the first graph saved makes graphs/ and nothing else (${listing(bare)})`);
  check(await until(() => listener.session.graphs.has('main'), 5000), 'a session watching from before graphs/ was there hears the graph');
  listener.session.unwatch();
  // the editor makes the package's inputs/: people open that folder to drop reference files in
  const v = await startViewer(plain.session, 0);
  try {
    check(fs.statSync(path.join(quiet, 'inputs'), { throwIfNoEntry: false })?.isDirectory() && !fs.existsSync(path.join(quiet, 'assets')) && !fs.existsSync(path.join(quiet, 'exports')),
      `the editor makes inputs/ when it opens the package, and no other folder (${listing(quiet)})`);
  } finally { v.close(); }
}

section('viewer setSession');
{
  const mk = async (name: string, graph: string) => {
    const dir = path.join(tmp, name);
    const e = new Engine(createNodeHost({ baseDir: dir }));
    await e.init();
    const w = new Session(dir, e);
    w.load();
    w.setGraph(graph, { nodes: { s: { type: 'sphere' } }, output: 's' });
    return w;
  };
  const one = await mk('swap-one', 'first'), two = await mk('swap-two', 'second');
  const v = await startViewer(one, 0);
  const ac = new AbortController();
  try {
    const names = async () => ((await (await fetch(v.url + 'api/graphs')).json()) as any[]).map((g: any) => g.name).join();
    const packageInfo = async () => await (await fetch(v.url + 'api/package')).json() as any;
    check(await names() === 'first', 'serves the first package');
    const first = await packageInfo();
    let ended = false;
    const stream = fetch(v.url + 'api/events', { signal: ac.signal }).then(async (r) => { for await (const _ of r.body as any) { /* read */ } ended = true; }).catch(() => {});
    check(await until(() => v.clients() === 1, 3000), 'clients() counts the open page');
    v.setSession(two);
    check(await names() === 'second', 'after setSession the routes serve the new package at the same URL');
    const second = await packageInfo();
    check(first.folder === one.dir && second.folder === two.dir && !!first.instanceId && first.instanceId === second.instanceId
      && first.reopen === null && second.reopen === null, 'the same viewer instance reports the new folder after setSession, with no web app link');
    check(await until(() => ended, 3000) && v.clients() === 0, 'open pages are disconnected so they reconnect and reload');
    await two.edit('second', [{ op: 'set', node: 's', params: { radius: 2 } }]);
    check(two.listeners.size === 2 && one.listeners.size === 0, 'the viewer (events and outputs) listens to the new package only');
    void stream;
  } catch (e: any) {
    check(false, stopped(e));
  } finally { ac.abort(); v.close(); }
}

console.log(`\n${passes} passed, ${failures} failed${failures ? ` — temp ${tmp}` : ''}`);
if (!failures) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e: any) { if (e?.code !== 'EPERM' && e?.code !== 'EBUSY') throw e; }
process.exit(failures ? 1 : 0);
