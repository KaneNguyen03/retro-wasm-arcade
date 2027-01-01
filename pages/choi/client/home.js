import { best } from './store.js';
import { TEXT } from './text.js';
import { TILES, link, words } from './tiles.js';

const lang = new URLSearchParams(location.search).get('lang') == 'en' ? 'en' : 'vi';
const t = TEXT[lang];

function scores() {
  for (const tile of TILES.filter(tile => tile.small)) {
    const record = document.getElementById(tile.id)?.querySelector('.best'), score = best(tile.id);
    if (!record) continue;
    record.textContent = score ? t.best.replace('{}', score) : '';
    record.hidden = !score;
  }
}

document.documentElement.lang = lang;
for (const el of document.querySelectorAll('[data-t]')) el.textContent = t[el.dataset.t];
document.title = document.querySelector('h1').textContent;
for (const tile of TILES) {
  const card = document.getElementById(tile.id);
  if (!card) continue;
  const { name, how, marks } = words(tile, lang);
  card.href = link(tile, lang);
  card.querySelector('.name').textContent = name;
  card.querySelector('.how').textContent = how;
  card.querySelectorAll('.marks i').forEach((mark, i) => { mark.textContent = marks[i]; });
}
scores();
addEventListener('pageshow', event => { if (event.persisted) scores(); });
