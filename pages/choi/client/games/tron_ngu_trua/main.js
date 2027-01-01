import { el, play, write } from '../../play.js';
import { hear } from './hear.js';
import { FULL, STEP, TICKS, TILE, create, level, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { voices } from './voices.js';
import { apart, covering, lesson, spans, taught, within } from './view.js';

const KINDS = ['fan', 'cicadas', 'bike'];
const CSS = `
body { background: linear-gradient(90deg, #c98d66, #f3bd90 32%, #f3bd90 68%, #c98d66) }
#flash { position: fixed; inset: 0; width: 100%; height: 100%; display: block; background: #fff8e2; opacity: 0; pointer-events: none; transition: opacity .45s }
#heard b { position: fixed; left: 0; top: 0; margin: -13px 0 0 -60px; width: 120px; text-align: center; font-size: 18px; white-space: nowrap; color: #07060c; text-shadow: 1.5px 0 #fff7df, -1.5px 0 #fff7df, 0 1.5px #fff7df, 0 -1.5px #fff7df, 1px 1px #fff7df, -1px 1px #fff7df, 1px -1px #fff7df, -1px -1px #fff7df; pointer-events: none; will-change: transform, opacity }
#strip { position: absolute; left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; pointer-events: none }
#strip > div { padding: 3px 6px 5px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df; font-size: 13px; text-align: center }
#strip[hidden], #strip > div[hidden] { display: none }
#strip .bar { height: 10px }
@media (min-aspect-ratio: 1/1) {
  #strip { left: auto; width: 340px }
}
`;

const heardBy = voices();
let known = {};
let holding = false;
let learned = { crept: 0, stood: 0 };

const game = play({
  id: 'tron_ngu_trua',
  text: TEXT,
  css: CSS,
  stage,
  create(seed, { query }) {
    const run = create(seed);
    for (let noon = Math.min(query?.get('noon') | 0, 11); run.noon < noon;) {
      run.stir = 0;
      run.pos = run.tiles.length * TILE - STEP;
      step(run, true);
    }
    return run;
  },
  score: state => state.score,
  result: state => ({ title: state.ended == 'caught' ? t.caught : t.timeUp, lines: [[t.noon, state.noon], [t.scoreName, state.score]] }),
  press() {
    holding = true;
  },
  release() {
    holding = game.held;
  },
  drop(state, away) {
    holding = false;
    if (!away) return;
    state.moving = false;
    state.bird = 0;
  },
  renew() {
    known = {};
    holding = false;
    if (!taught(learned)) learned = { crept: 0, stood: 0 };
  },
  tick(state) {
    learned = lesson(learned, state, holding);
    step(state, holding);
    if (holding && state.pos % (TILE / 2) == 0) heardBy.step(hear(state, known, true).step);
    if (state.event) heardBy.play(state.event);
    if (state.ended) heardBy.play('caught');
    if (state.event == 'gate') {
      known = {};
      holding = false;
      game.letGo();
      game.note(`${t.noon} ${state.noon}`);
      flash.style.transition = 'none';
      flash.style.opacity = 1;
      requestAnimationFrame(() => { flash.style.transition = ''; flash.style.opacity = 0; });
    } else if (state.event) game.note(t[state.event]);
    known = spans(known, state.covers);
    if (state.ended) holding = false;
  },
  hud(state) {
    strip.hidden = game.told;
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
    return {
      count: `${t.noon} ${state.noon} · ${state.score} ${t.score}`,
      hint: !taught(learned) && !state.ended && !game.noted ? t.how : '',
    };
  },
  draw(state, { running, part, ms, time: now, whole }) {
    if (running) heardBy.hear(hear(state, known, holding), ms / 1000);
    const heard = game.view?.draw(state, known, holding, part, ms, now, whole);
    const power = kind => {
      const cover = !state.ended && state.covers.find(c => c.kind == kind);
      return cover ? covering(cover, known[kind] || 0).power : 0;
    };
    const loud = KINDS.filter(kind => heard?.[kind] && power(kind));
    const free = loud.length && [game.top.getBoundingClientRect().bottom, strip.getBoundingClientRect().top];
    const spots = apart(loud.map(kind => within(heard[kind], innerWidth, ...free)));
    for (const kind of KINDS) {
      const i = loud.indexOf(kind), shake = game.calm ? 0 : 2 * Math.sin(now * 1000 / 45 + kind.length);
      words[kind].style.cssText = i < 0 ? 'opacity: 0' : `opacity: ${Math.min(1, power(kind) * 1.5)}; transform: translate(${spots[i][0]}px, ${spots[i][1] + shake}px) scale(${.7 + .3 * power(kind)})`;
    }
  },
});

const { t } = game, main = document.querySelector('main');
const flash = document.body.insertBefore(document.createElement('div'), main);
flash.id = 'flash';
const stir = game.meter(t.stir), time = game.meter(t.time);
const strip = main.insertBefore(document.createElement('div'), document.querySelector('#gone'));
strip.id = 'strip';
const cells = Object.fromEntries(KINDS.map(kind => {
  const cell = el('div', strip);
  el('span', cell, t[kind]);
  return [kind, { cell, fill: el('i', Object.assign(el('div', cell), { className: 'bar' })) }];
}));
const sounds = document.body.insertBefore(document.createElement('div'), main);
sounds.id = 'heard';
sounds.setAttribute('aria-hidden', 'true');
const words = Object.fromEntries(KINDS.map(kind => [kind, el('b', sounds, t[`${kind}Sound`])]));
