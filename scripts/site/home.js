// Each saved width has its own image, editable project and matching 3D view.
const river = document.querySelector('.river');
const control = river.querySelector('.river-control');
const input = control.querySelector('input');
const steps = JSON.parse(input.dataset.steps);
const project = river.querySelector('a[download]');
const explore = river.querySelector('[data-explore]');
const original = project.href;
const photo = river.querySelector('img');
function display() {
  const index = input.valueAsNumber;
  const { file, value } = steps[index];
  input.setAttribute('aria-valuetext', value);
  control.querySelector('output').value = value;
  photo.style.transform = 'translateX(-' + 100 * index / steps.length + '%)';
  photo.alt = 'A river at ' + value + ' width, winding through a mountain valley. The trees follow the banks.';
  project.href = new URL(file + '.topo', original).href;
  project.setAttribute('aria-label', 'Download project at ' + value + ' river width (.topo)');
  explore.hash = input.value === input.defaultValue ? 'river' : 'river/' + value.replace('×','');
}
input.addEventListener('input', display);
window.addEventListener('pageshow', display);
display();
control.hidden = false;

// Keep the 3D renderer off the critical path. The original poster, project
// and download links remain usable without WebGL.
if (HTMLScriptElement.supports?.('importmap') && window.WebGL2RenderingContext) {
  const viewer = document.querySelector('#lighthouse-viewer');
  const start = () => document.head.append(document.importNode(viewer.content, true));
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        start();
      }
    }, { rootMargin: '350px' });
    observer.observe(document.querySelector('.showcase'));
  } else start();
}
