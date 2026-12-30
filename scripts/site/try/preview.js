// A strip of screenshots keeps every step at the same camera angle. The
// native range input handles touch, keyboard and screen-reader interaction.
(() => {
  const page = document.querySelector('.try-models');
  if (!page) return;
  const projects = [...page.querySelectorAll('.try-project')];
  const links = [...page.querySelectorAll('nav a')];
  function display(hash) {
    const current = projects.find(p => '#' + p.id === hash) || projects[0];
    for (const project of projects) project.hidden = project !== current;
    for (const link of links) {
      if (link.hash === (current.id === 'river' ? '#valley' : '#' + current.id)) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    return current;
  }
  for (const link of page.querySelectorAll('a[href^="#"]')) link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
    event.preventDefault();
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
    const values = input.dataset.values.split(' ');
    const update = () => {
      const current = input.valueAsNumber;
      const label = values[current];
      input.setAttribute('aria-valuetext', label);
      input.style.setProperty('--pos', 100 * current / (values.length - 1) + '%');
      output.value = label;
      photo.style.transform = 'translateX(-' + 100 * current / values.length + '%)';
    };
    input.addEventListener('input', update);
    window.addEventListener('pageshow', update);
    update();
    project.querySelector('.try-adjust').hidden = false;
  }
  display(location.hash);
  window.addEventListener('hashchange', () => display(location.hash));
})();
