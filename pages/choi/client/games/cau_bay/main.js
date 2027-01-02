import { el, play, write } from '../../play.js';
import { rival } from './rival.js';
import { TICKS, create, letGo, score, step } from './rules.js';
import { stage } from './stage.js';
import { KEYS, steer } from './steer.js';
import { TEXT } from './text.js';
import { NEWS, hint, reason, wind } from './view.js';
import { heard, voice } from './voices.js';

const CSS = `
:root { --wall: #ffd89a }
body { background: #ffd89a }
@media (min-aspect-ratio: 1/1) {
  #words { justify-items: start }
  #words p { max-width: min(280px, 32vw); text-align: left }
}
`;

const hand = steer();
let bot = null;
let wins = 0;

const game = play({
  id: 'cau_bay',
  text: TEXT,
  css: CSS,
  keys: KEYS,
  stage,
  create(seed, { round }) {
    bot = rival(seed, 1 + wins);
    return create(seed, round);
  },
  press: (state, at) => hand.press(at, state.people[0]),
  move: (state, at) => hand.move(at, innerWidth),
  release: (state, at) => hand.release(at),
  drop(state) {
    hand.drop();
    letGo(state, 0);
  },
  renew(state) {
    if (state.ended == 'near') wins += 1;
    hand.drop();
  },
  tick(state) {
    step(state, [hand.next(state.people[0]), bot(state, 1)]);
    for (const [name, how] of heard(state)) voice(name, how);
    const { event, last, round, tick } = state;
    if (tick == 1 && NEWS[round]) game.note(game.t[NEWS[round]]);
    else if (last?.winner == 1 && (event == 'bag' || event == 'cat')) game.note(game.t[event]);
    else if (last?.winner == 0 && event == 'ground' && last.lane >= 0) game.note(game.t.higher);
  },
  score: state => score(state),
  result: state => ({
    title: game.t[reason(state)],
    lines: [[game.t.match, state.points.join(' : ')], [game.t.points, score(state)], [game.t.over, state.good[0]]],
  }),
  hud(state) {
    const { t } = game, key = hint(state, hand.holding), blows = wind(state);
    write(breeze, game.started && !state.ended && blows ? `${t.wind} ${blows}` : '');
    return { count: `${t.you} ${state.points.join(' : ')} ${t.them}`, hint: key && !game.noted ? (hand.keyed && t[`${key}Keys`]) || t[key] : '' };
  },
  draw(state, { running, part, ms, time, whole }) {
    game.view?.draw(state, { part, ticks: running ? ms * TICKS / 1000 : 0, time, seconds: ms / 1000, whole });
  },
});

const breeze = el('p', game.lines);
breeze.className = 'chip';
