'use strict';

function renderUpdateNotice(document, state, restart) {
  const main = document.querySelector('main.front');
  if (!main) return;
  document.getElementById('topotopo-update-notice')?.remove();
  if (!state) return;

  const notice = document.createElement('div');
  notice.id = 'topotopo-update-notice';
  notice.className = 'notice';
  notice.setAttribute('role', 'status');
  if (state.kind === 'ready') {
    notice.textContent = `TopoTopo ${state.version} is ready. It installs when you close TopoTopo.`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = 'Restart now';
    button.style.marginInlineStart = '12px';
    button.addEventListener('click', event => { if (event.isTrusted) restart(); });
    notice.append(button);
  } else if (state.kind === 'busy') {
    notice.textContent = `The update to ${state.version} waits until other programs stop using TopoTopo's engine, for example an Unreal cook.`;
  } else if (state.kind === 'signature') {
    notice.textContent = "TopoTopo could not check this update's signature, so it was not installed.";
  } else {
    return;
  }
  main.prepend(notice);
}

if (process.versions.electron) {
  const { contextBridge, ipcRenderer } = require('electron');
  if (process.isMainFrame && process.argv.includes('--topotopo-origin=' + location.origin)) {
    contextBridge.exposeInMainWorld('topotopoDesktop', {
      pickFolder: title => ipcRenderer.invoke('topotopo:pick-folder', title),
      openFile: () => ipcRenderer.invoke('topotopo:open-file'),
    });
    if (location.pathname === '/') {
      window.addEventListener('DOMContentLoaded', () => {
        const show = state => renderUpdateNotice(document, state, () => ipcRenderer.invoke('topotopo:update-restart'));
        let changed = false;
        ipcRenderer.on('topotopo:update-status', (_event, state) => { changed = true; show(state); });
        void ipcRenderer.invoke('topotopo:update-status').then(state => { if (!changed) show(state); });
      }, { once: true });
    }
  }
} else {
  module.exports = { renderUpdateNotice };
}
