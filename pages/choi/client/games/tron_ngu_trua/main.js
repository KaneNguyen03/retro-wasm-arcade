import { FULL, PATIENCE, TICKS, TILE, create, level, step } from './rules.js';
import { TEXT } from './text.js';

const lang = new URLSearchParams(location.search).get('lang') == 'en' ? 'en' : 'vi';
const t = TEXT[lang];
const COLORS = { plain: '#efe3c6', creak: '#e7a04b', bird: '#3f97d6', cat: '#d64f86' };
const NAMES = { plain: t.plain, creak: t.creakTile, bird: t.bird, cat: t.cat };

const el = (tag, parent, text = '', style = '') => {
  const node = parent.appendChild(document.createElement(tag));
  node.textContent = text;
  node.style.cssText = style;
  return node;
};

document.documentElement.lang = lang;
document.title = t.title;
const main = document.querySelector('main');
main.style.cssText = 'user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation';
const hub = el('a', main, t.hub);
hub.href = '../../';
el('h1', main, t.title);
el('p', main, t.how);
const status = el('p', main, '', 'color: #ffd76a; min-height: 2.7em; white-space: pre-line');
const path = el('div', main, '', 'position: relative; display: flex; height: 44px; margin: 8px 0 4px; border: 2.5px solid #07060c; border-radius: 8px; overflow: hidden');
const legend = el('p', main, '', 'font-size: 13px');
const bars = ['cover', 'stir', 'time'].map(key => {
  const label = el('p', main, '', 'margin: 10px 0 2px; font-size: 13px');
  const fill = el('div', el('div', main, '', 'height: 18px; border-radius: 6px; background: #2a3044; overflow: hidden'), '', 'height: 100%; width: 0');
  return { key, label, fill };
});
el('p', main, t.draft, 'margin-top: 14px; font-size: 13px');

let state = create(Date.now());
let started = false;
let holder = null;
let endedAt = 0;
let shown = 0;
let note = '';
let noteLeft = 0;
let last = performance.now();
let owed = 0;

function draw() {
  if (shown != state.noon) {
    shown = state.noon;
    path.replaceChildren();
    for (const kind of state.tiles) el('div', path, '', `flex: 1; background: ${COLORS[kind]}; border-right: 1px solid #07060c`);
    el('div', path, '', 'position: absolute; top: 12px; width: 20px; height: 20px; margin-left: -10px; border: 2.5px solid #07060c; border-radius: 50%; background: #4fa35a');
    legend.replaceChildren();
    for (const kind of new Set(state.tiles)) el('span', legend, `■ ${NAMES[kind]}  `, `color: ${COLORS[kind]}; white-space: pre`);
  }
  path.lastChild.style.left = `${100 * state.pos / (state.tiles.length * TILE)}%`;
  const on = state.covers.filter(c => c.left > 0);
  const ending = on.length > 0 && on.every(c => c.warn > 0);
  const values = {
    cover: [on.length ? on.map(c => t[c.kind]).join(' + ') + (ending ? ` (${t.ending})` : '') : t.quiet, on.length ? 100 : 0, ending ? '#e7a04b' : '#4fa35a'],
    stir: ['', 100 * state.stir / FULL, '#d64f86'],
    time: [`${Math.ceil(state.timeLeft / TICKS)}`, 100 * state.timeLeft / level(state.noon).time, '#3f97d6'],
  };
  for (const { key, label, fill } of bars) {
    const [text, width, color] = values[key];
    label.textContent = `${t[key]}${text ? `: ${text}` : ''}`;
    fill.style.width = `${width}%`;
    fill.style.background = color;
  }
  const end = state.ended ? `${state.ended == 'caught' ? t.caught : t.timeUp} ${t.again}` : started ? note : t.start;
  status.textContent = `${t.noon} ${state.noon} · ${t.score} ${state.score}${state.bird * 2 > PATIENCE ? ` · ${t.bird}…` : ''}\n${end}`;
}

function frame(now) {
  owed = started ? Math.min(owed + (now - last) * TICKS / 1000, 6) : 0;
  last = now;
  if (state.ended && !endedAt) endedAt = now;
  for (; owed >= 1; owed -= 1) {
    step(state, holder !== null);
    if (state.event == 'creak' || state.event == 'call') [note, noteLeft] = [t[state.event], TICKS];
    else if (noteLeft > 0 && --noteLeft == 0) note = '';
  }
  draw();
  requestAnimationFrame(frame);
}

function press(event) {
  const key = event.type == 'keydown';
  if (event.target.closest?.('a') || (key && event.code != 'Space')) return;
  event.preventDefault();
  if (event.repeat || holder !== null) return;
  if (!started) started = true;
  else if (!state.ended) holder = key ? 'Space' : event.pointerId;
  else if (endedAt && performance.now() - endedAt >= 500) {
    state = create(Date.now());
    [note, noteLeft, endedAt] = ['', 0, 0];
  }
}

function release(event) {
  if (event.type == 'blur' || holder === (event.type == 'keyup' ? event.code : event.pointerId)) holder = null;
}

addEventListener('pointerdown', press);
addEventListener('keydown', press);
for (const type of ['pointerup', 'pointercancel', 'keyup', 'blur']) addEventListener(type, release);
addEventListener('contextmenu', event => event.preventDefault());
requestAnimationFrame(frame);
