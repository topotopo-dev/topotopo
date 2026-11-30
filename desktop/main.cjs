'use strict';

const { app, BrowserWindow, dialog, shell } = require('electron');
const { Engine, editRoute, fileArgument, localUrl } = require('./engine.cjs');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const engine = new Engine(process.resourcesPath);
  const windows = new Map();
  const pending = new Map();
  let stopping = false;
  let ready;

  const error = err => dialog.showErrorBox('TopoTopo', err instanceof Error ? err.message : String(err));
  const focus = win => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
  const external = url => {
    try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') void shell.openExternal(u.href).catch(error); } catch { /* invalid URL */ }
  };
  function windowFor(key) {
    const existing = windows.get(key);
    if (existing && !existing.isDestroyed()) { focus(existing); return existing; }
    const win = new BrowserWindow({ width: 1280, height: 850, show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    windows.set(key, win);
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { if (windows.get(key) === win) windows.delete(key); });
    win.webContents.setWindowOpenHandler(({ url }) => { void routeLink(url).catch(error); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (event, url) => {
      if (new URL(url).origin === engine.base.origin && !editRoute(url, engine.base)) return;
      event.preventDefault();
      void routeLink(url).catch(error);
    });
    win.webContents.on('will-redirect', (event, url) => {
      // Never follow a redirect into an unverified editor or an external site.
      if (new URL(url).origin === engine.base.origin && !editRoute(url, engine.base)) return;
      event.preventDefault();
      void routeLink(url).catch(error);
    });
    return win;
  }
  async function showEditor(route) {
    const key = `edit:${route}`;
    const existing = windows.get(key);
    if (existing && !existing.isDestroyed()) { focus(existing); return; }
    if (pending.has(key)) return pending.get(key);
    const task = (async () => {
      const url = await engine.editor(route);
      const win = windowFor(key);
      await win.loadURL(url.href);
    })();
    pending.set(key, task);
    try { await task; } finally { pending.delete(key); }
  }
  async function routeLink(value) {
    const url = new URL(value, engine.base);
    const route = editRoute(url, engine.base);
    if (route) return showEditor(route);
    if (url.origin === engine.base.origin) {
      const win = windowFor(`page:${url.pathname}`);
      return win.loadURL(url.href);
    }
    // Existing editor origins are checked against the engine again before any navigation.
    for (const key of windows.keys()) {
      if (!key.startsWith('edit:')) continue;
      const owned = await engine.currentEditor(key.slice(5));
      if (owned && owned.origin === url.origin && localUrl(url.href)) {
        const win = windows.get(key);
        if (win && !win.isDestroyed()) { focus(win); return win.loadURL(url.href); }
      }
    }
    external(url.href);
  }
  async function openArguments(argv, cwd) {
    await ready;
    const target = fileArgument(argv, cwd);
    if (!target) {
      const win = windowFor('home');
      if (!win.webContents.getURL()) await win.loadURL(engine.base.href);
      return;
    }
    const url = await engine.open(target);
    const route = editRoute(url, engine.base);
    if (target.kind === 'package' && !route) throw new Error('The engine did not return an editor route');
    if (route) return showEditor(route);
    const win = windowFor(`page:${url.pathname}`);
    if (!win.webContents.getURL()) await win.loadURL(url.href);
  }
  app.on('second-instance', (_event, argv, cwd) => { void openArguments(argv, cwd).catch(error); });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (stopping) return;
    event.preventDefault();
    stopping = true;
    void engine.stop().finally(() => app.quit());
  });
  ready = app.whenReady().then(() => engine.start());
  void openArguments(process.argv.slice(1), process.cwd()).catch(err => { error(err); app.quit(); });
}
