'use strict';

const { app, BrowserWindow, dialog, shell } = require('electron');
const { Engine, editRoute, fileArgument, localUrl, canonicalDir, folderKey } = require('./engine.cjs');
const path = require('node:path');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const engine = new Engine(process.resourcesPath);
  const windows = new Map();
  const editors = new Map(); // editor origin -> window, folder and current route
  const pending = new Map();
  let stopping = false;
  let ready;

  function error(err) {
    if (!stopping) dialog.showErrorBox('TopoTopo', err instanceof Error ? err.message : String(err));
  }
  function active() {
    if (stopping || !engine.child || engine.child.exitCode !== null || engine.child.signalCode !== null) {
      throw new Error('TopoTopo is closing');
    }
  }
  function focus(win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  function windowFor(key) {
    active();
    const existing = windows.get(key);
    if (existing && !existing.isDestroyed()) { focus(existing); return existing; }
    const win = new BrowserWindow({ width: 1280, height: 850, show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    windows.set(key, win);
    win.once('ready-to-show', () => { if (!stopping && !win.isDestroyed()) win.show(); });
    win.on('closed', () => {
      if (windows.get(key) === win) windows.delete(key);
      for (const [origin, editor] of editors) {
        if (editor.win === win) editors.delete(origin);
      }
    });
    win.webContents.setWindowOpenHandler(({ url }) => { void routeLink(url).catch(error); return { action: 'deny' }; });
    const navigation = details => {
      let url;
      try { url = new URL(details.url); } catch { details.preventDefault(); return; }
      // Subframes may only load the engine itself; editor and external pages cannot become frames.
      if (url.protocol === 'http:' && url.origin === engine.base.origin && !editRoute(url, engine.base)) return;
      details.preventDefault();
      if (details.isMainFrame) void routeLink(url.href).catch(error);
    };
    win.webContents.on('will-frame-navigate', navigation);
    win.webContents.on('will-redirect', navigation);
    return win;
  }
  async function showEditor(route, expectedDir) {
    active();
    if (pending.has(route)) return pending.get(route);
    const task = (async () => {
      const editor = await engine.editor(route);
      active();
      if (expectedDir && folderKey(editor.dir) !== folderKey(expectedDir)) throw new Error('The editor opened a different package');
      const dir = folderKey(editor.dir);
      const win = windowFor(`package:${dir}`);
      for (const [origin, record] of editors) {
        if (record.win === win && origin !== editor.url.origin) editors.delete(origin);
      }
      editors.set(editor.url.origin, { win, dir, route });
      const current = localUrl(win.webContents.getURL());
      if (current?.origin === editor.url.origin) return;
      try { await win.loadURL(editor.url.href); } catch (e) { if (!win.isDestroyed()) win.destroy(); throw e; }
    })();
    pending.set(route, task);
    try { await task; } finally { pending.delete(route); }
  }
  async function routeLink(value) {
    active();
    const url = new URL(value, engine.base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    const route = editRoute(url, engine.base);
    if (route) return showEditor(route);
    if (url.origin === engine.base.origin) {
      const win = windowFor(`page:${url.pathname}`);
      return win.loadURL(url.href);
    }
    const record = editors.get(url.origin);
    if (record) {
      const owned = await engine.currentEditor(record.route);
      active();
      if (owned?.url?.origin === url.origin && typeof owned.dir === 'string' &&
          folderKey(owned.dir) === record.dir &&
          localUrl(url.href) && !record.win.isDestroyed()) {
        active();
        focus(record.win);
        return record.win.loadURL(url.href);
      }
      // A claimed editor port may have been reused; never hand it to the browser.
      return;
    }
    await shell.openExternal(url.href);
  }
  async function openArguments(argv, cwd) {
    await ready; active();
    const target = fileArgument(argv, cwd);
    if (!target) {
      const win = windowFor('home');
      if (win.webContents.getURL() !== engine.base.href) await win.loadURL(engine.base.href);
      return;
    }
    const dir = await canonicalDir(target.file);
    active();
    const result = await engine.open({ kind: target.kind, dir });
    active();
    if (typeof result.dir !== 'string' || !path.isAbsolute(result.dir) || folderKey(result.dir) !== folderKey(dir)) {
      throw new Error('The engine opened a different folder');
    }
    const route = editRoute(result.url, engine.base);
    if (target.kind === 'package' && !route) throw new Error('The engine did not return an editor route');
    if (route) return showEditor(route, dir);
    const win = windowFor(`workspace:${folderKey(dir)}`);
    // A workspace window may have navigated elsewhere since it was last opened.
    if (win.webContents.getURL() !== result.url.href) await win.loadURL(result.url.href);
  }
  app.on('second-instance', (_event, argv, cwd) => { void openArguments(argv, cwd).catch(error); });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (stopping) return;
    event.preventDefault();
    stopping = true;
    void engine.stop().finally(() => app.quit());
  });
  engine.onExit = code => {
    if (stopping) return;
    stopping = true;
    for (const win of windows.values()) if (!win.isDestroyed()) win.destroy();
    if (code !== 0) dialog.showErrorBox('TopoTopo', 'The TopoTopo engine stopped unexpectedly. Please open the app again.');
    app.exit(code === 0 ? 0 : 1);
  };
  ready = app.whenReady().then(() => engine.start());
  void openArguments(process.argv.slice(1), process.cwd()).catch(err => { error(err); app.quit(); });
}
