import { dayOf, gameOfDay } from './daily.js';
import { best, bestOfDay } from './store.js';
import { TEXT } from './text.js';
import { TILES, link, words } from './tiles.js';

const lang = new URLSearchParams(location.search).get('lang') == 'en' ? 'en' : 'vi';
const t = TEXT[lang];

const small = TILES.filter(tile => tile.small);

function today() {
  const band = document.getElementById('today-round');
  if (!band) return;
  const day = dayOf(Date.now()), id = gameOfDay(small.map(tile => tile.id), day), score = bestOfDay(id, day);
  const picture = band.querySelector('img') ?? band.querySelector('.cover').appendChild(document.createElement('img'));
  Object.assign(picture, { alt: '', src: `covers/${id}.webp` });
  band.querySelector('.name').textContent = small.find(tile => tile.id == id)[lang];
  band.querySelector('.line').textContent = score ? t.gotToday.replace('{}', score) : t.forAll;
  band.href = `${id}/?ngay${lang == 'en' ? '&lang=en' : ''}`;
}

function scores() {
  today();
  for (const tile of small) {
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
document.addEventListener('visibilitychange', () => { if (!document.hidden) scores(); });
