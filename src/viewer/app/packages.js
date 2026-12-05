// The Packages tab (src/viewer/packages.ts serves it), in every package: the package's name, Find packages (a search of
// TopoTopo's built-in packages and the packages of the places the package looks in, which says whether it can use each), and a box per package
// the package uses. A box says the package's name, the version in use and its state as a badge (up to date, update
// available, live); its source, as a two-way switch naming both states, "Published 1.1 | Live folder", where the
// package has a working folder of its own (TopoTopo's built-in packages only inside TopoTopo's own repository): Published is the
// frozen copy, Live shows the folder's edits as they are saved, for this session; the nodes that use it (a click shows
// that node); its outputs, folded, as aligned rows of name, kind and tags, marked where the package uses them; and,
// only when a newer version exists, Update. A save in a working folder the session does not follow is offered in that
// package's box, in words that do not assume the person is its author; using the switch, Not now or Update clears it.
// Update first runs the before/after: every place the package uses the updated package cooks with the version in use (a) and
// the new one (b); a place shows alone in the view as an output card does, as a, as b or both overlaid (the switch
// over the view), and says in one line what changed, its details folded. Nothing changes until the person confirms in
// the box; a big version whose graphs must change asks once more and gives a line to copy for the agent. A node of a
// package with an update or a live folder carries a mark in the Scene tree (nodeMark); its click opens the box.
// The plain functions are tested in Node (test/viewer-logic.ts).
import { api } from './api.js';
import { compareLine, fmtDuration } from './cooking.js';
import { kindTagsLine } from './output-info.js';
import { CONNECT_TITLE } from './connect-panel.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

function linkURL(value, base) {
  if (typeof value !== 'string' || !value) return null;
  try { return new URL(value, base); } catch { return null; }
}

/** The day of an ISO time ("2026-10-28"), '' without one. */
export const day = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : '');

/** The places that have a package, as a box names them: the workspace "x", library "props", TopoTopo's built-in library. */
export const placesText = (places) => (places ?? []).join(', ');

/**
 * An output of the version in use in a package's box: {name, kind, tags, used}; its name without the package ("pine"),
 * or "(default)" for the package's default output named by the package alone. kind '' when its record has none.
 */
export const outputLine = (pkg, o) => ({ name: o.type.startsWith(`${pkg}/`) ? o.type.slice(pkg.length + 1) : '(default)', kind: o.kind ?? '', tags: o.tags ?? [], used: !!o.used });

/** "a small update", "a big update", "back to an older version", "back to an older big version" */
export const stepText = (t) => (t.big ? (t.up ? 'a big update' : 'back to an older big version') : t.up ? 'a small update' : 'back to an older version');

/**
 * A package's state as its box's badge says it: {kind, text, title}. kind "live" (it shows its working folder's edits
 * this session, said even when an update exists), "error", "update" (a newer version exists) or "current".
 */
export function packageState(p) {
  const ups = [p.small ? `${p.small} is the latest ${p.version.split('.')[0]}.x release` : '', p.big ? `${p.big} is a major update` : ''].filter(Boolean);
  const updates = ups.length ? `Using ${p.package} ${p.version}. ${ups.join('. ')}.` : '';
  if (p.followed) {
    return {
      kind: 'live', text: 'live',
      title: `This session follows ${p.followed.dir} (${p.followed.place})${p.version ? ` in place of published version ${p.version}` : ''}. Saving there cooks the scene again. The choice lasts for this session.${updates ? `\n${updates}` : ''}`,
    };
  }
  if (p.error) return { kind: 'error', text: 'not found', title: p.error };
  if (!ups.length) return { kind: 'current', text: 'up to date', title: `${p.version} is the newest version in ${placesText(p.places) || 'the places the package looks in'}` };
  return { kind: 'update', text: 'update available', title: updates };
}

/** A folder by its last two names ("lib/crates"): the box has little room; its title has the whole path. */
export const shortDir = (dir) => String(dir ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).slice(-2).join('/');

/** What the source switch says under it: the published copy, or the live folder. */
export function sourceText(p) {
  if (p.followed) return `Showing saved edits from ${shortDir(p.followed.dir)} for this session. Exports use the published version.`;
  return p.version ? `Using published version ${p.version} until you update.` : 'Only the working folder is available. The package has yet to be published.';
}

/** The offer after a save in the working folder of a package the session does not follow; it does not assume the reader made it. */
export const savedOffer = (pkg) => `${pkg} has unpublished edits. Show them for this session?`;

/**
 * The mark of a node in the Scene tree: {package, kind, text, title} when a package it names (its type, or in its nested
 * graphs) shows its live folder this session ("live", said first) or has an update ("↑ 1.3"), else null. `rows`: the
 * packages by name.
 */
export function nodeMark(names, rows) {
  const ps = (names ?? []).map((n) => rows.get(n)).filter(Boolean);
  const live = ps.find((p) => p.followed);
  if (live) return { package: live.package, kind: 'live', text: 'live', title: `Showing unpublished edits from ${live.package} for this session.${live.small || live.big ? ` Version ${live.small ?? live.big} is available.` : ''} Click to open its card in Packages.` };
  const late = ps.find((p) => p.small || p.big);
  if (late) {
    const v = late.small ?? late.big;
    const what = [late.small ? `${late.small} is a small update` : '', late.big ? `${late.big} ${late.small ? 'a big one' : 'is a big update'}` : ''].filter(Boolean).join(', ');
    return { package: late.package, kind: 'update', text: `↑ ${v}`, title: `Using ${late.package} ${late.version}. ${what}. Click to open its card in Packages.` };
  }
  return null;
}

