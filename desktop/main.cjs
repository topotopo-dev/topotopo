'use strict';

const launchTime = Date.now();
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const {
  Engine, EngineLog, EngineResponseError, editRoute, fileArgument, droppedFile,
  localUrl, folderKey, workspaceKey, canonicalDir,
} = require('./engine.cjs');
const { Drafts } = require('./drafts.cjs');
const { benchArgument, importBench } = require('./bench.cjs');

function launchTarget(argv, cwd) {
  const bench = benchArgument(argv);
  return bench === undefined ? fileArgument(argv, cwd) : bench;
}

// drain() keeps the active request at the head until its editor has loaded.
// The next deliberate click after that still opens an independent draft.
function enqueueOpen(queue, target) {
  if (target?.kind === 'bench' && queue.some(item => item?.kind === 'bench' && item.key === target.key)) return false;
  queue.push(target);
  return true;
}

const BACKGROUND = '#fff6e9';
const WINDOW_KINDS = ['home', 'workspace', 'package'];

function readWindowState(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const state = {};
    for (const kind of WINDOW_KINDS) {
      const entry = data?.[kind];
      if (entry && [entry.x, entry.y, entry.width, entry.height].every(value => Number.isInteger(value) && Math.abs(value) <= 0x7fffffff) &&
          entry.width > 0 && entry.height > 0 && typeof entry.maximized === 'boolean') {
        const { x, y, width, height, maximized } = entry;
        state[kind] = { x, y, width, height, maximized };
      }
    }
    return state;
  } catch { return {}; }
}

function writeWindowState(file, state) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}

function restoreBounds(saved, areas, primary) {
  // A usable part of the title bar must still be on a display.
  const area = saved && areas.find(({ x, y, width, height }) =>
    Math.min(saved.x + saved.width, x + width) - Math.max(saved.x, x) >= Math.min(64, saved.width) &&
    saved.y >= y && saved.y + Math.min(32, saved.height) <= y + height);
  if (area) return { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
  const width = Math.min(saved?.width ?? 1280, primary.width);
  const height = Math.min(saved?.height ?? 850, primary.height);
  return {
    x: primary.x + Math.round((primary.width - width) / 2),
    y: primary.y + Math.round((primary.height - height) / 2),
    width, height,
  };
}

function installShortcuts(win) {
  const contents = win.webContents;
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.alt || input.meta) return;
    if (input.code === 'F11' && !input.control && !input.shift) {
      event.preventDefault();
      if (!input.isAutoRepeat) win.setFullScreen(!win.isFullScreen());
      return;
    }
    if (!input.control) return;
    const zoom = contents.getZoomFactor();
    switch (input.code) {
      case 'KeyW': win.close(); break;
      case 'KeyR': contents.reload(); break;
      case 'Equal':
      case 'NumpadAdd': contents.setZoomFactor(Math.min(3, zoom * 1.2)); break;
      case 'Minus':
      case 'NumpadSubtract': contents.setZoomFactor(Math.max(0.5, zoom / 1.2)); break;
      case 'Digit0':
      case 'Numpad0': contents.setZoomFactor(1); break;
      default: return;
    }
    event.preventDefault();
  });
}

function splashPage(mark, message) {
  const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const content = message
    ? '<h1>TopoTopo could not start</h1><p>' + escape(message) + '</p><button onclick="window.close()">Close</button>'
    : '<h1 class="brand">TopoTopo</h1><div class="track" role="progressbar" aria-labelledby="stage" aria-valuenow="5">' +
      '<div id="fill"></div></div><div id="stage" role="status">Starting Studio…</div>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>TopoTopo</title>' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">' +
    '<style>html{color-scheme:light;background:' + BACKGROUND + ';color:#191711;font:14px "Segoe UI",sans-serif}' +
    'body{min-height:100vh;margin:0;display:grid;place-items:center;text-align:center}' +
    'main{padding:16px;max-width:360px}h1{font-size:20px;margin:0}p{line-height:1.45;overflow-wrap:anywhere;white-space:pre-line}' +
    '.brand{font:900 34px/1 "Segoe UI",sans-serif;letter-spacing:-1.6px}.track{width:218px;height:7px;margin:28px auto 12px;background:#eaded0;border-radius:4px;overflow:hidden}' +
    '#fill{height:100%;width:5%;background:#f65b1b;border-radius:inherit;transition:width .23s ease-out;animation:breathe 1.4s ease-in-out infinite alternate}#stage{font-size:14px;color:#625c53}' +
    '@keyframes breathe{to{background:#ff9850}}@media(prefers-reduced-motion:reduce){#fill{transition:none;animation:none}}' +
    'button{font:inherit;padding:6px 20px;cursor:pointer;border:none;background:#191711;color:white;box-shadow:2px 2px #f65b1b}</style>' +
    '<main><img alt="" width="76" height="76" src="data:image/svg+xml;base64,' + mark + '">' + content + '</main>');
}

