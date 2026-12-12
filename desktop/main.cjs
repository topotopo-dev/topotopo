'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const {
  Engine, EngineLog, EngineResponseError, editRoute, fileArgument, droppedFile,
  localUrl, folderKey, workspaceKey,
} = require('./engine.cjs');
const { startUpdates } = require('./updates.cjs');
const { benchArgument, importBench } = require('./bench.cjs');

function launchTarget(argv, cwd) {
  const bench = benchArgument(argv);
  return bench === undefined ? fileArgument(argv, cwd) : bench;
}

const BACKGROUND = '#1f2124';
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
    : '<h1>Starting TopoTopo…</h1>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>TopoTopo</title>' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">' +
    '<style>html{color-scheme:dark;background:' + BACKGROUND + ';color:#d6d9dd;font:14px "Segoe UI",sans-serif}' +
    'body{min-height:100vh;margin:0;display:grid;place-items:center;text-align:center}' +
    'main{padding:16px;max-width:360px}h1{font-size:20px;margin:0}p{line-height:1.45;overflow-wrap:anywhere;white-space:pre-line}' +
    'button{font:inherit;padding:5px 20px;cursor:pointer}</style>' +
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
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);

  const queue = [initial];
  const userData = app.getPath('userData');
  const stateFile = path.join(userData, 'window-state.json');
  const state = readWindowState(stateFile);
  const markFile = app.isPackaged
    ? path.join(process.resourcesPath, 'mark.svg')
    : path.join(__dirname, '../docs/brand/mark.svg');
  let session;
  let updates;
  let restartForUpdate = false;
  ipcMain.handle('topotopo:pick-folder', (event, title) => session?.pickFolder(event, title) ?? null);
  ipcMain.handle('topotopo:open-file', event => session?.openFile(event) ?? false);
  ipcMain.handle('topotopo:update-status', event => session?.isHome(event) ? updates?.status() ?? null : null);
  ipcMain.handle('topotopo:update-restart', event => {
    // A cached installer can disappear between the home window's click and this request.
    if (!session?.isHome(event) || !updates) return;
    restartForUpdate = true;
    app.quit();
  });

  function enqueue(target) {
    queue.push(target);
    session?.drain();
  }

  function startSession() {
    const log = new EngineLog(userData);
    const engine = new Engine(process.resourcesPath, log);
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
    function createWindow(options, engineOrigin) {
      const win = new BrowserWindow({
        ...options, show: false, backgroundColor: BACKGROUND,
        webPreferences: {
          sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: !app.isPackaged,
          // A file dropped where a page does not take it reaches the app as a file: URL, which it opens or ignores.
          navigateOnDragDrop: true,
          ...(engineOrigin ? {
            preload: path.join(__dirname, 'preload.cjs'),
            additionalArguments: ['--topotopo-origin=' + engineOrigin],
          } : {}),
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

    const splash = createWindow({ width: 420, height: 320, resizable: false, maximizable: false, center: true });
    splash.webContents.setWindowOpenHandler(({ url }) => {
      if (isFileUrl(url)) openDropped(url);
      return { action: 'deny' };
    });
    splash.webContents.on('will-frame-navigate', event => {
      event.preventDefault();
      if (event.isMainFrame && !event.initiator && isFileUrl(event.url)) openDropped(event.url);
    });
    splash.webContents.on('will-redirect', event => event.preventDefault());
    const splashReady = new Promise(resolve => {
      splash.once('ready-to-show', () => resolve(true));
      splash.once('closed', () => resolve(false));
    });
    let mark = '';

    function focus(win) {
      if (!shown.has(win)) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }

    function windowFor(key, kind) {
      active();
      const existing = windows.get(key);
      if (existing && !existing.win.isDestroyed()) { focus(existing.win); return existing; }
      const saved = state[kind];
      const bounds = restoreBounds(saved, screen.getAllDisplays().map(display => display.workArea), screen.getPrimaryDisplay().workArea);
      const win = createWindow(bounds, kind === 'package' ? undefined : engine.base.origin);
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
        if (!splash.isDestroyed()) splash.destroy();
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
    // graph: the graph the editor shows first (an asset clicked in the web app), also in an editor window already open
    async function showEditor(route, expectedDir, graph = null) {
      active();
      let task = pending.get(route);
      if (!task) {
        task = engine.editor(route).finally(() => pending.delete(route));
        pending.set(route, task);
      }
      const editor = await task;
      active();
      const dir = folderKey(editor.dir);
      if (expectedDir && dir !== folderKey(expectedDir)) throw new Error('The editor opened a different package');
      const entry = windowFor('package:' + dir, 'package');
      const { win } = entry;
      for (const [origin, record] of editors) {
        if (record.win === win && origin !== editor.url.origin) editors.delete(origin);
      }
      editors.set(editor.url.origin, { entry, win, dir, route });
      const current = localUrl(win.webContents.getURL());
      const target = new URL(editor.url.href);
      if (graph) target.searchParams.set('graph', graph);
      if (current?.origin !== editor.url.origin || graph) await load(entry, target.href);
    }
    async function routeLink(value) {
      active();
      const url = new URL(value, engine.base);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      const route = editRoute(url, engine.base);
      if (route) {
        try { await showEditor(route, undefined, url.searchParams.get('graph')); } catch (err) {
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
      if (!target) return load(windowFor('home', 'home'), engine.base.href);
      if (target.kind === 'bench') {
        try {
          const file = await importBench(target.key, archive => engine.unpackPortable(archive), shutdownSignal.signal);
          active();
          target = { kind: 'package', file };
        } catch (err) {
          report(err, 'Could not open this Bench project. Try downloading it from the Bench instead.');
          return;
        }
      }
      let dir;
      try { dir = await engine.editableDir(target.file); } catch (err) {
        report(err, 'TopoTopo could not read this file. Check that the file exists and you have permission to open it.');
        return;
      }
      active();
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
        await showEditor(route, dir);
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
      drain: () => void drain(), shutdown: () => void shutdown(), pickFolder, openFile,
      isHome: event => event.sender === homeContents() && event.senderFrame === event.sender.mainFrame,
      updateStatus: status => homeContents()?.send('topotopo:update-status', status),
    };
    void (async () => {
      try {
        mark = fs.readFileSync(markFile).toString('base64');
        await splash.loadURL(splashPage(mark));
        if (!await splashReady || phase !== 'starting') return;
        splash.show();
        await engine.start();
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
    session.shutdown();
  });
  app.on('will-quit', event => {
    if (queue.length) {
      event.preventDefault();
      startSession();
    } else {
      app.releaseSingleInstanceLock();
    }
  });
  void app.whenReady().then(() => {
    startSession();
    updates = startUpdates({ app, notify: status => session?.updateStatus(status) });
  });
}

if (process.versions.electron) runDesktop();
module.exports = { readWindowState, writeWindowState, restoreBounds, launchTarget };
