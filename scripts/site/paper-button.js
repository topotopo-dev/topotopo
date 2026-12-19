// A single polygon casts the shadow, including while its corners move.
const outlines = {
  support: [
    [0.3, 5, 96, 1, 100, 94, 2.8, 100],
    [0.2, 6, 99.3, 0, 98.2, 100, 1.7, 95.5],
    [2.4, 0.6, 100, 8, 96.6, 96, 0, 100],
    [0, 10.5, 96.3, 0, 100, 100, 1.2, 93],
    [0.5, 0, 98.5, 6, 100, 92, 3.2, 100],
    [3, 4, 98.5, 0, 96, 100, 0, 92],
  ],
  // The wide button tapers at either the top or the bottom. Keep the two
  // side insets unequal and larger than the maximum horizontal jitter.
  download: [
    [0.2, 6, 99.3, 0, 98.2, 100, 1.7, 95.5],
    [3.8, 0, 98, 9, 100, 95, 0, 100],
    [0, 10, 100, 0, 96.4, 100, 1.8, 94],
    [1.9, 7, 96.1, 0, 100, 97, 0, 100],
    [0, 0, 100, 6, 98, 91, 4, 100],
  ],
};
export function paper(kind) {
  return `<svg class="paper" data-kind="${kind}" aria-hidden="true" focusable="false" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="${outlines[kind][0].join(' ')}"/></svg>`;
}
// Shared by the homepage link and the Library project opener.
export function paperLinkContent(label) {
  return `${paper('download')}<span aria-live="polite">${label}</span>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19 19 5M6 5h13v13"/></svg>`;
}
const motion = new WeakMap();
function shape(button, enter) {
  const panel = button.querySelector('.paper');
  if (!panel) return;
  const cuts = outlines[panel.dataset.kind];
  const home = cuts[0];
  const polygon = panel.firstElementChild;
  const state = motion.get(panel) || { points: home, last: 0 };
  cancelAnimationFrame(state.frame);
  motion.set(panel, state);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    state.points = home;
    polygon.setAttribute('points', state.points.join(' '));
    return;
  }
  let end = home;
  if (enter) {
    const pool = cuts.map((_, j) => j).filter((j) => j !== 0 && j !== state.last);
    state.last = pool[Math.floor(Math.random() * pool.length)];
    // Start from designed, non-parallel edges and vary each corner independently.
    end = cuts[state.last].map((n, j) => Math.min(100, Math.max(0, n + (Math.random() - 0.5) * (j % 2 ? 3 : 1.3))));
  }
  const start = state.points;
  const time = performance.now();
  function paint(now) {
    const t = Math.min(1, Math.max(0, (now - time) / (enter ? 175 : 205)));
    const f = 1 - (1 - t) ** 3;
    state.points = t === 1 ? end : start.map((from, j) => from + (end[j] - from) * f);
    polygon.setAttribute('points', state.points.join(' '));
    if (t < 1 && button.isConnected) state.frame = requestAnimationFrame(paint);
  }
  state.frame = requestAnimationFrame(paint);
}
if (typeof document !== 'undefined') for (const type of ['pointerover', 'pointerout']) {
  document.addEventListener(type, (e) => {
    if (e.pointerType === 'touch') return;
    const button = e.target.closest('.paper-button:is(.support-link, .primary)');
    if (!button || button.contains(e.relatedTarget)) return;
    shape(button, type === 'pointerover');
  });
}