/** A length that changed: metres from 1 m, centimetres under it ("1.62 m", "36 cm", "under 1 cm"). */
export function fmtChange(m) {
  if (!Number.isFinite(m)) return '';
  if (m >= 1) return `${+m.toFixed(2)} m`;
  if (m >= 0.01) return `${Math.round(m * 100)} cm`;
  return 'under 1 cm';
}

/** A place's line in a before/after: {kind, text}; kind "changed", "same" or "failed". */
export function placeVerdict(c, t) {
  if (!c.before.ok && !c.after.ok) return { kind: 'failed', text: `Fails to cook with both ${t.from} and ${t.to}` };
  if (!c.after.ok) return { kind: 'failed', text: `Fails to cook with ${t.to}` };
  if (!c.before.ok) return { kind: 'changed', text: `Cooks only with ${t.to}` };
  if (!c.diff || c.diff.identical) return { kind: 'same', text: 'no change' };
  const v = c.diff.verdict ?? '';
  // the shape: by how much, in metres or centimetres; the other verdicts without their asides
  if (/^shape changed/.test(v) && Number.isFinite(c.diff.hausdorff)) return { kind: 'changed', text: `shape changed by up to ${fmtChange(c.diff.hausdorff)}${/topology differs/.test(v) ? ', and its faces differ' : ''}` };
  return { kind: 'changed', text: v.replace(/ \([^)]*\)/g, '') || 'changed' };
}

/** An update in a line: "2 places: 1 does not cook with 2.0, 1 changes, …", or that nothing changes. */
export function shortText(r) {
  const n = r.places.length, failed = r.places.filter((c) => !c.after.ok).length;
  const changed = r.places.filter((c) => c.after.ok && (!c.before.ok || (c.diff && !c.diff.identical))).length, same = n - failed - changed;
  if (!n) return `No graph uses ${r.target.package}, so the update has no effect.`;
  if (!changed && !failed) return `No changes across ${n} use${n === 1 ? '' : 's'}.`;
  const parts = [failed ? `${failed} fail${failed === 1 ? 's' : ''} to cook with ${r.target.to}` : '', changed ? `${changed} change${changed === 1 ? 's' : ''}` : '', same ? `${same} ${same === 1 ? 'stays' : 'stay'} the same` : ''];
  return `${n} use${n === 1 ? '' : 's'} · ${parts.filter(Boolean).join(', ')}`;
}

/** The line a person gives their agent for a big update whose graphs must change. */
export const agentLine = (r, id) => `update ${r.target.package} to ${r.target.to}${id ? ` in ${id}` : ''} and fix: ${r.mustChange.join('; ')}`;

/** What a place shows first: the overlay where it changed, else b, else a; null when it cooked with neither. */
export const firstView = (c) => (c.views.overlay && c.diff && !c.diff.identical ? 'overlay' : c.views.b ? 'b' : c.views.a ? 'a' : null);

/** The nodes that use a package, in short: "main › row, main › one", the graph left out when there is one. */
export const usedByText = (uses, oneGraph) => uses.map((u) => (oneGraph ? u.node : `${u.graph} › ${u.node}`)).join(', ');

