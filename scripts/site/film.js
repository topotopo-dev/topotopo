const film = document.querySelector('.film-player video');
const play = document.querySelector('.play-film');
function ready() {
  film.controls = true;
  play.hidden = true;
}
film.addEventListener('play', ready);
film.addEventListener('error', ready);
if (!film.error && film.paused) {
  film.controls = false;
  play.hidden = false;
}
play.addEventListener('click', async () => {
  ready();
  film.focus({preventScroll:true});
  try { await film.play(); } catch { /* Leave native controls available for another try. */ }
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
