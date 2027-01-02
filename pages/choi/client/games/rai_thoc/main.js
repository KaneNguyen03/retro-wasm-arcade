import { el, play, write } from '../../play.js';
import { DUSK, PLOTS, TICKS, create, owner, step } from './rules.js';
import { stage } from './stage.js';
import { TEXT } from './text.js';
import { PLOT, centre, fill, finalScore, foresee, lesson, plotLabel, rightward, verdict, wayLabel } from './view.js';
import { play as sing } from './voices.js';

const HINT = 62, ARROWS = 64, HURRY = 10 * TICKS;
const CSS = `
:root { --wall: #cfe6a8 }
body { background: #9acb6a }
#field { position: fixed; inset: 0; pointer-events: none }
#field[hidden], #field [hidden] { display: none }
#field > * { position: absolute; left: 0; top: 0; margin: 0 }
#field button { border: 2.5px solid transparent; border-radius: 10px; background: none; color: #07060c; font: inherit; pointer-events: auto }
#field button:focus-visible { outline: 3px solid #3f97d6; outline-offset: -3px }
#field .plot { display: flex; align-items: end; padding: 3px }
#field .plot span { min-width: 22px; padding: 0 4px; border-radius: 7px; background: #fff7df; font-size: 14px; text-align: center }
#field .plot span:empty { display: none }
#field .plot[aria-pressed=true] { border-color: #fff7df; background: rgba(255, 247, 223, .25) }
#field .way { width: 60px; height: 52px; border-color: #07060c; font-size: 22px }
#field .left { background: #ffb27a }
#field .right { background: #cdbcff }
#field .sign, #field .steps { padding: 1px 6px; border: 2px solid #07060c; border-radius: 8px; font-size: 13px; line-height: 1.3; white-space: nowrap }
#field .steps { background: #fff7df }
`;
const SIDES = [[-1, 'left', '←'], [1, 'right', '→']];

let picked = -1, wish = null, focused = null;

const game = play({
  id: 'rai_thoc',
  text: TEXT,
  css: CSS,
  stage,
  create: (seed, { round, two }) => create(seed, round, two),
  score: finalScore,
  result: state => verdict(t, state),
  pair: true,
  renew() {
    picked = -1;
    wish = null;
  },
  press(state, at) {
    if (!at.key) picked = -1;
  },
  drop() {
    focused = field.contains(document.activeElement) ? document.activeElement : null;
  },
  tick(state) {
    const { kind, n, bird } = state.beat;
    step(state, wish);
    wish = null;
    if (state.event) sing(state.event, state);
    if (state.event == 'reap') game.note(fill(t.reaped, { n }));
    if (state.event == 'eat') game.note(fill(bird ? t.ateToo : t.ate, { n }));
    if (kind == 'think' && state.beat.kind != 'think') picked = -1;
    if (state.ended) sing(state.winner == 1 && !state.two ? 'lost' : 'won', state);
  },
  hud(state) {
    meters.forEach(({ name, fill: bar }, seat) => {
      const on = !state.ended && state.turn == seat, late = state.left < HURRY;
      write(name, `${(state.two ? t.rows : [t.you, t.bot])[seat]} ${state.barn[seat]}`);
      name.parentNode.style.background = on ? '#ffe9a3' : '';
      bar.style.cssText = `width: ${on && state.beat.kind == 'think' ? 100 * state.left / state.span : 0}%; background: ${late ? '#c8640f' : '#4fa35a'}`;
    });
    return {
      count: `${t.round} ${game.round} · ${DUSK - state.turns} ${t.turns}`,
      hint: state.ended || game.noted ? '' : lesson(t, state, picked),
    };
  },
  draw(state, { ms, time, whole }) {
    const lines = game.lines.getBoundingClientRect(), top = game.started ? lines.top + HINT : Math.max(lines.bottom, lines.top + HINT);
    const paused = game.started && !state.ended && ms == 0;
    const drawn = game.view?.draw(state, top, innerHeight - ARROWS, ms / 1000, time, whole, paused);
    field.hidden = !drawn || !game.started || !!state.ended || paused;
    if (field.hidden) return;
    lay(state, game.view.onPage);
    if (focused && document.activeElement == field.parentNode) focused.focus();
    focused = null;
  },
});

