import { el, play, write } from '../../play.js';
import { SPILLS, ROUND, TICKS, WEIGHT, able, bonus, create, lean, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { ahead, calmness, lesson, pace, scales, sideOf } from './view.js';
import { sing } from './voices.js';

const EARLY = 14;
const CSS = `
:root { --wall: #ffe0b0 }
body { background: #ffd9a0 }
#words #asks { font-size: 17px }
#words #asks[data-gives=true] { background: #ffd76a }
#slip { position: absolute; left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; pointer-events: none; text-align: center; font-size: 14px; line-height: 1.25 }
#slip[hidden] { display: none }
#slip div { padding: 5px 4px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df }
#slip div[data-is=good] { background: #a8dba0 }
#slip div[data-is=near] { background: #ffd76a }
#slip div[data-is=bad] { background: #ff9c86 }
#slip div[data-is=no] { background: #d3cdbd }
#slip span { display: block }
#slip b { display: block; font-size: 18px; font-weight: inherit }
@media (max-aspect-ratio: 1/1) {
  #words[data-on=true] p:not(#asks, [role]) { position: fixed; left: 50%; bottom: calc(88px + env(safe-area-inset-bottom, 0px)); width: max-content; max-width: calc(min(100vw, 62vh) - 16px); transform: translateX(-50%) }
}
@media (min-aspect-ratio: 1/1) {
  #slip { left: 50%; right: auto; width: min(96vw, 560px); transform: translateX(-50%) }
  #words { justify-items: start; max-width: 270px; text-align: left }
}
`;

let tap = null;
const done = { sell: 0, take: 0 };

const game = play({
  id: 'ganh_hang',
  text: TEXT,
  css: CSS,
  stage,
  create: (seed, { round }) => create(seed, round),
  score: state => state.score,
  result: state => ({ title: t[state.ended], lines: [[t.sold, state.sold], [t.score, state.score]] }),
  keys: ['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'],
  press(state, at) {
    if (state.walk <= EARLY) tap = sideOf(at, innerWidth);
  },
  drop() {
    tap = null;
  },
  renew() {
    tap = null;
  },
  tick(state) {
    const side = state.walk ? null : tap;
    if (!state.walk) tap = null;
    step(state, side);
    for (const event of state.events) {
      sing(event, state.moved?.good, state.streak);
      if (['sell', 'level', 'unpaid'].includes(event)) done.sell += 1;
      if (event == 'take') done.take += 1;
      if (t.notes[event]) game.note(event == 'level' ? `${t.notes.level} +${bonus(state)}` : t.notes[event]);
    }
    if (state.ended) sing(state.ended);
  },
  hud(state) {
    slip.hidden = !game.started || game.told;
    game.lines.dataset.on = game.started;
    asks.hidden = slip.hidden || !!state.ended;
    const [guest] = state.queue, part = pace(state), off = lean(state), loads = scales(state);
    fill(time, state.timeLeft / ROUND, '#2f86c4');
    write(time.name, [t.time, Math.ceil(state.timeLeft / TICKS)].join(' '));
    fill(wait, part, part > .35 ? '#4fa35a' : '#e07b2e');
    asks.dataset.gives = guest.gives;
    write(asks, `${guest.gives ? t.takes : t.sells}: ${guest.count > 1 ? `${guest.count} ` : ''}${t[guest.good]}, ${guest.count * WEIGHT[guest.good]} kg${guest.hurry ? `, ${t.hurry}` : ''}`);
    for (const side of [0, 1]) {
      const cell = cells[side], count = state.baskets[side].filter(good => good == guest.good).length;
      cell.box.dataset.is = able(state, side) ? 'yes' : 'no';
      write(cell.big, `${loads[side]} kg`);
      write(cell.small, `${t[guest.good]}: ${count}`);
    }
    middle.box.dataset.is = calmness(state);
    write(middle.big, off ? `${t.lean} ${Math.abs(off)}` : t.flat);
    write(middle.small, `${t.spills} ${state.spills}/${SPILLS}`);
    write(slope, state.slope ? `${state.slope > 0 ? t.slopesRight : t.slopesLeft} +${Math.abs(state.slope)}` : '');
    const hint = lesson(state, done), news = state.ended ? [] : ahead(state).map(name => t[name]);
    return { count: `${t.money}: ${state.score} ${t.unit}`, hint: hint ? t[hint] : news.length ? `${t.next}: ${news.join(', ')}.` : '' };
  },
  draw(state, show) {
    game.view?.draw(state, show);
  },
});

const { t } = game;
const fill = (meter, part, colour) => Object.assign(meter.fill.style, { width: `${100 * part}%`, background: colour });
const time = game.meter(t.time), wait = game.meter(t.wait);
const asks = el('p', game.lines, '', 'asks');
asks.className = 'chip';
game.lines.prepend(asks);
const slip = el('div', document.querySelector('main'), '', 'slip');
document.querySelector('#gone').before(slip);
const cell = name => {
  const box = el('div', slip);
  if (name) el('span', box, name);
  return { box, big: el('b', box), small: el('span', box) };
};
const left = cell(t.left), middle = cell(''), right = cell(t.right);
const cells = [left, right];
const slope = el('span', middle.box);
