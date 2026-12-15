// The web app's pages as plain HTML strings: the front page (the registered workspaces and libraries as cards, a
// search over every package and output), the package block a package's folder page shows (src/web/folder-page.ts),
// the storage page, the embed page a board frames and the 3D view of a model file. Pure functions of their data and a
// URL builder. Styles and the small page script are files: app/web.css and app/web.js here, app/embed.js in the viewer.

import { TOPOTOPO_VERSION } from '../host/version.ts';
import { BUILTIN_LIBRARY } from '../config.ts';
import { CONNECT_TITLE, connectionPanel } from '../viewer/app/connect-panel.js';
import type { agentConnection } from './connect.ts';
import type { RenderOptions } from '../render/raster.ts';
import type { BakeItem, BakeSnapshot } from './bake.ts';

export interface Urls {
  home: string;
  desktop?: boolean;
  /** a package's stable address (/p/<library or workspace>/<id>): it leads to its folder page */
  package(lib: string, id: string): string;
  thumb(lib: string, id: string, version?: string | number): string;
  glb(lib: string, id: string, version?: string | number): string;
  embed(lib: string, id: string): string;
  file(lib: string, id: string, rel: string): string;
  /** a package's editor (a built-in package's opens on a try copy) */
  edit(lib: string, id: string): string;
  /** a folder page of a workspace ("w") or library ("l"), '' for its root */
  folder(kind: string, name: string, rel: string): string;
  /** a file of a workspace or library, as the browser shows it */
  raw(kind: string, name: string, rel: string): string;
  /** the 3D view of a model file (glb, gltf) */
  model(kind: string, name: string, rel: string): string;
  /** the web app's own files (web.css, web.js) */
  asset(name: string): string;
  /** the viewer's modules (embed.js, scene.js) */
  app(name: string): string;
  /** three.js: the import map's base for build/ and examples/jsm/ */
  three: string;
}

export interface CardData {
  lib: string; id: string; title: string; collection: string; tags: string[]; description: string; updated: number;
  status: 'ok' | 'failed' | 'waiting' | 'baking' | 'new' | 'empty' | 'unread'; version: string;
  /** its folder page */
  url?: string;
  /** a package: its full name and newest version (null before the first is published) */
  pkg?: { name: string; version: string | null };
  /** a package's outputs in its newest version, which the search finds by name, label, kind and tag */
  outputs?: { type: string; alias?: string; label: string; kind?: string; tags: string[] }[];
  /** the packages it uses (the search finds a package by them), and those with a newer version than the one in use */
  usesPackages?: string[];
  updates?: { name: string; version: string; newest: string }[];
  /** its folder as a file's card says where it is (~ for the home folder) */
  where?: string;
  /** the other .topo files it uses by path, by the names it gives them ("houses") */
  usesFiles?: string[];
}

/** A .topo file in a folder's view: its path from the folder, and its card (or why it cannot be listed). */
export type FolderViewFile = { rel: string; card: CardData } | { rel: string; error: string };

/** A package that uses another, with the version it uses. */
export interface UserRow { lib: string; id: string; title: string; version: string; url: string }

export interface VarRow { name: string; value: unknown; desc?: string; min?: number; max?: number }
export interface FileRow { path: string; size: number; image: boolean }
/**
 * A published output: the node type a graph names it with ("owner/name/output"; `alias` "owner/name" for the default),
 * its kind and tags (none in a version published before TopoTopo recorded kinds), and its thumbnail when the package
 * keeps one (thumbs/<output>.png: TopoTopo's built-in packages do).
 */
export interface OutputRow { type: string; alias?: string; label: string; kind?: string; tags: string[]; graph: string; node: string; params: string[]; inputs: string[]; thumb?: string; open?: string }
/** A published version: `big` when it starts a big version, `marked` when its author marked it big; its outputs. */
export interface VersionRow { version: string; note: string; published: string; big: boolean; marked: boolean; outputs?: OutputRow[] }
export interface PackageData extends CardData {
  /** one of TopoTopo's own packages (its built-in library): nothing to bake or edit here */
  builtin: boolean;
  rel: string;
  /** where it is, for people: library "props", the workspace "my-game" */
  place: string;
  links: { label: string; url: string }[];
  graph: string;
  graphs: { name: string; nodes: number; vars: VarRow[]; error?: string }[];
  /** Why the default graph file cannot be read, when it is unreadable. */
  unread?: string;
  /** its attachments/ files: images and the rest, each with its URL (a model's 3D view as `model`) */
  attachments: (FileRow & { url: string; model?: string })[];
  /** its exports/ files, each with its URL (a model's 3D view as `model`) and, when its graph changed since, `stale` */
  exports: (FileRow & { url: string; model?: string; stale?: 'graph' | 'engine' })[];
  glb: boolean;
  /** it has a preview picture (a baked thumb.png, a built-in package's output's) */
  thumb: boolean;
  /** its default asset in the editor (a built-in package's in its try copy) */
  defaultOutputOpen?: string;
  bake: { at: number; ok: boolean; error?: string; ms?: number; glb?: boolean; portable?: boolean; points?: number; prims?: number; warnings?: string[] } | null;
  created: string;
  /** absolute URLs for the copy boxes (the board pastes them) */
  share: { link: string; thumb: string; embed: string };
  /** a package: its versions, newest first, the outputs of the newest, and the packages that use it */
  package: { name: string; versions: VersionRow[]; outputs: OutputRow[]; usedBy?: UserRow[] } | null;
  /** the packages it uses: the version in use and its note, the package's page and its newest version when newer */
  uses: { name: string; version: string; note?: string; published?: string; url?: string; newest?: string }[];
}

/** A registered workspace or library on the front page: what it is, a few pictures from inside, its counts. */
export interface RootCardData {
  kind: 'w' | 'l';
  name: string;
  title?: string;
  dir: string;
  url: string;
  /** "Godot · My Game" for a workspace with an engine project */
  engine?: string;
  builtin?: boolean;
  /** up to four thumbnails: packages' previews first, then images */
  thumbs: string[];
  packages: number;
  folders: number;
  files: number;
  flags: number;
  /** the folder or its file cannot be read: what is wrong */
  problem?: string;
  /** its audit stopped short (a very large tree): there may be more flags than counted */
  cut?: boolean;
  /** its first audit is under way: no counts yet (the page reloads when it is done) */
  checking?: boolean;
  /** its counts are from an audit made before the tree's last change; the next is under way (the page reloads when it is done) */
  rechecking?: boolean;
  /** made from no audit (0) or an older one (its number): the page reloads when the tree's next audit is made */
  wait?: number;
}