const { t } = game;
const meters = [t.you, t.bot].map(label => game.meter(label));
const field = game.top.parentNode.insertBefore(document.createElement('div'), game.top);
field.id = 'field';
let now = null;

const mayPick = plot => now && !now.ended && now.beat.kind == 'think' && (now.two || now.turn == 0) && owner(plot) == now.turn && now.plots[plot] > 0;
const button = (className, text, press) => {
  const one = Object.assign(el('button', field, text), { type: 'button', className });
  one.onclick = press;
  return one;
};
const plots = Array.from({ length: PLOTS }, (_, plot) => {
  const box = button('plot', '', event => {
    if (!mayPick(plot)) return;
    picked = picked == plot ? -1 : plot;
    if (picked < 0 || event.detail) return;
    lay(now, game.view.onPage);
    ways[0].focus();
  });
  return { box, count: el('span', box) };
});
const ways = SIDES.map(([side, name, arrow]) => {
  const one = button(`way ${name}`, arrow, event => {
    if (!mayPick(picked)) return;
    wish = { from: picked, way: side * rightward(picked) };
    if (!event.detail) plots[picked].box.focus();
  });
  return one;
});
const tag = className => Object.assign(el('b', field), { className, hidden: true });
const signs = SIDES.map(([, name]) => t.birds.map(() => tag(`sign ${name}`)));
const steps = t.birds.map(() => tag('steps'));
for (const one of [...signs.flat(), ...steps]) one.setAttribute('aria-hidden', 'true');

const label = (node, text) => { if (node.getAttribute('aria-label') != text) node.setAttribute('aria-label', text); };
const put = (node, css) => { if (node.style.cssText != css) node.style.cssText = css; };
const pin = (node, [x, y]) => put(node, `transform: translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%);`);

function lay(state, onPage) {
  now = state;
  if (!mayPick(picked)) picked = -1;
  plots.forEach(({ box, count }, plot) => {
    const [x, , z] = centre(plot), left = onPage([x - PLOT.wide / 2, 0, z])[0], right = onPage([x + PLOT.wide / 2, 0, z])[0], high = onPage([x, 0, z - PLOT.deep / 2])[1], low = onPage([x, 0, z + PLOT.deep / 2])[1];
    put(box, `transform: translate(${Math.round(left)}px, ${Math.round(high)}px); width: ${Math.round(right - left)}px; height: ${Math.round(low - high)}px;`);
    write(count, state.plots[plot] || '');
    label(box, plotLabel(t, state, plot));
    box.setAttribute('aria-disabled', String(!mayPick(plot)));
    box.setAttribute('aria-pressed', String(picked == plot));
  });
  for (const one of ways) one.hidden = picked < 0;
  const thinks = state.beat.kind == 'think';
  steps.forEach((one, i) => {
    one.hidden = !thinks || picked >= 0 || i >= state.birds.length;
    if (one.hidden) return;
    const [x, , z] = centre(state.birds[i].at);
    write(one, `${state.steps} ${t.steps}`);
    pin(one, onPage([x, 1.3, z]));
  });
  for (const sign of signs.flat()) sign.hidden = true;
  if (picked < 0) return;
  const [x, , z] = centre(picked), far = owner(picked) == 1, [mid, edge] = onPage([x, 0, z + (far ? -1 : 1) * PLOT.deep / 2]), safe = Math.min(innerWidth - 70, Math.max(70, mid));
  SIDES.forEach(([side, name, arrow], s) => {
    const move = { from: picked, way: side * rightward(picked) };
    pin(ways[s], [safe + side * 33, edge + (far ? -32 : 32)]);
    label(ways[s], wayLabel(t, state, move, t[name]));
    foresee(state, move).forEach(({ at, fed }, i) => {
      const sign = signs[s][i], [px, , pz] = centre(at), rows = state.birds.some(one => one.at == at) ? [.25, .65] : [-.5, 0];
      sign.hidden = false;
      write(sign, `${arrow} ${fed ? t.full : t.birds[i]}`);
      pin(sign, onPage([px, 0, pz + rows[s]]));
    });
  });
}
