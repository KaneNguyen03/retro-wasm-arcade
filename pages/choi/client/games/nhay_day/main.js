import { play, write } from '../../play.js';
import { RECESS, TICKS, create, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { hint, invited, left, note } from './view.js';
import { flying, foot, voice } from './voices.js';

const CSS = `
:root { --wall: #bde8f5 }
body { background: #bde8f5 }
`;
const percent = share => `${Math.round(1000 * share) / 10}%`;
let up = [];

const game = play({
  id: 'nhay_day',
  text: TEXT,
  css: CSS,
  stage,
  create: (seed, { round }) => create(seed, round),
  score: state => state.score,
  result: state => ({ title: t[state.ended], lines: [[t.points, state.score], [t.longest, state.longest]] }),
  tick(state) {
    step(state, game.held);
    for (const event of state.events) voice(event, state);
    if (state.ended) voice(state.ended);
    const high = flying(state);
    for (const id of up) if (!high.includes(id)) foot(id);
    up = high;
    const news = note(state.events);
    if (news) game.note(t[news]);
  },
  hud(state) {
    time.fill.style.cssText = `width: ${percent(left(state))}; background: #3f97d6`;
    next.fill.style.cssText = `width: ${percent(invited(state))}; background: #e0a010`;
    write(time.name, `${t.time} ${Math.ceil((RECESS - state.tick) / TICKS)}`);
    return { count: `${t.points} ${state.score} · ${state.chain} ${t.chain}`, hint: game.noted ? '' : t[hint(state)] ?? '' };
  },
  draw(state, { part, ms, time: now, whole }) {
    game.view?.draw(state, { part, time: now, seconds: ms / 1000, whole });
  },
});

const { t } = game;
const time = game.meter(t.time), next = game.meter(t.next);
