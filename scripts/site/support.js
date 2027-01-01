// The catalogue supplies the same chooser as the Library, including the
// current receiving networks. Plain links still reach the static support page.
const panel = document.querySelector('[data-choices]');
const links = [...document.querySelectorAll('a[data-support]')];
let choices;
const load = () => choices ??= import('./bench/ui/support.js');
const dialog = document.createElement('dialog');
dialog.className = 'giving';
dialog.setAttribute('aria-labelledby', 'support-title');

function modal(title, content) {
  dialog.innerHTML = '<div class="support-heading"><h2 id="support-title"></h2>' +
    '<button type="button" aria-label="Close" autofocus>×</button></div>' + content;
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('.support-heading button').onclick = () => dialog.close();
  if (!dialog.isConnected) document.body.append(dialog);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
});
dialog.addEventListener('close', () => { if (!dialog.open) dialog.replaceChildren(); });

if (dialog.showModal) {
  // Loading on intent keeps documentation and the first demo independent
  // of the catalogue bundle. Modified clicks keep their normal behaviour.
  for (const link of links) {
    if (!panel) link.setAttribute('aria-haspopup', 'dialog');
    for (const event of ['pointerenter','focus']) link.addEventListener(event, () => {
      load().catch(() => {});
    }, {once: true});
    link.addEventListener('click', async event => {
      if (event.ctrlKey || event.shiftKey || event.metaKey || event.altKey || event.button) return;
      if (panel) {
        event.preventDefault();
        panel.scrollIntoView({block:'center'});
        panel.querySelector('a')?.focus({preventScroll:true});
        return;
      }
      event.preventDefault();
      try {
        const { supportOptions } = await load();
        modal('Support TopoTopo', supportOptions());
      } catch {
        location.assign(link.href);
      }
    });
  }
  if (panel) load().then(({ supportOptions }) => {
    panel.innerHTML = supportOptions();
  }).catch(() => {}); // Keep the server-rendered provider links.
  for (const surface of [dialog, panel]) surface?.addEventListener('click', async event => {
    const button = event.target.closest('button[data-a]');
    if (!button) return;
    if (panel && button.dataset.a === 'support') {
      dialog.close();
      panel.querySelector('[data-a="crypto"]').focus();
      return;
    }
    const { supportAction } = await load();
    await supportAction(button, modal, true);
  });
}

// Never delay a download or require a payment. A click may be cancelled
// by the browser, so offer help without asserting the file arrived.
let offered = false;
try { offered = sessionStorage.getItem('tip-shown') === '1'; } catch {}
for (const area of document.querySelectorAll('[data-downloads]')) {
  area.addEventListener('click', event => {
    const download = event.target.closest('a[download],a[data-installer]');
    if (!download || event.defaultPrevented || event.button || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const message = area.querySelector('[data-thanks]');
    if (!message.hidden) return;
    message.querySelector('span').hidden = offered;
    message.hidden = false;
    if (!offered) {
      offered = true;
      try { sessionStorage.setItem('tip-shown','1'); } catch {}
    }
  });
}
