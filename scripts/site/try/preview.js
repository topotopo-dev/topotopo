// A strip of screenshots keeps every step at the same camera angle. The
// native range input handles touch, keyboard and screen-reader interaction.
(() => {
  const page = document.querySelector('.try-models');
  if (!page) return;
  const projects = [...page.querySelectorAll('.try-project')];
  const links = [...page.querySelectorAll('nav a')];
  const controls = new Map();
  const dialog = page.querySelector('.try-inspect');
  const status = dialog.querySelector('[role=status]');
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  let session;
  dialog.addEventListener('close', () => {
    if (!dialog.open) session?.abort();
  });
  async function inspect(project, mesh) {
    session?.abort();
    session = new AbortController();
    const { signal } = session;
    const title = project.querySelector('h2').textContent;
    const control = project.querySelector('label').textContent;
    const value = project.querySelector('output').value;
    const setting = project.id === 'rail' ? value + ' arches' : project.id === 'sofa' ?
      value + (value === '1' ? ' seat' : ' seats') : control + ' ' + value;
    dialog.querySelector('h2').textContent = title + ' · ' + setting;
    const save = dialog.querySelector('a');
    save.href = mesh.href;
    const lines = dialog.querySelector('[data-wire]');
    lines.setAttribute('aria-pressed', 'false');
    lines.disabled = dialog.querySelector('[data-reset]').disabled = true;
    status.hidden = false;
    status.textContent = 'Opening the ' + project.querySelector('[data-size]').textContent + ' model…';
    dialog.showModal();
    try {
      const viewer = await import('sample-viewer');
      if (!signal.aborted) await viewer.inspect(dialog, project.id, mesh.href, signal);
    } catch {
      if (signal.aborted) return;
      session.abort();
      status.textContent = 'The 3D view is unavailable. You can still download the model.';
      status.hidden = false;
    }
  }
  function display(hash) {
    if (hash === '#main' && projects.some(p => p.hidden)) return;
    if (dialog.open) dialog.close();
    const [id, value] = hash.slice(1).split('/');
    const current = projects.find(p => p.id === id) || projects[0];
    controls.get(current).restore(current.id === id ? value : undefined);
    for (const project of projects) project.hidden = project !== current;
    for (const link of links) {
      if (link.hash === (current.id === 'valley' ? '#river' : '#' + current.id)) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    return current;
  }
  for (const link of page.querySelectorAll('a[href^="#"]')) link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
    event.preventDefault();
    if (projects.some(project => !project.hidden && link.hash === '#' + project.id)) return;
    // Keep the controls in place, including when switching projects on a phone.
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    const current = display(link.hash);
    if (link.closest('.try-another')) {
      current.querySelector('input').focus({preventScroll: true});
      const bounds = current.querySelector('.try-media').getBoundingClientRect();
      if (bounds.top < 0 || bounds.bottom > innerHeight) current.scrollIntoView({block: 'start'});
    }
  });
  for (const project of projects) {
    const input = project.querySelector('input');
    const output = project.querySelector('output');
    const photo = project.querySelector('img');
    const mesh = project.querySelector('.try-files .primary');
    const open = project.querySelector('.try-open');
    if (dialog.showModal && HTMLScriptElement.supports?.('importmap') && window.WebGL2RenderingContext) {
      open.addEventListener('click', () => inspect(project, mesh));
      open.hidden = false;
    }
    const source = project.querySelector('.try-source');
    const size = project.querySelector('[data-size]');
    const meshBase = mesh.href;
    const original = source.href;
    const steps = JSON.parse(input.dataset.steps);
    const initial = Number(input.defaultValue);
    // Only use values in the sample list. A pasted URL cannot select a
    // filename, and each history entry describes the pose that was shared.
    const key = step => step.value.replace('×', '');
    const update = () => {
      const current = input.valueAsNumber;
      const { value, file, mb } = steps[current];
      input.setAttribute('aria-valuetext', value);
      input.style.setProperty('--pos', 100 * current / (steps.length - 1) + '%');
      output.value = value;
      photo.style.transform = 'translateX(-' + 100 * current / steps.length + '%)';
      mesh.href = new URL(file + '.glb', meshBase).href;
      source.href = current === initial ? original : new URL(file + '.topo', meshBase).href;
      size.textContent = mb + ' MB';
      open.title = 'Inspect the ' + mb + ' MB mesh';
    };
    const restore = value => {
      const step = steps.findIndex(s => key(s) === value);
      input.value = step < 0 ? initial : step;
      update();
    };
    controls.set(project, { restore });
    input.addEventListener('input', () => {
      update();
      const i = input.valueAsNumber;
      const suffix = i === initial ? '' : '/' + key(steps[i]);
      const hash = '#' + project.id + suffix;
      if (location.hash !== hash) history.replaceState(null, '', hash);
    });
    update();
    project.querySelector('.try-adjust').hidden = false;
  }
  display(location.hash);
  page.classList.add('is-ready');
  window.addEventListener('pagehide', () => { if (dialog.open) dialog.close(); session?.abort(); });
  window.addEventListener('pageshow', () => display(location.hash));
  window.addEventListener('hashchange', () => display(location.hash));
})();
