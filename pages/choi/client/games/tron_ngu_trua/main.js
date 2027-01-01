import { frame as around } from '../../frame.js';
import { rest, sound, wake } from '../../sound.js';
import { best, keepBest, keepSound, soundOn } from '../../store.js';
import { hear } from './hear.js';
import { FULL, STEP, TICKS, TILE, create, level, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { voices } from './voices.js';
import { apart, covering, lesson, spans, taught, within } from './view.js';

const asked = new URLSearchParams(location.search);
const lang = asked.get('lang') == 'en' ? 'en' : 'vi';
const seed = asked.has('seed') ? Number(asked.get('seed')) >>> 0 : null;
const t = TEXT[lang];
const ID = 'tron_ngu_trua';
const BEAT_MS = 600;
const GUARD_MS = 400;
const NOTE_MS = 1400;
const KINDS = ['fan', 'cicadas', 'bike'];
const CSS = `
html, body { height: 100%; overflow: hidden; overscroll-behavior: none; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none }
body { background: linear-gradient(90deg, #c98d66, #f3bd90 32%, #f3bd90 68%, #c98d66); color: #07060c }
main { position: fixed; top: 0; bottom: 0; left: 0; right: 0; width: min(100vw, 62vh); width: min(100vw, 62dvh); max-width: none; margin: 0 auto; padding: 0; overflow: hidden }
canvas, #flash { position: fixed; inset: 0; width: 100%; height: 100%; display: block }
#flash { background: #fff8e2; opacity: 0; pointer-events: none; transition: opacity .45s }
#top { position: absolute; top: calc(6px + env(safe-area-inset-top, 0px)); left: 8px; right: 8px; display: grid; grid-template-columns: auto 1fr auto; gap: 6px 8px; align-items: center }
#top a { margin: 0; padding: 0 12px; min-height: 44px; font-size: 13px }
.chip { padding: 5px 10px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df; font-size: 14px; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
#meters { grid-column: 1 / 4; grid-row: 2; display: grid; grid-template-columns: 1fr 1fr; gap: 8px }
#heard b { position: fixed; left: 0; top: 0; margin: -13px 0 0 -60px; width: 120px; text-align: center; font-size: 18px; white-space: nowrap; color: #07060c; text-shadow: 1.5px 0 #fff7df, -1.5px 0 #fff7df, 0 1.5px #fff7df, 0 -1.5px #fff7df, 1px 1px #fff7df, -1px 1px #fff7df, 1px -1px #fff7df, -1px -1px #fff7df; pointer-events: none; will-change: transform, opacity }
.meter { display: grid; grid-template-columns: auto 1fr; gap: 6px; align-items: center; font-size: 13px }
.bar { height: 12px; border: 2.5px solid #07060c; border-radius: 7px; background: #fff7df; overflow: hidden }
.bar i { display: block; height: 100%; width: 0 }
#words { grid-column: 1 / 4; grid-row: 3; display: grid; gap: 6px; justify-items: center; text-align: center; pointer-events: none }
#words p { margin: 0; color: #07060c; font-size: 15px; white-space: normal }
#words p:empty { display: none }
#words p[role]:empty { display: block; position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%) }
#strip { position: absolute; left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; pointer-events: none }
#strip > div { padding: 3px 6px 5px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df; font-size: 13px; text-align: center }
#strip[hidden], #strip > div[hidden], #meters[hidden] { display: none }
#strip .bar { height: 10px }
#gone { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 12px; padding: 20px; background: #f3bd90; text-align: center }
#gone[hidden] { display: none }
#gone p { color: #07060c; font-size: 16px }
#gone a { margin: 0 }
#gone button { min-height: 46px; padding: 0 18px; border: 2.5px solid #07060c; border-radius: 10px; background: #efe3c6; color: #07060c; font: inherit }
@media (min-aspect-ratio: 1/1) {
  main { width: 100vw }
  #top { grid-template-columns: auto auto 1fr auto }
  #meters { grid-column: 3; grid-row: 1; max-width: 360px; justify-self: end; width: 100% }
  #top #pause { grid-column: 4 }
  #words { grid-column: 1 / 5; grid-row: 2 }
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
const back = lang == 'en' ? '../?lang=en' : '../';
el('a', top, t.hub).href = back;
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
el('a', gone, t.hub).href = back;

const heardBy = voices();
const ui = around({
  bar: top,
  root: main,
  back,
  words: { pause: t.pause, paused: t.paused, resume: t.resume, soundOn: t.soundOn, soundOff: t.soundOff, lobby: t.hub, again: t.playAgain, fresh: t.newBest },
  pause: () => pause(),
  resume: () => resume(),
  sound(on) {
    keepSound(on);
    sound(on);
  },
  again: () => again(true),
});
sound(soundOn());

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lost = () => {
  gone.hidden = false;
  rest(true);
};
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
let before = best(ID);
let toldAt = 0;
let known = {};
let started = false;
let holder = null;
let endedAt = 0;
let notedAt = 0;
let frozen = false;
let learned = { crept: 0, stood: 0 };
let clock = 0;
let told = false;
let last = performance.now();
let owed = 0;

function note(text) {
  write(said, text);
  notedAt = performance.now();
}

function keep() {
  if (seed === null && started) keepBest(ID, state.score);
}

function pause() {
  if ((state.ended && !told) || ui.paused || !gone.hidden) return;
  holder = null;
  owed = 0;
  keep();
  rest(true);
  ui.open(soundOn());
}

function resume() {
  if (!ui.paused) return;
  ui.close();
  rest(!gone.hidden);
}

function again(button) {
  if (!state.ended || !told || (!button && performance.now() - toldAt < GUARD_MS)) return;
  state = fresh();
  before = best(ID);
  known = {};
  told = false;
  if (!taught(learned)) learned = { crept: 0, stood: 0 };
  write(said, '');
  ui.clear();
}

function tell() {
  told = true;
  toldAt = performance.now();
  const reason = state.ended == 'caught' ? t.caught : t.timeUp, topped = seed === null && state.score > before;
  write(said, '');
  ui.result({ title: reason, best: topped, lines: [[t.noon, state.noon], [t.scoreName, state.score], [t.best, topped ? state.score : before]] });
  if (topped) heardBy.play('best');
}

function tick() {
  const holding = holder !== null;
  learned = lesson(learned, state, holding);
  step(state, holding);
  if (holding && state.pos % (TILE / 2) == 0) heardBy.step(hear(state, known, true).step);
  if (state.event) heardBy.play(state.event);
  if (state.ended) heardBy.play('caught');
  if (state.event == 'gate') {
    known = {};
    holder = null;
    note(`${t.noon} ${state.noon}`);
    flash.style.transition = 'none';
    flash.style.opacity = 1;
    requestAnimationFrame(() => { flash.style.transition = ''; flash.style.opacity = 0; });
  } else if (state.event) note(t[state.event]);
  known = spans(known, state.covers);
  if (state.ended) {
    [endedAt, holder] = [performance.now(), null];
    keep();
  }
}

function hud(now) {
  strip.hidden = meters.hidden = told;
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
  write(hint, !started ? t.start : !taught(learned) && !state.ended && !said.textContent ? t.how : '');
  if (state.ended) {
    if (!told && now - endedAt >= BEAT_MS) tell();
  } else if (now - notedAt >= NOTE_MS) write(said, '');
}

function frame(now) {
  requestAnimationFrame(frame);
  const whole = now - last, ms = Math.min(whole, 100);
  last = now;
  const running = started && !frozen && !ui.paused && gone.hidden && !document.hidden;
  if (running || !started) clock += ms;
  if (running && !state.ended) owed = Math.min(owed + ms * TICKS / 1000, 6);
  for (; owed >= 1 && !state.ended; owed -= 1) tick();
  if (state.ended) owed = 0;
  hud(now);
  const still = ui.paused ? 0 : ms;
  if (running) heardBy.hear(hear(state, known, holder !== null), ms / 1000);
  const heard = view?.draw(state, known, holder !== null, owed, still, clock / 1000, whole);
  const loud = KINDS.filter(kind => heard?.[kind] && power(kind));
  const free = loud.length && [top.getBoundingClientRect().bottom, strip.getBoundingClientRect().top];
  const spots = apart(loud.map(kind => within(heard[kind], innerWidth, ...free)));
  for (const kind of KINDS) {
    const at = loud.indexOf(kind), shake = calm ? 0 : 2 * Math.sin(clock / 45 + kind.length);
    words[kind].style.cssText = at < 0 ? 'opacity: 0' : `opacity: ${Math.min(1, power(kind) * 1.5)}; transform: translate(${spots[at][0]}px, ${spots[at][1] + shake}px) scale(${.7 + .3 * power(kind)})`;
  }
}

function power(kind) {
  const cover = !state.ended && state.covers.find(c => c.kind == kind);
  return cover ? covering(cover, known[kind] || 0).power : 0;
}

function press(event) {
  const key = event.type == 'keydown';
  wake();
  if (key && !event.repeat && (event.code == 'Escape' || event.code == 'KeyP')) return ui.paused ? resume() : pause();
  if (key && event.repeat && event.code == 'Enter') event.preventDefault();
  if (key && event.code == 'Space' && (event.repeat || (told && performance.now() - toldAt < GUARD_MS))) event.preventDefault();
  if (event.target.closest?.('a, button') || (key && event.code != 'Space')) return;
  event.preventDefault();
  if (event.repeat || holder !== null || !gone.hidden || ui.paused) return;
  if (!started) started = true;
  else if (!state.ended) holder = key ? 'Space' : event.pointerId;
  else again();
}

function release(event) {
  if (holder === (event.type == 'keyup' ? event.code : event.pointerId)) holder = null;
}

function away() {
  holder = null;
  owed = 0;
  if (started && !state.ended) {
    state.moving = false;
    state.bird = 0;
    pause();
  } else if (!ui.paused) rest(document.hidden || !gone.hidden);
}

addEventListener('pointerdown', press);
addEventListener('keydown', press);
for (const type of ['pointerup', 'pointercancel', 'keyup']) addEventListener(type, release);
addEventListener('blur', away);
document.addEventListener('visibilitychange', away);
for (const type of ['pointerup', 'touchend']) addEventListener(type, wake);
for (const type of ['contextmenu', 'dblclick', 'gesturestart', 'selectstart']) addEventListener(type, event => event.preventDefault());
addEventListener('touchmove', event => event.preventDefault(), { passive: false });
addEventListener('pagehide', () => view?.free());
addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
if (seed !== null) window.choi = { get state() { return state; }, get started() { return started; }, get lost() { return !gone.hidden; }, get paused() { return ui.paused; }, set frozen(still) { frozen = still; } };
requestAnimationFrame(frame);
