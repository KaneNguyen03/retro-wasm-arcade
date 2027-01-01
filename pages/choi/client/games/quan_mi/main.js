import { el, play, write } from '../../play.js';
import { COMES, ROUND, STRIKES, TICKS, TRAYS, coming, create, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { lesson, pace } from './view.js';
import { play as sing } from './voices.js';

const KEYS = { Space: 'bowl', Backspace: 'bin', ...Object.fromEntries(TRAYS.map((tray, i) => [`Digit${i + 1}`, tray])) };
const AMOUNTS = ['', 'less', 'usual', 'more'];
const SHOWN_GUESTS = 2;
const CSS = `
:root { --wall: #c9d2ee }
body { background: #35436e }
#words #says { background: #ffd76a; font-size: 18px }
#slip { position: absolute; left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; pointer-events: none; text-align: center; font-size: 13px; line-height: 1.2 }
#slip[hidden] { display: none }
#slip p { grid-column: 1 / -1; justify-self: center; margin: 0; color: #07060c; font-size: 13px }
#slip div { padding: 3px 4px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df }
#slip div[data-is=no] { background: #c3c7d3 }
#slip div[data-is=done] { background: #a8dba0 }
#slip div[data-is=over] { background: #ffaa98 }
#slip div[data-is=shut] { visibility: hidden }
#slip span { display: block }
@media (min-aspect-ratio: 1/1) {
  #slip { left: auto; right: calc(8px + env(safe-area-inset-right, 0px)); width: 200px; grid-template-columns: 1fr 1fr }
}
@media (min-aspect-ratio: 1/1) and (max-height: 600px) {
  #words { justify-items: start; max-width: 300px; text-align: left }
}
`;

let taps = [];
let gone = null;
let pressed = '';
const learned = { bin: false, right: false };

const game = play({
  id: 'quan_mi',
  text: TEXT,
  css: CSS,
  stage,
  create: (seed, { query }) => create(seed, Math.min(Math.max(query?.get('guest') | 0, 1), 20)),
  score: state => state.score,
  result: state => ({ title: t[state.ended], lines: [[t.guest, state.guest], [t.scoreName, state.score]] }),
  keys: Object.keys(KEYS),
  press(state, at) {
    const tap = at.key ? KEYS[at.key] : game.view.at(at);
    if (tap) taps.push(tap);
  },
  drop() {
    taps = [];
  },
  renew() {
    taps = [];
    gone = null;
    pressed = '';
  },
  tick(state) {
    const { kind } = state, bowl = { ...state.bowl };
    step(state, taps.shift() ?? '');
    if (!state.busy) pressed = '';
    for (const event of state.events) {
      sing(event, kind);
      if (event == 'put') pressed = TRAYS.find(tray => state.bowl[tray] > bowl[tray]);
      if (event in learned) learned[event] = true;
      if (['right', 'wrong', 'left'].includes(event)) gone = { event, kind, bowl };
      if (event == 'guest' && COMES[state.kind] == state.guest) game.note(t[state.kind]);
      else if (t[event] && event != 'guest') game.note(t[event]);
    }
    if (state.ended) sing(state.ended);
  },
  hud(state) {
    slip.hidden = !game.started || game.told;
    const { hot, part } = pace(state), lost = `${t.strikes}: ${state.strikes}/${STRIKES}`;
    time.fill.style.cssText = `width: ${100 * state.timeLeft / ROUND}%; background: #3f97d6`;
    write(time.name, `${t.time} ${Math.ceil(state.timeLeft / TICKS)}`);
    patience.fill.style.cssText = `width: ${100 * part}%; background: ${hot ? '#4fa35a' : '#e07b2e'}`;
    write(patience.name, hot ? t.patience : t.broth);
    write(strikes, lost);
    write(says, state.said && !state.ended ? t[state.said] : '');
    const held = coming(state);
    for (const tray of TRAYS) {
      const { cell, amount } = cells[tray], want = state.want[tray], have = held[tray];
      const shut = state.gap > 0 || (tray != 'noodle' && !state.open.includes(tray));
      cell.dataset.is = shut ? 'shut' : have > want ? 'over' : want == 0 ? 'no' : have == want ? 'done' : 'more';
      write(amount, `${want == 0 ? t.without : tray == 'noodle' ? t[AMOUNTS[want]] : ''} ${want || have ? `${have}/${want}` : ''}`.trim());
    }
    const hint = game.noted ? '' : lesson(state, learned);
    return { count: `${t.guest} ${state.guest} · ${state.score} ${t.score}`, hint: hint && t[hint] };
  },
  draw(state, show) {
    game.view?.draw(state, { gone, pressed, stared: state.guest <= SHOWN_GUESTS ? state.look : '' }, show);
  },
});

const { t } = game;
const time = game.meter(t.time), patience = game.meter(t.broth);
const says = el('p', game.lines, '', 'says');
says.className = 'chip';
says.setAttribute('role', 'status');
game.lines.prepend(says);
const main = document.querySelector('main');
const slip = main.insertBefore(el('div', main, '', 'slip'), document.querySelector('#gone'));
const strikes = el('p', slip);
strikes.className = 'chip';
const cells = Object.fromEntries(TRAYS.map(tray => {
  const cell = el('div', slip);
  el('span', cell, t[tray]);
  return [tray, { cell, amount: el('span', cell) }];
}));