/** The front page's data: the workspaces, the libraries (TopoTopo's built-in one last), every package for the search. */
export interface RecentCard { kind: 'package' | 'workspace' | 'folder'; title: string; url: string; thumbs: string[] }
/** TopoTopo's built-in assets on the start screen, by package: each opens in the editor in try mode. */
export interface BuiltinAssets { title: string; assets: { label: string; thumb?: string; open: string }[] }
export interface WebData { advanced?: boolean; workspaces: RootCardData[]; libraries: RootCardData[]; packages: CardData[]; problems: string[]; recent?: RecentCard[]; builtinAssets?: BuiltinAssets[] }

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const size = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(0)} KB` : n < 1 << 30 ? `${(n / 2 ** 20).toFixed(1)} MB` : `${(n / 2 ** 30).toFixed(2)} GB`);
export const when = (ms: number) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '');
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
export const STATUS: Record<CardData['status'], string> = { ok: '', failed: 'bake failed', waiting: 'waiting to bake', baking: 'baking…', new: 'not baked yet', empty: 'no default graph yet', unread: 'graph file cannot be read' };

export function runningWords(memory = '{memory}', editors = '{count}', bakes?: { done: number; total: number; active: number; waiting: boolean; paused: boolean }) {
  // paused stays on the bar (with Resume previews beside it) until resumed, also with nothing waiting
  const previews = bakes?.paused && (bakes.waiting || !bakes.active) ? ' · previews paused'
    : !bakes?.active ? '' : ` · making previews: ${bakes.done} of ${bakes.total}`;
  return {
    running: 'TopoTopo is running', memory: ` · ${memory}`,
    editor: ' · 1 editor open', editors: ` · ${editors} editors open`,
    previews,
    stopped: 'TopoTopo has stopped. Open a file to start it again.',
    lost: 'TopoTopo is not running any more. Open a file to start it again.',
  };
}

export function shell(title: string, u: Urls, body: string, opts: { page: string; data?: object }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="icon" href="${esc(u.app('mark.svg'))}">
<link rel="stylesheet" href="${esc(u.asset('web.css'))}">
${opts.page === 'connect' ? `<link rel="stylesheet" href="${esc(u.app('connect.css'))}">` : ''}
<link rel="stylesheet" href="${esc(u.asset('studio.css'))}">
<script type="module" src="${esc(u.asset('web.js'))}"></script>
</head>
<body data-page="${opts.page}"${opts.data ? ` data-json="${esc(JSON.stringify(opts.data))}"` : ''}>
${body}
<footer class="running" id="running" data-words="${esc(JSON.stringify(runningWords()))}">
  <span role="status"><span id="running-state">TopoTopo is running</span><span id="running-editors" title="An editor stops by itself 10 minutes after its last tab is closed."></span><span id="running-memory"></span><a id="running-previews" href="/previews" hidden></a></span>
  <button class="btn" type="button" id="running-pause" title="Stops making pictures after the one in progress, until you resume. Nothing else stops." hidden>Pause previews</button>
  <span class="running-version">version ${esc(TOPOTOPO_VERSION)} · ${opts.page === 'storage' ? 'Storage' : '<a href="/storage">Storage</a>'}${u.desktop ? '' : ' <button class="link" type="button" data-stop-topotopo title="Quits TopoTopo and closes its editors. Open a file to start it again." hidden>· Quit TopoTopo</button>'}</span>
</footer>
</body>
</html>
`;
}

export type PreviewItem = Omit<BakeItem, 'dir'> & { package: string; title: string; url: string };
export type PreviewsData = Omit<BakeSnapshot, 'items'> & { items: PreviewItem[] };

const PREVIEW_WORDS = {
  pause: 'Pause', resume: 'Resume', skip: 'Skip', actionFailed: 'Could not change the previews.',
  making: 'making its preview · {seconds} s',
};

function previewDuration(ms: number) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

/** `before`: the waiting rows ahead of it; `making`: whether one is being made (it is ahead too, unless paused between bakes) */
export function previewRowWords(item: PreviewItem, before: number, now = Date.now(), making = true) {
  switch (item.state) {
    case 'waiting': return before ? `waiting · ${before + Number(making)} before it` : 'waiting · next';
    case 'baking': return PREVIEW_WORDS.making.replace('{seconds}', String(Math.max(0, Math.floor((now - (item.startedAt ?? now)) / 1000))));
    case 'done': return `made in ${previewDuration(item.ms ?? 0)}`;
    case 'failed': return `could not make its preview: ${item.error || 'no reason given'}`;
    case 'skipped': return 'skipped: it keeps its old preview, and is made again when it changes or on Re-bake';
  }
}

export function previewSummary(bakes: PreviewsData, finishedAt?: number) {
  if (!bakes.total) return "No previews to make. TopoTopo makes a package's preview by itself when the package changes.";
  const { done, failed, total, skipped, leftMs, paused, items } = bakes;
  const active = total > done + failed + skipped;
  const current = items.find((item) => item.state === 'baking');
  const made = `${count(done, 'preview')} made`;
  let text = active ? `${done} of ${total} previews made` : made;
  if (!active && finishedAt !== undefined) text += ` at ${new Date(finishedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  if (active && paused) text += ' · paused: the preview being made finishes, the others wait';
  else if (active) {
    if (current) text += ` · making ${current.title}`;
    if (leftMs !== undefined) text += ` · about ${leftMs < 60000 ? `${Math.ceil(leftMs / 1000)} s` : `${Math.ceil(leftMs / 60000)} min`} left`;
  }
  return failed ? `${text} · ${failed} failed` : text;
}

export function previewView(bakes: PreviewsData, finishedAt?: number) {
  let waiting = 0;
  const making = bakes.items.some((item) => item.state === 'baking');
  const rows = bakes.items.map((item) => {
    const { state, startedAt } = item;
    const line = previewRowWords(item, waiting, Date.now(), making);
    if (state === 'waiting') waiting++;
    const skip = state === 'waiting' || state === 'baking';
    return `<li class="preview-row">
      <div><a href="${esc(item.url)}">${esc(item.title)}</a>
      <p class="dim s-${state}"${state === 'baking' ? ` data-started="${startedAt}"` : ''}>${esc(line)}</p></div>
      ${skip ? `<button class="btn" type="button" data-action="skip" data-package="${esc(item.package)}">${PREVIEW_WORDS.skip}</button>` : ''}
    </li>`;
  }).join('\n');
  return { summary: previewSummary(bakes, finishedAt), rows };
}

export function previewsPage(u: Urls, bakes: PreviewsData, finishedAt?: number) {
  const { summary, rows } = previewView(bakes, finishedAt);
  return shell('Previews · TopoTopo', u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap folder previews">
  <div class="head">
    <h1>Previews</h1>
    <div class="preview-controls">
      <p id="preview-summary" role="status">${esc(summary)}</p>
      <button class="btn" id="preview-pause" type="button" data-action="${bakes.paused ? 'resume' : 'pause'}">${bakes.paused ? PREVIEW_WORDS.resume : PREVIEW_WORDS.pause}</button>
    </div>
    <p id="preview-error" class="s-failed" role="alert" hidden></p>
  </div>
  <ul id="preview-rows" class="preview-rows">${rows}</ul>
</main>`, { page: 'previews', data: { words: PREVIEW_WORDS } });
}

