// What the viewer says about the package it shows (GET /api/package): the page's title, the graph shown first, and the
// welcome in the viewport while there is no graph. A folder that is no package also says how to make it one. The plain
// functions are tested in Node (test/viewer-logic.ts).

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const baseName = (p) => String(p ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(p ?? '');

/** The browser tab's title: "<package> · TopoTopo", the graph file's or the folder's name before it. */
export function pageTitle(info) {
  const name = info?.package ? info.package.title || info.package.id : info?.file ?? (info?.folder ? baseName(info.folder) : '');
  return name ? `${name} · TopoTopo` : 'TopoTopo';
}

/** The graph shown first: the package's default graph when it has it, else the first. */
export const defaultGraph = (info, names) => (info?.package && names.includes(info.package.graph) ? info.package.graph : names[0] ?? null);

/**
 * The message that stays in view while a graph file cannot be read. names: the graphs the editor shows; a file read
 * before stays as its last version, one that was never read shows once it is fixed.
 */
export function unreadMessage(unread = [], names = []) {
  if (!unread.length) return '';
  const [{ file, error, graph }] = unread;
  const shown = names.includes(graph ?? file.slice(file.lastIndexOf('/') + 1).replace(/\.json$/, ''));
  const then = shown ? 'Showing the last readable version.' : 'Fix the file to see it here.';
  return `Could not read ${file} (${error}). ${then}${unread.length > 1 ? ` · and ${unread.length - 1} more` : ''}`;
}

/**
 * The welcome while there is no graph: {kind, title, sub, lead, steps, builtin}. kind "package" (a package without graphs)
 * or "folder" (a folder that is no package), or "file" (a single graph file).
 */
export function welcomeOf(info) {
  const builtin = info?.builtin ?? [];
  const unread = info?.unread?.length ? {
    lead: info.file ? 'Could not read this graph file.' : `Could not read a graph file in this ${info.package ? 'package' : 'folder'}.`,
    steps: [...info.unread.map(({ file, error }) => `${file}: ${error}`), 'Fix the file or restore an earlier copy to see it here.'],
  } : null;
  if (info?.file) return { kind: 'file', title: info.file, sub: '', builtin, lead: 'Waiting for the graph file.', steps: [], ...unread };
  if (info?.package) {
    const p = info.package;
    return {
      kind: 'package', title: p.title || p.id, sub: `package ${p.id}${p.name ? ` · publishes as ${p.name}` : ''}`, builtin,
      lead: 'This package has no graphs yet.',
      steps: [],
      ...unread,
    };
  }
  const folder = info?.folder ?? '';
  return {
    kind: 'folder', title: baseName(folder) || 'This folder', sub: folder, builtin,
    lead: 'This folder is not a TopoTopo package.',
    steps: [
      'A package groups graphs, the packages they use and their exports. You can open it in the web app.',
      `To make this folder a package, run: topotopo init "${folder}"`,
      'An AI agent connected to TopoTopo, such as Claude Code, can build a graph in this folder too. It appears here when ready.',
    ],
    ...unread,
  };
}

/** The welcome panel in the viewport: shown while `show`, built from `info` (GET /api/package). */
export function renderWelcome(host, info, show, openConnection) {
  host.hidden = !show;
  if (!show) { host.replaceChildren(); return; }
  const w = welcomeOf(info), box = el('div', 'welcome-box');
  box.append(el('h1', '', w.title), el('div', 'welcome-sub', w.sub), el('p', 'welcome-lead', w.lead));
  for (const s of w.steps) {
    // show a command as code and give it a Copy button
    const p = el('p'), at = s.indexOf('run: ');
    if (at < 0) p.textContent = s;
    else {
      const command = s.slice(at + 5), code = el('code', '', command), copy = el('button', '', 'Copy');
      copy.type = 'button';
      let copied;
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(command); } catch {
          const selection = window.getSelection(), range = document.createRange();
          if (!selection) return;
          range.selectNodeContents(code);
          selection.removeAllRanges();
          selection.addRange(range);
          if (!document.execCommand('copy')) return;
          selection.removeAllRanges();
        }
        copy.textContent = 'Copied';
        clearTimeout(copied);
        copied = setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
      };
      p.append(s.slice(0, at + 5), code, ' ', copy);
    }
    box.append(p);
  }
  if (openConnection) {
    if (!info.unread?.length) {
      const mark = el('img');
      mark.src = '/app/mark.svg'; mark.alt = ''; mark.width = mark.height = 52;
      box.classList.add('studio-welcome');
      const prompt = el('p', 'first-prompt', 'Use TopoTopo to build a red and white lighthouse on a rocky island. Give me controls for the height, stripe count and lantern colour.');
      const copy = el('button', '', 'Copy prompt');
      copy.type = 'button';
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(prompt.textContent); copy.textContent = 'Copied'; }
        catch { copy.textContent = 'Select the prompt above to copy'; }
      };
      box.replaceChildren(mark, el('h1', '', w.title),
        el('p', '', 'Connect an agent and tell it what to build in this project. The model will appear here as it takes shape.'),
        el('h2', '', 'Try this prompt'), prompt, copy);
    }
    const setup = el('button', 'primary', 'Connect an agent');
    setup.type = 'button'; setup.setAttribute('aria-haspopup', 'dialog'); setup.onclick = openConnection;
    box.append(setup);
    if (info.reopen && w.builtin.length) {
      const link = el('a', '', 'Explore built-in examples');
      link.href = new URL('/#builtin-assets', info.reopen).href;
      link.target = '_blank'; link.rel = 'noopener';
      box.append(link);
    }
  } else if (w.builtin.length) {
    box.append(el('h2', '', 'TopoTopo’s built-in parts'));
    const list = el('ul', 'welcome-builtin');
    for (const k of w.builtin) {
      const li = el('li');
      li.append(el('strong', '', k.title), el('span', 'dim', ` · ${k.name}${k.version ? ` ${k.version}` : ''}`), el('div', 'dim', k.outputs));
      li.title = k.description;
      list.append(li);
    }
    box.append(list);
  }
  box.append(el('p', 'dim', 'Drop reference files such as meshes, curves or images anywhere on this page. Graphs read them from inputs/.'));
  host.replaceChildren(box);
}
