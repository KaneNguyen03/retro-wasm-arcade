import { play, write } from '../../play.js';
import { NEWS, NIGHT, SLEEP, TICKS, create, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { ARROWS, torch } from './torch.js';
import { idle } from './view.js';
import { voices } from './voices.js';

const CSS = `
:root { --wall: #aebfe0 }
body { background: #131a33 }
@media (min-aspect-ratio: 1/1) { #words { justify-self: start; justify-items: start; max-width: 250px; text-align: left } }
`;
const LIFT = matchMedia('(pointer: coarse)').matches ? 44 : 0;
const READ = 5 * TICKS;
const NOTES = ['bite', 'shy', 'worn', 'chain', 'moth'];

const heard = voices(), light = torch();
const fill = (meter, share, color) => { meter.fill.style.cssText = `width: ${100 * share}%; background: ${color}`; };
let learned = false;

const game = play({
  id: 'bat_muoi',
  text: TEXT,
  css: CSS,
  stage,
  keys: ['Space', ...Object.keys(ARROWS)],
  create: (seed, { round }) => create(seed, round),
  tick(state) {
    step(state, light.next());
    if (state.event) heard.play(state.event);
    if (state.caught) learned = true;
    if (NOTES.includes(state.event)) game.note(game.t[state.event]);
    if (!state.ended) return;
    light.drop();
    heard.play(state.ended);
  },
  score: state => state.score,
  result: state => ({ title: game.t[state.ended], lines: [[game.t.night, state.round], [game.t.caught, state.caught], [game.t.scoreName, state.score]] }),
  hud(state) {
    const left = NIGHT - state.tick;
    fill(sleep, state.sleep / SLEEP, state.sleep > SLEEP / 3 ? '#5f8fd0' : '#d9574a');
    fill(dawn, left / NIGHT, '#e2a83a');
    write(dawn.name, `${game.t.time} ${Math.ceil(left / TICKS)}`);
    const fresh = Object.keys(NEWS).find(name => NEWS[name] == state.round);
    const hint = state.ended || game.noted ? '' : fresh && state.tick < READ ? game.t.nights[fresh] : learned ? '' : game.t.hint;
    return { count: `${state.score} ${game.t.score}`, hint };
  },
  draw(state, frame) {
    if (frame.running) heard.hear(state);
    game.view?.draw(state, game.started ? light.beam : idle(frame.time, game.calm), frame);
  },
  press(state, { x, y, key }) {
    if (key) light.key(key);
    else light.point(game.view.point(x, y - LIFT));
  },
  move: (state, { x, y }) => light.point(game.view.point(x, y - LIFT)),
  release(state, { key }) {
    if (key) light.lift(key);
    else light.off();
  },
  drop: () => light.letGo(),
  renew: () => light.renew(),
});
const sleep = game.meter(game.t.sleep), dawn = game.meter(game.t.time);
