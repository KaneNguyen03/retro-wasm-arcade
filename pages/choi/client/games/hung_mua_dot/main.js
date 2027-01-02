import { clamp } from '../../ease.js';
import { play, write } from '../../play.js';
import { COLS, NIGHT, STORM, TICKS, WARN, create, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { hands } from './hands.js';
import { soaked } from './view.js';
import { voices } from './voices.js';

const CSS = `
:root { --wall: #e9c489 }
body { background: #2c3a5e }
@media (min-aspect-ratio: 1/1) { #words { justify-self: start; justify-items: start; max-width: 260px; text-align: left } }
`;
const NEWS = ['gust', 'cat', 'roll'];
const ARROWS = { ArrowLeft: -1, ArrowRight: 1 };

const mouse = matchMedia('(pointer: fine)').matches;
const told = words => (mouse ? { ...words, how: `${words.how} ${words.keys}` } : words);

const heard = voices(), hand = hands();
const aim = { x: 0, cursor: -1 };
let learned = false;

const game = play({
  id: 'hung_mua_dot',
  text: { en: told(TEXT.en), vi: told(TEXT.vi) },
  css: CSS,
  stage,
  keys: ['Space', ...Object.keys(ARROWS)],
  create,
  tick(state) {
    step(state, hand.next());
    heard.drip(state);
    for (const event of state.events) heard.play(event);
    if (state.events.includes('lay')) learned = true;
    const news = state.events.filter(event => NEWS.includes(event));
    if (state.gust.left == WARN) news.push('gustSoon');
    if (state.roll.left == WARN) news.push('rollSoon');
    if (state.tick == STORM.pour) {
      news.push('pour');
      heard.play('pour');
    }
    if (news.length) game.note(news.map(key => game.t[key]).join(' '));
    if (!state.ended) return;
    hand.drop(state);
    heard.play(state.ended);
  },
  score: state => state.score,
  result: state => ({ title: game.t[state.ended], lines: [[game.t.scoreName, state.score]] }),
  hud(state) {
    wet.fill.style.cssText = `width: ${100 * soaked(state)}%; background: #3f97d6`;
    dawn.fill.style.cssText = `width: ${100 * (1 - state.tick / NIGHT)}%; background: #e2a83a`;
    write(dawn.name, `${game.t.time} ${Math.ceil((NIGHT - state.tick) / TICKS)}`);
    return { count: `${state.score} ${game.t.score}`, hint: learned || state.ended || game.noted ? '' : game.t.how };
  },
  draw(state, frame) {
    if (frame.running) heard.hear(state);
    game.view?.draw(state, aim, frame);
  },
  press(state, { x, key }) {
    if (hand.busy(key)) return;
    if (!key) {
      Object.assign(aim, { x, cursor: -1 });
      hand.press(game.view.column(x), key);
    } else {
      aim.cursor = clamp((aim.cursor < 0 ? (COLS - 1) / 2 : aim.cursor) + (ARROWS[key] ?? 0), 0, COLS - 1);
      if (key == 'Space') hand.press(aim.cursor, key);
      else hand.move(aim.cursor);
    }
  },
  move(state, { x, key }) {
    if (hand.busy(key)) return;
    aim.x = x;
    hand.move(game.view.column(x));
  },
  release(state, { x, key }) {
    if (key in ARROWS || hand.busy(key)) return;
    if (!key) hand.move(game.view.column(x));
    hand.release();
  },
  drop: state => hand.drop(state),
  renew() {
    aim.cursor = -1;
  },
});
const wet = game.meter(game.t.wet), dawn = game.meter(game.t.time);
