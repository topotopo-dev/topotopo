// The Outputs tab: each graph's published outputs as cards (click one to see it alone; its textures fold under it,
// closed until opened, and folded ones load no pictures). A card
// says what the output is (a mesh, a heightfield, packed instances … and its size: the server decides it from the
// cooked geometry) and has two buttons: Download gets the export as a browser download (the file itself, or a zip of
// its files) and Export writes it to its target in exports/, the files graph export targets and agents use. Both offer
// the formats that write the output (export-popover.js); a first Export stores its target in the graph, later clicks
// write it again. Export all writes every target. Files saved in exports/ are cards too, downloaded as they are.
import { createImageView } from './image-view.js';
import { fmtBytes } from './units.js';
import { exportPopover, defaultPath, downloadSpec, filenameOf, inFolder } from './export-popover.js';
import { exportNotice } from './status.js';
import { kindLine, detailLine, kindBadge, kindTagsLine, liveText, layerChoices, shownLayer, detailChoices, PREVIEW_RES } from './output-info.js';
import { inputImageURL } from './layers.js';
import { progressLine, waitLine } from './cooking.js';

const url = (route, item, more = {}) => `/api/output/${route}?` + new URLSearchParams({ id: item.id, rev: item.revision, ...more });
const text = (tag, value, cls) => { const e = document.createElement(tag); e.textContent = value; if (cls) e.className = cls; return e; };
const post = async (route, body) => {
  const r = await fetch('/api/output/' + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `${route} failed (${r.status})` }));
  if (!r.ok || !j.ok) throw Object.assign(new Error(j.error ?? `${route} failed (${r.status})`), { changed: r.status === 409 ? j.changed : undefined });
  return j;
};
/** The browser saves `href` (a route, or a blob's URL) as `name`. */
const save = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.append(a); a.click(); a.remove(); };
/** "just now", "5 min ago", "3 h ago", else the date */
export function ago(ms, now = Date.now()) {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${Math.round(s)} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}
/** A target as the graph stores it: the format alone when the path is the default, else {format, path}. */
export function targetSpec(item, choice, formats) {
  const stem = item.output ?? item.graph ?? 'output';
  const keep = item.target && item.target.format === choice.format ? item.target.options ?? {} : {};
  const custom = choice.path !== defaultPath(stem, choice.format, formats);
  return !custom && !Object.keys(keep).length ? choice.format : { format: choice.format, ...(custom ? { path: choice.path } : {}), ...keep };
}
/** What a card's picture loads: a result's or a texture's thumbnail, a saved image itself; '' for none. */
export const thumbURL = (item) => (!['model', 'image'].includes(item.view) ? '' : item.view === 'image' && !item.generated ? url('file', item) : url('thumb', item));
/** What a fold holds, on its line: "6 textures", "1 texture", "3 files". */
export function foldWords(children) {
  const n = children.length, images = children.every((c) => c.view === 'image');
  return `${n} ${images ? 'texture' : 'file'}${n === 1 ? '' : 's'}`;
}
/**
 * A group's cards in order: each result, then its children (its textures, a saved folder's files) while its fold is
 * open. Folded children get no card, so their pictures are not loaded. `folds`: per result with children, its line
 * and whether it is open.
 */
