// Project navigation, read-only scene statistics, and downloads for the local Studio shell.
const $ = id => document.getElementById(id);
const paths = {
  save: 'M5 3h12l4 4v14H3V3h2Zm2 0v7h9V3M7 21v-7h10v7',
  download: 'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5',
  folder: 'M2 5a1 1 0 0 1 1-1h6l2 3h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z',
  reset: 'M3 4v6h6M3 10a9 9 0 1 1 2 8',
};
function symbol(key) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="' + paths[key] + '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg;
}

export function previewStats(parts) {
  let triangles = 0;
  const colors = new Map();
  for (const { obj, type, orig } of parts) {
    if (type !== 'mesh' && type !== 'inst') continue;
    const geometry = obj.geometry;
    const count = geometry.index?.count ?? geometry.attributes.position?.count ?? 0;
    triangles += Math.floor(count / 3) * (obj.isInstancedMesh ? obj.count : 1);
    for (const mat of [orig].flat()) if (mat?.color) {
      const color = '#' + mat.color.getHexString();
      if (!colors.has(color)) colors.set(color, mat.name || color);
    }
  }
  return { triangles, colors };
}

export function outputLabel(ctx) {
  return ctx.graph.node || (ctx.graph.list.length === 1 && ctx.package?.package?.title) || ctx.graph.name || '(none)';
}

export function sceneInfo(ctx) {
  const el = document.createElement('div'), g = ctx.graph.current();
  el.className = 'scene-info';
  if (ctx.outputs?.active) return el;
  const row = (name, value) => {
    const item = document.createElement('div'), b = document.createElement('b');
    b.textContent = String(value); item.append(name, b); el.append(item);
  };
  if (!g) {
    const pkg = ctx.package?.package;
    if (pkg) { row('Project', pkg.title || pkg.id); row('Graphs', ctx.graph.list.length); }
    return el;
  }
  row(ctx.graph.node ? 'Node' : 'Output', outputLabel(ctx));
  // Match the separate Nodes and Materials groups in the scene tree.
  const materials = g.nodes.filter(n => n.type === 'material').length;
  row('Nodes', (g.nodes.length - materials).toLocaleString());
  if (materials) row('Materials', materials.toLocaleString());
  if (!ctx.output.mesh || ctx.output.loading || ctx.output.previewError) return el;
  const { triangles, colors } = previewStats(ctx.output.mesh.parts);
  if (triangles) row('Preview triangles', triangles.toLocaleString());
  if (colors.size) {
    const chips = document.createElement('div');
    chips.className = 'swatches';
    // Keep distinct hues visible even when the first meshes share many shades of grey.
    const chroma = ([hex]) => {
      const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      return Math.max(...rgb) - Math.min(...rgb);
    };
    const palette = [...colors];
    if (palette.length > 7 && palette.length < 512) palette.sort((a, b) => chroma(b) - chroma(a));
    const chipFor = ([color, label]) => {
      const chip = document.createElement('span');
      chip.title = label === color ? color : label + ' · ' + color;
      chip.setAttribute('aria-label', chip.title);
      chip.setAttribute('role', 'img');
      chip.style.backgroundColor = color;
      return chip;
    };
    chips.append(...palette.slice(0, 7).map(chipFor));
    if (colors.size > 7) {
      const more = document.createElement('button');
      more.type = 'button'; more.textContent = '+' + (colors.size - 7);
      more.title = 'More material colours';
      let shown = 7;
      more.onclick = () => {
        const next = palette.slice(shown, shown + 49);
        more.before(...next.map(chipFor)); shown += next.length;
        if (shown >= colors.size) more.remove();
        else more.textContent = '+' + (colors.size - shown);
      };
      chips.append(more);
    }
    el.append(chips);
  }
  return el;
}

