import { FULL, STEP, TICKS, TILE, create, level, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { LESSON, covering, lesson, spans, within } from './view.js';

const asked = new URLSearchParams(location.search);
const lang = asked.get('lang') == 'en' ? 'en' : 'vi';
const seed = asked.has('seed') ? Number(asked.get('seed')) >>> 0 : null;
const t = TEXT[lang];
const BEAT_MS = 600;
const NOTE_MS = 1400;
const KINDS = ['fan', 'cicadas', 'bike'];
const CSS = `
html, body { height: 100%; overflow: hidden; overscroll-behavior: none; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none }
body { background: linear-gradient(90deg, #c98d66, #f3bd90 32%, #f3bd90 68%, #c98d66); color: #07060c }
main { position: fixed; top: 0; bottom: 0; left: 0; right: 0; width: min(100vw, 62vh); width: min(100vw, 62dvh); max-width: none; margin: 0 auto; padding: 0; overflow: hidden }
canvas, #flash { position: fixed; inset: 0; width: 100%; height: 100%; display: block }
#flash { background: #fff8e2; opacity: 0; pointer-events: none; transition: opacity .45s }
#top { position: absolute; top: calc(6px + env(safe-area-inset-top, 0px)); left: 8px; right: 8px; display: grid; grid-template-columns: auto 1fr; gap: 6px 8px; align-items: center }
#top a { margin: 0; padding: 0 12px; min-height: 44px; font-size: 13px }
.chip { padding: 5px 10px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df; font-size: 14px; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
#meters { grid-column: 1 / 3; display: grid; grid-template-columns: 1fr 1fr; gap: 8px }
#heard b { position: fixed; left: 0; top: 0; margin: -13px 0 0 -60px; width: 120px; text-align: center; font-size: 18px; white-space: nowrap; color: #07060c; text-shadow: 1.5px 0 #fff7df, -1.5px 0 #fff7df, 0 1.5px #fff7df, 0 -1.5px #fff7df, 1px 1px #fff7df, -1px 1px #fff7df, 1px -1px #fff7df, -1px -1px #fff7df; pointer-events: none; will-change: transform, opacity }
.meter { display: grid; grid-template-columns: auto 1fr; gap: 6px; align-items: center; font-size: 13px }
.bar { height: 12px; border: 2.5px solid #07060c; border-radius: 7px; background: #fff7df; overflow: hidden }
.bar i { display: block; height: 100%; width: 0 }
#words { grid-column: 1 / 3; display: grid; gap: 6px; justify-items: center; text-align: center; pointer-events: none }
#words p { margin: 0; color: #07060c; font-size: 15px; white-space: normal }
#words p:empty { display: none }
#words p[role]:empty { display: block; position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%) }
#strip { position: absolute; left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; pointer-events: none }
#strip > div { padding: 3px 6px 5px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df; font-size: 13px; text-align: center }
#strip > div[hidden] { display: none }
#strip .bar { height: 10px }
#gone { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 12px; padding: 20px; background: #f3bd90; text-align: center }
#gone[hidden] { display: none }
#gone p { color: #07060c; font-size: 16px }
#gone a { margin: 0 }
#gone button { min-height: 46px; padding: 0 18px; border: 2.5px solid #07060c; border-radius: 10px; background: #efe3c6; color: #07060c; font: inherit }
@media (min-aspect-ratio: 1/1) {
  main { width: 100vw }
  #top { grid-template-columns: auto auto 1fr }
  #meters { grid-column: 3; max-width: 360px; justify-self: end; width: 100% }
  #words { grid-column: 1 / 4 }
  #strip { left: auto; width: 340px }
}
`;

const el = (tag, parent, text = '', id = '') => {
  const node = parent.appendChild(document.createElement(tag));
  node.textContent = text;
  if (id) node.id = id;
  return node;
};
const write = (node, text) => { if (node.textContent != text) node.textContent = text; };
const bar = (parent, label) => {
  const row = el('div', parent);
  row.className = 'meter chip';
  const name = el('span', row, label), fill = el('i', Object.assign(el('div', row), { className: 'bar' }));
  return { row, name, fill };
};

document.documentElement.lang = lang;
document.title = t.title;
el('style', document.head, CSS);
const main = document.querySelector('main');
const canvas = document.body.insertBefore(document.createElement('canvas'), main);
canvas.setAttribute('aria-hidden', 'true');
const flash = document.body.insertBefore(document.createElement('div'), main);
flash.id = 'flash';
const top = el('div', main, '', 'top');
el('a', top, t.hub).href = '../../';
const count = el('div', top);
count.className = 'chip';
const meters = el('div', top, '', 'meters');
const stir = bar(meters, t.stir), time = bar(meters, t.time);
const lines = el('div', top, '', 'words');
const said = el('p', lines);
said.className = 'chip';
said.setAttribute('role', 'status');
said.setAttribute('aria-live', 'polite');
const hint = el('p', lines, t.start);
hint.className = 'chip';
const strip = el('div', main, '', 'strip');
const cells = Object.fromEntries(KINDS.map(kind => {
  const cell = el('div', strip);
  el('span', cell, t[kind]);
  return [kind, { cell, fill: el('i', Object.assign(el('div', cell), { className: 'bar' })) }];
}));
const sounds = document.body.insertBefore(document.createElement('div'), main);
sounds.id = 'heard';
sounds.setAttribute('aria-hidden', 'true');
const words = Object.fromEntries(KINDS.map(kind => [kind, el('b', sounds, t[`${kind}Sound`])]));
const gone = el('div', main, '', 'gone');
gone.hidden = true;
el('p', gone, t.lost);
el('button', gone, t.reload).onclick = () => location.reload();
el('a', gone, t.hub).href = '../../';

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lost = () => { gone.hidden = false; };
let view = null;
try {
  view = stage(canvas, calm, lost, seed !== null);
} catch {
  lost();
}

function fresh() {
  const run = create(seed ?? Date.now());
  for (let noon = Math.min(asked.get('noon') | 0, 11); seed !== null && run.noon < noon;) {
    run.stir = 0;
    run.pos = run.tiles.length * TILE - STEP;
    step(run, true);
  }
  return run;
}

let state = fresh();
let known = {};
let started = false;
let holder = null;
let endedAt = 0;
let notedAt = 0;
let frozen = false;
let learned = { crept: false, stood: 0 };
let last = performance.now();
let owed = 0;

function note(text) {
  write(said, text);
  notedAt = performance.now();
}

function tick() {
  learned = lesson(learned, state, holder !== null);
  step(state, holder !== null);
  if (state.event == 'gate') {
    known = {};
    holder = null;
    note(`${t.noon} ${state.noon}`);
    flash.style.transition = 'none';
    flash.style.opacity = 1;
    requestAnimationFrame(() => { flash.style.transition = ''; flash.style.opacity = 0; });
  } else if (state.event) note(t[state.event]);
  known = spans(known, state.covers);
  if (state.ended) [endedAt, holder] = [performance.now(), null];
}

function hud(now) {
  write(count, started ? `${t.noon} ${state.noon} · ${state.score} ${t.score}` : t.title);
  stir.fill.style.cssText = `width: ${100 * state.stir / FULL}%; background: #d64f86`;
  time.fill.style.cssText = `width: ${100 * state.timeLeft / level(state.noon).time}%; background: #3f97d6`;
  write(time.name, `${t.time} ${Math.ceil(state.timeLeft / TICKS)}`);
  for (const kind of KINDS) {
    const cover = state.covers.find(c => c.kind == kind), { cell, fill } = cells[kind];
    cell.hidden = !cover;
    if (!cover) continue;
    const show = covering(cover, known[kind] || 0);
    fill.style.cssText = `width: ${100 * (kind == 'cicadas' ? show.power : show.left)}%; background: ${show.ending ? '#c8640f' : '#4fa35a'}`;
  }
  write(hint, !started ? t.start : learned.stood < LESSON && !state.ended && !said.textContent ? t.how : '');
  if (state.ended && now - endedAt >= BEAT_MS) write(said, `${state.ended == 'caught' ? t.caught : t.timeUp} ${t.again}`);
  else if (now - notedAt >= NOTE_MS) write(said, '');
}

function frame(now) {
  requestAnimationFrame(frame);
  const whole = now - last, ms = Math.min(whole, 100);
  last = now;
  if (started && !frozen && gone.hidden && !state.ended && !document.hidden) owed = Math.min(owed + ms * TICKS / 1000, 6);
  for (; owed >= 1 && !state.ended; owed -= 1) tick();
  if (state.ended) owed = 0;
  hud(now);
  const heard = view?.draw(state, known, holder !== null, owed, ms, now / 1000, whole);
  const free = heard && top.getBoundingClientRect().bottom;
  for (const kind of KINDS) {
    const cover = state.covers.find(c => c.kind == kind), power = cover && heard?.[kind] ? covering(cover, known[kind] || 0).power : 0;
    const [x, y] = power ? within(heard[kind], innerWidth, innerHeight, free) : [0, 0];
    const shake = calm ? 0 : 2 * Math.sin(now / 45 + kind.length);
    words[kind].style.cssText = power ? `opacity: ${Math.min(1, power * 1.5)}; transform: translate(${x}px, ${y + shake}px) scale(${.7 + .3 * power})` : 'opacity: 0';
  }
}

function press(event) {
  const key = event.type == 'keydown';
  if (event.target.closest?.('a, button') || (key && event.code != 'Space')) return;
  event.preventDefault();
  if (event.repeat || holder !== null || !gone.hidden) return;
  if (!started) started = true;
  else if (!state.ended) holder = key ? 'Space' : event.pointerId;
  else if (performance.now() - endedAt >= BEAT_MS) {
    state = fresh();
    known = {};
    write(said, '');
  }
}

function release(event) {
  if (holder === (event.type == 'keyup' ? event.code : event.pointerId)) holder = null;
}

function rest() {
  holder = null;
  owed = 0;
}

addEventListener('pointerdown', press);
addEventListener('keydown', press);
for (const type of ['pointerup', 'pointercancel', 'keyup']) addEventListener(type, release);
addEventListener('blur', rest);
document.addEventListener('visibilitychange', rest);
for (const type of ['contextmenu', 'dblclick', 'gesturestart', 'selectstart']) addEventListener(type, event => event.preventDefault());
addEventListener('touchmove', event => event.preventDefault(), { passive: false });
addEventListener('pagehide', () => view?.free());
addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
if (seed !== null) window.choi = { get state() { return state; }, get started() { return started; }, get lost() { return !gone.hidden; }, set frozen(still) { frozen = still; } };
requestAnimationFrame(frame);