export function createPackagesPanel(ctx, host) {
  const P = { rows: new Map(), package: null, problems: [], running: null, result: null, ended: null, loaded: false, files: [], nearby: [], advanced: false };
  /** Add asset from file…'s chooser is open */
  let choosing = false, adding = false;
  const tab = document.getElementById('tab-packages');
  /** the view each place was last shown as (a, b, overlay), by the id it has in the view */
  const views = new Map();
  const placeId = (r, c) => `compare:${r.id}:${c.index}`;
  /** The place in the view (the output panel's isolated result) is the row marked selected. */
  const markPlaces = () => { const id = ctx.outputs?.active?.id; for (const e of host.querySelectorAll('.pkg-place')) e.classList.toggle('sel', e.dataset.id === id); };
  ctx.on('output', markPlaces);
  let comparing = false, applying = false;
  /** per package: a save in its working folder offered (until used or turned down), Update done in this page, confirming a big update */
  const offers = new Set(), updated = new Map(), confirming = new Set();
  /** the outputs lists the person opened, Find packages' words and its result */
  const open = new Set();
  let query = '', found = null, searchSeq = 0;

  // the progress of an update's comparison, kept across renders; the status bar's Stop stops it (one Stop)
  const line = el('div', 'cookline none'), lineText = el('span', 'ctext');
  line.append(el('span', 'cdot'), lineText);
  /** The before/after line: its progress while it runs, then how it ended. */
  P.renderLine = () => {
    const r = P.running;
    let l;
    if (r) l = compareLine(r, performance.now() - r.at);
    else if (P.ended?.error) l = { kind: 'failed', text: P.ended.error, title: P.ended.error };
    else if (P.result) {
      const n = P.result.places.length;
      l = P.result.stopped
        ? { kind: 'stopped', text: `stopped after ${n} of ${P.result.comparisons} place${P.result.comparisons === 1 ? '' : 's'}`, title: 'Compare again checks every use and reuses finished results.' }
        : { kind: 'ok', text: `compared ${n} place${n === 1 ? '' : 's'} in ${fmtDuration(P.result.ms)}`, title: 'Each use was checked with both versions.' };
    } else l = { kind: 'none', text: '', title: '' };
    line.className = `cookline ${l.kind}`;
    if (lineText.textContent !== l.text) lineText.textContent = l.text;
    line.title = l.title;
  };

  const button = (label, cls, title, action) => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.title = title;
    b.onclick = () => { b.blur(); action(); };
    return b;
  };
  const list = (items, cls = '') => { const u = el('ul', `pkg-list ${cls}`); for (const x of items) u.append(el('li', '', x)); return u; };
  const fold = (summary, body, isOpen = false, ontoggle) => { const d = el('details', 'pkg-fold'); d.open = isOpen; d.append(el('summary', '', summary), body); if (ontoggle) d.ontoggle = () => ontoggle(d.open); return d; };
  const versions = (rows) => {
    const box = el('div', 'pkg-versions');
    for (const v of rows) {
      const r = el('div', 'pkg-v');
      r.append(el('span', 'pkg-vn', v.version), el('span', 'pkg-vd', day(v.published)), el('span', 'pkg-vt', v.note));
      if (v.big || v.marked) { const tag = el('span', 'pkg-tag', 'big'); tag.title = v.big ? `${v.version} changes or removes something a package relies on.` : 'The author marked this as a major release.'; r.append(tag); }
      box.append(r);
    }
    return box;
  };
  const copyBox = (text, label = 'Copy') => {
    const box = el('div', 'pkg-copy'), field = el('input');
    field.readOnly = true; field.value = text; field.setAttribute('aria-label', 'line to copy');
    const b = button(label, '', 'copy this line', async () => {
      field.select();
      try { await navigator.clipboard.writeText(text); } catch { document.execCommand('copy'); }
      b.textContent = 'Copied'; setTimeout(() => { b.textContent = label; }, 1500);
    });
    box.append(field, b);
    return box;
  };

  // ---------------------------------------------------------------- the tab
  const bar = el('div', 'packages-bar'), head = el('div', 'pkg-package'), search = el('input', 'pkg-search'), results = el('div', 'pkg-found');
  search.type = 'search'; search.placeholder = 'Find built-in assets…'; search.setAttribute('aria-label', 'Find built-in assets');
  search.title = 'Search TopoTopo’s built-in assets (and your libraries) by name, kind or tag. Copy a name to place it as a node.';
  let searchTimer = 0;
  search.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(search.value), 200); };
  search.onkeydown = (e) => { if (e.key === 'Escape') { search.value = ''; runSearch(''); search.blur(); } };
  bar.append(head, search);
  const cardsBox = el('div', 'pkg-cards');
  results.hidden = true;
  host.replaceChildren(bar, results, cardsBox);

  async function runSearch(q) {
    query = q.trim();
    const seq = ++searchSeq;
    if (!query) { found = null; renderFound(); return; }
    const j = await api.searchPackages(query);
    if (seq !== searchSeq) return;
    found = j;
    renderFound();
  }
  /** Find packages' result: each output found, its kind and tags, whether the package uses it or can. */
  function renderFound() {
    results.hidden = !found;
    if (!found) { results.replaceChildren(); return; }
    if (!found.ok && found.error) { results.replaceChildren(el('div', 'err', found.error)); return; }
    const parts = [];
    const libs = (found.libraries ?? []).filter((l) => l.hits.length);
    if (!libs.length) parts.push(el('div', 'pkg-sub', `No matches for “${query}”. Try searching for walls, houses, roofs, stairs, rocks, trees, props or roads in TopoTopo’s built-in packages.`));
    for (const l of libs) {
      parts.push(el('div', 'pkg-libhead', l.standing === 'builtin' ? 'TopoTopo\'s built-in packages' : `${l.place ?? `library "${l.name}"`}${l.standing === 'unlisted' ? ' · Library unavailable to this workspace' : ''}`));
      for (const h of l.hits.slice(0, 40)) {
        const row = el('div', 'pkg-hit'), picture = el('div', 'pkg-hitpicture');
        const label = h.label || h.type.split('/').at(-1).replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
        const thumb = linkURL(h.thumb, location.href);
        if (thumb?.origin === location.origin) {
          const img = el('img');
          img.alt = '';
          img.loading = 'lazy';
          img.onerror = () => img.remove();
          img.src = thumb.href;
          picture.append(img);
        }
        picture.setAttribute('aria-hidden', 'true');
        const body = el('div', 'pkg-hitbody'), name = el('code', 'pkg-hittype');
        const segments = h.type.split('/');
        for (const segment of segments.slice(0, -1)) name.append(el('span', '', segment + '/'), el('wbr'));
        name.append(el('span', '', segments.at(-1)));
        const meta = el('div', 'pkg-hitmeta'), tags = el('span', 'pkg-tags');
        for (const t of h.tags) tags.append(el('span', 'tag', t));
        const state = h.used ? `In use (${h.used})` : h.self ? 'This package' : l.standing === 'unlisted' ? `Add library “${l.name}” to the workspace to use it.` : 'Ready to use';
        if (h.kind) meta.append(el('span', 'badge kind', h.kind));
        meta.append(el('span', 'dim', state));
        if (tags.childElementCount) meta.append(tags);
        const actions = el('div', 'pkg-hitactions');
        const view = linkURL(h.view);
        if (view && (view.protocol === 'http:' || view.protocol === 'https:')) {
          const link = el('a', '', 'View in 3D');
          link.href = view.href;
          link.target = '_blank';
          link.rel = 'noopener';
          actions.append(link);
        }
        actions.append(button('Copy name', '', `Copy ${h.type}`, async () => {
          try { await navigator.clipboard.writeText(h.type); ctx.message(`Copied ${h.type}`, 'ok'); }
          catch { ctx.message(`Could not copy. ${h.type}`); }
        }));
        body.append(el('strong', 'pkg-hittitle', label), name, meta, actions);
        body.title = h.description ?? '';
        row.append(picture, body);
        parts.push(row);
      }
      if (l.hits.length > 40) parts.push(el('div', 'pkg-sub', `${l.hits.length - 40} more. Add a word to narrow your search.`));
    }
    results.replaceChildren(...parts);
  }

  // ---------------------------------------------------------------- the boxes
  function render() {
    const rows = [...P.rows.values()];
    const late = rows.filter((p) => p.small || p.big).length, live = rows.filter((p) => p.followed).length;
    // in every package: Find packages works without packages too
    ctx.setTabShown?.('packages', !!P.package);
    const count = tab.querySelector('.count');
    count.textContent = rows.length + P.files.length ? String(rows.length + P.files.length) : '';
    count.classList.toggle('late', late > 0);
    count.classList.toggle('live', live > 0 && !late);
    count.title = [late ? `${late} of the ${rows.length} packages it uses ${late === 1 ? 'has' : 'have'} an update` : `it uses ${rows.length === 1 ? '1 package' : `${rows.length} packages`}`, live ? `${live} live this session` : ''].filter(Boolean).join('; ');
    if (P.package) {
      const used = rows.length + P.files.length;
      head.replaceChildren(el('strong', '', P.package.title || P.package.id), el('span', 'dim', ` · ${used ? `uses ${used}` : 'uses nothing yet'}`));
      head.title = `${P.package.dir}\nSearch order for package names is ${[...(P.package.places ?? []), 'TopoTopo\'s built-in library'].join(', ')}. The first match wins. Copies are stored in packages/, or in the workspace’s topotopo-packages/ folder.`;
    }
    const parts = [];
    if (P.problems.length) parts.push(list(P.problems, 'err'));
    // publishing shows with the advanced switch only (the start screen's link)
    if (P.package?.name && P.advanced) parts.push(authorBox());
    if (P.package) parts.push(filesBox());
    if (!rows.length && !P.files.length && P.package) {
      const e = el('div', 'pkg-empty');
      e.append(el('p', '', 'Nothing used yet.'), el('p', 'dim', 'Find ready-made houses, walls, trees, rocks, props and roads above, or add assets from your own files.'));
      if (ctx.package?.connect) {
        const connect = el('button', '', CONNECT_TITLE);
        connect.type = 'button';
        connect.onclick = ctx.openConnection;
        e.append(connect);
      }
      parts.push(e);
    }
    for (const p of rows) parts.push(card(p));
    cardsBox.replaceChildren(...parts);
    // the cook lines show a before/after while it runs (main.js), and this box's line
    if (ctx.renderCook) ctx.renderCook(); else P.renderLine();
  }

  /**
   * The other .topo files this one uses by path, live: each with its assets (their names are what the graph's nodes are
   * called); Add asset from file… offers the files beside this one, or takes a path.
   */
  function filesBox() {
    const box = el('div', 'pkg-files');
    const head = el('div', 'pkg-files-head');
    head.append(el('strong', '', 'Assets from other files'));
    head.append(button('Add asset from file…', choosing ? '' : 'primary', 'Use another .topo file’s assets here. Saved changes in that file show up here live.', () => { choosing = !choosing; render(); }));
    box.append(head);
    if (!P.files.length && !choosing) box.append(el('div', 'pkg-sub', 'Use houses, landscapes or anything else you made in another .topo file. When you save that file, this one follows.'));
    for (const f of P.files) {
      const row = el('div', 'pkg-file');
      const name = el('div', 'pkg-file-name');
      name.append(el('strong', '', f.alias), el('span', 'dim', ` · ${f.path}`));
      row.append(name);
      if (f.error) row.append(el('div', 'pkg-sub err', f.error));
      for (const a of f.assets) {
        const line = el('div', 'pkg-file-asset');
        line.append(el('span', '', a.label), el('code', 'pkg-hittype', a.type));
        if (a.kind) line.append(el('span', 'badge kind', a.kind));
        line.append(button('Copy name', '', `Copy ${a.type}: a node of this type places the asset, with its own sliders`, async () => {
          try { await navigator.clipboard.writeText(a.type); ctx.message(`Copied ${a.type}`, 'ok'); }
          catch { ctx.message(`Could not copy. ${a.type}`); }
        }));
        row.append(line);
      }
      if (!f.error && !f.assets.length) row.append(el('div', 'pkg-sub', 'It has no assets yet: a graph with an output.'));
      box.append(row);
    }
    if (choosing) {
      const pick = el('div', 'pkg-file-pick');
      if (P.nearby.length) {
        pick.append(el('div', 'pkg-sub', 'Files next to this one:'));
        const list = el('div', 'pkg-file-near');
        for (const n of P.nearby) list.append(button(n.title, '', n.path, () => P.addFile(n.path)));
        pick.append(list);
      }
      const form = el('form', 'pkg-file-path'), field = el('input');
      field.placeholder = 'Path to a .topo file, such as ../houses/houses.topo';
      field.setAttribute('aria-label', 'Path to a .topo file');
      const add = el('button', 'primary', 'Add');
      add.type = 'submit';
      add.disabled = adding;
      form.append(field, add);
      form.onsubmit = (e) => { e.preventDefault(); if (field.value.trim()) P.addFile(field.value.trim()); };
      pick.append(form);
      box.append(pick);
    }
    return box;
  }

  function card(p) {
    const box = el('div', `pkg-card${p.followed ? ' live' : ''}`);
    box.dataset.package = p.package;
    const st = packageState(p);
    const h = el('div', 'pkg-head'), badge = el('span', `pkg-state ${st.kind}`, st.text);
    badge.title = st.title;
    h.append(el('span', 'pkg-name', p.package), el('span', 'pkg-ver', p.version ?? '—'), badge);
    box.append(h);
    if (p.version && (p.note || p.published)) box.append(el('div', 'pkg-note', [day(p.published), p.note].filter(Boolean).join(' · ')));
    if (p.error) box.append(el('div', 'pkg-sub err', p.error));
    // where it comes from: the published copy, or the live folder (the switch names both)
    if (p.canFollow) box.append(sourceSwitch(p));
    else box.append(el('div', 'pkg-note', p.builtin ? `${p.version ? `version ${p.version}` : 'not published'} from TopoTopo's built-in library` : sourceText(p)));
    // a save in its working folder, offered here (cleared by the switch, Not now or Update)
    if (offers.has(p.package) && !p.followed) {
      const o = el('div', 'pkg-offer');
      o.append(el('div', '', savedOffer(p.package)));
      const acts = el('div', 'pkg-actions');
      acts.append(button('Show live edits', 'primary', `Preview saved edits from ${p.working[0]?.dir ?? 'its working folder'} for this session. Exports use the published version.`, () => P.follow(p.package, true)),
        button('Not now', '', 'Keep using the published version. Use the switch above to view edits later.', () => { offers.delete(p.package); render(); }));
      o.append(acts);
      box.append(o);
    }
    // where the package uses it: a click shows that node
    if (p.usedBy?.length) {
      const graphs = new Set(p.usedBy.map((u) => u.graph)), u = el('div', 'pkg-used');
      u.append(el('span', 'dim', 'Used by '));
      for (const x of p.usedBy) {
        const b = button(graphs.size === 1 ? x.node : `${x.graph} › ${x.node}`, 'pkg-node', `Show ${x.node} in ${x.graph} (${x.type})`, () => ctx.showNode?.(x.graph, x.node));
        u.append(b);
      }
      box.append(u);
    } else if (p.version) box.append(el('div', 'pkg-note', 'No graph uses this package yet.'));
    // its outputs, folded: aligned rows of name, kind and tags, marked where the package uses them
    if (p.outputs?.length) {
      const used = p.outputs.filter((o) => o.used).length;
      const grid = el('div', 'pkg-outs');
      for (const o of p.outputs) {
        const l = outputLine(p.package, o), tags = el('span', 'pkg-tags line');
        for (const t of l.tags) tags.append(el('span', 'tag', t));
        tags.title = kindTagsLine(l);
        const name = el('span', `pkg-on${l.used ? ' used' : ''}`, l.name);
        name.title = `${o.type}${o.label ? ` (${o.label})` : ''} · ${kindTagsLine(l)}${l.used ? ' · used by the package' : ''}`;
        grid.append(el('span', `pkg-in${l.used ? ' on' : ''}`, l.used ? '●' : ''), name, l.kind ? el('span', 'badge kind', l.kind) : el('span'), tags);
      }
      box.append(fold(`${p.outputs.length} output${p.outputs.length === 1 ? '' : 's'}${used ? ` · ${used} in use` : ''}`, grid, open.has(p.package), (on) => { if (on) open.add(p.package); else open.delete(p.package); }));
    }
    const r = P.result?.target.package === p.package ? P.result : null;
    const running = P.running?.package === p.package ? P.running : null;
    const done = updated.get(p.package);
    if (done && !r && !running) {
      const d = el('div', `pkg-done${done.mustChange?.length ? ' err' : ''}`, `Updated from ${done.from} to ${done.to}. ${done.mustChange?.length ? 'See the required graph changes below.' : 'The scene cooked again with the update.'}`);
      box.append(d);
    }
    // Update, only when a newer version exists: it first shows the before/after
    if ((p.small || p.big) && !r && !running) {
      if (p.newer.length) box.append(fold(`What is new since ${p.version}`, versions([...p.newer].reverse())));
      const acts = el('div', 'pkg-actions');
      const at = (v, big) => `Preview how ${v} affects each use of ${p.package}.${big ? ' The comparison lists any required graph changes.' : ''} Confirm to apply the update.`;
      if (p.small) acts.append(button(`Update to ${p.small}…`, 'primary', at(p.small, false), () => P.compare(p.package, p.small)));
      if (p.big) acts.append(button(`Update to ${p.big} (big)…`, p.small ? '' : 'primary', at(p.big, true), () => P.compare(p.package, p.big)));
      for (const b of acts.children) b.disabled = comparing || applying;
      box.append(acts);
    }
    if (p.mustChange) {
      const m = el('div', 'pkg-must');
      m.append(el('div', 'pkg-sub', `Updated to ${p.mustChange.to}. Fix the graphs to clear these errors.`), list(p.mustChange.items, 'err'));
      m.append(el('div', 'pkg-sub', 'Copy this instruction for your AI agent.'), copyBox(agentLine({ target: { package: p.package, to: p.mustChange.to }, mustChange: p.mustChange.items }, P.package?.id)));
      m.append(button('Dismiss', '', 'Hide this list. The errors stay on the nodes until the graphs are fixed.', () => P.dismiss(p.package)));
      box.append(m);
    }
    if (r || running) box.append(compareBlock(p, r, running));
    return box;
  }

  /** "Source: [Published 1.1] [Live folder]": the two states, the one in use pressed, and what it means under it. */
  function sourceSwitch(p) {
    const wrap = el('div', 'pkg-source'), row = el('div', 'pkg-switch'), seg = el('div', 'pkg-seg');
    seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', `Source of ${p.package}`);
    const one = p.followed ?? p.working[0];
    const pub = button(p.version ? `Published ${p.version}` : 'Published', p.followed ? '' : 'on', p.version ? `Use published version ${p.version} until you update.` : `${p.package} has no published version yet`, () => { if (p.followed) P.follow(p.package, false); });
    const live = button('Live folder', p.followed ? 'on live' : '', `Preview saved edits from ${one?.dir ?? 'its working folder'} for this session. Exports use the published version.`, () => { if (!p.followed) P.follow(p.package, true); });
    pub.disabled = !p.version && !p.followed;
    pub.setAttribute('aria-pressed', String(!p.followed)); live.setAttribute('aria-pressed', String(!!p.followed));
    seg.append(pub, live);
    row.append(el('span', 'dim', 'Source'), seg);
    const note = el('div', `pkg-note${p.followed ? ' live' : ''}`, sourceText(p));
    if (one) note.title = one.dir;
    wrap.append(row, note);
    return wrap;
  }

  /** In a package that publishes versions: its last version, unpublished changes, and Check publish (the publish dry run). */
  let author = null, checking = false;
  function authorBox() {
    const box = el('div', 'pkg-card pkg-author'), name = P.package.name;
    const h = el('div', 'pkg-head');
    h.append(el('span', 'pkg-name', name), el('span', 'pkg-ver', author?.last ?? '—'), el('span', 'pkg-state author', 'this package'));
    box.append(h);
    if (!author) { box.append(el('div', 'pkg-note', '…')); return box; }
    box.append(el('div', 'pkg-note', author.last ? `Last published: ${author.last} · ${day(author.published)}${author.note ? ` · ${author.note}` : ''}` : 'Not published yet.'));
    box.append(el('div', `pkg-note${author.changed ? ' warn' : ''}`, author.changed === null ? '' : author.changed ? 'There are unpublished changes. Publishing creates a new version.' : 'Nothing changed since the last version.'));
    const acts = el('div', 'pkg-actions');
    const b = button(checking ? 'Checking…' : 'Check publish', '', 'Preview the next version, changes and issues. This cooks every output and leaves files untouched.', () => P.checkPublish());
    b.disabled = checking;
    acts.append(b);
    box.append(acts);
    const c = author.check;
    if (c) {
      const lines = [];
      lines.push(el('div', `pkg-sub ${c.ok ? 'ok' : 'err'}`, c.ok ? `It would publish ${c.version}${c.previous ? ` (after ${c.previous}${c.bigBecause?.length ? ', a big version' : ''})` : ' (the first version)'}.` : `It would not publish: ${c.blocks?.length === 1 ? 'one thing stops it' : `${c.blocks?.length ?? 0} things stop it`}.`));
      if (c.blocks?.length) lines.push(list(c.blocks, 'err'));
      if (c.bigBecause?.length) lines.push(fold('Why it is big', list(c.bigBecause)));
      if (c.changes?.length) lines.push(fold(`${c.changes.length} change${c.changes.length === 1 ? '' : 's'}`, list(c.changes)));
      if (c.warnings?.length) lines.push(fold(`${c.warnings.length} warning${c.warnings.length === 1 ? '' : 's'}`, list(c.warnings)));
      lines.push(el('div', 'pkg-note', 'To publish, ask your AI agent or run topotopo publish --note "…" in the package folder.'));
      box.append(...lines);
    }
    return box;
  }

  function compareBlock(p, r, running) {
    const b = el('div', 'pkg-compare');
    const t = r?.target ?? { ...running, up: true };
    b.append(el('div', 'pkg-ctitle', `Update ${t.from} → ${t.to} · ${r ? stepText(t) : t.big ? 'a big update' : 'a small update'}`), line);
    if (!r) return b;
    // first the verdict, one line per place; the details folded
    b.append(el('div', `pkg-verdict ${r.places.some((c) => !c.after.ok) ? 'err' : ''}`, shortText(r)));
    for (const c of r.places) b.append(placeRow(r, c));
    if (r.places.length) b.append(el('div', 'pkg-note', 'Click a row to compare it in the view. A shows the current version, B shows the update, and Overlay shows both.'));
    if (r.stopped) b.append(el('div', 'pkg-sub', `Stopped with ${r.places.length} of ${r.comparisons} comparisons complete.`));
    const more = el('div', 'pkg-more');
    if (t.between.length) more.append(el('div', 'pkg-sub', t.up ? `The versions after ${t.from}` : 'The versions it goes back over'), versions([...t.between].reverse()));
    if (t.big) {
      const step = t.up ? `${t.to} is a big version` : `Going back to ${t.to} crosses a big version`;
      more.append(el('div', 'pkg-sub', r.interfaceBig.length ? `${step}; what goes away or means something else:` : `${step}: nothing goes away between the two; a version between was marked big by its author (its note says why)`));
      if (r.interfaceBig.length) more.append(list(r.interfaceBig));
    }
    if (r.uses.length) more.append(el('div', 'pkg-sub', 'Where the package uses it:'), list(r.uses.map((u) => `${u.file} · ${u.node}: ${u.type}${u.set ? ` ${u.set}` : ''}`)));
    if (r.problems.length) more.append(list(r.problems, 'err'));
    b.append(fold('Details', more));
    if (r.mustChange.length) {
      b.append(el('div', 'pkg-sub err', `Version ${t.to} needs graph changes to clear these errors.`), list(r.mustChange, 'err'));
      b.append(el('div', 'pkg-sub', 'Copy this instruction for your AI agent.'), copyBox(agentLine(r, P.package?.id)));
    }
    const acts = el('div', 'pkg-actions');
    if (confirming.has(t.package)) {
      b.append(el('div', 'pkg-sub warn', `Update anyway? Fix the graphs to clear these errors.`));
      const yes = button(`Yes, update to ${t.to}`, 'primary danger', `Use ${t.package} ${t.to}. Fix the graphs to clear their errors.`, () => P.update(r));
      yes.disabled = applying || !!P.running;
      acts.append(yes, button('Cancel', '', 'keep the version in use', () => { confirming.delete(t.package); render(); }));
    } else {
      const update = button(`Update to ${t.to}${t.big ? ' (big)' : ''}`, 'primary', `Save ${t.package} ${t.to} as the version in use and cook the scene again.`, () => {
        if (r.mustChange.length) { confirming.add(t.package); render(); } else P.update(r);
      });
      update.disabled = applying || !!P.running;
      acts.append(update);
      if (r.stopped) acts.append(button('Compare again', '', 'Compare every use again and reuse finished results.', () => P.compare(t.package, t.to)));
      acts.append(button('Close', '', 'Close the comparison', () => P.close()));
    }
    // values tuned over a graph file and not saved (topotopo view) are the viewer's, not the package's
    const tuned = ctx.graph.list.some((g) => g.overrides?.length);
    b.append(acts, el('div', 'hint', `This package uses ${t.package} ${t.from} until you update.${tuned ? ' The comparison uses saved values.' : ''}`));
    return b;
  }

  function placeRow(r, c) {
    const row = el('div', 'pkg-place'), v = placeVerdict(c, r.target);
    row.tabIndex = 0;
    row.append(el('span', 'pkg-pn', `${c.file.replace(/^graphs\//, '').replace(/\.json$/, '')} › ${c.node}`), el('span', `pkg-pv ${v.kind}`, v.text));
    row.title = `${c.file} · ${c.node}\n${c.uses.map((u) => `${u.node}: ${u.type}${u.set ? ` ${u.set}` : ''}`).join('\n')}`;
    row.dataset.id = placeId(r, c);
    row.classList.toggle('sel', ctx.outputs?.active?.id === row.dataset.id);
    row.onclick = () => P.show(r, c);
    row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); P.show(r, c); } };
    return row;
  }

  // ---------------------------------------------------------------- a place in the view
  /** The a / b / overlay switch over the view while it shows a place. */
  const viewSwitch = el('div', 'compare-switch');
  viewSwitch.hidden = true;
  document.getElementById('viewport').append(viewSwitch);
  function renderSwitch(r, c, view) {
    const t = r.target, parts = [];
    for (const [k, label, title] of [['a', `a · ${t.from}`, `Cooked with ${t.package} ${t.from}, the current version`], ['b', `b · ${t.to}`, `Cooked with ${t.package} ${t.to}`], ['overlay', 'overlay', `Grey shows shared geometry. Blue shows ${t.to} only. Orange shows ${t.from} only.`]]) {
      const b = button(label, k === view ? 'on' : '', c.views[k] ? title : k === 'overlay' ? 'Overlay needs geometry from both versions.' : `Cook failed with ${k === 'a' ? t.from : t.to}`, () => P.show(r, c, k));
      b.disabled = !c.views[k];
      parts.push(b);
    }
    const legend = el('span', 'compare-legend');
    if (view === 'overlay') for (const [cls, text] of [['same', 'same'], ['b', `only ${t.to}`], ['a', `only ${t.from}`]]) legend.append(el('span', `sw ${cls}`), el('span', '', text));
    viewSwitch.replaceChildren(el('span', 'compare-what', `${c.node}: ${placeVerdict(c, t).text}`), ...parts, legend);
    viewSwitch.hidden = false;
  }
  const hideSwitch = () => { viewSwitch.hidden = true; };
  ctx.on('output', () => { if (!String(ctx.outputs?.active?.id ?? '').startsWith('compare:')) hideSwitch(); });

  /** Show a place of a before/after alone in the view, as a (the version in use), b (the new one) or both overlaid. */
  P.show = (r, c, view = views.get(placeId(r, c)) ?? firstView(c)) => {
    if (!c.views[view]) view = firstView(c);
    if (!view) { ctx.message(`${c.file} (${c.node}) fails to cook with both versions: ${c.after.errors[0] ?? c.before.errors[0] ?? 'No geometry.'}`, 'err'); return; }
    const id = placeId(r, c), same = ctx.outputs.active?.id === id;
    views.set(id, view);
    const t = r.target, said = { a: `a, with ${t.package} ${t.from}`, b: `b, with ${t.package} ${t.to}`, overlay: `a and b overlaid` }[view];
    // the same place keeps its camera when it switches between a, b and the overlay
    ctx.outputs.isolate({
      id, label: `${c.file} · ${c.node}`, view: 'model', status: 'ready', revision: view, message: `${c.node}: ${said}`, overlay: view === 'overlay',
      load: async () => { const g = await api.compareGeo(r.id, c.index, view); if (!g.ok) throw new Error(g.error); return g.buf; },
      details: (d) => details(d, r, c, view),
    }, same).then(() => { if (ctx.outputs.active?.id === id) renderSwitch(r, c, view); });
    markPlaces();
  };

  /** A place's details beside the view: its verdict, then what it uses and the whole comparison, folded. */
  function details(d, r, c, view) {
    const t = r.target, v = placeVerdict(c, t);
    d.append(el('p', `pkg-pv ${v.kind}`, v.text));
    if (!c.before.ok) d.append(el('p', 'err', `Cook failed with ${t.from}: ${c.before.errors.join('; ') || 'No geometry.'}`));
    if (!c.after.ok) d.append(el('p', 'err', `Cook failed with ${t.to}: ${c.after.errors.join('; ') || 'No geometry.'}`));
    d.append(el('p', 'dim', view === 'overlay' ? `Grey: the same · blue: only with ${t.to} · orange: only with ${t.from}` : view === 'a' ? `With ${t.package} ${t.from}, the version in use` : `With ${t.package} ${t.to}`));
    const more = el('div');
    more.append(el('p', 'dim', c.uses.map((u) => `${u.node}: ${u.type}${u.set ? ` ${u.set}` : ''}`).join('\n')));
    if (c.diff) more.append(el('pre', 'summary', c.diff.text.split('\n').slice(1).join('\n')));
    if (c.notes.length) more.append(el('p', 'dim', `(${c.notes.join('; ')})`));
    d.append(fold('Details', more));
  }

  /** Back to the scene when the view shows a place of a before/after. */
  const leavePlace = () => { hideSwitch(); if (String(ctx.outputs.active?.id ?? '').startsWith('compare:')) ctx.outputs.scene(); };

  // ---------------------------------------------------------------- what the person does
  P.compare = async (pkg, to) => {
    if (comparing || applying) return;
    const p = P.rows.get(pkg);
    leavePlace();
    comparing = true;
    offers.delete(pkg); updated.delete(pkg); confirming.delete(pkg);
    P.result = null; P.ended = null;
    P.running = { id: '', package: pkg, from: p?.version ?? '', to, big: to === p?.big, done: 0, total: 0, what: 'starting', elapsed: 0, running: true, stopping: false, at: performance.now() };
    render();
    const j = await api.compare(pkg, to);
    comparing = false;
    // a newer before/after took its place: that one answers
    if (j.status === 409) return;
    if (P.running?.package === pkg) P.running = null;
    if (!j.ok) { P.ended = { package: pkg, error: j.error }; ctx.message(j.error, 'err'); render(); return; }
    P.result = j;
    render();
    P.reveal(pkg, false);
  };
  P.stop = async () => {
    if (P.running) { P.running.stopping = true; P.renderLine(); }
    const j = await api.stopCompare();
    if (!j.ok) ctx.message(j.error, 'err');
  };
  /** Close the before/after: the view goes back to the scene, its messages go. */
  P.close = () => { leavePlace(); P.result = null; P.ended = null; confirming.clear(); ctx.message(''); render(); };
  P.update = async (r) => {
    const t = r.target;
    applying = true;
    render();
    const j = await api.updatePackage(t.package, t.from, t.to);
    applying = false;
    confirming.delete(t.package);
    if (!j.ok) { ctx.message(j.error, 'err'); render(); return; }
    // done with the before/after: the scene cooks again with the new version; the box says so
    leavePlace();
    P.result = null; P.ended = null;
    offers.delete(t.package);
    updated.set(t.package, { from: j.from, to: j.to, mustChange: j.mustChange });
    ctx.message('');
    await P.refresh();
  };
  P.addFile = async (file) => {
    adding = true;
    render();
    const j = await api.addFile(file);
    adding = false;
    if (!j.ok) { ctx.message(j.error, 'err'); render(); return; }
    choosing = false;
    ctx.message(j.text, 'ok');
    await P.refresh();
  };
  P.follow = async (pkg, on) => {
    offers.delete(pkg);
    const j = await api.followPackage(pkg, on);
    if (!j.ok) ctx.message(j.error, 'err');
    await P.refresh();
  };
  P.dismiss = async (pkg) => {
    const j = await api.dismissPackage(pkg);
    if (!j.ok) ctx.message(j.error, 'err');
    updated.delete(pkg);
    await P.refresh();
  };
  P.checkPublish = async () => {
    if (checking) return;
    checking = true; render();
    const j = await api.checkPublish();
    checking = false;
    if (!j.ok && j.error) ctx.message(j.error, 'err');
    else author = { ...author, check: j.check };
    render();
  };

  // ---------------------------------------------------------------- the server's news
  P.refresh = ctx.coalesce(async () => {
    const s = await api.packages();
    if (!s) return;
    P.loaded = true;
    P.package = s.package;
    P.problems = s.problems ?? [];
    P.rows = new Map((s.packages ?? []).map((p) => [p.package, p]));
    P.files = s.files ?? [];
    P.nearby = s.nearby ?? [];
    P.advanced = s.advanced === true;
    for (const p of P.rows.values()) if (p.followed) offers.delete(p.package);
    // a before/after another page started (or one running before a reload) shows its progress here too
    if (s.running && !P.running) P.running = { ...s.running, at: performance.now() };
    if (s.package?.package) {
      const a = await api.authorState();
      if (a.ok) author = { ...a, check: author?.check ?? null };
    } else author = null;
    render();
    ctx.emit('packages');
  });
  /** {packages: n, saved?}: what the tab shows changed; `saved`: a working folder the session does not follow was saved. */
  P.onEvent = async (ev) => {
    if (ev.saved) { const p = P.rows.get(ev.saved); if (p?.canFollow && !p.followed) offers.add(ev.saved); }
    await P.refresh();
  };
  /** {compare: progress}: a before/after moved on, or ended. */
  P.onCompare = async (pr) => {
    const start = !P.running || (P.running.id && P.running.id !== pr.id);
    if (pr.running) { P.running = { ...pr, at: performance.now() }; if (start) render(); else P.renderLine(); return; }
    // this page's own before/after ends with its answer (P.compare)
    if (comparing) return;
    if (P.running?.id === pr.id) P.running = null;
    // one another page started: its result is read here
    if (!pr.superseded && !pr.error && P.result?.id !== pr.id) {
      const j = await api.lastCompare();
      if (j.compare?.id === pr.id) P.result = j.compare;
    }
    render();
  };

  /** The Scene tree's mark of a node (/api/graphs names the packages each node names). */
  P.nodeMark = (n) => nodeMark(n.packages, P.rows);
  /** The Packages tab, at a package's box, highlighted (a click on a node's mark). */
  P.reveal = (pkg, flash = true) => {
    ctx.showTab?.('packages');
    const box = host.querySelector(`.pkg-card[data-package="${CSS.escape(pkg)}"]`);
    if (!box) return;
    box.scrollIntoView({ block: 'nearest' });
    if (flash) { box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); setTimeout(() => box.classList.remove('flash'), 1600); }
  };
  render();
  return P;
}