export function initStudio(ctx, flushControls) {
  for (const [id, name] of [['save-portable', 'save'], ['export-current', 'download'], ['project-files', 'folder'], ['reset-controls', 'reset']]) {
    $(id).prepend(symbol(name));
  }
  const props = $('toggle-props');
  props.onclick = () => {
    $('props-scroll').hidden = !$('props-scroll').hidden;
    props.setAttribute('aria-expanded', String(!$('props-scroll').hidden));
  };
  const nav = $('project-info'), copy = $('save-copy'), save = $('save-portable'), home = $('project-home');
  const folder = $('project-path'), title = $('project').querySelector('span');
  const native = window.studioDocument;
  let doc = null, saving = false, revision = 0, refreshTimer;
  const camera = () => { $('perspective').disabled = !ctx.graph.current() || ctx.outputs?.active?.view === 'image'; };
  function project() {
    const info = ctx.package;
    const pkg = info?.package;
    const name = pkg?.title || pkg?.id || info?.file || info?.folder?.split(/[\\/]/).pop() || 'Project';
    title.textContent = doc ? doc.title + (doc.file ? '.topo' : ' · Unsaved')
      : pkg && !/\.topo$/i.test(name) ? name + '.topo' : name;
    if (doc) {
      $('project').toggleAttribute('data-changed', doc.dirty);
      document.title = (doc.dirty ? '● ' : '') + title.textContent + ' · TopoTopo';
    }
    $('project').title = doc?.file || title.textContent;
    $('project-name').textContent = title.textContent;
    folder.textContent = doc?.file || pkg?.dir || info?.folder || '';
    $('project-agent').hidden = !info?.connect;
    home.hidden = !info?.reopen;
    if (info?.reopen) home.href = new URL('/', info.reopen).href;
    $('home').title = home.hidden ? 'Project menu' : 'Back to projects';
    save.hidden = !pkg || !info?.connect || !ctx.graph.list.length;
    $('studio-file').hidden = !native || !pkg;
    $('graph-select').hidden = ctx.graph.list.length < 2;
    camera();
  }
  ctx.on('project', project);
  ctx.on('graphs', project);
  ctx.on('output', camera);
  project();

  function openProject() {
    $('copy-folder').textContent = 'Copy path';
    for (const button of nav.querySelectorAll('[data-panel]')) {
      button.hidden = $('tab-' + button.dataset.panel).hidden;
      button.onclick = () => { nav.close(); $('tab-' + button.dataset.panel).click(); };
    }
    nav.showModal();
  }
  $('home').onclick = () => home.hidden ? openProject() : home.click();
  $('project').onclick = $('project-files').onclick = openProject;
  $('project-agent').onclick = () => { nav.close(); ctx.openConnection(); };
  $('copy-folder').onclick = async () => {
    try {
      await navigator.clipboard.writeText(folder.textContent);
      $('copy-folder').textContent = 'Copied';
    } catch { $('copy-folder').textContent = 'Select the path above to copy'; }
  };
  const message = $('save-message'), submit = $('save-submit');
  const downloadCopy = () => {
    $('save-bakes').checked = false;
    message.textContent = '';
    copy.showModal();
  };
  save.onclick = downloadCopy;
  if (native) {
    save.removeAttribute('aria-haspopup');
    save.title = 'Save project (Ctrl+S)';
    const refresh = () => {
      clearTimeout(refreshTimer);
      const request = ++revision;
      refreshTimer = setTimeout(async () => {
        try {
          const next = await native.status();
          if (request === revision && next) { doc = next; project(); }
        } catch { /* a failed read is retried on the next change or focus */ }
      }, doc ? 180 : 0);
    };
    for (const event of ['graphs', 'guides', 'layers', 'package-edits']) ctx.on(event, refresh);
    window.addEventListener('focus', refresh);
    refresh();
    window.flushStudioEdits = async () => {
      if (document.activeElement?.matches('input,textarea,[contenteditable]')) document.activeElement.blur();
      await flushControls();
      const state = ctx.packageEdits;
      const started = performance.now();
      while (state?.varsPending || state?.guidesPending) {
        if (performance.now() - started > 30000) return 'Changes are still being applied. Wait a moment and try again.';
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      return state?.error || '';
    };
    const write = async as => {
      if (saving || !ctx.package?.package) return;
      saving = true;
      try {
        const error = await window.flushStudioEdits();
        if (error) throw new Error(error);
        const result = await native.save(as);
        if (!result) return;
        if (result.error) throw new Error(result.error);
        ++revision;
        doc = result;
        project();
        ctx.message('Saved ' + doc.title + '.topo', 'ok', 1400);
      } catch (e) { ctx.message(e.message, 'err', 5000); }
      finally { saving = false; }
    };
    save.onclick = () => write(false);
    const menu = $('file-actions');
    const choose = fn => () => { menu.hidePopover(); fn(); };
    $('file-save').onclick = choose(save.onclick);
    $('file-save-as').onclick = choose(() => write(true));
    $('file-copy').onclick = choose(downloadCopy);
    window.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      if (e.repeat || document.querySelector('dialog[open]')) return;
      if (menu.matches(':popover-open')) menu.hidePopover();
      void write(e.shiftKey);
    }, true);
  }
  submit.onclick = async () => {
    const state = ctx.packageEdits;
    if (state?.varsPending || state?.guidesPending || save.disabled) {
      message.textContent = 'The project is still saving. Try again in a moment.'; return;
    }
    if (state?.error) { message.textContent = state.error; return; }
    submit.disabled = true;
    message.textContent = 'Preparing copy…';
    try {
      const info = ctx.package;
      const response = await fetch('/api/portable?bakes=' + Number($('save-bakes').checked), {
        method: 'POST', headers: { 'x-topotopo-copy': info.connect.addKey },
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Could not create the file.');
      const link = document.createElement('a');
      link.download = (info.package.id || 'project').replace(/\.topo$/i, '') + '.topo';
      link.href = URL.createObjectURL(await response.blob());
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      copy.close();
    } catch (e) { message.textContent = e.message; }
    finally { submit.disabled = false; }
  };
}
