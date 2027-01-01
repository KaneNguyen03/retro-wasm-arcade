import { play, write } from '../../play.js';
import { hear } from './hear.js';
import { DUSK, STRANDS, TICKS, create, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { alarm, hint, zone } from './view.js';
import { voices } from './voices.js';

const CSS = `
:root { --wall: #bfe4f7 }
body { background: linear-gradient(#bfe4f7, #9fcbd0) }
#top .mark { width: 8px; border-radius: 3px }
`;
const percent = share => `${Math.round(1000 * share) / 10}%`;

const worn = new Map();
const dress = (node, css) => {
  if (worn.get(node) == css) return;
  worn.set(node, css);
  node.style.cssText = css;
};

const heardBy = voices();

const game = play({
  id: 'thu_len_dieu',
  text: TEXT,
  css: CSS,
  stage,
  create: seed => create(seed),
  score: state => state.score,
  result: state => ({ title: t[state.ended], lines: [[t.height, state.score]] }),
  tick(state) {
    step(state, game.held);
    for (const event of state.events) {
      if (event == 'letter') heardBy.letter(state.row);
      else heardBy.play(event);
      if (t[event] && !state.ended) game.note(t[event]);
    }
    if (state.ended) heardBy.play(state.ended);
  },
  hud(state) {
    const { low, high, now } = zone(state);
    dress(string.fill.parentElement, `background: linear-gradient(90deg, #f2a48c ${percent(low)}, #8fd08a ${percent(low)}, #8fd08a ${percent(high)}, #f2a48c ${percent(high)})`);
    dress(string.fill, `margin-left: calc((100% - 8px) * ${now}); background: ${alarm(state).share > .3 ? '#c22a1c' : '#07060c'}`);
    dress(left.fill, `width: ${percent(1 - state.tick / DUSK)}; background: #3f97d6`);
    write(left.name, `${t.left} ${Math.ceil((DUSK - state.tick) / TICKS)}`);
    return { count: `${state.score} m · ${t.hits} ${state.frays}/${STRANDS}`, hint: game.noted ? '' : t[hint(state)] ?? '' };
  },
  draw(state, { running, ms, time, whole }) {
    if (running) heardBy.hear(hear(state));
    game.view?.draw(state, game.held, time, ms / 1000, whole);
  },
});

const { t } = game;
const string = game.meter(t.string), left = game.meter(t.left);
string.fill.className = 'mark';
