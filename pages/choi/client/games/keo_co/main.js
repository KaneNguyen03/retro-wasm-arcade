import { el, play, write } from '../../play.js';
import { create, step, tap } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { across, count, lesson, upright, verdict, whose, word } from './view.js';
import { sing } from './voices.js';

const HINT = 50, EDGE = 10, MOST_BOUT = 9;
const CSS = `
:root { --wall: #cfe3a6 }
body { background: #86b94f }
#shouts { position: fixed; inset: 0; pointer-events: none }
#shouts b { position: absolute; left: 0; top: 0; padding: 2px 10px; border: 2.5px solid #07060c; border-radius: 10px; color: #07060c; font-size: 18px; white-space: nowrap }
#shouts b:empty { display: none }
#shouts .who { font-size: 14px; line-height: 1.25; text-align: center; white-space: pre; color: #fff }
#shouts .far { width: max-content; max-width: 94vw; box-sizing: border-box; background: #fff7df; font-size: 15px; line-height: 1.2; text-align: center; white-space: pre-line }
#shouts .who0 { background: #b92d22 }
#shouts .who1 { background: #1c639c }
#shouts .good { background: #ffe08a }
#shouts .bad { background: #ffd0c2 }
`;

const game = play({
  id: 'keo_co',
  text: TEXT,
  css: CSS,
  stage,
  create: (seed, { two, query }) => create(seed, { two, bout: Math.min(MOST_BOUT, Math.max(1, query?.get('bout') | 0)) }),
  score: state => state.score,
  result: state => verdict(t, state),
  pair: true,
  keys: ['Space', 'KeyF', 'KeyJ', 'ArrowUp'],
  press(state, at) {
    tap(state, whose(state.two, at, innerWidth, innerHeight));
    hear(state);
  },
  tick(state) {
    step(state);
    hear(state);
    if (state.ended) sing(state.two && state.ended == 'far' ? 'near' : state.ended);
  },
  hud: state => ({ count: count(state), hint: game.noted ? '' : lesson(t, state) }),
  draw(state, { part, ms, time, whole }) {
    const top = linesEnd() + (facing(state) ? HINT : 0);
    game.view?.draw(state, { top, bottom: innerHeight - EDGE, part, seconds: ms / 1000, time, whole });
    shout(state);
  },
});

const { t } = game;
const shouts = game.top.parentNode.insertBefore(document.createElement('div'), game.top);
shouts.id = 'shouts';
shouts.setAttribute('aria-hidden', 'true');
const fine = matchMedia('(pointer: fine)').matches;
const names = t.sides.map((name, who) => Object.assign(el('b', shouts), { className: `who who${who}` }));
const words = t.sides.map(() => el('b', shouts));
const far = Object.assign(el('b', shouts), { className: 'far' });

function facing(state) {
  return state.two && upright(innerWidth, innerHeight);
}

function linesEnd() {
  return game.lines.getBoundingClientRect().top + (upright(innerWidth, innerHeight) ? HINT : 0);
}

function hear(state) {
  for (const { act, who } of state.events) sing(act, who);
  state.events = [];
}

function shout(state) {
  const tall = upright(innerWidth, innerHeight), on = game.started && game.view && !game.told;
  write(far, game.started && facing(state) ? across(t, state, game.told) : '');
  const farTop = game.told && game.view ? game.view.hands(1)[1] : linesEnd();
  far.style.transform = `translate(${Math.round(innerWidth / 2)}px, ${Math.round(farTop)}px) translateX(-50%) rotate(180deg)`;
  for (const who of [0, 1]) {
    const turned = facing(state) && who ? ' rotate(180deg)' : '', { act } = state.sides[who];
    write(words[who], on ? word(t, state, who) : '');
    words[who].className = act == 'slip' || act == 'yank' ? 'bad' : 'good';
    write(names[who], on && state.two ? t.sides[who] + (fine ? ` · ${'FJ'[who]}` : '') + (facing(state) && who ? `\n${count(state, who)}` : '') : '');
    if (!on) continue;
    const [x, y] = game.view.hands(who), side = innerWidth * .3 * (who ? -1 : 1);
    words[who].style.transform = `translate(${Math.round(tall ? x + side : x)}px, ${Math.round(tall ? y : y - 52)}px) translate(-50%, -50%)${turned}`;
    names[who].style.transform = `translate(${Math.round(tall ? x - side * 1.1 : x)}px, ${Math.round(tall ? y : innerHeight - 30)}px) translate(-50%, -50%)${turned}`;
  }
}
