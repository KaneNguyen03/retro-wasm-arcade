import { el, play } from '../../play.js';
import { hear } from './hear.js';
import { FULL, STREET, TOP, band, create, depthAt, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { voices } from './voices.js';

const CSS = `
body { background: #bfdce6; --wall: #bfdce6 }
#gauge { position: absolute; left: 50%; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); width: min(320px, calc(100% - 24px)); transform: translateX(-50%); display: grid; grid-template-columns: auto 1fr auto; gap: 8px; align-items: center; box-sizing: border-box; font-size: 13px; pointer-events: none }
#gauge[hidden] { display: none }
#gauge div { position: relative; height: 18px; border: 2.5px solid #07060c; border-radius: 9px; background: #f0a58f }
#gauge i { position: absolute; top: 0; bottom: 0; background: #4fa35a }
#gauge b { position: absolute; top: -7px; bottom: -7px; width: 6px; margin-left: -3px; border-radius: 3px; background: #07060c }
@media (min-aspect-ratio: 1/1) {
  #gauge { left: auto; right: calc(12px + env(safe-area-inset-right, 0px)); transform: none }
}
`;
const WARNING = .6;

const heardBy = voices();
let learned = false;
let gas = false;

const game = play({
  id: 'ngap_roi',
  text: TEXT,
  css: CSS,
  stage,
  create(seed, { query }) {
    const state = create(seed), street = Math.min(query?.get('street') | 0, 8);
    if (street > 1) {
      state.street = street;
      state.pos = (street - 1) * STREET;
      state.tick = 900 * (street - 1);
      state.next = state.things.findIndex(thing => thing.at > state.pos);
    }
    return state;
  },
  score: state => state.score,
  result: state => ({ title: t[state.ended], lines: [[t.street, state.street], [t.scoreName, state.score]] }),
  press() { gas = true; },
  release() { gas = false; },
  drop() { gas = false; },
  renew() { gas = false; },
  tick(state) {
    step(state, gas);
    if (state.street > 1) learned = true;
    if (state.event) {
      heardBy.play(state.event);
      game.note(state.event == 'street' ? `${t.street} ${state.street}` : t[state.event]);
    }
    if (state.ended) heardBy.play(state.ended);
  },
  hud(state) {
    const [low, high] = band(depthAt(state, state.pos), state.swell);
    gauge.hidden = game.told;
    safe.style.cssText = `left: ${100 * low / TOP}%; width: ${100 * Math.max(high - low, 0) / TOP}%`;
    needle.style.left = `${100 * state.speed / TOP}%`;
    for (const [{ fill }, full] of [[stall, state.stall / FULL], [soak, state.soak / FULL]]) fill.style.cssText = `width: ${100 * full}%; background: ${full > WARNING ? '#d8503f' : '#f2b632'}`;
    return {
      count: `${t.street} ${state.street} · ${state.score} ${t.score}`,
      hint: !learned && !state.ended && !game.noted ? t.how : '',
    };
  },
  draw(state, now) {
    if (now.running) heardBy.hear(hear(state, depthAt(state, state.pos) + state.swell, gas));
    game.view?.draw(state, now);
  },
});

const { t } = game;
const stall = game.meter(t.stall), soak = game.meter(t.soak);
const gauge = document.querySelector('main').insertBefore(document.createElement('div'), document.querySelector('#gone'));
gauge.id = 'gauge';
gauge.className = 'chip';
gauge.setAttribute('aria-hidden', 'true');
el('span', gauge, t.slow);
const dial = el('div', gauge), safe = el('i', dial), needle = el('b', dial);
el('span', gauge, t.fast);