/** The storage page: each cache with its folder and its size cap (bytes); the sizes are filled in by the page's script. */
export function storagePage(u: Urls, caches: { nodes: { dir: string; limit: number }; cooks: { dir: string; limit: number } }) {
  const nodeLimit = size(caches.nodes.limit).replace('.00 GB', ' GB');
  const cookLimit = size(caches.cooks.limit).replace('.00 GB', ' GB');
  const rows = [
    { id: 'nodes', dir: caches.nodes.dir, name: 'Results of slow nodes', description: `Kept so that a graph opens fast the next time. Up to ${nodeLimit}: the ones used longest ago go first.` },
    { id: 'cooks', dir: caches.cooks.dir, name: 'Cooked files for game engines', description: `What a cook for Godot or Unreal made, kept so that the same cook is not made twice. Up to ${cookLimit}.` },
    { id: 'previews', name: 'Previews', description: 'The picture and 3D preview of each package, in a .web folder inside it. A missing one is made again.' },
    { id: 'versions', name: 'Published versions', description: 'Every version a package published and its copies of the packages it uses, inside the package. TopoTopo never removes these.' },
  ];
  return shell('Storage · TopoTopo', u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap folder storage">
  <div class="head">
    <h1>Storage</h1>
    <p>What TopoTopo keeps on this computer. Clearing a cache is safe: TopoTopo makes the results again when they are needed, which takes longer the first time.</p>
    <p class="storage-actions">
      <b>TopoTopo ${esc(TOPOTOPO_VERSION)}</b>
      <button class="btn" type="button" id="check-version">Check for a newer version</button>
      <span class="dim" id="version-note" role="status">Asks npmjs.com for the newest version number. Nothing else is sent.</span>
    </p>
    <p class="storage-actions" id="version-command" hidden><code>npm install -g topotopo@latest</code> <button class="btn" type="button" data-copy>Copy</button></p>
  </div>
  ${rows.map(({ id, dir, name, description }) => `<section class="storage-row" data-storage="${id}">
    <h2>${name}</h2>
    <p>${description}</p>
    <p class="hstats" role="status"><span data-storage-size>measuring…</span> <span data-storage-message></span></p>
    ${dir === undefined ? '' : `<p class="storage-path"><code>${esc(dir)}</code></p>
    <p class="storage-actions">
      <button class="btn" type="button" data-storage-reveal>Show folder</button>
      <button class="btn" type="button" data-storage-clear disabled>Clear</button>
      <button class="btn ghost" type="button" data-storage-cancel hidden>Cancel</button>
    </p>`}
  </section>`).join('\n')}
</main>`, { page: 'storage' });
}

export function editorPage(title: string, edit: string, back: string, u: Urls, error?: string) {
  return shell(`Editor for ${title} · TopoTopo`, u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap folder">
  <div class="head">
    <h1 id="editor-heading">${error === undefined ? `Starting the editor for ${esc(title)}…` : 'The editor could not start.'}</h1>
    <div id="editor-wait"${error === undefined ? '' : ' hidden'}>
      <p class="hstats"><span id="editor-seconds">0</span> s</p>
      <p>The first start of a large package can take a minute.</p>
    </div>
    <p id="editor-error" class="notice"${error === undefined ? ' hidden' : ''}>${esc(error)}</p>
    <p id="editor-actions"${error === undefined ? ' hidden' : ''}>
      <a class="btn primary" href="${esc(edit)}">Try again</a>
      <button class="btn" type="button" data-reveal>Show folder</button>
      <a class="btn" href="${esc(back)}">Back to the package</a>
    </p>
  </div>
</main>`, { page: 'editor', data: { starting: error === undefined, reveal: edit.replace(/edit$/, 'reveal') } });
}

/** A package's full name and newest version, as a card and a package's folder page mark it. */
export const pkgMark = (p: { name: string; version: string | null }) =>
  `<span class="pkg" title="${esc(`package ${p.name}${p.version ? `, newest version ${p.version}` : ', no version published yet'}`)}">${esc(p.name)}${p.version ? ` ${esc(p.version)}` : ''}</span>`;
const day = (iso: string) => (iso ? iso.slice(0, 10) : '');

/** An output's kind and tags as marks: the kind outlined, each tag a tag. */
const kindTagMarks = (o: { kind?: string; tags: string[] }) =>
  `${o.kind ? `<span class="kind" title="what the output is">${esc(o.kind)}</span>` : ''}${o.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}`;

/** The packages a package uses with a newer version: "ux/crates 1.2 is out". */
const updateMark = (ups: NonNullable<CardData['updates']>) =>
  `<span class="upd" title="${esc(ups.map((x) => `${x.name} ${x.version} is in use; ${x.newest} is out`).join('\n'))}">${esc(ups.length === 1 ? `update: ${ups[0].name} ${ups[0].newest}` : `${ups.length} updates`)}</span>`;

