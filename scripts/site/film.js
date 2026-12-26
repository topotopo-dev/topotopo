// Keep only one player on the page, even when YouTube is blocked.
const container = document.querySelector('.film-player');
const youtube = container.querySelector('iframe');
const toggle = document.querySelector('.film-switch');
let film;
toggle.hidden = false;
toggle.addEventListener('click', () => {
  film ??= document.importNode(document.querySelector('#site-film').content, true).querySelector('video');
  const useSite = youtube.isConnected;
  const player = useSite ? film : youtube;
  if (!useSite) film.pause();
  container.replaceChildren(player);
  toggle.textContent = useSite ? 'Watch with YouTube' : 'Watch without YouTube';
  player.focus({preventScroll:true});
});

// Only request the count when someone is interested in the repository.
// The link works with JavaScript disabled or when GitHub is unavailable.
const stars = document.querySelector('[data-stars]');
const showStars = async () => {
  stars.removeEventListener('pointerenter', showStars);
  stars.removeEventListener('focus', showStars);
  try {
    const response = await fetch('https://api.github.com/repos/topotopo-dev/topotopo', {
      credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(3000),
    });
    if (!response.ok) return;
    const count = (await response.json()).stargazers_count;
    if (Number.isSafeInteger(count) && count > 0) stars.append(' · ★ ' + count.toLocaleString('en'));
  } catch { /* The count is optional. */ }
};
stars?.addEventListener('pointerenter', showStars);
stars?.addEventListener('focus', showStars);