function runDesktop() {
  const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, screen, shell } = require('electron');
  const initial = launchTarget(process.argv.slice(1), process.cwd());
  // Resolve paths in the launching process, before Electron or Windows can change argv.
  if (!app.requestSingleInstanceLock({ target: initial })) {
    app.quit();
    return;
  }
  app.setAppUserModelId('dev.topotopo.desktop');
  nativeTheme.themeSource = 'light';
  Menu.setApplicationMenu(null);

  const queue = [initial];
  const userData = app.getPath('userData');
  const stateFile = path.join(userData, 'window-state.json');
  const state = readWindowState(stateFile);
  const markFile = app.isPackaged
    ? path.join(process.resourcesPath, 'mark.svg')
    : path.join(__dirname, '../docs/brand/mark.svg');
  let session;
  let sessionStarted = false;
  let updates;
  let restartForUpdate = false;
  ipcMain.handle('topotopo:pick-folder', (event, title) => session?.pickFolder(event, title) ?? null);
  ipcMain.handle('topotopo:open-file', event => session?.openFile(event) ?? false);
  ipcMain.handle('topotopo:document', (event, action) => session?.documentAction(event, action) ?? null);
  ipcMain.handle('topotopo:update-status', event => session?.isHome(event) ? updates?.status() ?? null : null);
  ipcMain.handle('topotopo:update-restart', event => {
    // A cached installer can disappear between the home window's click and this request.
    if (!session?.isHome(event) || !updates) return;
    restartForUpdate = true;
    app.quit();
  });

  function enqueue(target) {
    if (!enqueueOpen(queue, target)) return;
    session?.drain();
  }

  function startSession() {
    const since = sessionStarted ? Date.now() : launchTime;
    sessionStarted = true;
    const log = new EngineLog(userData);
    const engine = new Engine(process.resourcesPath, log);
    const drafts = new Drafts(path.resolve(process.env.TOPOTOPO_HOME ?? path.join(os.homedir(), '.topotopo')), engine);
    const windows = new Map();
    const editors = new Map(); // editor origin -> window, folder and current route
    const pending = new Map();
    const loads = new Map();
    const shown = new WeakSet();
    const pickerWindows = new WeakSet();
    const shutdownSignal = new AbortController();
    let phase = 'starting';
    let draining = false;

    const withLog = message => message + '\n\nFor details, see the engine log at "' + log.file + '".';
    function report(err, message) {
      if (phase !== 'running') return;
      log.error(err);
      dialog.showErrorBox('TopoTopo', withLog(message));
    }
    function active() {
      if (phase !== 'running' || engine.child.exitCode !== null || engine.child.signalCode !== null) {
        throw new Error('The engine is closing');
      }
    }
    function createWindow(options, engineOrigin, editorOrigin) {
      const win = new BrowserWindow({
        ...options, show: false, backgroundColor: BACKGROUND,
        webPreferences: {
          sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: !app.isPackaged,
          // A file dropped where a page does not take it reaches the app as a file: URL, which it opens or ignores.
          navigateOnDragDrop: true,
          preload: path.join(__dirname, 'preload.cjs'),
          additionalArguments: [engineOrigin ? '--topotopo-origin=' + engineOrigin :
            editorOrigin ? '--topotopo-editor=' + editorOrigin : '--topotopo-startup'],
        },
      });
      installShortcuts(win);
      if (engineOrigin) pickerWindows.add(win);
      return win;
    }
    async function pickFolder(event, title) {
      const win = BrowserWindow.fromWebContents(event.sender);
      const frame = event.senderFrame;
      if (phase !== 'running' || !win || !pickerWindows.has(win) || !frame ||
          frame !== event.sender.mainFrame || localUrl(frame.url)?.origin !== engine.base.origin) return null;
      const result = await dialog.showOpenDialog(win, {
        title: typeof title === 'string' ? title.slice(0, 120) : undefined,
        defaultPath: os.homedir(),
        properties: ['openDirectory', 'createDirectory'],
      });
      return result.canceled ? null : result.filePaths[0] ?? null;
    }
    // Open… on the start screen: a .topo file picked opens the way a double-click opens it
    async function openFile(event) {
      const win = BrowserWindow.fromWebContents(event.sender);
      const frame = event.senderFrame;
      if (phase !== 'running' || !win || !pickerWindows.has(win) || !frame ||
          frame !== event.sender.mainFrame || localUrl(frame.url)?.origin !== engine.base.origin) return false;
      const result = await dialog.showOpenDialog(win, {
        title: 'Open a TopoTopo file',
        defaultPath: os.homedir(),
        properties: ['openFile'],
        filters: [{ name: 'TopoTopo file', extensions: ['topo'] }],
      });
      const file = result.canceled ? null : result.filePaths[0] ?? null;
      const target = file && await droppedFile(file);
      if (!target || target.kind !== 'package') return false;
      enqueue(target);
      return true;
    }
    function homeContents() {
      const win = windows.get('home')?.win;
      if (!win || win.isDestroyed()) return null;
      const url = localUrl(win.webContents.getURL());
      return url?.origin === engine.base.origin && url.pathname === '/' ? win.webContents : null;
    }

    // Chromium turns a file dropped where a page does not take it into a new-tab request for its file: URL. Open
    // package and workspace files from it as a double-click does and ignore every other file. A file: navigation is
    // never a drop: it is refused, and opened only when no page started it.
    const isFileUrl = value => /^file:/i.test(value);
    function openDropped(value) {
      let file;
      try { file = fileURLToPath(value); } catch { return; }
      void droppedFile(file).then(target => { if (target) enqueue(target); }, err => log.error(err));
    }

    const splash = createWindow({ width: 420, height: 320, resizable: false, maximizable: false, center: true, title: 'Starting TopoTopo…' });
    splash.webContents.setWindowOpenHandler(({ url }) => {
      if (isFileUrl(url)) openDropped(url);
      return { action: 'deny' };
    });
    splash.webContents.on('will-frame-navigate', event => {
      event.preventDefault();
      if (event.isMainFrame && !event.initiator && isFileUrl(event.url)) openDropped(event.url);
    });
    splash.webContents.on('will-redirect', event => event.preventDefault());
    let mark = '';
    let lastStep = '', lastValue = -1;
    function progress(step, value) {
      if (phase === 'stopping' || (step === lastStep && value === lastValue)) return;
      if (step !== lastStep) log.write('Launch +' + (Date.now() - since) + ' ms · ' + step + '\n');
      lastStep = step;
      lastValue = value;
      if (!splash.isDestroyed()) {
        splash.webContents.send('topotopo:startup', step, value);
        splash.setProgressBar(value / 100);
      } else if (draining) {
        for (const { win } of windows.values()) if (!win.isDestroyed()) win.setProgressBar(value / 100);
      }
    }

    function focus(win) {
      if (!shown.has(win)) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }

    function windowFor(key, kind, editorOrigin) {
      active();
      const existing = windows.get(key);
      if (existing && !existing.win.isDestroyed()) { focus(existing.win); return existing; }
      const saved = state[kind];
      const bounds = restoreBounds(saved, screen.getAllDisplays().map(display => display.workArea), screen.getPrimaryDisplay().workArea);
      const win = createWindow(bounds, kind === 'package' ? undefined : engine.base.origin, editorOrigin);
      const entry = { win };
      windows.set(key, entry);
      let timer;
      function save() {
        clearTimeout(timer);
        if (!shown.has(win) || win.isMinimized() || win.isFullScreen()) return;
        const next = { ...win.getNormalBounds(), maximized: win.isMaximized() };
        const before = state[kind];
        if (before && Object.keys(next).every(name => next[name] === before[name])) return;
        state[kind] = next;
        try { writeWindowState(stateFile, state); } catch (err) { log.error(err); }
      }
      for (const event of ['move', 'resize', 'maximize', 'unmaximize', 'leave-full-screen']) {
        win.on(event, () => { clearTimeout(timer); timer = setTimeout(save, 150); });
      }
      win.on('close', save);
      win.once('ready-to-show', async () => {
        try { await loads.get(win)?.task; } catch { return; }
        if (phase !== 'running' || win.isDestroyed()) return;
        shown.add(win);
        if (saved?.maximized) win.maximize();
        win.show();
        if (!splash.isDestroyed()) {
          splash.destroy();
          log.write('First window shown +' + (Date.now() - since) + ' ms\n');
          // Don't load the updater and its dependency tree on the splash's critical path.
          if (updates === undefined) setImmediate(() => {
            if (phase !== 'running' || updates !== undefined) return;
            try { updates = require('./updates.cjs').startUpdates({ app, notify: status => session?.updateStatus(status) }); }
            catch (err) { log.error(err); }
          });
        }
      });
      win.on('closed', () => {
        clearTimeout(timer);
        if (windows.get(key) === entry) windows.delete(key);
        for (const [origin, editor] of editors) {
          if (editor.win === win) editors.delete(origin);
        }
      });
      const follow = url => void routeLink(url).catch(err =>
        report(err, 'TopoTopo could not open this page. Try opening it again.'));
      win.webContents.setWindowOpenHandler(({ url }) => {
        if (isFileUrl(url)) openDropped(url);
        else follow(url);
        return { action: 'deny' };
      });
      const navigation = event => {
        let url;
        try { url = new URL(event.url); } catch { event.preventDefault(); return; }
        if (url.protocol === 'file:') {
          event.preventDefault();
          if (event.isMainFrame && !event.initiator) openDropped(url.href);
          return;
        }
        if (url.protocol === 'http:' && url.origin === engine.base.origin && !editRoute(url, engine.base)) {
          const workspace = workspaceKey(url);
          if (!event.isMainFrame || !workspace || workspace === key) return;
        }
        event.preventDefault();
        if (event.isMainFrame) follow(url.href);
      };
      win.webContents.on('will-frame-navigate', navigation);
      win.webContents.on('will-redirect', navigation);
      return entry;
    }
    function load(entry, url) {
      const { win } = entry;
      const previous = loads.get(win);
      if (previous?.url === url) return previous.task;
      if (!previous && win.webContents.getURL() === url) return;
      const task = Promise.resolve().then(() => {
        active();
        return win.loadURL(url);
      }).catch(err => {
        if (!win.isDestroyed() && !shown.has(win) && loads.get(win)?.task === task) win.destroy();
        throw err;
      }).finally(() => {
        if (loads.get(win)?.task === task) loads.delete(win);
      });
      loads.set(win, { url, task });
      return task;
    }
    function findDocument(file) {
      return [...editors.values()].find(record => record.draft.file && folderKey(record.draft.file) === folderKey(file));
    }
    async function saveDocument(record, saveAs) {
      const { draft, win } = record;
      let destination;
      if (saveAs || !draft.file) {
        const name = draft.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\.topo$/i, '').trim() || 'Project';
        const picked = await dialog.showSaveDialog(win, {
          title: 'Save project as', defaultPath: path.join(app.getPath('documents'), name + '.topo'),
          filters: [{ name: 'TopoTopo project', extensions: ['topo'] }],
          properties: ['showOverwriteConfirmation'],
        });
        if (picked.canceled || !picked.filePath) return false;
        destination = picked.filePath;
        if (findDocument(destination)) throw new Error('That project is already open. Choose a different name.');
      }
      await drafts.save(draft, destination);
      app.addRecentDocument(draft.file);
      return true;
    }
    const describe = async draft => ({
      file: draft.file, title: draft.file ? path.parse(draft.file).name : draft.title, dirty: await drafts.dirty(draft),
    });
    async function documentAction(event, action) {
      const frame = event.senderFrame;
      const record = frame && editors.get(localUrl(frame.url)?.origin);
      if (phase !== 'running' || !record || event.sender !== record.win.webContents ||
          frame !== event.sender.mainFrame || new URL(frame.url).pathname !== '/') return null;
      if (action === 'status') return describe(record.draft);
      if (!['save', 'saveAs'].includes(action) || record.saving || record.closing) return null;
      try {
        record.saving = saveDocument(record, action === 'saveAs');
        return await record.saving ? await describe(record.draft) : null;
      } catch (err) {
        log.error(err);
        return { error: err.message };
      } finally { record.saving = null; }
    }
    async function closeDocument(record) {
      const { draft, win } = record;
      if (record.saving && !await record.saving) return false;
      if (win.isDestroyed()) return true;
      // Flush the last slider drag, even if the user closed before its debounce expired.
      const loaded = localUrl(win.webContents.getURL());
      const error = loaded && editors.get(loaded.origin) === record && !win.webContents.isCrashed()
        ? await win.webContents.executeJavaScript('window.flushStudioEdits?.()') : null;
      if (error || await drafts.dirty(draft)) {
        const choice = await dialog.showMessageBox(win, {
          type: 'question', message: 'Save changes to ' + (draft.file ? path.basename(draft.file) : draft.title) + '?',
          detail: error || '', buttons: ['Save', 'Discard', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
        });
        if (choice.response === 2) return false;
        if (choice.response === 0) {
          if (error) throw new Error(error);
          if (!await saveDocument(record, false)) return false;
          if (await drafts.dirty(draft)) throw new Error('The project changed again. Save before closing.');
        }
      }
      if (!win.isDestroyed()) win.destroy();
      await drafts.finish(draft).catch(err => log.error(err));
      return true;
    }
    function requestClose(record) {
      return record.closing ??= closeDocument(record).catch(err => {
        log.error(err);
        dialog.showErrorBox('TopoTopo', err.message);
        return false;
      }).finally(() => { record.closing = null; });
    }
    let quitting = false;
    async function quit() {
      if (quitting || phase === 'stopping') return;
      quitting = true;
      try {
        for (const record of [...editors.values()]) {
          if (!await requestClose(record)) { restartForUpdate = false; return; }
        }
        await shutdown();
      } finally { quitting = false; }
    }
    async function openFolder(route, graph) {
      const { dir, example } = await engine.source(route);
      active();
      const existing = [...editors.values()].find(({ draft }) =>
        folderKey(draft.dir) === folderKey(dir) || (draft.folder && folderKey(path.dirname(draft.file)) === folderKey(dir)));
      if (existing) {
        focus(existing.win);
        if (graph && !existing.closing) {
          const target = new URL(existing.win.webContents.getURL());
          target.searchParams.set('graph', graph);
          await load(existing.entry, target.href);
        }
        return;
      }
      await showEditor(await drafts.create(dir, true, example), graph);
    }
    async function showEditor(draft, graph = null) {
      active();
      progress('Opening the project…', 72);
      const opened = await engine.open({ kind: 'package', dir: draft.dir });
      const route = editRoute(opened.url, engine.base);
      if (!route) throw new Error('The engine did not return an editor route');
      progress('Starting the editor…', 82);
      const editor = await engine.editor(route);
      active();
      const dir = folderKey(editor.dir);
      if (dir !== folderKey(await fs.promises.realpath(draft.dir))) throw new Error('The editor opened a different package');
      const entry = windowFor('package:' + dir, 'package', editor.url.origin);
      const { win } = entry;
      for (const [origin, record] of editors) {
        if (record.win === win && origin !== editor.url.origin) editors.delete(origin);
      }
      const record = { entry, win, dir, route, draft };
      editors.set(editor.url.origin, record);
      win.on('close', event => {
        event.preventDefault();
        void requestClose(record);
      });
      const current = localUrl(win.webContents.getURL());
      const target = new URL(editor.url.href);
      if (graph) target.searchParams.set('graph', graph);
      progress('Preparing the viewport…', 94);
      if (current?.origin !== editor.url.origin || graph) await load(entry, target.href);
    }
    async function routeLink(value) {
      active();
      const url = new URL(value, engine.base);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      const route = editRoute(url, engine.base);
      if (route) {
        try {
          if (!pending.has(route)) pending.set(route, openFolder(route, url.searchParams.get('graph')).finally(() => pending.delete(route)));
          await pending.get(route);
        } catch (err) {
          report(err, 'TopoTopo could not open the package editor. Try opening the package again.');
        }
        return;
      }
      if (url.origin === engine.base.origin) {
        const workspace = workspaceKey(url);
        const key = workspace || (url.pathname === '/' ? 'home' : 'page:' + url.pathname);
        return load(windowFor(key, workspace ? 'workspace' : 'home'), url.href);
      }
      const record = editors.get(url.origin);
      if (record) {
        const owned = await engine.currentEditor(record.route);
        active();
        if (owned?.url?.origin === url.origin && typeof owned.dir === 'string' &&
            folderKey(owned.dir) === record.dir &&
            localUrl(url.href) && !record.win.isDestroyed()) {
          focus(record.win);
          return load(record.entry, url.href);
        }
        // A claimed editor port may have been reused; never hand it to the browser.
        return;
      }
      await shell.openExternal(url.href);
    }
    async function openTarget(target) {
      if (!target) {
        progress('Opening your projects…', 80);
        return load(windowFor('home', 'home'), engine.base.href);
      }
      if (target.kind === 'recovery') return showEditor(target.draft);
      if (target.kind === 'bench') {
        try {
          const downloading = fraction => progress('Downloading from Bench…', 30 + Math.round(24 * fraction));
          downloading(0);
          const draft = await importBench(target.key, archive => {
            progress('Preparing a fresh draft…', 56);
            return drafts.create(archive, false, true);
          }, shutdownSignal.signal, fetch, downloading);
          await showEditor(draft);
        } catch (err) {
          if (err.status === 404 || err.status === 410) {
            log.error(err);
            if (phase === 'running') dialog.showErrorBox('TopoTopo', 'This version is unavailable on the public Bench. Download the .topo file from the page and open it directly.');
          } else report(err, 'Could not open this Bench project. Try downloading it from the Bench instead.');
        }
        return;
      }
      let dir, draft;
      try {
        progress('Reading your file…', 40);
        const file = await fs.promises.realpath(target.file);
        const existing = findDocument(file);
        if (existing) { focus(existing.win); return; }
        dir = await canonicalDir(file, async archive => {
          progress('Preparing a draft…', 56);
          draft = await drafts.create(archive);
          return path.join(draft.dir, draft.manifest);
        });
      } catch (err) {
        report(err, 'TopoTopo could not read this file. Check that the file exists and you have permission to open it.');
        return;
      }
      active();
      if (draft) {
        await showEditor(draft);
        if (draft.file) app.addRecentDocument(draft.file);
        return;
      }
      let result;
      try { result = await engine.open({ kind: target.kind, dir }); } catch (err) {
        if (!(err instanceof EngineResponseError) || err.status >= 500) throw err;
        report(err, target.kind === 'package'
          ? 'TopoTopo could not open this package. Open the .topo file from the working package folder and try again.'
          : 'TopoTopo could not open this workspace. Check the .topows file in the workspace folder and try again.');
        return;
      }
      active();
      if (typeof result.dir !== 'string' || !path.isAbsolute(result.dir) || folderKey(result.dir) !== folderKey(dir)) {
        throw new Error('The engine opened a different folder');
      }
      if (target.kind === 'package') {
        const route = editRoute(result.url, engine.base);
        if (!route) throw new Error('The engine did not return an editor route');
        await openFolder(route);
      } else {
        const key = workspaceKey(result.url);
        if (!key) throw new Error('The engine did not return a workspace route');
        await load(windowFor(key, 'workspace'), result.url.href);
      }
      active();
      app.addRecentDocument(target.file);
    }
    async function drain() {
      if (draining || phase !== 'running') return;
      draining = true;
      try {
        while (queue.length && phase === 'running') {
          const target = queue[0];
          try { await openTarget(target); } catch (err) {
            report(err, target
              ? 'TopoTopo could not open this file. Try opening it again.'
              : 'TopoTopo could not open the home page. Close TopoTopo and start it again.');
          }
          // Keep the active file in the queue if shutdown interrupted its open.
          if (phase !== 'running') break;
          queue.shift();
        }
        if (phase === 'running' && !windows.size) {
          try { await openTarget(null); } catch (err) {
            report(err, 'TopoTopo could not open the home page. Close TopoTopo and start it again.');
            if (phase === 'running') void shutdown();
          }
        }
      } finally {
        draining = false;
        if (phase === 'running') {
          for (const { win } of windows.values()) if (!win.isDestroyed()) win.setProgressBar(-1);
        }
        if (queue.length && phase === 'running') void drain();
      }
    }
    async function shutdown() {
      if (phase === 'stopping') return;
      // Closing the startup or failure window cancels that launch.
      if (phase === 'starting') queue.shift();
      else if (draining && queue[0] === null) queue.shift();
      phase = 'stopping';
      shutdownSignal.abort();
      if (!splash.isDestroyed()) splash.destroy();
      for (const { win } of windows.values()) if (!win.isDestroyed()) win.destroy();
      await engine.stop();
      if (!queue.length) await updates?.installOnQuit(restartForUpdate, () => !queue.length);
      session = null;
      if (queue.length) {
        restartForUpdate = false;
        startSession();
      }
      else app.quit();
    }

    engine.onExit = code => {
      if (phase !== 'running') return;
      if (code !== 0) {
        // Begin shutdown before the native dialog pumps Windows messages.
        void shutdown();
        dialog.showErrorBox('TopoTopo', withLog('The TopoTopo engine stopped unexpectedly. Open TopoTopo again.'));
      } else {
        void shutdown();
      }
    };
    session = {
      drain: () => void drain(), shutdown: () => void shutdown(), quit: () => void quit(), pickFolder, openFile, documentAction,
      isHome: event => event.sender === homeContents() && event.senderFrame === event.sender.mainFrame,
      updateStatus: status => homeContents()?.send('topotopo:update-status', status),
    };
    void (async () => {
      try {
        // Show the native window as soon as Electron permits. Loading its
        // tiny inline page and starting the engine can happen together.
        splash.show();
        mark = fs.readFileSync(markFile).toString('base64');
        const page = splash.loadURL(splashPage(mark));
        const ready = engine.start();
        log.write('Splash requested +' + (Date.now() - since) + ' ms\n');
        await Promise.all([page, ready]);
        if (phase !== 'starting' || splash.isDestroyed()) return;
        progress('Checking recovery drafts…', 24);
        for (const draft of await drafts.recover(log)) {
          const { response } = await dialog.showMessageBox(splash, {
            type: 'question', message: 'Recover changes to ' + draft.title + '?',
            buttons: ['Recover', 'Later', 'Discard'], defaultId: 0, cancelId: 1, noLink: true,
          });
          if (response === 0) queue.push({ kind: 'recovery', draft });
          else if (response === 2) await drafts.finish(draft);
        }
        if (phase !== 'starting') return;
        phase = 'running';
        await drain();
      } catch (err) {
        if (phase !== 'starting') return;
        log.error(err);
        phase = 'failed';
        queue.length = 0;
        const stopped = engine.stop();
        if (!splash.isDestroyed()) {
          await splash.loadURL(splashPage(mark, withLog('Close this window and try opening TopoTopo again.')));
          if (!splash.isDestroyed()) splash.show();
        }
        await stopped;
      }
    })().catch(err => log.error(err));
  }

  app.on('second-instance', (_event, argv, cwd, data) => {
    enqueue(data && Object.hasOwn(data, 'target') ? data.target : launchTarget(argv.slice(1), cwd));
  });
  app.on('window-all-closed', () => session?.shutdown());
  app.on('before-quit', event => {
    if (!session) return;
    event.preventDefault();
    session.quit();
  });
  app.on('will-quit', event => {
    if (queue.length) {
      event.preventDefault();
      startSession();
    } else {
      app.releaseSingleInstanceLock();
    }
  });
  void app.whenReady().then(startSession);
}

if (process.versions.electron) runDesktop();
module.exports = { readWindowState, writeWindowState, restoreBounds, launchTarget, enqueueOpen, splashPage };