/** A package's card in the search results. */
export function card(c: CardData, u: Urls) {
  // the search finds a package by the packages it uses too
  const hay = [c.title, c.id, c.lib, c.collection, c.description, ...c.tags, c.pkg?.name ?? '', ...(c.usesPackages ?? [])].join(' ').toLowerCase();
  // a package's outputs: the search shows those it finds by their name, label, kind or tags
  const outs = (c.outputs ?? []).map((o) => `<span class="out" hidden data-hay="${esc([o.type, o.alias ?? '', o.label, o.kind ?? '', ...o.tags].join(' ').toLowerCase())}"><code>${esc(o.type)}</code>${kindTagMarks(o)}</span>`).join('');
  return `<a class="card" href="${esc(c.url ?? u.package(c.lib, c.id))}" data-key="${esc(`${c.lib}/${c.id}`)}" data-hay="${esc(hay)}">
  <span class="thumb"><img src="${esc(u.thumb(c.lib, c.id, c.version))}" alt="" loading="lazy" width="512" height="512"></span>
  <span class="meta">
    <span class="title">${esc(c.title)}</span>
    <span class="sub">${esc(c.lib)}${c.collection ? ` / ${esc(c.collection)}` : ''} / ${esc(c.id)}</span>
    ${c.pkg ? pkgMark(c.pkg) : ''}
    ${c.tags.length ? `<span class="tags">${c.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</span>` : ''}
    ${outs ? `<span class="outs">${outs}</span>` : ''}
    ${c.updates?.length ? updateMark(c.updates) : ''}
    <span class="status s-${esc(c.status)}">${esc(STATUS[c.status] ?? '')}</span>
  </span>
</a>`;
}

/**
 * A .topo file's card on the start screen and in a folder's view: its picture, title and folder; a click opens it in the
 * editor. No library, version or update marks (the advanced switch keeps card()). `where` replaces its folder (a path
 * from the folder in view); the search finds it by the same words as card().
 */
export function fileCard(c: CardData, u: Urls, where = c.where ?? '') {
  const hay = [c.title, c.id, c.description, where, ...c.tags, ...(c.usesFiles ?? []), ...(c.usesPackages ?? [])].join(' ').toLowerCase();
  const outs = (c.outputs ?? []).map((o) => `<span class="out" hidden data-hay="${esc([o.type, o.alias ?? '', o.label, o.kind ?? '', ...o.tags].join(' ').toLowerCase())}">${esc(o.label || o.type.split('/').at(-1))}${kindTagMarks(o)}</span>`).join('');
  return `<a class="card file" href="${esc(u.edit(c.lib, c.id))}" target="_blank" rel="noopener" data-key="${esc(`${c.lib}/${c.id}`)}" data-hay="${esc(hay)}" title="Open ${esc(c.title)} in the editor">
  <span class="thumb"><img src="${esc(u.thumb(c.lib, c.id, c.version))}" alt="" loading="lazy" width="512" height="512"></span>
  <span class="meta">
    <span class="title">${esc(c.title)}</span>
    <span class="sub" title="${esc(where)}"><bdi>${esc(where)}</bdi></span>
    ${c.usesFiles?.length ? `<span class="uses">uses ${esc(c.usesFiles.join(', '))}</span>` : ''}
    ${outs ? `<span class="outs">${outs}</span>` : ''}
    <span class="status s-${esc(c.status)}">${esc(STATUS[c.status] ?? '')}</span>
  </span>
</a>`;
}

/** Open folder…: every .topo file in a folder and below it, each a card that opens it in the editor. */
export function folderViewPage(v: { key: string; dir: string; title: string; files: FolderViewFile[]; cut: boolean }, u: Urls): string {
  const ok = v.files.filter((f): f is Extract<FolderViewFile, { card: CardData }> => 'card' in f);
  const bad = v.files.filter((f): f is Extract<FolderViewFile, { error: string }> => 'error' in f);
  return shell(`${v.title} · TopoTopo`, u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap front folder-view">
<div class="head"><h1>${esc(v.title)}</h1><p class="hstats">${esc(v.dir)}</p>
<p class="actions"><a class="btn primary" href="/new-package?folder=${esc(v.key)}">New file here</a> <a class="btn" href="${esc(u.home)}">Start screen</a></p></div>
<section class="roots" id="folder-files">
  <h2>Files <span class="count">${ok.length}</span></h2>
  ${ok.length ? `<div class="grid">${ok.map((f) => fileCard(f.card, u, `${f.rel ? `${f.rel}/` : ''}${f.card.id}.topo`)).join('\n')}</div>`
    : '<p class="empty">No .topo files in this folder yet. Choose New file here to make one.</p>'}
  ${v.cut ? `<p class="dim small">Showing the first ${ok.length + bad.length} files.</p>` : ''}
</section>
${bad.length ? `<details class="problems"><summary>${count(bad.length, 'file')} TopoTopo cannot open</summary><ul>${bad.map((f) => `<li><code>${esc(f.rel)}</code>: ${esc(f.error)}</li>`).join('')}</ul></details>` : ''}
</main>`, { page: 'files', data: { statusWords: STATUS } });
}

/** Up to four pictures as one tile: one fills it, two side by side, three or four in a grid. */
export function mosaic(thumbs: string[], fallback: string) {
  const t = thumbs.slice(0, 4);
  if (!t.length) return `<span class="mosaic m0"><span class="mono">${esc(fallback)}</span></span>`;
  return `<span class="mosaic m${t.length}">${t.map((s) => `<img src="${esc(s)}" alt="" loading="lazy">`).join('')}</span>`;
}

/** A flag count as a badge (nothing for none). */
export const flagBadge = (n: number) => (n ? `<span class="fbadge" title="${esc(count(n, 'flag'))}: things TopoTopo can tell need a look">${esc(count(n, 'flag'))}</span>` : '');

function rootCard(r: RootCardData) {
  const stat = (n: number, one: string, many: string, cls = '', more = '') => `<span class="stat${cls}"><b>${n.toLocaleString('en')}${more}</b> <span>${n === 1 && !more ? one : many}</span></span>`;
  // what is in it first, its flags last (while its first audit is under way, the card says so instead of counts)
  const stats = r.checking
    ? [stat(r.packages, 'package', 'packages'), '<span class="stat checking"><span>checking for flags…</span></span>'].join('')
    : [
      stat(r.packages, 'package', 'packages'), stat(r.folders, 'folder', 'folders'), stat(r.files, 'file', 'files'),
      stat(r.flags, 'flag', 'flags', r.flags ? ' fstat' : r.cut ? '' : ' ok', r.cut ? '+' : ''),
      ...(r.rechecking ? ['<span class="stat checking"><span>re-checking…</span></span>'] : []),
    ].join('');
  const sub = r.builtin ? 'TopoTopo\'s built-in library' : r.kind === 'w' ? `Workspace${r.engine ? ` · ${r.engine}` : ''}` : 'Library';
  return `<a class="rcard${r.kind === 'w' ? ' ws' : ''}${r.checking ? ' checking' : ''}${r.rechecking ? ' rechecking' : ''}" href="${esc(r.url)}" data-root="${esc(`${r.kind}/${r.name}`)}"${r.wait !== undefined ? ` data-wait="${r.wait}"` : ''}>
  ${mosaic(r.thumbs, r.name.slice(0, 2).toUpperCase())}
  <span class="rbody">
    <span class="rsub">${esc(sub)}</span>
    <span class="rtitle">${esc(r.title ?? r.name)}</span>
    <span class="stats">${stats}</span>
    ${r.problem ? `<span class="rprob">${esc(r.problem)}</span>` : ''}
    ${r.cut ? '<span class="rcut">Audited in part: a very large tree (its page says where it stopped)</span>' : ''}
    <span class="path">${esc(r.dir)}</span>
  </span>
</a>`;
}

export function recentCards(items: RecentCard[]) {
  if (!items.length) return '';
  return `<div class="recent-grid">${items.map((item) => `<a class="recent-card" href="${esc(item.url)}">
  ${item.thumbs.length ? mosaic(item.thumbs, '') : `<span class="mosaic icon ${item.kind === 'package' ? 'cube' : 'dir'}"></span>`}
  <span class="recent-title">${esc(item.title)}</span>
  <span class="recent-kind">${item.kind === 'package' ? 'File' : 'Folder'}</span>
</a>`).join('\n')}</div>`;
}

export function connectPage(u: Urls, info: ReturnType<typeof agentConnection>) {
  return shell(`${CONNECT_TITLE} · TopoTopo`, u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap connect-page">${connectionPanel(info, true)}</main>`, { page: 'connect' });
}

/**
 * The start screen: New, Open…, Open folder…, Recent, the person's own files ("Your files", each opens in the editor),
 * TopoTopo's built-in assets (each opens in the editor in try mode). The search finds every file by name, tag and what
 * it uses, and their assets by name, kind and tag. Workspaces, libraries and versions show only with the advanced
 * switch (the link at the end), folded away; then the cards are the old ones, which open the package's page.
 */
export function frontPage(d: WebData, u: Urls): string {
  const adv = !!d.advanced;
  const builtinWhere = (c: CardData) => (c.lib === BUILTIN_LIBRARY.name ? 'Built-in' : undefined);
  const cardFor = (c: CardData) => (adv ? card(c, u) : fileCard(c, u, builtinWhere(c)));
  const outputs = d.packages.reduce((n, c) => n + (c.outputs?.length ?? 0), 0);
  const total = d.packages.length;
  const things = adv ? 'package' : 'file';
  const ws = d.workspaces.length
    ? `<div class="rgrid big">${d.workspaces.map(rootCard).join('\n')}</div>`
    : '<p class="empty">No workspace registered yet.</p>';
  const own = d.libraries.filter((l) => !l.builtin);
  const files = d.packages.filter((p) => p.lib !== BUILTIN_LIBRARY.name);
  const libs = `<div class="rgrid">${d.libraries.map(rootCard).join('\n')}</div>${own.length ? '' : '<p class="empty small">No library of your own yet.</p>'}`;
  const builtin = d.builtinAssets ?? [];
  const assetCount = builtin.reduce((n, b) => n + b.assets.length, 0);
  const assets = builtin.map((b) => `<h3>${esc(b.title)}</h3>
  <div class="assets">${b.assets.map((a) => `<a class="asset" href="${esc(a.open)}" target="_blank" rel="noopener">
    <span class="asset-pic">${a.thumb ? `<img src="${esc(a.thumb)}" alt="" loading="lazy" width="128" height="128">` : '<span class="cube"></span>'}</span>
    <span class="asset-title">${esc(a.label)}</span>
  </a>`).join('\n')}</div>`).join('\n');
  return shell('TopoTopo', u, `<header class="bar front-bar">
  <a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a>
  <input id="search" type="search" placeholder="Search ${total} ${things}${total === 1 ? '' : 's'}${outputs ? ` and ${outputs} asset${outputs === 1 ? '' : 's'}` : ''}" autocomplete="off" aria-label="Search ${things}s${outputs ? ' and their assets' : ''}">
  <button id="clear" class="btn" type="button" hidden title="clear the search">Clear</button>
  <a class="btn primary" href="/new-package">New</a>
  <button class="btn" type="button" data-open-file title="Open a .topo file in the editor">Open…</button>
  <button class="btn" type="button" data-open-folder title="See every .topo file in a folder">Open folder…</button>
  <a class="btn" href="/connect">${CONNECT_TITLE}</a>
</header>
<main class="wrap front">
<div class="project-heading">
  <h1>Projects</h1>
  <nav aria-label="Project sections">
    ${assetCount ? '<a href="#builtin-assets" data-clear>Examples</a>' : ''}
    <a href="/previews">Previews</a>
    <a class="news" href="https://topotopo.kit.com/54b6b32c3f" target="_blank" rel="noopener" title="releases and new packs, about once a month">Get TopoTopo news</a>
  </nav>
</div>
<p class="open-error notice" role="alert" hidden></p>
<dialog class="browse" id="browse" aria-labelledby="browse-title">
  <div class="browse-box">
    <h2 id="browse-title">Open a folder</h2>
    <div class="browse-places" aria-label="Places"></div>
    <form class="browse-path"><button type="button" class="btn" data-browse-up title="Up one folder" aria-label="Up one folder">↑</button><input id="browse-path" aria-label="Folder" spellcheck="false" autocomplete="off"><button type="submit" class="btn">Go</button></form>
    <div class="browse-list" role="list"></div>
    <p class="browse-error" role="alert" hidden></p>
    <div class="browse-actions"><span class="browse-hint dim small"></span><button type="button" class="btn primary" data-browse-pick>Open this folder</button><button type="button" class="btn" data-browse-cancel>Cancel</button></div>
  </div>
</dialog>
${files.length ? '' : `<div class="roots"><a class="connect-card" href="/connect">
  <strong>${CONNECT_TITLE}</strong>
  <span>Connect an agent, describe a shape and watch it take form in the editor.</span>
</a></div>`}
<div class="project-lists">
<section class="roots" id="recent"${d.recent?.length ? '' : ' hidden'}>
  <h2>Recent</h2>
  <div id="recent-cards">${recentCards(d.recent ?? [])}</div>
</section>
<section class="roots" id="files">
  <h2>Your files <span class="count">${files.length}</span></h2>
  ${files.length ? `<div class="grid">${files.map(cardFor).join('\n')}</div>` : '<p class="empty">Choose New to start a project, or open a .topo file or folder from this computer.</p>'}
</section>
</div>
${assetCount ? `<section class="roots" id="builtin-assets">
  <h2>Built-in assets <span class="count">${assetCount}</span></h2>
  <p class="dim small">Click one to try it in the editor with its sliders. Nothing is kept until you choose Save as.</p>
  ${assets}
</section>` : ''}
<section id="results" hidden>
  <h2>${adv ? 'Packages' : 'Files'} <span class="count" id="found" data-total="${total}">${total}</span></h2>
  <div class="grid">${d.packages.map(cardFor).join('\n')}</div>
  <p class="empty" id="nomatch" hidden>Nothing matches. <button class="btn" type="button" data-clear>Clear the search</button></p>
</section>
${adv ? `<details class="roots places" id="places">
  <summary>Workspaces and libraries</summary>
  <p class="actions"><a class="btn" href="/new-workspace">New workspace…</a> <a class="btn" href="/add-library">Add a library…</a></p>
  <section id="workspaces">
    <h2>Workspaces <span class="count">${d.workspaces.length}</span></h2>
    ${ws}
    ${u.desktop || d.workspaces.length ? '' : '<p class="dim small">From a terminal: <code>topotopo workspace init &lt;folder&gt;</code> or <code>topotopo workspace add &lt;folder&gt;</code></p>'}
  </section>
  <section id="libraries">
    <h2>Libraries <span class="count">${d.libraries.length}</span></h2>
    ${libs}
    ${u.desktop || own.length ? '' : '<p class="dim small">From a terminal: <code>topotopo library add &lt;name&gt; &lt;folder&gt;</code></p>'}
  </section>
</details>` : ''}
<p class="advanced-switch"><button class="link" type="button" data-advanced="${adv ? 'off' : 'on'}" title="${adv ? 'Back to files and folders only' : 'Workspaces, libraries, versions and publishing, as TopoTopo showed them before files and folders'}">${adv ? 'Hide workspaces, libraries and versions' : 'Show workspaces, libraries and versions'}</button></p>
${d.problems.length ? `<details class="problems"><summary>${d.problems.length} problem${d.problems.length > 1 ? 's' : ''}</summary><ul>${d.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>` : ''}
</main>`, { page: 'front', data: { statusWords: STATUS } });
}

interface PackageParts { title: string; thumb: string; first: string; count: number }
const folderField = (name: string, label: string, value: string, title: string) => `<div class="folder-field">
  <label for="folder-path">${label}</label>
  <div class="folder-input"><input id="folder-path" name="${name}" value="${esc(value)}" required>
  <button class="btn" type="button" data-pick-folder="${title}" hidden>Browse…</button></div>
</div>`;

const formActions = (submit: string, back: string) => `<p class="new-package-error" role="alert" hidden></p>
  <div class="actions"><button class="btn primary" type="submit">${submit}</button>
  <a class="btn" href="${esc(back)}">Cancel</a></div>`;

export function placeFormPage(u: Urls, kind: 'workspace' | 'library') {
  const workspace = kind === 'workspace';
  const title = workspace ? 'New workspace' : 'Add a library';
  return shell(`${title} · TopoTopo`, u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap folder"><div class="head"><h1>${title}</h1></div>
<form class="new-package" data-folder-form data-error="${workspace ? 'Could not create the workspace. Try again.' : 'Could not add the library. Try again.'}" action="${workspace ? '/api/workspace/new' : '/api/library/add'}" method="post">
  ${workspace ? '<label>Name <input name="name" required></label>' : ''}
  ${folderField('folder', 'Folder', '', workspace ? 'Choose a workspace folder' : 'Choose a library folder')}
  ${formActions(workspace ? 'Create workspace' : 'Add library', u.home)}
</form></main>`, { page: 'place-form' });
}

/** Save as from a built-in package's try copy: the copy (the built-in id), the graph shown, the names to show. */
export interface SaveAsData { try: string; graph: string; title: string; name: string; thumb: string }

export function newPackagePage(u: Urls, target: { parent: string; use?: PackageParts; saveAs?: SaveAsData; back?: string } | { dir: string; token: string }) {
  const existing = 'dir' in target;
  const saveAs = existing ? undefined : target.saveAs;
  const title = existing ? 'This folder is not a TopoTopo package yet' : saveAs ? `Save ${saveAs.name} as your own` : 'New project';
  const use = existing || saveAs ? undefined : target.use;
  const parts = use ? (use.count === 1 ? use.first : `${use.first} and ${count(use.count - 1, 'more part')}`) : '';
  return shell(`${title} · TopoTopo`, u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap folder"><div class="head"><h1>${title}</h1>
${existing ? `<p class="hstats">${esc(target.dir)}</p>` : saveAs ? '' : '<p class="hstats">TopoTopo creates a project folder for your .topo file, graphs and inputs.</p>'}</div>
${use ? `<div class="package-parts"><img src="${esc(use.thumb)}" alt="" width="96" height="96">
  <p><strong>${esc(use.title)}:</strong> ${esc(parts)} will be ready to use in your new package.</p></div>` : ''}
${saveAs ? `<div class="package-parts"><img src="${esc(saveAs.thumb)}" alt="" width="96" height="96">
  <p>A copy of TopoTopo's <strong>${esc(saveAs.title)}</strong> with your changes, opened on ${esc(saveAs.name)}. It is yours to change.</p></div>` : ''}
<form id="new-package" class="new-package" data-folder-form data-error="Could not create the package. Try again." action="/api/package/new" method="post">
  ${existing ? `<input type="hidden" name="folder" value="${esc(target.token)}">` : `
  <label>Name <input name="name" required${saveAs ? ` value="${esc(saveAs.name)}"` : ''}></label>
  ${saveAs ? `<input type="hidden" name="try" value="${esc(saveAs.try)}"><input type="hidden" name="graph" value="${esc(saveAs.graph)}">` : ''}
  ${folderField('parent', 'Parent folder', target.parent, 'Choose a parent folder')}`}
  ${formActions(existing ? 'Make it a package' : saveAs ? 'Save' : 'Create project', existing ? u.home : target.back ?? u.home)}
</form></main>`, { page: 'new-package' });
}

export function openErrorPage(u: Urls, error: string) {
  const title = 'Could not open in TopoTopo';
  return shell(`${title} · TopoTopo`, u, `<header class="bar"><a class="brand" href="${esc(u.home)}"><b>TopoTopo</b></a></header>
<main class="wrap folder"><div class="head"><h1>${title}</h1><p class="open-error">${esc(error)}</p>
<p>Check the file or folder, then open it again.</p></div><p><a class="btn" href="${esc(u.home)}">Back to TopoTopo</a></p></main>`, { page: 'open-error' });
}

/** The outputs a package's newest version publishes, with their thumbnails, kinds and tags ('' before its first version). */
/** A slider's or input's name as people read it: wall_length is "wall length". */
export const plainName = (name: string) => name.replace(/_+/g, ' ').trim();

/** The assets a package's newest version publishes: each picture and name opens it in the editor, with its sliders. */
function outputsSection(pk: NonNullable<PackageData['package']>, builtin: boolean): string {
  if (!pk.versions.length || !pk.outputs.length) return '';
  const outputs = pk.outputs.map((o) => {
    const what = [o.params.length ? `Sliders: ${o.params.map(plainName).join(', ')}` : '', o.inputs.length ? `Input${o.inputs.length > 1 ? 's' : ''}: ${o.inputs.join(', ')}` : ''].filter(Boolean).join(' · ');
    const marks = kindTagMarks(o);
    const thumb = o.thumb ? `<img class="othumb" src="${esc(o.thumb)}" alt="" loading="lazy" width="96" height="96">` : '';
    const name = o.label || o.type;
    const link = (inner: string, aria = '') => `<a href="${esc(o.open!)}" target="_blank" rel="noopener"${aria}>${inner}</a>`;
    const picture = o.open && thumb ? link(thumb, ` aria-label="Open ${esc(name)} in the editor"`) : thumb;
    const label = o.open ? link(esc(name)) : esc(name);
    return `<tr><th>${picture}<code>${esc(o.type)}</code>${o.alias ? `<br><code>${esc(o.alias)}</code> <span class="dim">(the default)</span>` : ''}</th><td>${label}${marks ? `<span class="tags">${marks}</span>` : ''}</td><td class="dim">${esc(what)}</td></tr>`;
  }).join('');
  return `<h2>Assets <span class="count">${pk.outputs.length}</span></h2>
    <div class="table"><table class="vars outputs"><tbody>${outputs}</tbody></table></div>
    <p class="dim small">${builtin
    ? 'Click one to try it in the editor with its sliders. Nothing is kept until you choose Save as.'
    : `Click one to open it in the editor with its sliders. These are the assets of version ${esc(pk.versions[0].version)}.`}</p>`;
}

/** A package's versions with their notes and dates (each opens to the outputs it published), and the packages that use it. */
function versionsSection(pk: NonNullable<PackageData['package']>): string {
  if (!pk.versions.length) return `<h2>Versions</h2><p class="dim">No version published yet: <code>topotopo publish --note "…"</code> in the package's folder publishes the first, which other packages can then use as <code>${esc(pk.name)}</code>.</p>${usedBySection(pk.usedBy ?? [])}`;
  const big = (v: VersionRow) => (v.big ? ' <span class="tag" title="something a package relies on goes away or means something else">big</span>' : v.marked ? ' <span class="tag" title="its author marked it big">big</span>' : '');
  return `<h2>Versions <span class="count">${pk.versions.length}</span></h2>
    ${versionList(pk.versions, big)}
    ${usedBySection(pk.usedBy ?? [])}`;
}

/** The versions, newest first: each opens to the outputs it published. */
function versionList(versions: VersionRow[], big: (v: VersionRow) => string) {
  return `<div class="versions">${versions.map((v) => `<details class="version" id="v-${esc(v.version)}"><summary><span class="vn">${esc(v.version)}</span>${big(v)}<span class="vd">${esc(day(v.published))}</span><span class="vt">${esc(v.note)}</span></summary>
      ${v.outputs?.length ? `<ul class="vouts">${v.outputs.map((o) => `<li><code>${esc(o.type)}</code>${o.label ? ` ${esc(o.label)}` : ''}${kindTagMarks(o) ? `<span class="tags">${kindTagMarks(o)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="dim small">Its record lists no outputs.</p>'}
    </details>`).join('')}</div>`;
}

/** The packages of the libraries and the workspaces that use a package, each linked, with the version it uses. */
function usedBySection(users: UserRow[]) {
  return `<h2>Used by <span class="count">${users.length}</span></h2>${users.length
    ? `<table class="vars uses"><tbody>${users.map((x) => `<tr><th><a href="${esc(x.url)}">${esc(x.title)}</a></th><td>${esc(x.version)}</td><td class="dim">${esc(x.lib)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="dim">No package in the libraries uses it yet.</p>'}`;
}

/**
 * The packages a package (or a workspace) uses: the version in use, when a newer one is out, its date and its note
 * (one line; the whole note on hover and on the package's page).
 */
export function usesSection(uses: PackageData['uses']): string {
  if (!uses.length) return '';
  return `<h2>Packages it uses <span class="count">${uses.length}</span></h2>
    <table class="vars uses"><tbody>${uses.map((x) => `<tr><th>${x.url ? `<a href="${esc(x.url)}">${esc(x.name)}</a>` : esc(x.name)}</th><td>${esc(x.version)}</td><td class="unotes"><span class="urow">${x.newest ? `<span class="newer">${esc(x.newest)} is out</span>` : ''}${x.published ? `<span class="udate">${esc(day(x.published))}</span>` : ''}${x.note ? `<span class="unote" title="${esc(x.note)}">${esc(x.note)}</span>` : ''}</span></td></tr>`).join('')}</tbody></table>`;
}

/** A package's bake as its page shows it, when its default graph is readable. */
const bakeOf = (p: PackageData) => (p.status === 'empty' || p.status === 'unread' || p.builtin ? null : p.bake);

/**
 * A package on its folder page, the top part: its 3D view (the baked preview) beside what it is, its tags and links,
 * its actions (Open in editor, Re-bake) and a word while it bakes. How its preview cooked is below the divider
 * (packageDetails).
 */
const FOLDER_BAKE: Partial<Record<CardData['status'], string>> = { waiting: 'Waiting to bake…', baking: 'Baking…' };

export function previewPlaceholder(status: CardData['status'], b: PackageData['bake']) {
  if (status === 'unread') return 'No preview yet: its graph file cannot be read';
  if (status === 'empty') return 'No preview yet: this package has no graph to bake';
  if (status === 'waiting') return 'No preview yet';
  if (status === 'baking') return 'No preview yet: baking it…';
  return b && !b.ok ? 'No preview: its graph did not cook' : 'No preview yet';
}

export function folderBakeWords(status: CardData['status'], b: PackageData['bake']) {
  const active = FOLDER_BAKE[status] ?? '';
  const line = active || (!b ? 'Not baked yet.' : b.portable ? (b.glb ? 'Imported 3D preview' : 'Imported thumbnail') : b.ok
    ? `Baked ${when(b.at)} in ${((b.ms ?? 0) / 1000).toFixed(1)} s · ${(b.points ?? 0).toLocaleString('en')} points, ${(b.prims ?? 0).toLocaleString('en')} prims${b.glb ? '' : ' · no 3D preview (too large)'}`
    : `Bake failed ${when(b.at)}`);
  return { active, line };
}

export function packageBlock(p: PackageData, u: Urls): string {
  const edit = u.edit(p.lib, p.id);
  const b = bakeOf(p);
  // the 3D view; else the preview picture at its own size; else a short word that there is none yet, and why
  const none = previewPlaceholder(p.status, b);
  const picture = `<img class="view pic" src="${esc(u.thumb(p.lib, p.id, p.version))}" alt="${esc(p.title)}" width="512" height="512">`;
  const cover = p.defaultOutputOpen
    ? `<a class="cover-link" href="${esc(p.defaultOutputOpen)}" target="_blank" rel="noopener" aria-label="Open ${esc(p.title)} in the editor">${picture}</a>` : picture;
  const view = p.glb
    ? `<iframe class="view" src="${esc(u.embed(p.lib, p.id))}" title="${esc(p.title)} in 3D" allow="fullscreen"></iframe>`
    : p.thumb ? cover : `<div class="view none"><span class="cube"></span><p>${esc(none)}</p></div>`;
  // a bake that failed leaves the last good preview: marked as such
  const old = !!b && !b.ok && (p.glb || p.thumb);
  return `<section class="pkgblock" data-key="${esc(`${p.lib}/${p.id}`)}">
  <div class="stage${old ? ' old' : ''}">${view}${old ? '<span class="oldmark">Last good preview: the newest graph did not cook</span>' : ''}</div>
  <aside class="info">
    ${p.pkg ? `<p class="pkgline">Package ${pkgMark(p.pkg)}</p>` : '<p class="pkgline">Package <span class="dim">(publishes no versions)</span></p>'}
    ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ''}
    ${p.tags.length ? `<p class="tags">${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</p>` : ''}
    ${p.links.length ? `<ul class="links">${p.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a></li>`).join('')}</ul>` : ''}
    <div class="actions">
      <a class="btn primary" href="${esc(edit)}" target="_blank" rel="noopener">${p.builtin ? 'Try in the editor' : 'Open in editor'}</a>
      ${p.builtin || p.status === 'empty' || p.status === 'unread' ? '' : `<button class="btn" type="button" data-post="${esc(`${u.package(p.lib, p.id)}/bake`)}">Re-bake</button>`}
      <span class="bakenow" id="bakenow" aria-live="polite">${FOLDER_BAKE[p.status] ?? ''}</span>
    </div>
  </aside>
</section>`;
}

/** Two parts side by side on a wide screen; one alone takes the row. */
const cols = (cls: string, a: string, b: string) =>
  (a || b ? `<section class="${cls}"><div class="pkgcols${a && b ? '' : ' solo'}">${a ? `<div>${a}</div>` : ''}${b ? `<div>${b}</div>` : ''}</div></section>` : '');

/**
 * A package on its folder page, right below its preview: what it makes. The outputs it publishes beside its exports
 * (the files to download; those older than their graph marked).
 */
export function packageOutputs(p: PackageData): string {
  return cols('pkgout', p.package ? outputsSection(p.package, p.builtin) : '', p.exports.length ? `<h2>Exports <span class="count">${p.exports.length}</span></h2>${fileList(p.exports)}` : '');
}

/** A package on its folder page, after its pictures: its versions and the packages that use it, beside the packages it uses. */
export function packageRelations(p: PackageData): string {
  return cols('pkgrel', p.package ? versionsSection(p.package) : '', usesSection(p.uses));
}

/**
 * A package on its folder page, below the divider: its graphs and their vars (each folded to one line), how its
 * preview baked (the error when it did not cook) and the bake's warnings.
 */
export function packageDetails(p: PackageData): string {
  const b = bakeOf(p);
  const example = p.package?.outputs.find((o) => !o.alias)?.type;
  const bakeLine = p.unread ?? (p.builtin
    ? `One of TopoTopo's own packages: every package can use its outputs by name${example ? `, such as ${example}` : ''}.`
    : p.status === 'empty'
    ? (p.graphs.length ? `No default graph yet: its manifest shows "${p.graph}", which this package does not have. Ask your AI agent to build it, or to show one of its graphs.` : 'No default graph yet: this package has no graphs. Open in editor shows how one gets built; the preview appears here when it exists.')
    : folderBakeWords(p.status, b).line);
  const graphs = p.graphs.length
    ? `<div class="graphs">${p.graphs.map((g) => g.error !== undefined ? `<div class="graph"><b>${esc(g.name)}</b>: cannot be read</div>` : `<details class="graph"><summary><b>${esc(g.name)}</b>${g.name === p.graph ? ' <span class="tag">default</span>' : ''} <span class="count">${g.nodes} nodes${g.vars.length ? ` · ${g.vars.length} vars` : ''}</span></summary>${g.vars.length ? `<table class="vars"><tbody>${g.vars.map((v) => `<tr><th>${esc(v.name)}</th><td>${esc(JSON.stringify(v.value))}</td><td class="dim">${esc(v.desc ?? '')}${v.min !== undefined || v.max !== undefined ? ` <span class="range">${esc(v.min ?? '')}…${esc(v.max ?? '')}</span>` : ''}</td></tr>`).join('')}</tbody></table>` : ''}</details>`).join('')}</div>`
    : '<p class="dim">No graphs yet.</p>';
  return `<section class="pkgdetails">
    <h2>Graphs <span class="count">${p.graphs.length}</span></h2>
    ${graphs}
    <p class="bake ${p.unread || p.status === 'failed' ? 'err' : ''}${p.status === 'empty' ? ' empty' : ''}" id="bake">${esc(bakeLine)}</p>
    ${b && !b.ok && b.error ? `<pre class="error">${esc(b.error)}</pre>` : ''}
    ${b?.warnings?.length ? `<details class="warn"><summary>${b.warnings.length} warning${b.warnings.length > 1 ? 's' : ''}</summary><pre>${esc(b.warnings.join('\n'))}</pre></details>` : ''}
  </section>`;
}

/** A package on its folder page, last: the snippets for a board, where it is and its stable link. */
export function packageEnd(p: PackageData, u: Urls): string {
  const snippet = (label: string, value: string) => `<label class="copy"><span>${label}</span><input readonly value="${esc(value)}"><button type="button" data-copy>Copy</button></label>`;
  return `<section class="pkgend">
    <details class="board"><summary>On your board</summary>
    ${snippet('Link', p.share.link)}
    ${snippet('Image', `<a href="${p.share.link}"><img src="${p.share.thumb}" alt="${esc(p.title)}" width="256"></a>`)}
    ${snippet('3D embed', `<iframe src="${p.share.embed}" width="640" height="480" style="border:0" allow="fullscreen" title="${esc(p.title)}"></iframe>`)}
    </details>
    <p class="dim small">${esc(p.place)}${p.created ? ` · created ${esc(p.created)}` : ''} · updated ${esc(when(p.updated))} · <a href="${esc(u.package(p.lib, p.id))}">stable link</a></p>
  </section>`;
}

/**
 * A package's attachments: its images as tiles and its other files as a list. Many images show one from each
 * folder first (its first by name: a concept before its renders), the rest a click away.
 */
export function packageAttachments(p: PackageData): string {
  if (!p.attachments.length) return '';
  const images = p.attachments.filter((f) => f.image), other = p.attachments.filter((f) => !f.image);
  const tile = (f: PackageData['attachments'][number]) => `<a class="tile" href="${esc(f.url)}" data-view="image" data-name="${esc(f.path)}"><img src="${esc(f.url)}" alt="" loading="lazy" decoding="async"><span>${esc(f.path)}</span></a>`;
  let shown = images;
  if (images.length > 16) {
    const firsts = new Map<string, (typeof images)[number]>();
    for (const f of images) { const top = f.path.includes('/') ? f.path.slice(0, f.path.indexOf('/')) : f.path; if (!firsts.has(top)) firsts.set(top, f); }
    shown = [...firsts.values()].slice(0, 16);
  }
  const rest = images.length - shown.length;
  return `<h2>Attachments <span class="count">${p.attachments.length}</span></h2>
    ${shown.length ? `<div class="igrid">${shown.map(tile).join('')}</div>` : ''}
    ${rest > 0 ? `<details class="allatt"><summary>All ${images.length} images</summary><div class="igrid">${images.map(tile).join('')}</div></details>` : ''}
    ${other.length ? `<details class="allatt"${other.length <= 8 ? ' open' : ''}><summary>${other.length} other file${other.length === 1 ? '' : 's'}</summary>${fileList(other)}</details>` : ''}`;
}

/** The mark of an export its graph or TopoTopo would now make differently (folders.ts exportStale). */
export const staleMark = (why: unknown) => !why ? '' : why === 'engine'
  ? ' <span class="stale" title="TopoTopo changed since this export was made: export it again to bring it up to date">made by an earlier TopoTopo</span>'
  : ' <span class="stale" title="Its graph would make this export differently now">older than its graph</span>';

const fileList = (rows: (FileRow & { url: string; model?: string; stale?: 'graph' | 'engine' })[]) =>
  `<ul class="flist">${rows.map((f) => `<li><a href="${esc(f.url)}"${f.image ? ` data-view="image" data-name="${esc(f.path)}"` : f.model ? ` data-view="model" data-src="${esc(f.model)}" data-name="${esc(f.path)}"` : ''}>${esc(f.path)}</a>${staleMark(f.stale)}<span>${size(f.size)}</span></li>`).join('')}</ul>`;

/**
 * The page a board embeds in an iframe (and a package's folder page shows): the baked preview.glb under an orbit
 * camera, or the thumbnail. It sits in a page that scrolls, so the wheel scrolls that page until the view is clicked
 * (or with Ctrl held).
 */
export function embedPage(e: { lib: string; id: string; title: string; glb: boolean; version: string; packageUrl: string }, u: Urls): string {
  return viewPage({ title: e.title, poster: u.thumb(e.lib, e.id, e.version), src: e.glb ? u.glb(e.lib, e.id, e.version) : null, link: e.packageUrl, wheel: 'click' }, u);
}

/** The 3D view of a model file (glb, gltf) of a folder: what a page opens when a model is clicked. */
export function modelPage(m: { title: string; src: string; link: string }, u: Urls): string {
  return viewPage({ title: m.title, poster: null, src: m.src, link: m.link, wheel: 'zoom' }, u);
}

export type ThumbnailFrame = Pick<RenderOptions, 'azimuth' | 'elevation' | 'zoom' | 'target' | 'bounds' | 'camera' | 'grid'> & { fit?: 'sphere' };

/** A published output's model, with the package page as its way back. */
export function outputPage(m: { title: string; src: string | null; link: string; poster: string | null; error?: string; thumbnailFrame?: ThumbnailFrame }, u: Urls): string {
  return viewPage({ ...m, wheel: 'zoom', output: true }, u);
}

/** The import map the 3D views load three.js with (inline: its hash is in their content policy). */
export const importMap = (u: Urls) => JSON.stringify({ imports: { three: `${u.three}build/three.module.js`, 'three/addons/': `${u.three}examples/jsm/` } });

function viewPage(e: { title: string; poster: string | null; src: string | null; link: string; wheel: 'click' | 'zoom'; output?: boolean; error?: string; thumbnailFrame?: ThumbnailFrame }, u: Urls): string {
  const frame = e.thumbnailFrame ? ` data-thumbnail-frame="${esc(JSON.stringify(e.thumbnailFrame))}"` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(e.title)} · TopoTopo</title>
<link rel="icon" href="data:,">
<style>
html, body { margin: 0; height: 100%; background: #2b2d31; overflow: hidden; font: 12px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; color: #d6d9dd; }
canvas { display: block; width: 100%; height: 100%; touch-action: none; }
canvas[data-output][hidden] { display: none; }
.poster { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.badge { position: absolute; left: 8px; bottom: 8px; padding: 3px 7px; border-radius: 3px; background: rgba(31, 33, 36, 0.8); color: inherit; text-decoration: none; }
.badge:hover { color: #f0a030; }
.note { position: absolute; right: 8px; bottom: 8px; color: #8c939b; }
.hint { position: absolute; right: 8px; top: 8px; padding: 3px 8px; border-radius: 3px; background: rgba(31, 33, 36, 0.8); color: #8c939b; pointer-events: none; transition: opacity 0.2s; }
.output-head { position: absolute; left: 16px; top: 16px; padding: 8px 12px; border-radius: 4px; background: rgba(31, 33, 36, 0.85); }
.output-head h1 { margin: 4px 0 0; font-size: 20px; }
.output-head a { color: inherit; }
.note.output-note:not(:empty) { right: 16px; bottom: 16px; padding: 8px 12px; border-radius: 4px; background: #1f2124; color: inherit; }
</style>
${e.src ? `<script type="importmap">${importMap(u)}</script>
<script type="module" src="${esc(u.app('embed.js'))}"></script>` : ''}
</head>
<body>
${e.poster ? `<img class="poster" id="poster" src="${esc(e.poster)}" alt="${esc(e.title)}">` : ''}
${e.src ? `<canvas id="gl" data-src="${esc(e.src)}" data-wheel="${e.wheel}"${e.output ? ` data-output${frame} hidden` : ''}></canvas>` : ''}
${e.src && e.wheel === 'click' ? '<span class="hint" id="hint" hidden>Click to zoom with the wheel</span>' : ''}
${e.output
    ? `<header class="output-head"><a href="${esc(e.link)}">Back to package</a><h1>${esc(e.title)}</h1></header>
<span class="note output-note" id="note" role="status">${e.src ? 'Preparing the 3D view…' : esc(e.error)}</span>`
    : `<a class="badge" href="${esc(e.link)}" target="_blank" rel="noopener">${esc(e.title)} · TopoTopo</a>
<span class="note" id="note">${e.src && !e.poster ? 'Loading…' : ''}</span>`}
</body>
</html>
`;
}