export function foldRows(entries, isOpen) {
  const ids = new Set(entries.map((v) => v.id)), children = new Map();
  for (const v of entries) if (ids.has(v.parent) && v.parent !== v.id) { if (!children.has(v.parent)) children.set(v.parent, []); children.get(v.parent).push(v); }
  const rows = [], folds = new Map(), seen = new Set();
  const visit = (item, shown) => {
    if (seen.has(item.id)) return; seen.add(item.id);
    if (shown) rows.push(item);
    const kids = children.get(item.id); if (!kids) return;
    const open = isOpen(item.id);
    folds.set(item.id, { words: foldWords(kids), open });
    for (const k of kids) visit(k, shown && open);
  };
  for (const v of entries) if (!ids.has(v.parent)) visit(v, true);
  for (const v of entries) visit(v, true);
  return { rows, folds };
}
/** The folds the person opened, by result id (stable across cooks), kept in `store`: every fold is closed until opened. */
export function createFolds(store, key = 'outputs.open') {
  const open = new Set(store.get(key, []));
  return {
    isOpen: (id) => open.has(id),
    set(id, on) { if (on === open.has(id)) return; if (on) open.add(id); else open.delete(id); store.set(key, [...open]); },
  };
}
export function createOutputPanel(ctx) {
  const host = document.getElementById('outputs'), details = document.getElementById('output-details');
  const image = createImageView(document.getElementById('viewport'), ctx.message);
  let list = [], formats = [], selected = null, directory = '', sequence = 0, lastSnapshot = '', initial = ctx.store.get('outliner.tab', 'scene') === 'outputs', refreshing = null, refreshAgain = false, busy = false;
  let progress = progressLine();
  // a result shown alone that is no card of this tab (a place of an update's before/after, packages.js)
  let other = null;
  const P = { active: null };
  const bar = document.createElement('div'), all = text('button', 'Export all'), barNote = text('span', '', 'dim');
  const progressRow = text('div', '', 'outputs-progress'), meter = document.createElement('progress'), progressNote = text('span', '');
  meter.setAttribute('aria-label', 'Output cook progress');
  progressRow.hidden = true; progressRow.append(meter, progressNote);
  bar.className = 'outputs-bar'; bar.append(all, barNote, ctx.thumbSizeButton(), progressRow);
  const live = document.createElement('div'), saved = document.createElement('details'), savedRows = document.createElement('div');
  saved.className = 'saved-outputs'; saved.open = ctx.store.get('outputs.savedOpen', false);
  saved.append(text('summary', 'Saved files'), savedRows); saved.ontoggle = () => ctx.store.set('outputs.savedOpen', saved.open);
  const empty = text('div', 'No outputs yet. Results from this package’s graphs appear here.', 'empty');
  const cards = new Map(), groups = new Map(); let input = null;
  // a result's textures fold under its card, closed until the person opens them; remembered for this viewer
  const folds = createFolds(ctx.store);
  host.append(bar, empty, live, saved);
  Object.defineProperty(P, 'count', { get: () => list.filter((v) => v.exportable).length });
  // the heightfield layer each output shows in red, remembered in this browser
  const chosenLayers = ctx.store.get('outputs.layers', {});
  P.layerOf = (item) => shownLayer(item.heightfield, chosenLayers[item.id]);

  /** Where an export target's files go, in full: the person finds them there. */
  // a target Export refuses (item.target.refused says why) is shown as the graph writes it
  const targetFile = (item) => (item.target.refused ? item.target.path : inFolder(directory, item.target.path));
  function showDetails(item) {
    details.replaceChildren(); details.hidden = !item;
    if (!item) return;
    details.append(text('strong', item.label));
    if (item.details) { item.details(details); return; }
    const what = kindLine(item);
    if (what) details.append(text('p', what, 'output-kind'));
    if (item.warning) details.append(text('p', item.warning, 'warn'));
    if (item.heightfield && item.view === 'model' && !item.inputPath) {
      // the terrain coloured by one of its layers, in red over the height ramp
      const choice = document.createElement('select'); choice.setAttribute('aria-label', 'Layer drawn in red');
      for (const o of layerChoices(item.heightfield)) choice.append(new Option(o.label, o.value));
      choice.value = P.layerOf(item);
      choice.onchange = () => { chosenLayers[item.id] = choice.value; ctx.store.set('outputs.layers', chosenLayers); choice.blur(); P.select(item.id, true); };
      const row = document.createElement('label'); row.className = 'layer-pick'; row.title = 'the heightfield layer drawn in red over the terrain: 0..1 layers as they are, others from their minimum to their maximum';
      row.append(text('span', 'Layer in red', 'dim'), choice);
      details.append(row);
      // how finely terrains are drawn (one setting for this browser, the same as in the scene's Properties)
      const detail = document.createElement('select'); detail.setAttribute('aria-label', 'Terrain detail');
      const choices = detailChoices(item.heightfield), cur = ctx.terrainDetail?.get() ?? 'preview';
      for (const c of choices) { const op = new Option(c.label, c.value); op.disabled = c.disabled; detail.append(op); }
      detail.value = choices.some((c) => c.value === cur && !c.disabled) ? cur : 'preview';
      detail.onchange = () => { detail.blur(); ctx.terrainDetail?.set(detail.value, false); P.select(item.id, true); };
      const drow = document.createElement('label'); drow.className = 'layer-pick';
      drow.title = `how finely terrains are drawn here (they cook at full resolution either way): the preview draws at most ${PREVIEW_RES} quads per side; instances placed on the surface sit exactly on it only with every sample. Finer draws take longer to load after each change. Remembered in this browser.`;
      drow.append(text('span', 'Terrain detail', 'dim'), detail);
      details.append(drow);
    }
    if (item.error) details.append(text('p', item.error, 'err'));
    else if (item.summary) { const f = document.createElement('details'); f.className = 'fold'; f.append(text('summary', 'Geometry details'), text('pre', item.summary, 'summary')); details.append(f); }
    if (item.exportable) details.append(text('p', item.target ? `Export writes ${targetFile(item)} (${item.target.format})` : 'On your first export, choose a format and a file in exports/. Download gives you a copy without setting an export file.', 'dim'));
    if (item.target?.refused) details.append(text('p', item.target.refused, 'warn'));
    if (item.live?.length) details.append(text('p', liveText(item), 'live'));
    if (item.files) {
      if (item.origin === 'saved' && !item.parent) details.append(text('p', `in ${directory}`, 'dim'));
      for (const f of item.files) {
        const a = text('a', `${f.name} · ${f.about ? f.about + ' · ' : ''}${fmtBytes(f.size)}`); a.href = url('file', item, { file: f.id, download: '1' }); a.download = f.name; details.append(a);
      }
    }
    if (item.files?.length > 1) { const a = text('a', `Download all as ${item.download?.zip ? item.download.name : item.label + '.zip'}`); a.href = url('zip', item); a.download = item.download?.name ?? item.label + '.zip'; details.append(a); }
  }
  const targetLine = (item) => !item.target ? 'No export file set'
    : `${item.target.path}${item.saved ? ` · saved ${ago(item.saved.at)} · ${fmtBytes(item.saved.size)}` : ' · not exported yet'}`;

  async function exportWithConfirmation(route, body) {
    try { return await post(route, body); }
    catch (e) {
      if (!e.changed?.length) throw e;
      const lines = e.changed.slice(0, 5).map((p) => {
        const why = e.message.includes(`${p} was not written by TopoTopo\n`) ? 'came from outside TopoTopo' : 'has changed since TopoTopo wrote it';
        return `${p} ${why}. Replace it with this export? This will overwrite the existing file.`;
      });
      if (e.changed.length > 5) lines.push(`and ${e.changed.length - 5} more`);
      document.getElementById('ask-text')?.style.setProperty('white-space', 'pre-line');
      if (await ctx.ask(lines.join('\n'), 'Replace', 'Keep')) return post(route, { ...body, overwrite: true });
      ctx.message(`Kept ${e.changed[0]}. Export canceled.`);
      return null;
    }
  }

  async function exportItem(item, button, change = false) {
    if (busy) return;
    let choice = null;
    if (change || !item.target) {
      choice = await exportPopover({ anchor: button, item, formats, directory });
      if (!choice) return;
      if (choice.download) return downloadItem(item, button, choice.format);
    }
    busy = true; render();
    ctx.message(`Exporting ${item.label}…`, 'busy');
    try {
      const j = await exportWithConfirmation('export', { id: item.id, ...(choice ? { export: targetSpec(item, choice, formats) } : {}) });
      if (!j) return;
      showExport(exportNotice(j));
    } catch (e) { ctx.message(e.message, 'err', 10000); }
    finally { busy = false; await P.refresh(); render(); }
  }
  /** A card's Download: a published output in a format of choice, a texture as a PNG, a saved file as it is. */
  async function downloadItem(item, button, format) {
    if (!item.exportable) {
      if (item.generated && item.view === 'image') save(url('image', item, { mode: 'RGBA', download: '1' }), item.label + '.png');
      else if (item.download) save(item.download.zip ? url('zip', item) : url('file', item, { download: '1' }), item.download.name);
      return;
    }
    const chosen = format ?? (await exportPopover({ anchor: button, item, formats, directory, mode: 'download' }))?.format;
    if (!chosen) return;
    ctx.message(`Preparing ${item.label} for download…`, 'busy');
    try {
      const r = await fetch('/api/output/download', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: item.id, export: downloadSpec(item, chosen) }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `download failed (${r.status})`);
      const blob = await r.blob(), name = filenameOf(r.headers.get('content-disposition')) ?? `${item.label}.zip`, n = Number(r.headers.get('x-file-count') ?? 1);
      const href = URL.createObjectURL(blob);
      save(href, name); setTimeout(() => URL.revokeObjectURL(href), 60000);
      ctx.message(`Downloaded ${name} · ${fmtBytes(blob.size)}${n > 1 ? ` · ${n} files` : ''}`, 'ok', 7000);
    } catch (e) { ctx.message(e.message, 'err', 10000); }
  }
  async function clearTarget(item) {
    try { await post('export', { id: item.id, export: null }); ctx.message(`Cleared the export file for ${item.label}.`); }
    catch (e) { ctx.message(e.message, 'err', 10000); }
    await P.refresh();
  }
  const showExport = ({ text, kind, warnings }) => ctx.message(text, kind, 7000, undefined, warnings);
  all.onclick = async () => {
    if (busy) return;
    busy = true; render(); ctx.message('Exporting all outputs with export files set…', 'busy');
    try {
      const j = await exportWithConfirmation('export-all', {});
      if (!j) return;
      const [first, ...rest] = j.written;
      const skipped = j.skipped.length ? ` · ${j.skipped.length} skipped. Use Export on each to set its file.` : '';
      if (first) showExport(exportNotice({
        file: inFolder(directory, first.path), warnings: j.written.flatMap((w) => w.warnings ?? []),
        extra: `${rest.length ? ` and ${rest.length} more output${rest.length === 1 ? '' : 's'}` : ''}${skipped}`,
      }));
      else ctx.message(`No outputs were exported${skipped}`);
    } catch (e) { ctx.message(e.message, 'err', 10000); }
    finally { busy = false; await P.refresh(); render(); }
  };

  function render() {
    const used = new Set(), usedGroups = new Set(), grouped = new Map();
    // the package's default graph first
    const first = ctx.package?.package?.graph;
    if (first && list.some((v) => v.origin === 'published' && v.graph === first)) grouped.set(first, []);
    for (const item of list) {
      const name = item.origin === 'published' ? item.graph ?? 'Outputs' : '__saved';
      if (!grouped.has(name)) grouped.set(name, []); grouped.get(name).push(item);
    }
    const published = list.filter((v) => v.exportable), withTarget = published.filter((v) => v.target);
    all.disabled = busy || !withTarget.length;
    all.textContent = busy ? 'Exporting…' : 'Export all';
    all.title = withTarget.length ? `Export ${withTarget.length} to their saved files in ${directory}` : 'Use an output’s Export button to set its file first.';
    barNote.textContent = published.length ? `Export files set for ${withTarget.length} of ${published.length}` : '';
    // the bar holds the thumbnail size while there are cards; Export all while some are published
    all.hidden = barNote.hidden = !published.length; bar.hidden = !list.length; empty.hidden = !!list.length;
    progressRow.hidden = progress.hidden;
    if (!progress.hidden) { meter.max = progress.total; meter.value = progress.done; progressNote.textContent = progress.text; }
    for (const [name, entries] of grouped) {
      let group = groups.get(name);
      if (!group) {
        const box = document.createElement('div'), rows = document.createElement('div'), head = text('div', name, 'output-group');
        if (name !== '__saved') box.append(head);
        box.append(rows); group = { box, rows, head }; groups.set(name, group);
      }
      // a graph whose one result is named after it needs no heading of its own
      group.head.hidden = entries.filter((v) => !v.parent).length === 1 && entries[0].label === name;
      usedGroups.add(name);
      const parent = name === '__saved' ? savedRows : live;
      if (group.box.parentElement !== parent) parent.append(group.box);
      const { rows: ordered, folds: foldOf } = foldRows(entries, folds.isOpen);
      let previous = null;
      for (const item of ordered) {
        used.add(item.id); let card = cards.get(item.id);
        if (!card) {
          const row = document.createElement('div'); row.className = 'output-card'; row.tabIndex = 0; row.setAttribute('role', 'button'); row.dataset.output = item.id;
          // the picture keeps what it showed while the result cooks again
          const pic = text('span', '', 'output-pic'), thumb = document.createElement('img'); thumb.loading = 'lazy'; thumb.alt = '';
          const icon = text('span', 'FILE', 'file-icon'), cooking = text('span', 'cooking…', 'output-cooking');
          pic.append(thumb, icon, cooking);
          const body = text('span', '', 'output-body'), head = text('span', '', 'output-head'), label = text('span', '', 'output-label');
          const badges = text('span', '', 'output-badges'), info = text('small', '', 'dim'), tags = text('span', '', 'output-tags');
          const target = text('button', '', 'output-target'), actions = text('span', '', 'output-actions');
          const down = text('button', 'Download', 'primary output-download'), go = text('button', 'Export', 'output-export');
          // "6 textures ▸": opens and closes the result's textures under its card
          const fold = text('button', '', 'output-fold');
          target.title = 'Change the export file'; go.type = target.type = down.type = fold.type = 'button';
          head.append(label, badges);
          actions.append(down, go); body.append(head, info, tags, target, actions, fold); row.append(pic, body);
          card = { row, thumb, icon, cooking, label, badges, info, tags, target, down, go, fold, item }; cards.set(item.id, card);
          fold.onclick = (e) => { if (e.detail) fold.blur(); folds.set(card.item.id, !folds.isOpen(card.item.id)); render(); };
          down.onclick = () => downloadItem(card.item, down);
          go.onclick = () => exportItem(card.item, go);
          target.onclick = () => exportItem(card.item, go, true);
          row.onclick = (e) => { if (!e.target.closest('input,button')) P.select(card.item.id); };
          row.onkeydown = (e) => { if (e.target === row && ['Enter', ' '].includes(e.key)) { e.preventDefault(); P.select(card.item.id); } if (e.key === 'ContextMenu' || e.shiftKey && e.key === 'F10') { e.preventDefault(); contextMenu(card.item, row.getBoundingClientRect().left, row.getBoundingClientRect().bottom); } };
          row.oncontextmenu = (e) => { e.preventDefault(); contextMenu(card.item, e.clientX, e.clientY); };
          thumb.onerror = () => { thumb.hidden = true; icon.hidden = false; };
        }
        card.item = item;
        const { row, thumb, icon, cooking, label, badges, info, tags, target, down, go, fold } = card;
        const what = kindLine(item), detail = detailLine(item), wait = item.status === 'loading' ? waitLine(item) : '';
        const waiting = !!wait && item.line > 0;
        row.classList.toggle('selected', item.id === selected); row.classList.toggle('child', !!item.parent);
        row.classList.toggle('cooking', !!wait); row.classList.toggle('waiting', waiting); row.classList.toggle('stale', !!item.stale && !wait);
        cooking.textContent = waiting ? 'Waiting' : 'Cooking…';
        row.setAttribute('aria-label', `${item.label} — ${what || item.view}`); row.setAttribute('aria-pressed', String(item.id === selected));
        go.hidden = target.hidden = !item.exportable; go.disabled = busy || !!wait;
        go.title = wait || (item.target ? `export to ${targetFile(item)}` : `Choose a format and file in ${directory || 'exports/'}`);
        go.setAttribute('aria-label', `Export ${item.label}`);
        // Download: every card that has something to give (a published output, a texture, saved files)
        down.hidden = !(item.exportable || (item.generated && item.view === 'image') || item.download);
        down.disabled = !!wait || item.exportable && (item.status !== 'ready' || !item.formats?.length);
        down.title = wait || (item.exportable ? (item.formats?.length ? 'Choose a download format. Multiple files come in a ZIP.' : item.status === 'ready' ? 'This output has no download format.' : 'cooking…')
          : item.download ? `download ${item.download.name}` : `download ${item.label}.png`);
        down.setAttribute('aria-label', `Download ${item.label}`);
        target.textContent = item.exportable ? targetLine(item) : ''; target.classList.toggle('unset', !item.target);
        const f = foldOf.get(item.id); fold.hidden = !f;
        if (f) { fold.textContent = `${f.words} ${f.open ? '▾' : '▸'}`; fold.setAttribute('aria-expanded', String(f.open)); fold.title = `${f.open ? 'hide' : 'show'} its ${f.words.replace(/^\d+ /, '')}`; }
        // while it cooks the card keeps its picture and details
        const src = thumbURL(item);
        if (item.status !== 'loading' && thumb.dataset.source !== src) { thumb.dataset.source = src; thumb.hidden = !src; icon.hidden = !!src; if (src) thumb.src = src; }
        if (item.status === 'loading' && !thumb.dataset.source) { thumb.hidden = true; icon.hidden = false; }
        icon.textContent = item.view === 'model' ? '3D' : item.view === 'image' ? 'IMG' : (item.kind === 'metadata' ? 'JSON' : (item.files?.[0]?.name.split('.').pop() ?? 'file').toUpperCase().slice(0, 5));
        label.textContent = item.label;
        // the default output, and the kind in the words everything uses
        const marks = [];
        // the default among a graph's several results
        if (item.default && entries.filter((v) => !v.parent && v.exportable).length > 1) { const b = text('span', 'default', 'badge default'); b.title = 'The graph shows and exports this output by default.'; marks.push(b); }
        const kind = kindBadge(item);
        if (kind) { const b = text('span', kind, 'badge kind'); b.title = 'what it is'; marks.push(b); }
        // it uses a package shown live: unpublished edits on show (its exports use the published version)
        if (item.live?.length) { const b = text('span', 'unpublished edits', 'badge live'); b.title = liveText(item); marks.push(b); }
        badges.replaceChildren(...marks);
        tags.replaceChildren(...(item.tags ?? []).map((t) => text('span', t, 'tag')));
        tags.title = item.tags?.length ? kindTagsLine(item) : '';
        tags.hidden = !item.tags?.length;
        // an output that is not the kind its graph pins says so (publishing the package would block on it); one
        // whose cook was stopped shows the last finished result
        const warned = !item.error && item.warning;
        const said = item.error ?? (item.stale ? `out of date: its cook was stopped · ${detail}` : warned ? `not a "${item.pinned}" · ${detail}` : detail);
        info.textContent = wait && said ? `${wait} · ${said}` : wait || said;
        info.className = item.error ? 'err' : warned || item.stale ? 'warn' : 'dim'; info.title = item.error ?? (warned ? `${what}\n${item.warning}` : item.stale ? 'Showing the last finished cook. Change a value to cook again.' : what);
        const next = previous ? previous.nextSibling : group.rows.firstChild; if (row !== next) group.rows.insertBefore(row, next); previous = row;
      }
    }
    for (const [id, card] of cards) if (!used.has(id)) { card.row.remove(); cards.delete(id); }
    for (const [name, group] of groups) if (!usedGroups.has(name)) { group.box.remove(); groups.delete(name); }
    const savedCount = list.filter((v) => v.origin === 'saved' && !v.parent).length;
    saved.hidden = !savedCount;
    saved.querySelector('summary').textContent = `Saved files (${savedCount})`;
  }
  // "saved 2 min ago" keeps up without a refresh
  setInterval(() => { for (const card of cards.values()) if (card.item.exportable) card.target.textContent = targetLine(card.item); }, 30000);

  let menu = null, dismissMenu = () => {};
  function contextMenu(item, x, y) {
    dismissMenu(); const previous = document.activeElement;
    menu = document.createElement('div'); menu.className = 'output-menu'; menu.setAttribute('role', 'menu');
    const close = () => { menu?.remove(); menu = null; removeEventListener('pointerdown', outside, true); removeEventListener('blur', close); previous?.focus(); };
    const outside = (e) => { if (!menu?.contains(e.target)) close(); }; dismissMenu = close;
    const add = (label, action) => { const button = text('button', label); button.setAttribute('role', 'menuitem'); button.onclick = () => { close(); action(); }; menu.append(button); };
    const card = cards.get(item.id);
    add(item.origin === 'saved' ? 'Open' : 'Preview', () => P.select(item.id));
    if (item.view === 'model') add('Frame', async () => { await P.select(item.id); ctx.frameOutput(); });
    if (item.exportable) {
      if (item.formats?.length) add('Download…', () => downloadItem(item, card?.down));
      add(item.target ? `Export to ${item.target.path}` : 'Export…', () => exportItem(item, card?.go));
      add('Change export target…', () => exportItem(item, card?.go, true));
      if (item.target) add('Clear export file', () => clearTarget(item));
    } else if (item.generated && item.view === 'image') add('Download PNG', () => downloadItem(item));
    else if (item.download) add(item.download.zip ? `Download ${item.download.name}` : 'Download', () => downloadItem(item));
    document.body.append(menu); menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + 'px'; menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + 'px';
    menu.onkeydown = (e) => { const buttons = [...menu.children], i = buttons.indexOf(document.activeElement); if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); } else if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); buttons[(i + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus(); } };
    menu.firstChild.focus(); addEventListener('pointerdown', outside, true); addEventListener('blur', close);
  }
  P.select = async (id, update = false) => {
    const item = input?.id === id ? input : other?.id === id ? other : list.find((v) => v.id === id); if (!item) return;
    const changedSelection = selected !== id;
    if (!update) ctx.rememberOutputView?.(selected);
    const seq = ++sequence;
    if (changedSelection) { image.hide(); ctx.hideModelPreview(); }
    selected = id; P.active = item; ctx.isolated = true; ctx.guides.setMode(null);
    render(); showDetails(item);
    if (item.status === 'loading') {
      const line = item.parent ? list.find((v) => v.id === item.parent)?.line : item.line;
      ctx.message(line > 0 ? `${item.label} is queued (${line} ahead). Selected outputs go next.` : `Cooking ${item.label}…`);
      if (!update) void post('first', { id }).then(({ moved }) => { if (moved) void P.refresh(); }).catch(() => {});
      ctx.emit('output'); return;
    }
    if (item.status === 'error') { ctx.message(item.error, 'err'); return; }
    await ctx.outputGraph?.(item);
    if (seq !== sequence) return;
    if (item.view === 'image') { ctx.hideModelPreview(); image.show(item); ctx.emit('output'); return; }
    image.hide();
    if (item.view !== 'model') { ctx.hideModelPreview(); ctx.message(`${item.label} (${kindLine(item) || 'file'}). Click Download for a copy.`); return; }
    try {
      let bytes;
      if (item.load) bytes = await item.load();
      else {
        const detail = ctx.terrainDetail?.get() ?? 'preview';
        const r = await fetch(url('geo', item, item.heightfield ? { heightfield_layer: P.layerOf(item), ...(detail !== 'preview' ? { heightfield_res: detail } : {}) } : {}));
        if (!r.ok) throw new Error((await r.json()).error);
        bytes = await r.arrayBuffer();
      }
      if (seq !== sequence) return;
      await ctx.previewOutput(item, bytes, update);
    } catch (e) { if (seq === sequence) ctx.message(e.message, 'err'); }
  };
  /**
   * Show a result that is no card here alone in the view, as a card is (packages.js: a place of a before/after):
   * {id, label, view: 'model', status, revision, load() → GLB bytes, details(el) → what the details say, message?}.
   * `update`: the same result again (another side of it), which keeps its camera.
   */
  P.isolate = (item, update = false) => { other = item; return P.select(item.id, update); };
  /** The outputs and saved files as last read (/api/outputs items). */
  P.list = () => list;
  // The header uses the same export picker, targets and overwrite safeguards as a result card.
  const exportButton = document.getElementById('export-current');
  const currentResult = () => P.active || list.find(v => v.exportable && v.graph === ctx.graph.name && v.node === ctx.graph.shownNode())
    || (!ctx.graph.node && list.find(v => v.exportable && v.graph === ctx.graph.name && v.output === null));
  const updateExport = () => {
    document.getElementById('scene-view').hidden = !P.active && !ctx.graph.node;
    const item = currentResult();
    exportButton.disabled = !item?.exportable;
    exportButton.title = item?.exportable ? 'Export ' + item.label : 'Select a published result to export';
  };
  exportButton.onclick = () => { const item = currentResult(); if (item?.exportable) void exportItem(item, exportButton, true); };
  for (const event of ['graphs', 'outputs', 'output']) ctx.on(event, updateExport);
  P.scene = () => {
    sequence++; initial = false; ctx.rememberOutputView?.(selected); selected = null; P.active = null;
    image.hide(); ctx.isolated = false; showDetails(null); render(); ctx.restoreScene(); ctx.emit('output');
  };
  P.refresh = async () => {
    if (refreshing) { refreshAgain = true; return refreshing; }
    refreshing = (async () => {
      try {
        const response = await fetch('/api/outputs'), j = await response.json(); if (!response.ok) throw new Error(j.error);
        directory = j.directory; formats = j.formats ?? [];
        const signature = JSON.stringify([j.items, j.progress]);
        if (signature === lastSnapshot) return;
        lastSnapshot = signature; const before = P.active; list = j.items; progress = progressLine(j.progress);
        const after = input?.id === selected ? input : other?.id === selected ? other : list.find((v) => v.id === selected); render(); ctx.emit('outputs');
        if (after && (after.revision !== before?.revision || after.status !== before?.status)) await P.select(after.id, true);
        else if (after) { P.active = after; showDetails(after); }
        else if (selected && !after) P.scene();
        else if (initial && list.length) {
          // first the graph the page shows (the package's default graph), its default output
          initial = false;
          const top = list.filter((v) => v.generated && !v.parent), main = top.find((v) => v.graph === ctx.graph.name && v.output === null) ?? top.find((v) => v.graph === ctx.graph.name) ?? top[0];
          if (main) { ctx.rememberOutputView?.(selected); await P.select(main.id, true); }
        }
      } catch (e) { ctx.message(e.message, 'err'); }
      finally { refreshing = null; if (refreshAgain) { refreshAgain = false; void P.refresh(); } }
    })();
    return refreshing;
  };
  // Scene: back to the whole scene, the graph's output (not a node shown on its own) with the layers and guides
  document.getElementById('scene-view').onclick = (e) => {
    e.currentTarget.blur();
    if (P.active) P.scene();
    if (ctx.graph.node) ctx.graph.show(ctx.graph.current()?.output ?? null);
  };
  P.openInput = async (path, update = false) => {
    const f = ctx.layers.list.find((v) => v.path === path); if (!f) return;
    input = { id: 'input:' + path, inputPath: path, label: path, view: 'image', kind: 'image', status: 'ready', revision: `${f.mtime}:${f.size}`, sourceURL: inputImageURL(f), summary: ctx.layers.info.get(path)?.summary ?? ctx.layers.fileText(f) };
    await P.select(input.id, update);
  };
  ctx.on('layers', () => {
    if (!P.active?.inputPath) return;
    const f = ctx.layers.list.find((v) => v.path === P.active.inputPath);
    if (!f) P.scene(); else if (`${f.mtime}:${f.size}` !== P.active.revision) P.openInput(f.path, true);
  });
  return P;
}
