import { motion, setCalm } from './motion.js';
import { start } from './board.js';
import { forget } from './kit.js';
import { cut, tidy } from './nick.js';
import { createPhoto, idle } from './photo.js';
import { showcase } from './showcase.js';
import * as sound from './sound.js';
import { trays, tickTrays } from './dice.js';
import { rank } from './order.js';
import { ACT, ANY, HOTEL, bits, silent, table } from './rules.js';
import { bots } from './bots.js';
import { friends } from './room.js';
import { DUEL, charmIcon, duelOpen, duelStep, pickOfKey } from './charms.js';
import { openAt } from './quality.js';

export async function boot(theme) {
const { saved: SAVED, defaultPerson, maps: MAPS, worlds, specialVi, props, build, model, names, text: TEXT } = theme;
const { craftColors, craftName, craftOf, crafts, isPerson, peopleOf, personLine, personName, seatColors } = names;
const photo = createPhoto({ build, model });
const boardTheme = { maps: MAPS, worlds, specialVi, props, build, photo };
const fallbackMap = Object.keys(MAPS)[0];

const $ = q => document.querySelector(q);
const el = (tag, name, text) => {
  const e = document.createElement(tag);
  if (name) e.className = name;
  if (text != null) e.textContent = text;
  return e;
};
const TILE = 96, WON = [150, 96];
const css = n => '#' + n.toString(16).padStart(6, '0');
const Q = new URLSearchParams(location.search);
const keep = (key, value) => {
  try {
    if (value === undefined) return localStorage.getItem(SAVED + key);
    localStorage.setItem(SAVED + key, value);
  } catch { return null; }
};

let lang = [Q.get('lang'), keep('lang')].find(x => x == 'vi' || x == 'en') ?? 'vi';
let chosen = [Q.get('speed'), keep('speed')].map(Number).find(x => [1, 2, 4].includes(x)) ?? 1, speed = chosen;
let auto = ['1', 'duel'].includes(Q.get('auto'));
let loud = keep('sound') != 'off';
let count = 4, map = fallbackMap, seats = 4, me = 0, mine = isPerson(keep('person')) ? keep('person') : defaultPerson;
let nick = tidy(Q.get('name') ?? keep('name')), ours = !Q.has('name');
let stage = null, waking = false, flat = false;
let board = null, run = 0, team = [], colors = [], asking = null, log = [], shown = {}, near = '', playing = 0;
let W = 0, H = 0, wide = false;
let online = null, source = null, moving = null, ground = fallbackMap, order = null, owed = [], here = 0, tapped = -1;

const t = (key, ...a) => { const v = TEXT[lang][key]; return typeof v == 'function' ? v(...a) : v; };
const line = (key, ...a) => TEXT[lang].l[key](...a);
const picture = (img, what, w = TILE, h = TILE) => {
  const of = img.dataset.of = [what, w, h].join();
  img.removeAttribute('src');
  (board ?? stage)?.photo(what, w, h, url => { if (img.dataset.of == of) img.src = url; });
};
const face52 = (img, p) => picture(img, team[p], 88, 52);
const money = (n, more = 0) => n >= 1e6 ? +(n / 1e6).toFixed(2 + more) + 'M' : +(n / 1e3).toFixed(more) + 'K';
const apart = list => [0, 1, 2, 3, 4].find(more => new Set(list.map(n => money(n, more))).size == new Set(list).size) ?? 4;
const color = p => css(colors[p]);
const ink = p => { const c = colors[p]; return (c >> 16) * .3 + (c >> 8 & 255) * .6 + (c & 255) * .1 > 150 ? '#07060c' : '#fff'; };
const called = p => online ? online.names[p] : p == me && nick;
const absent = p => online && !(online.mask >>> p & 1);
const name = p => called(p) || personName(team[p]);
const isMe = p => p == me && !auto;
const who = p => isMe(p) && lang == 'vi' && !called(p) ? t('you') : name(p);
const label = p => p == me && !called(p) ? `${t('you')} · ${name(p)}` : name(p);

const bytes = Uint8Array.from(atob($('#rules').textContent.trim()), c => c.charCodeAt(0));
const rules = table((await WebAssembly.instantiate(bytes, {})).instance.exports);
const { X, cur, offers, ladder, group } = rules;

let seed = Q.has('seed') ? +Q.get('seed') * 2654435761 % 2147483647 || 1 : 0;
const random = n => {
  if (!seed) return crypto.getRandomValues(new Uint32Array(1))[0] % n;
  seed = seed * 48271 % 2147483647;
  return Math.floor(seed / 2147483647 * n);
};

class Stop extends Error {}
class Auto extends Error {}
class Ended extends Error {
  constructor(result) { super(); this.result = result; }
}
const check = id => { if (id != run) throw new Stop(); };
const held = () => document.hidden || !online && !$('#menu').hidden;
let waiting = [];
const resume = () => { if (!held()) for (const go of waiting.splice(0)) go(); };
const TO_CHOOSE = 16, THUMB_MS = 500, naps = new Set();
let rushing = null, thumb = false, away = false, sceneAt = Infinity, rushedAt = -THUMB_MS, landed = null;
const nap = ms => new Promise(go => {
  const end = () => { clearTimeout(timer); naps.delete(end); go(); }, timer = setTimeout(end, ms);
  naps.add(end);
});
const calmly = (at = performance.now()) => {
  if (rushing) rushedAt = performance.now();
  rushing = null;
  sceneAt = at;
};
const early = () => performance.now() - rushedAt < THUMB_MS;
const dimmed = c => {
  if (!thumb || !early()) return;
  c.classList.add('early');
  setTimeout(() => c.classList.remove('early'), rushedAt + THUMB_MS - performance.now());
};
const rush = async tapped => {
  if (rushing || !board) return;
  const mine = rushing = {};
  thumb = !!tapped;
  for (const id = run; rushing == mine && id == run && !held();) {
    for (const end of [...naps]) end();
    board.skip();
    tickTrays(9);
    await new Promise(r => setTimeout(r));
  }
  if (rushing == mine) rushing = null;
};
const pause = async (ms, id) => {
  if (!rushing) await nap(ms / speed);
  while (held()) await new Promise(r => waiting.push(r));
  check(id);
};
const still = async id => { for (let n = 0; n < 80 && !board.still(); n++) await pause(40, id); check(id); };
const cue = (key, value) => { if (!rushing) sound.play(key, value); };

const kind = i => board.info[i].kind;
const charmName = c => t('charmNames')[c];
const move = k => t('moves')[k - 1];
const levelName = (i, l) => kind(i) == 'beach' ? t('beach') : l <= 1 ? t('land') : l == HOTEL ? t('hotel') : t('h', l - 1);
const site = i => board.names[i];
const spot = i => kind(i) == 'beach' ? `${site(i)} (${board.info[i].world})` : site(i);

const edge = side => parseFloat(getComputedStyle(document.body).getPropertyValue('--s' + side)) || 0;
const room = () => {
  const s = $('#seats').getBoundingClientRect();
  return wide ? { left: s.right + 6, right: 62 + edge('r'), top: 8 + edge('t'), bot: 8 + edge('b'), foot: 8 + edge('b') } : { left: edge('l'), right: edge('r'), top: s.bottom + 46, bot: Math.max(10 + edge('b'), Math.round(H - s.bottom - 46 - W * .93)), foot: 10 + edge('b') };
};
const layout = () => {
  W = innerWidth;
  H = innerHeight;
  wide = W > H * 1.05;
  document.body.className = wide ? 'wide' : 'tall';
  opening.shape?.();
  if (!board) return;
  document.body.style.setProperty('--under', $('#seats').getBoundingClientRect().bottom + 'px');
  middle.at = '';
  const below = Math.max(0, room().bot - 14 - edge('b'));
  $('#feed').style.height = below + 'px';
  $('#feed').classList.toggle('none', wide || below < 84);
  Object.assign(board.cfg, roomy(), wide ? { rest: 50, low: 40, whole: false } : { rest: 70, low: 50, whole: true });
  board.size(W, H);
  if (board.st.zoom >= .01) {
    const f = roomy();
    middle((f.left + W - f.right) / 2, (f.top + H - f.bot) / 2);
  } else center();
};
addEventListener('resize', layout);
const roomy = () => {
  const c = $('#card'), list = c.classList.contains('list'), open = !c.hidden && !c.classList.contains('order'), free = room();
  if (!wide && !$('#contest').hidden) free.foot = $('#contest').offsetHeight + 14 + edge('b');
  if (!open) return free;
  if (!wide) free.bot = Math.max(free.bot, Math.min(c.offsetHeight + 14, H - free.top - (list ? 150 : 240)));
  else if (list && H < 620) free.right = c.offsetWidth + 72 + edge('r');
  return free;
};
const fit = () => {
  const goal = roomy(), b = board, from = { ...b.cfg }, keys = Object.keys(goal), t0 = performance.now();
  fit.now = goal;
  if (keys.every(k => Math.abs(from[k] - goal[k]) < .01)) return;
  const step = now => {
    if (b != board || fit.now != goal) return;
    const u = motion.calm ? 1 : Math.min(1, (now - t0) / 240), e = u * u * (3 - 2 * u);
    for (const k of keys) b.cfg[k] = from[k] + (goal[k] - from[k]) * e;
    b.draw();
    if (u < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};
const middle = (x, y) => {
  const at = Math.round(x) + ',' + Math.round(y);
  if (middle.at == at) return;
  middle.at = at;
  document.body.style.setProperty('--mx', Math.round(x) + 'px');
  document.body.style.setProperty('--my', Math.round(y) + 'px');
  inside(x, y);
};
const inside = (x, y) => {
  const c = $('#card'), w = c.offsetWidth / 2, h = c.offsetHeight / 2, under = parseFloat(document.body.style.getPropertyValue('--under')) || 0;
  const left = 8 + edge('l') + w, right = W - 8 - edge('r') - w, top = 8 + edge('t') + h, foot = H - 8 - edge('b') - h;
  inside.at = [x, y];
  const away = getComputedStyle($('#seats')).visibility == 'hidden';
  if (away) x = W / 2;
  document.body.style.setProperty('--cx', Math.round(Math.max(left, Math.min(x, right))) + 'px');
  document.body.style.setProperty('--cy', Math.round(Math.max(top, Math.min(wide ? y : Math.max(y, (away ? edge('t') + 8 : under) + 50 + h), foot))) + 'px');
};
new ResizeObserver(() => { if (inside.at) inside(...inside.at); }).observe($('#card'));
const center = () => { const [x, y] = board.center(); middle(x * W, y * H); };

const jot = (text, p) => {
  log.unshift([text, p]);
  log.length = Math.min(log.length, 80);
  feed();
};
const entry = ([text, p]) => {
  const r = el('div', 'row', text);
  r.style.setProperty('--own', color(p));
  return r;
};
const about = i => {
  const q = cur().T[i], o = q.owner, list = [el('b', '', site(i)), el('span', 'dim', board.info[i].world)];
  if (!q.price) list.push(el('span', '', t('special')));
  else if (o < 0) list.push(el('span', '', `${t('free')} · ${t('price')} ${money(q.price)}`), el('span', '', `${t('rent')} ${money(ladder(i, 0)[0].rent)}`));
  else {
    list.push(el('span', '', `${name(o)} · ${levelName(i, q.level)}`), el('span', '', `${t('rent')} ${money(q.rent)}` + (q.level < HOTEL ? ` · ${t('take')} ${money(q.take)}` : '')));
    if (q.level == HOTEL) list.push(el('span', 'dim', t('nohotel')));
    else if (kind(i) == 'land' && o == me) {
      const next = ladder(i, o)[q.level - 1];
      list.push(el('span', '', t('nextlevel', levelName(i, q.level + 1), money(next.cost), money(next.rent))));
    }
  }
  if (kind(i) == 'land') list.push(el('span', 'dim', groupNote(cur(), i, o < 0 ? 0 : o, false)));
  return list;
};
const tint = i => { const o = cur().T[i].owner; return o >= 0 ? color(o) : '#8d97a4'; };
const feed = () => {
  if (!board) return;
  const i = tapped < 0 ? here : tapped, e = el('div'), all = about(i);
  e.id = 'here';
  e.style.setProperty('--own', tint(i));
  e.append(...(tapped < 0 ? all.slice(0, 3) : all));
  $('#feed').replaceChildren(e, ...log.slice(0, 12).map(entry));
};

const seat = p => $('#seats').children[p];
const AIMS = [
  '<path d="M1 6q2-3 4 0t4 0 4 0 2 0M1 11q2-3 4 0t4 0 4 0 2 0" fill="none" stroke="#6fd0f0" stroke-width="2"/>',
  '<path d="M2 14V7l6-5 6 5v7z" fill="#ffc83c"/>',
  '<path d="M.5 11V6.500L4 2.500l3.500 4V11zm8 0V6.500l3.500-4 3.500 4V11zM.5 12.500h15V15H.5z" fill="#8cf08c"/>',
];
const nearly = P => !P.alive ? [] : [P.beaches == 3 && 'bybeach', P.need - P.have == 1 && 'byside', P.lacking == 1 && 'bygroups'].filter(Boolean);
const alarm = (text, p, ms, key) => {
  const e = $('#alarm');
  e.textContent = text;
  e.hidden = false;
  jot(text, p);
  cue(key);
  clearTimeout(e.timer);
  e.timer = setTimeout(() => { e.hidden = true; }, ms);
};
const digest = s => [s.plies, ...s.P.map(P => P.cash)].join();
const hud = () => {
  const s = cur();
  document.body.dataset.game = digest(s);
  document.body.dataset.way = board.way();
  s.P.forEach((P, p) => {
    const e = seat(p), before = shown[p];
    e.classList.toggle('on', playing == p && !s.over);
    e.classList.toggle('dead', !P.alive);
    e.classList.toggle('hot', nearly(P).length > 0);
    e.querySelector('.cash').textContent = P.alive ? money(P.cash) : t('out');
    const aims = [['beaches', P.beaches, 4], ['side', P.have, P.need], ['groups', P.groups, 3]], aim = e.querySelector('.aim');
    aim.querySelectorAll('i').forEach((x, k) => { x.textContent = aims[k].slice(1).join('/'); });
    aim.title = aims.map(([key, have, need]) => `${t(key)} ${have}/${need}`).join(', ');
    aim.setAttribute('aria-label', aim.title);
    const tag = e.querySelector('.tag'), charm = P.alive && P.charm >= 0 ? charmName(P.charm) : '';
    tag.innerHTML = charm && charmIcon(P.charm);
    tag.prepend((P.guard ? '🍀' : '') + (P.flight >= 0 ? '✈' : ''));
    if (charm && p == me) tag.append(el('b', '', charm));
    tag.title = [P.guard ? t('guard') : '', P.flight >= 0 ? t('booked') : '', charm && t('charmof', charm)].filter(Boolean).join(', ');
    tag.setAttribute('role', 'img');
    tag.setAttribute('aria-label', tag.title);
    if (before != null && P.alive && before != P.cash) {
      const d = P.cash - before, f = el('em', d > 0 ? 'up' : 'down', (d > 0 ? '+' : '−') + money(Math.abs(d)));
      e.querySelectorAll('em').forEach(x => x.remove());
      e.append(f);
      f.style.animationDuration = 1.7 / chosen + 's';
      setTimeout(() => f.remove(), 1700 / chosen);
    }
    shown[p] = P.cash;
  });
  const now = s.P.flatMap((P, p) => nearly(P).map(way => p + way)), fresh = now.filter(x => !near.includes(x)), [p] = fresh[0] ?? '';
  near = now.join();
  if (p && !s.over) alarm(t('danger', who(+p), fresh.filter(x => x[0] == p).map(x => t(x.slice(1))).join(', ')), +p, 3600, 'alarm');
};
const coins = (from, to, n) => {
  if (!Array.isArray(from)) cue(from < 0 || to == me ? 'coinIn' : 'coinOut');
  if (motion.calm) return;
  const point = p => {
    if (Array.isArray(p)) return p;
    if (p < 0) return [parseFloat(document.body.style.getPropertyValue('--mx')), parseFloat(document.body.style.getPropertyValue('--my'))];
    const r = seat(p).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  const [x, y] = point(from), [u, v] = point(to), count = Math.min(14, 4 + Math.round(n / 80000));
  for (let i = 0; i < count; i++) {
    const c = el('div', 'coin');
    document.body.append(c);
    c.animate([
      { transform: `translate(${x}px,${y}px) scale(.4)` },
      { transform: `translate(${(x + u) / 2 + (Math.random() - .5) * 120}px,${(y + v) / 2 + 60 + Math.random() * 60}px) scale(1.2)`, offset: .5 },
      { transform: `translate(${u}px,${v}px) scale(.5)` },
    ], { duration: 850 / speed, delay: i * 45 / speed, easing: 'ease-in-out', fill: 'both' }).onfinish = () => c.remove();
  }
};
const pop = (i, text, tone = '#ffd23a') => {
  const others = [...document.querySelectorAll('.pop')], [x, y] = board.xy(i, 4.2), e = el('div', 'pop', text);
  const left = Math.max(70, Math.min(W - 70, x * W));
  let top = Math.max(60, y * H);
  const step = top < H / 4 ? 8 : -8;
  e.style.color = tone;
  document.body.append(e);
  const meets = o => Math.abs(o.offsetLeft - left) < (o.offsetWidth + e.offsetWidth) / 2 && Math.abs(o.offsetTop - top) < (o.offsetHeight + e.offsetHeight) / 2;
  for (let n = 0; n < 40 && others.some(meets); n++) top += step;
  e.style.left = left + 'px';
  e.style.top = top + 'px';
  e.style.animationDuration = 1.6 / chosen + 's';
  setTimeout(() => e.remove(), 1600 / chosen);
};
const prices = (quiet, only) => {
  const s = cur();
  s.T.forEach((q, i) => {
    if (!q.price || only != null && i != only) return;
    const up = s.sets >>> i & 1 || s.fest == i;
    if (q.owner < 0) board.price(i, money(q.price), 'buy', quiet);
    else board.price(i, money(q.rent), s.block == i ? 'none' : up ? 'up' : 'rent', quiet);
  });
};
const sync = quiet => {
  const s = cur();
  s.T.forEach((q, i) => { if (q.price) board.own(i, q.owner, q.owner < 0 ? 0 : q.level - 1, quiet); });
  if (s.fest != shown.fest || s.boost != shown.boost) board.host(s.fest, s.boost);
  else if (s.fest >= 0) board.host(s.fest, s.boost, true);
  if (s.block != shown.block) board.block(s.block);
  Object.assign(shown, { fest: s.fest, boost: s.boost, block: s.block });
  prices(quiet);
};

const banner = (text, p, ms = 2600) => {
  const e = $('#flash');
  owed = owed.filter(([said]) => said != text);
  if (!log[0]?.[0].endsWith(text)) jot(text, p);
  e.style.setProperty('--own', color(p));
  e.style.setProperty('--on', ink(p));
  face52($('#fi'), p);
  $('#ft').textContent = text;
  e.hidden = false;
  e.classList.remove('in');
  void e.offsetWidth;
  e.classList.add('in');
  clearTimeout(e.timer);
  e.timer = setTimeout(() => { e.hidden = true; }, ms / chosen);
};

const HOUSE = '<path d="M2 12 12 3l10 9v10H2z" fill="currentColor" stroke="#07060c" stroke-width="2" stroke-linejoin="round"/>';
const INN = '<path d="M3 22V5h18v17z" fill="currentColor" stroke="#07060c" stroke-width="2"/><path d="M7 8h3v3H7zm7 0h3v3h-3zm-7 5h3v3H7zm7 0h3v3h-3zm-4 5h4v4h-4z" fill="#07060c"/><path d="m12 0 1.4 2.8 3 .4-2.2 2.1.6 3L12 6.900 9.200 8.300l.6-3L7.600 3.200l3-.4z" fill="#ffd23a" stroke="#07060c"/>';
const WAVE = '<path d="M1 9q4-5 8 0t8 0 6 0v12H1z" fill="currentColor" stroke="#07060c" stroke-width="2" stroke-linejoin="round"/>';
const steps = ({ at, seat, have, next }) => {
  const sea = kind(at) == 'beach', box = el('div', 'steps');
  box.style.setProperty('--own', color(seat));
  ladder(at, seat).forEach((x, n) => {
    const e = el('div', n + 1 == next ? 'next' : n + 1 <= have ? 'have' : '');
    e.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${sea ? WAVE : n == 3 ? INN : HOUSE}${sea || n == 3 ? '' : `<text x="12" y="19.500" text-anchor="middle" font-size="11" fill="#07060c">${n + 1}</text>`}</svg>`;
    e.append(el('b', '', sea ? t('nth', n + 1) : n == 3 ? t('hotel') : t('h', n + 1)));
    if (!sea) e.append(el('span', '', `${t('price')} ${money(x.cost)}`));
    e.append(el('span', 'rent', `${t('rent')} ${money(x.rent)}`));
    if (n + 1 == next || n + 1 == have) e.append(el('u', '', n + 1 == next ? t('next') : t('now')));
    box.append(e);
  });
  return box;
};
const show = ({ p, verb, title, sub, note, warn, art, ladder: rungs, dice, result, rows = [], tiles, back }) => {
  const c = $('#card'), b = el('div', 'body'), head = el('header'), text = el('div');
  document.querySelectorAll('.pop').forEach(e => e.remove());
  c.hidden = false;
  c.className = 'mid' + (tiles ? ' list' : '') + (art != null ? ' drawn' : '');
  c.style.setProperty('--own', color(p));
  c.style.setProperty('--on', ink(p));
  const face = el('img');
  face52(face, p);
  face.alt = '';
  text.append(el('b', '', label(p)), el('span', '', verb));
  head.append(face, text);
  if (art != null) {
    const drawn = el('img', 'art');
    picture(drawn, art);
    drawn.alt = '';
    b.append(drawn);
  }
  const words = el('div', 'words');
  if (title) words.append(el('h3', '', title));
  if (sub) words.append(el('p', '', sub));
  if (warn) words.append(el('p', 'warn', warn));
  b.append(words);
  if (dice) b.append(dice);
  if (rungs) b.append(steps(rungs));
  if (note) b.append(el('p', 'note', note));
  if (result) b.append(el('p', 'result', result));
  const list = el('div', 'rows');
  const add = (box, r, more) => {
    const e = el('button', r.main ? 'main' : '');
    e.append(el('b', '', r.label));
    if (r.note) e.append(el('span', '', r.note));
    e.dataset.v = r.v;
    more?.(e);
    box.append(e);
  };
  if (tiles) {
    list.append(el('p', 'note', t('tapmap')));
    const grid = el('div', 'grid');
    for (const q of tiles) add(grid, { v: q.v, label: spot(q.i), note: q.note }, e => {
      e.dataset.i = q.i;
      e.style.setProperty('--w', q.own >= 0 ? color(q.own) : '#8d97a4');
      e.onpointerenter = () => board.mark(q.i);
      e.onpointerleave = () => board.mark(asking?.pin ?? -1);
    });
    list.append(grid);
  }
  for (const r of [...rows, ...(back ? [back] : [])]) add(list, r);
  c.replaceChildren(head, b, list);
  c.classList.remove('in');
  void c.offsetWidth;
  c.classList.add('in');
  c.scrollTop = 0;
  board.offer((tiles || []).map(q => q.i));
  $('#peek').hidden = true;
  board.mark(-1);
  fit();
  return c;
};
const hide = () => { $('#card').hidden = true; board.offer([]); board.mark(-1); fit(); };
const settle = () => {
  for (const e of $('#card').querySelectorAll('.rows > *, .note, .warn')) e.remove();
  $('#card').classList.remove('list');
  board.offer([]);
  board.mark(-1);
};
const ask = spec => new Promise((done, stop) => {
  calmly();
  const c = show(spec), go = spec.confirm && c.querySelector('.rows > button.main');
  const end = f => v => { asking = null; sceneAt = performance.now(); if (spec.stay && f == done) settle(); else hide(); cue('tap'); f(v); };
  const pick = (v, keyed) => {
    const q = go && spec.tiles.find(q => q.v == v);
    if (!q) return end(done)(v);
    for (const e of c.querySelectorAll('[data-i]')) e.setAttribute('aria-pressed', e.dataset.i == q.i);
    go.removeAttribute('aria-disabled');
    go.dataset.v = v;
    go.replaceChildren(el('b', '', spec.confirm(q.i)), el('span', '', q.note));
    board.offer(spec.tiles.map(x => x.i), [q.i]);
    board.mark(asking.pin = q.i);
    if (keyed) go.focus({ preventScroll: true });
    cue('tap');
  };
  if (go) {
    go.setAttribute('aria-disabled', 'true');
    for (const e of c.querySelectorAll('[data-i]')) e.setAttribute('aria-pressed', 'false');
  }
  const opened = performance.now();
  dimmed(c);
  asking = { done: pick, auto: () => end(stop)(new Auto()), tiles: spec.tiles || [], keys: spec.keys };
  for (const e of c.querySelectorAll('button')) e.onclick = press => {
    if (!asking || early() || press.detail > 1 && performance.now() - opened < 400) return;
    if (e.getAttribute('aria-disabled') == 'true') cue('stop');
    else if (e.dataset.i) pick(+e.dataset.v, press.detail == 0);
    else end(done)(+e.dataset.v);
  };
  (c.querySelector(spec.focus ? `button[data-v="${spec.focus}"]` : 'button.main:not([aria-disabled="true"])') ?? c.querySelector('button'))?.focus({ preventScroll: true });
});
$('#card').onkeydown = e => {
  const v = asking?.keys?.(e);
  if (v && !e.repeat && !early()) asking.done(v);
};
const askPick = (s, seat, back) => {
  const foe = seat == s.turn ? s.duel : s.turn;
  const asked = ask({
    p: seat, verb: t('duelpick'), title: t('duelwith', name(foe)), sub: t('duelsub', charmName(s.P[seat].charm), charmName(s.P[foe].charm)), keys: pickOfKey,
    rows: [1, 2, 3].map(k => ({ v: k, label: `${k} · ${move(k)}`, note: t('moveNotes')[k - 1], main: k == 1 })), back: back ? { v: 0, label: t('duelback') } : null,
  });
  $('#card').classList.add('duel');
  return asked;
};
const watch = async (spec, choice, id) => {
  const c = show(spec);
  for (const e of c.querySelectorAll('button')) e.tabIndex = -1;
  c.classList.add('watch');
  await pause(160 * speed / chosen, id);
  c.querySelector(`button[data-v="${choice}"]`)?.classList.add('picked');
  cue('tap');
  await pause(240 * speed / chosen, id);
  hide();
};

const tileRow = (s, i, v) => {
  const q = s.T[i];
  return { i, v, own: q.owner, note: q.owner < 0 ? `${t('price')} ${money(q.price)}` : `${levelName(i, q.level)} · ${t('rent')} ${money(q.rent)}` };
};
const describe = (s, o) => ({
  [ACT.reward]: () => t('get', money(o.cost)),
  [ACT.build]: () => t('raise', levelName(o.at, o.level), site(o.at), money(o.cost)),
  [ACT.host]: () => t('hostit', site(o.at), money(o.rent)),
  [ACT.skip]: () => t('stay'),
}[o.act]?.() ?? '');
const groupNote = (s, at, seat, buying) => {
  const list = group(at), have = list.filter(i => s.T[i].owner == seat || buying && i == at).length, names = list.map(site).join(', ');
  return have == list.length ? t('groupdone', names, s.P[seat].groups + (s.sets >>> at & 1 ? 0 : 1)) : t('groupleft', names, have, list.length);
};
const owing = (s, p, bill, dead = 'dead', short = 'short') => {
  const lack = bill - s.P[p].cash, sale = s.T.reduce((sum, x) => sum + (x.owner == p ? x.sale : 0), 0);
  return lack > sale ? t(dead) : lack > 0 ? t(short, money(lack)) : '';
};
const question = (s, L) => {
  const p = s.turn, P = s.P[p], at = P.at, q = s.T[at], find = c => L.find(o => o.c == c), one = find(1);
  const base = { p, verb: t('stops'), title: site(at), sub: board.info[at].world };
  if (at == 8) {
    if (silent(s)) return null;
    const ferry = find(2), left = t(P.stuck ? 'islew' : 'islelast', P.stuck);
    return { ...base, verb: t('stuckat'), title: t('isle'), sub: left, warn: ferry ? '' : t('islepoor'), rows: [
      ...(ferry ? [{ v: 2, label: t('ferry', money(ferry.cost)), note: t('ferryto', ferry.at - at, spot(ferry.at)), main: 1 }] : []),
      { v: 1, label: t('wait') },
    ] };
  }
  if (at == 10 || at == 30) return { ...base, title: t('tax'), sub: t('taxw'), warn: owing(s, p, one.cost), rows: [{ v: 1, label: t('paytax', money(one.cost)), main: 1 }] };
  if (at == 24) {
    const ticket = find(3);
    return { ...base, title: t('air'), sub: t('airw'), warn: ticket ? '' : t(P.cash < 50000 ? 'airpoor' : 'airfull'), rows: [
      ...(ticket ? [{ v: 3, label: t('ticket', money(ticket.cost)), main: 1 }] : []),
      { v: 1, label: t('stay') },
    ] };
  }
  if (!q.price) return null;
  const sea = kind(at) == 'beach';
  if (q.owner >= 0 && q.owner != p) {
    const take = find(4);
    const why = q.level == HOTEL ? t('nohotel') : take ? '' : t('notake', money(q.take), money(q.take - P.cash));
    return {
      ...base, sub: `${t('of', name(q.owner))}${s.fest == at ? ` · ×${s.boost}` : ''}`,
      ladder: { at, seat: q.owner, have: sea ? s.P[q.owner].beaches : q.level - 1 },
      note: [why, s.sets >>> at & 1 ? groupNote(s, at, q.owner) : ''].filter(Boolean).join('\n'),
      warn: owing(s, p, one.cost),
      rows: [
        { v: 1, label: one.cost ? t('pay', money(one.cost)) : t('norent'), note: one.cost ? t('lose') : '', main: 1 },
        ...(take ? [{ v: 4, label: t('takeit', money(take.cost)), note: take.wins ? t('wins') : t('winit', money(q.rent), money(q.value), money(q.take - q.rent - q.value)) }] : []),
        ...(duelOpen(s) ? [{ v: DUEL, label: t('duel'), note: [t('duelnote', charmName(P.charm), charmName(s.P[s.duel].charm)), owing(s, p, s.duelRent, 'dueldead', 'duelshort')].filter(Boolean).join(' ') }] : []),
      ],
    };
  }
  const yours = q.owner == p, have = sea ? P.beaches : yours ? q.level - 1 : 0, next = have + 1;
  const spec = { ...base, sub: yours ? t('ofyou') : `${board.info[at].world} · ${t('free')}`, ladder: { at, seat: p, have, next: sea && yours || next > 4 ? 0 : next }, note: sea ? t('beachrule') : `${t('once')}\n${groupNote(s, at, p, one.act != ACT.skip)}` };
  if (one.act == ACT.skip) return { ...spec, ladder: { ...spec.ladder, next: 0 }, warn: sea && yours ? '' : next > 4 ? t('full') : t('poor', money(ladder(at, p)[sea ? 0 : have].cost)), rows: [{ v: 1, label: t(yours ? 'keepit' : 'skip') }] };
  const label = sea ? t('buybeach', money(one.cost)) : t(yours ? 'build' : 'buy', levelName(at, one.level), money(one.cost));
  return { ...spec, rows: [{ v: 1, label, note: one.wins ? t('wins') : t('rentafter', money(one.rent)), main: 1 }, { v: 2, label: t(yours ? 'keepit' : 'skip') }] };
};
const places = (s, L) => {
  const p = s.turn, at = s.P[p].at, far = L.filter(o => [ACT.build, ACT.host].includes(o.act) && o.at != at);
  const spec = { p, verb: t('stops') };
  if (at == 0) return { ...spec, title: t('start'), sub: t('startw'), tiles: far.map(o => ({ i: o.at, v: o.c, own: p, note: `${levelName(o.at, o.level)} · ${money(o.cost)}` })), back: { v: 1, label: t('get', '100K') } };
  return { ...spec, title: t('fair'), sub: far.length ? t('fairw', s.nextFest) : s.T.some((q, i) => q.owner == p && kind(i) == 'land') ? t('fairpoor') : t('fairnone'), tiles: far.map(o => ({ i: o.at, v: o.c, own: p, note: `${t('rent')} ${money(s.T[o.at].rent)} → ${money(o.rent)}` })), back: { v: 1, label: t('skip') } };
};

async function choose(s, L) {
  const p = s.turn, P = s.P[p], at = P.at;
  if (s.card >= 0) return useCard(s);
  if (at == 0 || at == 16) {
    const spec = places(s, L);
    if (!spec.tiles.length) {
      await ask({ ...spec, tiles: null, back: null, rows: [{ ...spec.back, main: 1 }] });
      return [1, ANY, ANY];
    }
    return [await ask(spec), ANY, ANY];
  }
  const spec = question(s, L);
  for (;;) {
    const c = spec ? await ask(spec) : 1;
    if (c != DUEL) return [c, ANY, ANY];
    const mine = await askPick(s, p, true);
    if (mine) return [DUEL, mine, ANY];
    spec.focus = DUEL;
  }
}
async function useCard(s) {
  const p = s.turn, n = s.card, [title, sub] = TEXT[lang].c[n], spec = { p, verb: t('draws'), art: n, title, sub };
  const seatRows = () => bits(s.aims).map(o => ({ v: o, label: name(o), note: `${t('worth')} ${money(s.P[o].worth)}` }));
  let target = ANY;
  cue('card');
  if (n == 5 || n == 7 && !s.P[p].guard) await ask({ ...spec, stay: 1, rows: [{ v: 1, label: t('use'), main: 1 }] });
  else if (n == 7 || !s.aims) await ask({ ...spec, stay: 1, warn: t('none'), rows: [{ v: 1, label: t('get', '150K'), main: 1 }] });
  else if (n == 2 || n == 3 || n == 4) {
    target = await ask({ ...spec, stay: 1, note: t('who'), rows: seatRows() });
  } else target = await ask({ ...spec, art: H > (wide ? 620 : 760) ? n : null, tiles: bits(s.aims).sort((a, b) => s.T[b].rent - s.T[a].rent || a - b).map(i => tileRow(s, i, i)) });
  return [1, target, ANY];
}
const selling = ({ seat: p, bill, short, pick }) => new Promise((done, stop) => {
  calmly();
  const s = cur(), mine = s.T.map((_, i) => i).filter(i => s.T[i].owner == p).sort((a, b) => s.T[a].sale - s.T[b].sale || a - b);
  const chosen = new Set(), c = show({
    p, verb: t('sells'), title: t('sellwhich'), sub: (s.turn == p ? '' : t('byinvitation', name(s.turn), TEXT[lang].c[s.card][0]) + ' ') + t('owe', money(bill), money(s.P[p].cash)),
    tiles: mine.map(i => ({ i, v: i, own: p, note: `${levelName(i, s.T[i].level)} · +${money(s.T[i].sale)}` })),
    rows: [{ v: 'auto', label: t('pickforme') }, { v: 'sell', label: '', main: 1 }],
  });
  const main = c.querySelector('button.main'), meter = el('div', 'meter'), fill = el('i'), text = el('b');
  meter.append(fill, text);
  c.classList.add('sale');
  c.querySelector('.grid').after(meter);
  fit();
  const draw = () => {
    const sum = [...chosen].reduce((n, i) => n + s.T[i].sale, 0), left = Math.max(0, short - sum);
    for (const e of c.querySelectorAll('[data-i]')) e.setAttribute('aria-pressed', chosen.has(+e.dataset.i));
    fill.style.width = Math.min(100, sum / short * 100) + '%';
    meter.classList.toggle('full', !left);
    text.textContent = `${money(sum)} / ${money(short)}`;
    main.disabled = left > 0;
    main.firstChild.textContent = left ? t('stillshort', money(left)) : t('sellnow', chosen.size, money(bill));
    board.offer(mine, [...chosen]);
  };
  const toggle = i => { if (!chosen.delete(i)) chosen.add(i); cue('tap'); draw(); };
  const end = (f, v) => { asking = null; hide(); cue('tap'); f(v); };
  asking = { done: toggle, auto: () => end(stop, new Auto()), tiles: mine.map(i => ({ i, v: i })) };
  for (const e of c.querySelectorAll('[data-i]')) e.onclick = () => toggle(+e.dataset.i);
  c.querySelector('[data-v="auto"]').onclick = () => { chosen.clear(); for (const i of bits(pick)) chosen.add(i); cue('tap'); draw(); };
  main.onclick = () => early() || end(done, [...chosen].reduce((m, i) => m | 1 << i, 0));
  dimmed(c);
  draw();
  c.querySelector('[data-i]').focus({ preventScroll: true });
});
async function showChoice(s, L, c, id) {
  const p = s.turn, at = s.P[p].at, o = L.find(x => x.c == c);
  if (s.card >= 0) {
    const [title, sub] = TEXT[lang].c[s.card];
    show({ p, verb: t('draws'), art: s.card, title, sub });
    cue('card');
    await pause(450, id);
  } else if (at == 0 || at == 16) {
    const { title, sub } = places(s, L);
    await watch({ p, verb: t('stops'), title, sub, rows: [{ v: c, label: describe(s, o) }] }, c, id);
  } else {
    const spec = question(s, L);
    if (spec) await watch(spec, c, id);
  }
}

async function contest(p, o, win, prize, id, picks) {
  const box = $('#contest'), left = [100, 100], won = win > 0 ? p : o;
  const sides = [p, o].map(q => {
    const e = el('div', 'side'), face = el('img'), bar = el('i');
    e.style.setProperty('--own', color(q));
    e.style.setProperty('--on', ink(q));
    face52(face, q);
    face.alt = '';
    bar.append(el('u'));
    e.append(face, el('b', '', name(q)), bar);
    return e;
  });
  picks?.forEach((text, k) => sides[k].append(el('span', 'pick', text)));
  $('#flash').hidden = true;
  box.className = '';
  box.replaceChildren(sides[0], el('strong', '', '&'), sides[1]);
  box.hidden = false;
  fit();
  const judge = () => {
    sides.forEach((e, k) => {
      const mine = win && (k ? o : p) == won;
      e.classList.add(!win ? 'even' : mine ? 'won' : 'second');
      e.append(el('em', '', t(!win ? 'even' : mine ? 'victory' : 'second')));
    });
    box.append(el('p', '', prize));
    box.classList.add('over');
    cue('verdict');
  };
  try {
    await board.contest(p, o, win, t('cheers'), (k, big) => {
      if (big) judge();
      left[k] = big ? 0 : Math.max(12, left[k] - 38);
      sides[k].querySelector('u').style.width = left[k] + '%';
      sides[k].getAnimations().forEach(x => x.cancel());
      if (!motion.calm) sides[k].animate([{ translate: '-9px 0' }, { translate: '8px 0' }, { translate: '-4px 0' }, { translate: '0 0' }], { duration: 240 / speed });
    }, picks ? 1 : .55);
    check(id);
    if (!win) judge();
    else if ([p, o].some(isMe) && !isMe(won)) cue('lost');
    await pause(motion.calm || !win ? 1300 : picks ? 450 : 250, id);
  } finally { if (id == run) { box.hidden = true; fit(); } }
}

const tell = (p, key, ...a) => banner(line(key, ...a), p);
const point = async (i, id) => { board.offer([i], [i]); cue('aim'); await pause(350, id); board.offer([]); };
async function played(a, s, id) {
  const { card: n, target: o, hit, from, to, amount, lot } = s.D, p = s.R.seat, r = TEXT[lang].r;
  const result = hit == 0 ? r.miss(who(p))
    : hit == 2 ? r.ward(who(n == 1 || n == 6 ? a.T[o].owner : o))
      : n == 3 ? r[3](who(p), who(o), site(lot), money(amount))
        : n == 4 ? from < 0 ? r.tie : r[4](who(to), who(from))
          : n == 5 ? r[5](who(p), who(o), money(amount))
            : r[n](who(p), n == 2 ? who(o) : site(o));
  const [title] = TEXT[lang].c[n];
  const c = $('#card'), text = n == 4 && hit == 1 ? `${name(p)} & ${name(o)}` : result;
  jot(`${title}: ${result}`, p);
  if (c.hidden && isMe(p)) banner(result, p);
  else {
    if (c.hidden) show({ p, verb: t('draws'), art: n, title });
    settle();
    c.querySelector('.body').append(el('p', 'result', text));
  }
  cue(hit == 2 ? 'clash' : 'turn');
  await pause(c.hidden ? 300 : 700, id);
  hide();
  if (hit == 0) { coins(-1, p, amount || 15e4); hud(); await pause(250, id); return; }
  if (hit == 2) return;
  if (n == 0) { board.aim(o, p); cue('aim'); await pause(250, id); await board.fly(p, o); check(id); board.aim(-1); await board.arrive(o, p); board.out(); }
  else if (n == 1) { await point(o, id); await board.remake(o, a.T[o].owner, s.T[o].level - 1); board.out(); }
  else if (n == 2) { board.aim(8, o); cue('stop'); await board.fly(o, 8); check(id); board.aim(-1); await board.arrive(8, o); board.out(); }
  else if (n == 3) {
    board.aim(lot, o);
    cue('aim');
    await pause(250, id);
    await board.fly(o, lot);
    check(id);
    board.aim(-1);
    await board.arrive(lot, o);
    check(id);
    if (amount || a.T[lot].rent) await lose(a, s, id, o, p, lot, amount);
    board.out();
  }
  else if (n == 4) {
    await contest(p, o, from < 0 ? 0 : to == p ? 1 : -1, from < 0 ? t('nobody') : `+${money(amount)}`, id);
    banner(result, p);
    if (from >= 0) coins(from, to, amount);
    hud();
    board.out();
  } else if (n == 5) coins(from, to, amount);
  else if (n == 6) { await point(o, id); board.look(o); await pause(300, id); cue('stop'); sync(); await pause(500, id); board.out(); }
  else if (n == 7) cue('crown');
  else if (n == 8) { await point(o, id); await board.build(o, p, s.T[o].level - 1); pop(o, levelName(o, s.T[o].level).toUpperCase()); board.out(); }
  check(id);
}
async function sellOff(a, s, id, p = s.R.seat) {
  const list = bits(s.R.sold), near = list.length < 3;
  if (!list.length) return;
  let cash = a.P[p].cash;
  tell(p, 'sold', who(p), list.map(spot).join(', '));
  board.out();
  await still(id);
  board.offer(a.T.map((_, i) => i).filter(i => a.T[i].owner == p), list);
  cue('aim');
  await pause(isMe(p) ? 300 : 600, id);
  board.offer([]);
  const one = async i => {
    await board.sell(i, t('sale'), near);
    check(id);
    cash += a.T[i].sale;
    board.price(i, money(s.T[i].price), 'buy');
    pop(i, '+' + money(a.T[i].sale), '#8cf08c');
    const [x, y] = board.xy(i, 2);
    coins([x * W, y * H], p, a.T[i].sale);
    seat(p).querySelector('.cash').textContent = money(shown[p] = cash);
  };
  if (near) for (const i of list) { await one(i); await pause(150, id); }
  else await Promise.all(list.map((i, n) => pause(n * 130, id).then(() => one(i))));
  await pause(250, id);
}
async function lose(a, s, id, p, owner, at, amount) {
  await contest(p, owner, -1, t('paid', money(amount)), id);
  await sellOff(a, s, id, p);
  tell(p, 'rent', who(p), who(owner), money(amount));
  coins(p, owner, amount);
  hud();
  pop(at, '−' + money(amount), '#ff8f7a');
  await pause(250, id);
}
async function grouped(a, s, id) {
  const fresh = bits(s.sets & ~a.sets);
  while (fresh.length) {
    const list = group(fresh[0]), p = s.T[fresh[0]].owner;
    for (const i of list) if (fresh.includes(i)) fresh.splice(fresh.indexOf(i), 1);
    tell(p, 'group', who(p), list.map(site).join(', '), s.P[p].groups);
    board.look(list[list.length >> 1], .85);
    board.offer(list);
    await pause(250, id);
    board.crownGroup(list, p);
    prices();
    cue('crown');
    await pause(900, id);
    board.offer([]);
  }
}
const saying = (a, s) => {
  const { act, seat: p, at, amount, other } = s.R, from = a.P[p].at, n = who(p), x = money(amount), place = spot(at);
  const level = () => kind(at) == 'beach' ? t('nth', s.P[p].beaches) : levelName(at, s.T[at].level);
  return {
    [ACT.buy]: () => ['buy', n, place, level()],
    [ACT.build]: () => ['build', n, place, level()],
    [ACT.rent]: () => amount || a.T[from].rent ? ['rent', n, who(other), x] : ['norent', n],
    [ACT.take]: () => ['take', n, place, who(other), x],
    [ACT.tax]: () => ['tax', n, x],
    [ACT.reward]: () => ['got', n, x],
    [ACT.ferry]: () => ['ferry', n, at - from, place],
    [ACT.host]: () => ['host', n, place, s.boost],
    [ACT.flight]: () => ['book', n],
    [ACT.skip]: () => a.T[from].price ? ['skip', n, spot(from)] : null,
    [ACT.duel]: () => s.F.won ? ['duelwon', n, who(other), move(s.F.mine), move(s.F.theirs)] : ['duellost', n, who(other), move(s.F.mine), move(s.F.theirs), x],
  }[act]?.() ?? null;
};
const owe = (p, ...lines) => { owed = lines.filter(Boolean).map(said => [line(...said), p]); };
async function perform(a, s, id) {
  const R = s.R, p = R.seat, at = a.P[p].at, x = money(R.amount), said = saying(a, s);
  owe(p, said);
  await landed;
  check(id);
  if (s.D.card >= 0) await played(a, s, id);
  switch (R.act) {
    case ACT.buy:
    case ACT.build: {
      const l = kind(R.at) == 'beach' ? t('nth', s.P[p].beaches) : levelName(R.at, s.T[R.at].level);
      tell(p, ...said);
      coins(p, -1, R.amount);
      hud();
      await board.build(R.at, p, s.T[R.at].level - 1);
      check(id);
      prices(false, R.at);
      pop(R.at, `${l.toUpperCase()}\n${t('rent')} ${money(s.T[R.at].rent)}`);
      await pause(80, id);
      break;
    }
    case ACT.rent:
      if (!R.amount && !a.T[at].rent) { cue('stop'); tell(p, ...said); await pause(450, id); break; }
      await lose(a, s, id, p, R.other, at, R.amount);
      break;
    case ACT.take:
      await contest(p, R.other, 1, t('bought', site(at), x), id);
      tell(p, ...said);
      coins(p, R.other, a.T[at].value + a.T[at].rent);
      hud();
      await board.remake(R.at, p, s.T[R.at].level - 1);
      check(id);
      prices(false, R.at);
      pop(R.at, `${t('rent')} ${money(s.T[R.at].rent)}`);
      await pause(250, id);
      break;
    case ACT.duel: {
      const F = s.F, prize = F.won ? t('duelfree') : t('paid', x);
      await contest(p, R.other, F.won ? 1 : -1, F.by ? `${prize} (${t('duelby')[F.by]})` : prize, id, [`${charmName(F.charm)} · ${move(F.mine)}`, `${charmName(F.against)} · ${move(F.theirs)}`]);
      await sellOff(a, s, id, p);
      tell(p, ...said);
      if (!F.won) { coins(p, R.other, R.amount); pop(at, '−' + x, '#ff8f7a'); }
      hud();
      await pause(700, id);
      break;
    }
    case ACT.tax: await sellOff(a, s, id); tell(p, ...said); coins(p, -1, R.amount); hud(); await pause(450, id); break;
    case ACT.reward: tell(p, ...said); coins(-1, p, R.amount); hud(); await pause(450, id); break;
    case ACT.ferry:
      tell(p, ...said);
      coins(p, -1, R.amount);
      hud();
      board.aim(R.at, p);
      cue('aim');
      await pause(350, id);
      await walkTo(p, R.at - at, id);
      break;
    case ACT.host:
      tell(p, ...said);
      coins(p, -1, R.amount);
      hud();
      board.look(R.at);
      await pause(300, id);
      sync();
      cue('crown');
      await pause(700, id);
      break;
    case ACT.flight:
      tell(p, ...said);
      coins(p, -1, R.amount);
      hud();
      cue('coinOut');
      await pause(450, id);
      break;
    case ACT.skip: if (said) { tell(p, ...said); await pause(250, id); }
  }
  await grouped(a, s, id);
  board.out();
  sync();
  hud();
  for (const [o, P] of s.P.entries()) if (a.P[o].alive && !P.alive) {
    board.gone(o);
    alarm(line('out', who(o)), o, 3000, 'out');
    await pause(700, id);
  }
}

async function walkTo(p, n, id) {
  const to = cur().P[p].at;
  await board.walk(n, .2);
  check(id);
  cue('drop');
  board.aim(-1);
  landed = board.arrive(to, p);
}
const trayFor = (p, w, h, wide) => ({ color: colors[p], w, h, wide, sound: cue });
const askFlight = s => {
  const p = s.turn;
  cue('turn');
  const use = i => s.T[i].owner != p ? 1 : kind(i) == 'land' && s.T[i].level < HOTEL ? 0 : 2;
  const list = bits(s.flights).sort((a, b) => use(a) - use(b) || a - b);
  return ask({ p, verb: t('yours'), title: t('flywhere'), sub: t('flyw'), tiles: list.map(i => tileRow(s, i, i)), confirm: i => t('flyto', spot(i)), rows: [{ v: -2, label: t('pickfirst'), main: 1 }], back: { v: -1, label: t('rollinstead'), note: t('ticketlost') } });
};
async function depart(s, id) {
  const p = s.turn, to = await source.flight(s, id);
  check(id);
  if (to < 0) return false;
  if (!source.depart(to)) throw new Error('refused to fly to ' + to);
  const { at } = cur().R, said = ['fly', who(p), spot(at)];
  owe(p, said);
  sync();
  hud();
  if (!isMe(p)) show({ p, verb: t('flies'), title: spot(at) });
  board.aim(at, p);
  cue('aim');
  await pause(isMe(p) ? 200 : 450, id);
  hide();
  tell(p, ...said);
  await board.fly(p, at);
  check(id);
  board.aim(-1);
  landed = board.arrive(at, p);
  board.out();
  return true;
}
async function roll(s, id) {
  if (s.flights && await depart(s, id)) return;
  const p = s.turn, P = s.P[p], own = isMe(p), held = P.at == 8 && P.stuck > 0;
  const [dice] = trays(1), small = H < 520;
  const spec = { p, verb: own ? t('yours') : t('rolls'), dice: dice.dress(trayFor(p, small ? 250 : 312, small ? 104 : 164)).canvas, note: held ? t('isleroll') : '' };
  const n = await source.toss(s, id, () => { cue('turn'); return ask({ ...spec, stay: 1, rows: [{ v: 1, label: t('roll'), main: 1 }] }); });
  if (!source.roll(n)) throw new Error('refused to roll');
  const R = cur().R, a = 1 + Math.floor(n / 6) % 6, b = 1 + n % 6, moves = cur().P[p].at != P.at;
  const said = moves ? ['move', who(p), a + b, spot(R.at)] : ['stuck', who(p)];
  const stranded = moves && R.at == 8 && ['stranded', who(p)], salary = R.amount && ['salary', who(p)], charm = R.charm >= 0 && ['charm', who(p), charmName(R.charm)];
  owe(p, said, stranded, salary, charm);
  sync();
  const c = $('#card');
  if (c.hidden || !c.contains(dice.canvas)) { show(spec); await pause(100, id); }
  c.querySelector('header span').textContent = t('rolls');
  c.querySelector('.note')?.remove();
  const say = el('p', 'result', '…');
  c.querySelector('.body').append(say);
  const lucky = a + b == 12;
  await dice.roll(a, b, lucky ? t('double') : '');
  check(id);
  say.textContent = !moves ? t('nodouble', a, b) : (held ? t('freed') + ' ' : '') + t('total', a, b, site(R.at));
  say.classList.add('in');
  if (moves) { board.aim(R.at, p); cue('aim'); }
  await pause(lucky ? 500 : 200, id);
  hide();
  if (moves) {
    tell(p, ...said);
    await walkTo(p, (R.at - R.from + 32) % 32, id);
    if (stranded) { tell(p, ...stranded); await pause(350, id); }
  } else { tell(p, ...said); await pause(300, id); }
  board.out();
  if (salary) { tell(p, ...salary); coins(-1, p, R.amount); hud(); if (!charm) await pause(250, id); }
  if (charm) { tell(p, ...charm); hud(); cue('crown'); await pause(900, id); }
}

async function opening(id) {
  const c = $('#card'), everyone = team.map((_, p) => p), grid = el('div', 'rollers');
  const shape = opening.shape = () => {
    const phone = !wide && W < 600, free = H - edge('t') - edge('b') - 242, two = seats == 2 || seats == 4 && phone && free > 408;
    const across = Math.min(wide ? W - 124 - edge('l') - edge('r') : W * .96, two ? 372 : seats * 176) - 30;
    const spare = phone ? Math.max(0, free / (two && seats > 2 ? 2 : 1) - 204) / 2 : 0;
    const tray = phone ? Math.min(two ? 108 : 76, Math.floor(60 + spare)) : H < 520 ? 74 : H < 740 ? 76 : 108;
    grid.style.setProperty('--n', two ? 2 : seats);
    grid.style.setProperty('--tray', tray + 'px');
    if (phone) grid.style.setProperty('--face', Math.min(128, Math.floor(56 + spare)) + 'px');
    else grid.style.removeProperty('--face');
    c.style.setProperty('--w', across + 30 + 'px');
    return [Math.floor(across / (two ? 2 : seats)) - 22, tray];
  };
  const [cell, tall] = shape();
  const dice = trays(seats);
  const cells = everyone.map(p => {
    const e = el('div', 'roller'), face = el('img');
    e.style.setProperty('--own', color(p));
    picture(face, team[p]);
    face.alt = '';
    e.append(face, el('b', '', label(p)), dice[p].dress(trayFor(p, cell, tall, 5)).canvas, el('span', 'sum', '?'));
    return e;
  });
  const head = el('header'), lead = el('div'), note = el('p', 'result', t('orderw')), rows = el('div', 'rows');
  lead.append(el('b', '', t('order')), el('span', '', t('orderall', seats)));
  head.append(lead);
  grid.append(...cells);
  c.className = 'mid order';
  c.style.setProperty('--own', '#ffc83c');
  c.style.setProperty('--on', '#07060c');
  c.replaceChildren(head, grid, note, rows);
  c.hidden = false;
  const press = text => new Promise((done, stop) => {
    const b = el('button', 'main'), end = f => v => { asking = null; rows.replaceChildren(); cue('tap'); f(v); };
    b.append(el('b', '', text));
    rows.replaceChildren(b);
    asking = { done: end(done), auto: () => end(stop)(new Auto()), tiles: [] };
    b.onclick = () => asking?.done(1);
    b.focus({ preventScroll: true });
  }).catch(e => { if (!(e instanceof Auto)) throw e; });
  const hold = async (text, ms) => { if (auto) await pause(ms, id); else await press(text); check(id); };

  const throwAll = async list => {
    const pairs = source.dice(list), sums = await Promise.all(list.map(async (p, k) => {
      const e = cells[p].querySelector('.sum');
      cells[p].classList.remove('tied');
      e.textContent = '…';
      await pause(k * 170, id);
      const [a, b] = pairs[k];
      await dice[p].roll(a, b);
      e.textContent = a + b;
      e.classList.remove('in');
      void e.offsetWidth;
      e.classList.add('in');
      return a + b;
    }));
    check(id);
    return sums;
  };
  const tie = async (total, same) => {
    for (const p of same) cells[p].classList.add('tied');
    note.textContent = t('tie', total, same.map(name).join(', '));
    cue('stop');
    await pause(1300, id);
  };
  await hold(t('roll'), 900);
  const order = await rank(everyone, throwAll, tie);
  const before = cells.map(e => e.getBoundingClientRect());
  order.forEach((p, k) => {
    cells[p].style.order = k;
    cells[p].classList.add('ranked');
    cells[p].append(el('u', k ? '' : 'first', k ? t('place', k + 1) : t('goes')));
  });
  if (!motion.calm) cells.forEach((e, p) => {
    const r = e.getBoundingClientRect();
    e.animate([{ translate: `${before[p].left - r.left}px ${before[p].top - r.top}px` }, { translate: '0 0' }], { duration: 520 / speed, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  });
  note.textContent = t('orderdone', name(order[0]));
  jot(t('orderlog', order.map(name).join(' → ')), order[0]);
  cue('crown');
  await hold(t('begin'), 1900);
  hide();
  ranked(order);
  return order;
}
const ranked = order => order.forEach((p, k) => {
  seat(p).style.order = k;
  seat(p).append(el('span', 'no', k + 1));
});
async function turn(id) {
  const s = cur();
  playing = s.turn;
  document.body.dataset.pieces = s.P.map((P, p) => P.alive ? `${P.at}:${board.standing(p)}` : '').join();
  board.turnTo(s.turn);
  region(s.P[s.turn].at);
  hud();
  calmly();
  if (!s.rolled) await roll(s, id);
  region(cur().P[s.turn].at);
  for (;;) {
    const a = cur(), L = offers();
    if (auto && Q.get('auto') == 'duel' && duelOpen(a) && a.turn == me) { $('#auto').checked = auto = false; Q.delete('auto'); speed = .25; }
    const choice = await source.choice(a, L, id);
    check(id);
    if (choice[0] != DUEL) { if (!source.decide(choice)) throw new Error('refused ' + choice); }
    else if ((document.body.dataset.duel = X.fight(...choice.slice(1))) != duelStep(choice[1], choice[2])) throw new Error('refused the duel ' + choice);
    const b = cur();
    await perform(a, b, id);
    if (b.over || !b.rolled) break;
  }
}
async function turns(id) {
  while (!cur().over) {
    if (source.skip?.()) place();
    else await turn(id);
  }
  finish(id);
}
const region = i => {
  const w = board.world(i);
  $('#world').textContent = w.name;
  document.body.style.setProperty('--glow', css(w.color));
  stand(i);
};
const stand = i => { here = i; feed(); };
const finish = (id, again, { winner: w, how } = cur()) => {
  const s = cur(), e = $('#end');
  calmly(Infinity);
  hud();
  hide();
  $('#alarm').hidden = true;
  board.offer(s.T.map((q, i) => i).filter(i => s.T[i].win));
  if (!again) cue('win');
  $('#eh').textContent = isMe(w) ? t('youwin') : t('win', name(w));
  const worth = s.P.filter((P, p) => P.alive && !absent(p)).map(P => P.worth), more = apart(worth), same = how > 3 && worth.filter(n => n == s.P[w].worth).length > 1;
  $('#ew').textContent = TEXT[lang].how[how] + (same ? '. ' + t('samesum') : '');
  e.style.setProperty('--own', color(w));
  picture($('#ef'), team[w], ...WON);
  $('#el').replaceChildren(...s.P.map((P, p) => ({ P, p })).filter(x => !absent(x.p))
    .sort((a, b) => (b.p == w) - (a.p == w) || b.P.alive - a.P.alive || b.P.worth - a.P.worth)
    .map(({ P, p }, i) => {
      const r = el('div', 'row');
      r.style.setProperty('--own', color(p));
      r.append(el('b', '', `${i + 1}. ${label(p)}`), el('span', '', P.alive ? money(P.worth, more) : t('out')));
      return r;
    }));
  $('#again').textContent = t('again');
  $('#again').disabled = false;
  $('#eleave').textContent = t('toboards');
  $('#eleave').hidden = !online;
  if (!online) $('#enext').hidden = true;
  $('#see').textContent = t('see');
  if (!again) banner($('#eh').textContent + ' ' + TEXT[lang].how[how], w, 5000);
  setTimeout(() => { if (id == run) { e.hidden = false; if (online) $('#again').focus({ preventScroll: true }); } }, again ? 0 : 1800 / speed);
};

const alone = () => {
  meet.solo();
  const others = crafts.filter(k => k != craftOf(mine));
  let them = [mine];
  if (Q.has('team')) them = Q.get('team').split(',').filter(isPerson).slice(0, count);
  while (them.length < count) { const some = peopleOf(others.splice(random(others.length), 1)[0]); them.push(some[random(some.length)]); }
  return game({ who: them, seat: 0, land: map, moves: bots });
};
const page = {
  isMe, choose, selling, showChoice, askFlight, askPick, check: id => check(id),
  interrupt: () => asking?.auto(),
  end: result => { throw new Ended(result); },
  late: p => banner(t(isMe(p) ? 'lateyou' : 'late', name(p)), p, 3200),
  hurry: n => { speed = Math.max(chosen, n); },
  unless: (question, then) => question.catch(e => { if (!(e instanceof Auto)) throw e; return then; }),
};
const stuck = (why, again) => {
  $('#card').hidden = true;
  $('#load').hidden = false;
  $('#lt').textContent = why;
  $('#redraw').hidden = !again;
  $(again ? '#redraw' : '#lhome').focus();
};
const clear = () => {
  for (const q of ['#end', '#card', '#menu', '#peek', '#flash', '#alarm', '#contest']) $(q).hidden = true;
  behind(false);
  resume();
};
const lost = () => {
  run++;
  asking = null;
  for (const said of owed) jot(...said);
  owed = [];
  document.body.dataset.game = digest(cur());
  delete document.body.dataset.redrawn;
  clear();
  stuck(t('lost'), true);
};
const revive = async () => {
  const id = ++run;
  if (!await mount(id, true)) return;
  document.body.dataset.redrawn = digest(cur());
  await play(id);
};
async function game({ who: them, seat: own, land, moves, dealt = null, ready }) {
  const id = ++run;
  online = dealt;
  speed = chosen;
  if (online) auto = false;
  team = them;
  seats = team.length;
  me = own;
  ground = land;
  moving = moves;
  order = online && online.order.filter(p => !absent(p));
  owed = [];
  colors = seatColors(team);
  stage?.end();
  stage = null;
  log = [];
  near = '';
  $('#start').hidden = true;
  rules.deal(seats, online ? online.order : [...team.keys()], online?.mask);
  ready?.(rules);
  if (await mount(id)) await play(id);
}
const place = () => {
  const s = cur();
  sync(true);
  s.P.forEach((P, p) => { if (P.alive) board.men[p].i = P.at; else board.gone(p, true); });
  region(s.P[s.turn].at);
  hud();
  board.snap(s.turn);
};
async function mount(id, again) {
  source = null;
  asking = null;
  landed = null;
  calmly(Infinity);
  tapped = -1;
  shown = { fest: -1, boost: 0, block: -1 };
  clear();
  $('#load').hidden = false;
  $('#lt').textContent = t('load');
  $('#redraw').hidden = true;
  await new Promise(r => setTimeout(r, 60));
  if (id != run) return false;
  const canvas = el('canvas');
  canvas.id = 'c';
  $('#c').replaceWith(canvas);
  board?.end();
  board = null;
  forget();
  $('#seats').replaceChildren();
  layout();
  let b;
  try {
    b = await start({ canvas, map: ground, team, colors, w: W, h: H, ...openAt(keep('quality')), lang, theme: boardTheme });
  } catch (e) {
    console.error(e);
    if (id == run) stuck(t(again ? 'lost' : 'fail'), again);
    return false;
  }
  if (id != run) { b.end(); return false; }
  board = b;
  board.cue = cue;
  board.graded = level => { keep('quality', level); layout(); };
  board.lost = lost;
  board.back = revive;
  board.boom = t('boom');
  board.passed = stand;
  $('#seats').style.setProperty('--n', team.filter((_, p) => !absent(p)).length);
  $('#seats').replaceChildren(...team.map((_, p) => {
    const e = el('div', 'seat'), face = el('img'), aim = el('div', 'aim');
    e.style.setProperty('--own', color(p));
    face52(face, p);
    face.alt = '';
    aim.innerHTML = AIMS.map(x => `<span><svg viewBox="0 0 16 16">${x}</svg><i></i></span>`).join('');
    aim.setAttribute('role', 'img');
    e.append(face, el('b', 'nm', label(p)), el('div', 'cash', '2M'), aim, el('span', 'tag'), el('span', 'time'));
    e.hidden = absent(p);
    return e;
  }));
  for (const [p, who] of team.entries()) if (!absent(p)) board.photo(who, ...WON, () => {});
  source = moving({ rules, page, random });
  hud();
  layout();
  place();
  center();
  $('#load').hidden = true;
  let last = performance.now(), drew = false;
  const loop = now => {
    if (id != run) return;
    const gap = now - last, dt = Math.max(0, Math.min(1, gap / 1000 * speed));
    last = now;
    board.pace(gap, drew && !document.hidden);
    drew = board.tick(dt);
    tickTrays(dt);
    if (board.st.zoom < .01) center();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return true;
}
async function play(id) {
  try {
    if (order) ranked(order);
    else rules.deal(seats, order = await opening(id));
    hud();
    if (cur().over) finish(id, true);
    else await turns(id);
  } catch (e) {
    if (e instanceof Ended) return finish(id, false, e.result);
    if (!(e instanceof Stop)) { console.error(e); throw e; }
  }
}

const peek = i => {
  const e = $('#peek');
  tapped = i;
  feed();
  board?.mark(i < 0 ? asking?.pin ?? -1 : i);
  clearTimeout(e.timer);
  e.hidden = i < 0;
  e.classList.toggle('heard', $('#feed').offsetHeight > 0);
  if (i < 0) return;
  e.style.setProperty('--own', tint(i));
  e.replaceChildren(...about(i));
  e.timer = setTimeout(() => peek(-1), 5000);
};
const mineNow = () => !asking && !rushing && !away && playing == me && performance.now() - sceneAt > 250;
const skips = e => mineNow() && !e.target.closest('button, a, input, label, #start, #room, #load, #menu, #end');
addEventListener('keydown', e => {
  if (![' ', 'Enter'].includes(e.key)) return;
  if (e.repeat) { if (e.target.closest('#card')) e.preventDefault(); }
  else if (board && skips(e)) rush(true);
});
document.addEventListener('click', e => {
  if (!board) return;
  if (e.detail < 2 && skips(e)) return rush(true);
  if (e.target.id != 'c') return;
  const i = board.pick(e.clientX / W, e.clientY / H), choice = asking?.tiles.find(q => q.i == i);
  if (!choice) peek(i);
  else if (!early()) asking.done(choice.v);
});

const chips = (box, list, get, set) => {
  box.replaceChildren(...list.map(([v, text]) => {
    const b = el('button', 'chip', text);
    b.setAttribute('aria-pressed', v == get());
    b.onclick = () => { set(v); for (const o of box.children) o.setAttribute('aria-pressed', o == b); cue('tap'); };
    return b;
  }));
};
const rulesInto = (box, rooms) => box.replaceChildren(...TEXT[lang].ruleList.concat(rooms ? [] : TEXT[lang].charmRule).map(x => el('li', '', x)));
const motionInto = box => chips(box, [[false, t('allmoves')], [true, t('fewmoves')]], () => motion.calm, v => { setCalm(v); keep('motion', v ? 'less' : 'full'); });
const tileOf = (id, face, text, on, act) => {
  const b = el('button', 'leg'), i = el('img');
  b.style.setProperty('--own', css(craftColors(face)[0]));
  i.alt = '';
  picture(i, face);
  b.append(i, el('b', '', text));
  b.dataset.k = id;
  b.setAttribute('aria-pressed', on);
  b.onclick = () => { act(); cue('tap'); };
  return b;
};
const setStage = () => {
  const c = el('canvas');
  c.id = 'show';
  $('#show').replaceWith(c);
  try { stage = showcase(c, openAt(keep('quality')), { lost: () => { stage = null; }, back: () => { if (!stage && !$('#start').hidden) people(); }, graded: n => keep('quality', n) }, { build, photo }); } catch (e) { console.warn(e); }
  flat = !stage;
  $('#who').classList.toggle('flat', flat);
};
const wake = async () => {
  if (waking || flat) return;
  waking = true;
  await new Promise(requestAnimationFrame);
  await idle();
  waking = false;
  if (stage || $('#start').hidden) return;
  setStage();
  await idle();
  if (!$('#start').hidden) people();
};
const people = () => {
  const craft = craftOf(mine), pick = id => { mine = id; keep('person', id); people(); };
  const focus = document.activeElement?.closest('#legs, #folk')?.id;
  if (!stage) wake();
  $('#legs').replaceChildren(...crafts.map(c => tileOf(c, peopleOf(c)[0], craftName(c, lang), c == craft, () => { if (c != craft) pick(peopleOf(c)[0]); })));
  $('#folk').replaceChildren(...peopleOf(craft).map(id => tileOf(id, id, personName(id), id == mine, () => pick(id))));
  $('#wn').textContent = personName(mine);
  $('#wt').textContent = personLine(mine, lang);
  $('#wl').textContent = flat ? t('nostage') : craftName(craft, lang);
  $('#who').style.setProperty('--own', css(craftColors(mine)[0]));
  if (focus) $(`#${focus} [aria-pressed=true]`)?.focus({ preventScroll: true });
  stage?.show(mine);
};
const front = () => {
  run++;
  online = null;
  speed = chosen;
  asking = null;
  board?.end();
  board = null;
  forget();
  for (const q of ['#end', '#menu', '#load', '#card', '#flash', '#alarm', '#peek', '#contest']) $(q).hidden = true;
  resume();
  $('#start').hidden = false;
  flat = false;
  behind(false);
  $('#gear').setAttribute('aria-label', t('menu'));
  setSound(loud, false);
  document.documentElement.lang = lang;
  document.title = t('title');
  for (const [q, key] of [['#home', 'home'], ['#s0', 'title'], ['#s1', 'lead'], ['#s6', 'nick'], ['#s2', 'craft'], ['#s9', 'people'], ['#s3', 'map'], ['#s4', 'players'], ['#s5', 'rules'], ['#s7', 'motion'], ['#s8', 'motionask'], ['#go', 'go']]) $(q).textContent = t(key);
  $('#lhome').textContent = t('leave');
  $('#redraw').textContent = t('redraw');
  rulesInto($('#rl0'));
  $('#ask').hidden = !motion.asked;
  motionInto($('#mot0'));
  meet.front();
  people();
  const known = tidy(meet.known());
  if (known && !Q.has('name')) nick = known;
  $('#nick').hidden = $('#s6').parentElement.hidden = !!known;
  $('#nick').value = nick;
  $('#nick').placeholder = t('nickhint');
  maps();
  chips($('#num'), [[2, '2'], [3, '3'], [4, '4']], () => count, v => { count = v; });
  chips($('#lang0'), [['vi', 'Tiếng Việt'], ['en', 'English']], () => lang, v => {
    lang = v;
    keep('lang', v);
    Q.delete('lang');
    history.replaceState(null, '', location.pathname + (Q.size ? '?' + Q : ''));
    front();
  });
};
const maps = () => chips($('#maps'), Object.keys(MAPS).map(k => [k, t(k)]), () => map, v => { map = v; });
const quit = () => {
  source = null;
  me = 0;
  front();
};

const setSound = (v, tapped = true) => {
  loud = v;
  keep('sound', v ? 'on' : 'off');
  sound.setVolume(v ? 1 : 0);
  if (v && tapped) sound.unlock();
  $('#mute').textContent = v ? '🔊' : '🔇';
  $('#mute').setAttribute('aria-label', `${t('sound')}: ${t(v ? 'on' : 'off')}`);
};
const going = () => { if (online || !board || !$('#start').hidden) return false; const s = cur(); return !s.over && s.P[me].alive; };
let armed = 0;
const menu = () => {
  armed = 0;
  $('#mn').classList.remove('sure');
  $('#mhome').classList.remove('sure');
  $('#mhome').textContent = t('leave');
  for (const [q, key] of [['#mh', 'menu'], ['#m1', 'speed'], ['#m3', 'sound'], ['#m5', 'motion'], ['#m2', 'history'], ['#m4', 'rules'], ['#mauto', 'auto'], ['#mb', 'back'], ['#mn', online ? 'leaveroom' : 'fresh']]) $(q).textContent = t(key);
  chips($('#spd'), [[1, '×1'], [2, '×2'], [4, '×4']], () => chosen, v => { chosen = speed = v; keep('speed', v); });
  chips($('#snd'), [[true, t('on')], [false, t('off')]], () => loud, setSound);
  motionInto($('#mot'));
  rulesInto($('#rl1'), online);
  $('#auto').checked = auto;
  $('#auto').parentElement.hidden = !!online;
  $('#hist').replaceChildren(...log.map(entry));
  $('#menu').hidden = false;
  behind(true);
  $('#menu').querySelector('button').focus({ preventScroll: true });
};
const behind = v => { for (const q of ['#card', '#tools', '#end']) $(q).inert = v; };
const closeMenu = () => {
  $('#menu').hidden = true;
  behind(false);
  resume();
  ($('#card').querySelector('button.main, button') ?? $('#gear')).focus({ preventScroll: true });
};
addEventListener('keydown', e => { if (e.key == 'Escape' && !$('#menu').hidden) closeMenu(); });
const typed = e => {
  const field = e.target, text = field.value.normalize('NFC'), at = field.selectionStart;
  const now = tidy(text);
  if (now != nick) ours = true;
  nick = now;
  keep('name', nick);
  if (e.isComposing || cut(text) == field.value) return;
  field.value = cut(text);
  field.setSelectionRange(at, at);
};
for (const type of ['input', 'compositionend']) $('#nick').addEventListener(type, typed);
$('#nick').onkeydown = e => { if (e.key == 'Enter' && !e.isComposing) e.target.blur(); };
$('#nick').onblur = e => { e.target.value = nick; };
$('#go').onclick = () => { cue('turn'); alone(); };
$('#again').onclick = () => online ? meet.again() : quit();
$('#eleave').onclick = () => meet.leave();
$('#gear').onclick = menu;
$('#mute').onclick = () => setSound(!loud);
$('#redraw').onclick = revive;
$('#mb').onclick = closeMenu;
$('#mn').onclick = () => {
  if (!online && !going()) return quit();
  if (armed) { if (performance.now() - armed > 400) online ? meet.leave() : quit(); return; }
  armed = performance.now();
  $('#mn').textContent = t(online ? 'leavesure' : 'freshsure');
  $('#mn').classList.add('sure');
};
let armedHome = 0;
$('#mhome').onclick = e => {
  if (!going()) return;
  const link = e.currentTarget, sure = link.classList.contains('sure');
  if (sure && performance.now() - armedHome > 400) return;
  e.preventDefault();
  if (sure) return;
  armedHome = performance.now();
  link.textContent = t('freshsure');
  link.classList.add('sure');
};
$('#see').onclick = () => { $('#end').hidden = true; };
$('#auto').onchange = e => { auto = e.target.checked; if (auto) { closeMenu(); asking?.auto(); } };
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { if (loud) sound.unlock(); }, { capture: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sound.rest(); else if (loud) sound.wake();
  resume();
});
const spread = text => [...text].reduce((n, c) => n * 31 + c.charCodeAt(0) >>> 0, 7);
const meet = friends({
  $, el, mode: theme.mode, t, cue, lang: () => lang, nick: () => ours ? nick : '', version: () => X.rules_version(), front,
  interrupt: page.interrupt,
  time(p, left, sent) {
    away = sent;
    [...$('#seats').children].forEach((e, q) => {
      const box = e.querySelector('.time'), text = q == p ? String(left) : '';
      if (box.textContent != text) box.textContent = text;
      box.classList.toggle('soon', left <= 5);
    });
    const head = $('#card header');
    if (head) head.dataset.left = p == me && !$('#card').hidden ? left + ' s' : '';
    if (p == me && left <= TO_CHOOSE && !asking && !sent && $('#contest').hidden && $('#load').hidden) rush();
  },
  play({ state, moves, ready }) {
    const first = spread(state.code ?? ''), lands = Object.keys(MAPS);
    return game({
      who: state.seats.map((_, p) => peopleOf(crafts[(first + p) % crafts.length])[0]), seat: state.you, land: lands[first % lands.length], moves, ready,
      dealt: { names: state.seats.map(x => x.name), mask: state.hand.seated, order: state.hand.order },
    });
  },
  stop() { run++; asking = null; board?.end(); board = null; forget(); clear(); $('#load').hidden = true; $('#seats').replaceChildren(); online = null; },
});
setCalm((Q.get('motion') || keep('motion')) == 'less');
layout();
front();
meet.open(Q);
if (Q.get('perf') == '1') import('./perf.js').then(({ panel }) => panel(() => board ?? stage));
if (Q.get('go') == '1') {
  if (Object.hasOwn(MAPS, Q.get('map'))) map = Q.get('map');
  if ([2, 3, 4].includes(+Q.get('n'))) count = +Q.get('n');
  if (isPerson(Q.get('me'))) mine = Q.get('me');
  alone();
}
}
