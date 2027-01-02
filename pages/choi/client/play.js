import { dareText, dayOf, readDare, roundOfDay } from './daily.js';
import { el, frame as around } from './frame.js';
import { cheer, rest, sound, wake } from './sound.js';
import { best, bestOfDay, keepBest, keepBestOfDay, keepSound, soundOn } from './store.js';
import { WORDS } from './words.js';

export { el };

const TICKS = 60;
const BEAT_MS = 600;
const GUARD_MS = 400;
const NOTE_MS = 1400;
const HOLD_MS = 400;
const CLICK_MS = 500;
const SHEET_MS = 4000;
const CSS = `
html, body { height: 100%; overflow: hidden; overscroll-behavior: none; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none }
body { color: #07060c }
main { position: fixed; top: 0; bottom: 0; left: 0; right: 0; width: min(100vw, 62vh); width: min(100vw, 62dvh); max-width: none; margin: 0 auto; padding: 0; overflow: hidden }
canvas { position: fixed; inset: 0; width: 100%; height: 100%; display: block }
#top { position: absolute; top: calc(6px + env(safe-area-inset-top, 0px)); left: 8px; right: 8px; display: grid; grid-template-columns: auto 1fr auto; gap: 6px 8px; align-items: center }
#top a { margin: 0; padding: 0 12px; min-height: 44px; font-size: 13px }
.chip { padding: 5px 10px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df; font-size: 14px; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
#meters { grid-column: 1 / 4; grid-row: 2; display: grid; grid-template-columns: 1fr 1fr; gap: 8px }
#meters[hidden], #pick[hidden] { display: none }
.meter { display: grid; grid-template-columns: auto 1fr; gap: 6px; align-items: center; font-size: 13px }
.bar { height: 12px; border: 2.5px solid #07060c; border-radius: 7px; background: #fff7df; overflow: hidden }
.bar i { display: block; height: 100%; width: 0 }
#words { grid-column: 1 / 4; grid-row: 3; display: grid; gap: 6px; justify-items: center; text-align: center; pointer-events: none }
#words p { margin: 0; color: #07060c; font-size: 15px; white-space: normal }
#words p:empty { display: none }
#words p[role]:empty { display: block; position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%) }
#pick { display: grid; grid-auto-flow: column; gap: 8px; pointer-events: auto }
#pick button { min-height: 52px; padding: 0 16px; border: 2.5px solid #07060c; border-radius: 10px; background: #fff7df; color: #07060c; font: inherit; font-size: 15px }
#pick button:focus-visible { outline: 3px solid #3f97d6; outline-offset: 2px }
#gone { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 12px; padding: 20px; background: var(--wall, #f3bd90); text-align: center }
#gone[hidden] { display: none }
#gone p { color: #07060c; font-size: 16px }
#gone a { margin: 0 }
#gone button { min-height: 46px; padding: 0 18px; border: 2.5px solid #07060c; border-radius: 10px; background: #efe3c6; color: #07060c; font: inherit }
#pause.held { background: linear-gradient(#ffb02e, #ffb02e) bottom / 100% 100% no-repeat #efe3c6; box-shadow: 0 0 0 8px #ffb02e; animation: hold ${HOLD_MS}ms linear }
@keyframes hold { from { background-size: 100% 0; box-shadow: 0 0 0 0 #ffb02e } }
@media (prefers-reduced-motion: reduce) { #pause.held { box-shadow: none; animation: none } }
@media (min-aspect-ratio: 1/1) {
  main { width: 100vw }
  #top { grid-template-columns: auto auto 1fr auto }
  #meters { grid-column: 3; grid-row: 1; max-width: 360px; justify-self: end; width: 100% }
  #top #pause { grid-column: 4 }
  #words { grid-column: 1 / 5; grid-row: 2 }
}
`;

export const write = (node, text) => { if (node.textContent != text) node.textContent = text; };

/** Runs one small game on its page. `game` gives its words, its rules, its picture and its presses (docs/adr/0018); the result is what the game may read and ask of the shell. */
export function play(game) {
  const asked = new URLSearchParams(location.search);
  const lang = asked.get('lang') == 'en' ? 'en' : 'vi';
  const seed = asked.has('seed') ? Number(asked.get('seed')) >>> 0 : null;
  const day = dayOf(Date.now()), ofDay = roundOfDay(game.id, day), dare = readDare(asked.get('thach'));
  const given = seed === null ? dare ?? (asked.has('ngay') ? ofDay : null) : null;
  const today = given?.seed === ofDay.seed && given.round === ofDay.round;
  const w = WORDS[lang], t = game.text[lang];
  const keys = game.keys ?? ['Space'];
  const follows = !!(game.move || game.release);

  document.documentElement.lang = lang;
  document.title = t.title;
  el('style', document.head, CSS + game.css);
  const main = document.querySelector('main');
  const canvas = document.body.insertBefore(document.createElement('canvas'), main);
  canvas.setAttribute('aria-hidden', 'true');
  const top = el('div', main, '', 'top');
  const back = lang == 'en' ? '../?lang=en' : '../';
  const link = el('a', top, w.hub);
  link.href = back;
  const count = el('div', top);
  count.className = 'chip';
  const lines = el('div', top, '', 'words');
  const said = el('p', lines);
  said.className = 'chip';
  said.setAttribute('role', 'status');
  said.setAttribute('aria-live', 'polite');
  const pairs = game.pair && !dare && !given;
  const news = dare || given ? el('p', lines, dare ? w.dared.replace('{score}', dare.score) : w.ofDay) : null;
  if (news) news.className = 'chip';
  const hint = el('p', lines, pairs ? '' : w.start);
  hint.className = 'chip';
  const pick = pairs ? el('div', lines, '', 'pick') : null;
  const how = el('p', lines, t.how ?? '');
  how.className = 'chip';
  const gone = el('div', main, '', 'gone');
  gone.hidden = true;
  el('p', gone, w.lost);
  el('button', gone, w.reload).onclick = () => location.reload();
  el('a', gone, w.hub).href = back;
  let meters = null;

  const ui = around({
    bar: top,
    root: main,
    back,
    words: { pause: w.pause, paused: w.paused, resume: w.resume, soundOn: w.soundOn, soundOff: w.soundOff, lobby: w.hub, again: w.playAgain, fresh: w.newBest, won: w.dareWon, dare: w.dare, copied: w.copied },
    pause: event => { if (!shared() || !event.detail || !touched(event)) pause(); },
    resume: () => resume(),
    sound(on) {
      keepSound(on);
      sound(on);
    },
    again: () => again(true),
    dare: () => share(),
  });
  sound(soundOn());

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lost = () => {
    gone.hidden = false;
    rest(true);
  };
  let view = null;
  try {
    view = game.stage(canvas, calm, lost, seed !== null);
  } catch {
    lost();
  }

  let round = seed === null ? given?.round ?? 1 : Math.max(asked.get('round') | 0, 1);
  let two = false, dealt = 0, high = 0, sheetAt = -SHEET_MS;
  const fresh = () => {
    dealt = seed ?? given?.seed ?? Date.now() >>> 0;
    return game.create(dealt, { round, two, query: seed === null ? null : asked });
  };
  const scored = () => (two ? null : game.score(state));
  let state = fresh();
  let before = 0;
  const mark = () => { before = scored() === null ? 0 : best(game.id); };
  if (!pick) mark();
  let started = false, told = false, frozen = false;
  const fingers = new Set(), down = new Set();
  let hold = null, liftedAt = -CLICK_MS, toldAt = 0, endedAt = 0, notedAt = 0;
  let clock = 0, owed = 0, last = performance.now();

  for (const [pair, name] of pick ? [[false, t.alone], [true, t.pair]] : []) {
    const button = el('button', pick, name);
    button.type = 'button';
    button.onclick = () => {
      if (started) return;
      two = pair;
      if (two) state = fresh();
      mark();
      started = true;
      write(how, '');
      pick.hidden = true;
      main.focus();
    };
  }

  const shell = {
    t, calm, top, lines, view,
    get started() { return started; },
    get told() { return told; },
    get two() { return two; },
    get round() { return round; },
    get held() { return fingers.size + down.size > 0; },
    get noted() { return !!said.textContent; },
    note(text) {
      write(said, text);
      notedAt = performance.now();
    },
    meter(label) {
      meters ??= Object.assign(top.insertBefore(document.createElement('div'), lines), { id: 'meters' });
      const row = el('div', meters);
      row.className = 'meter chip';
      return { name: el('span', row, label), fill: el('i', Object.assign(el('div', row), { className: 'bar' })) };
    },
    letGo,
  };

  function letGo() {
    fingers.clear();
    down.clear();
    holding(null);
  }

  function holding(touch) {
    hold = touch;
    ui.holding(!!touch);
  }

  const live = () => started && !state.ended;
  const shared = () => two && started && !told && !ui.paused && gone.hidden;
  const touched = click => (click.pointerType ?? (click.timeStamp - liftedAt < CLICK_MS ? 'touch' : '')) == 'touch';
  const at = event => ({ x: event.clientX ?? 0, y: event.clientY ?? 0, key: event.type.startsWith('key') ? event.code : '' });

  function keep() {
    const score = scored();
    if (seed !== null || !started || score === null) return;
    keepBest(game.id, score);
    if (today) keepBestOfDay(game.id, day, score);
  }

  function pause(away) {
    if ((state.ended && !told) || ui.paused || !gone.hidden) return;
    letGo();
    if (live() && !away) game.drop?.(state, false);
    owed = 0;
    keep();
    rest(true);
    ui.open(soundOn());
  }

  function resume() {
    if (!ui.paused) return;
    ui.close();
    rest(!gone.hidden);
  }

  function again(button) {
    if (!state.ended || !told) return;
    if (!button && performance.now() - toldAt < GUARD_MS) {
      toldAt = performance.now();
      return;
    }
    sheetAt = -SHEET_MS;
    game.renew?.(state);
    if (!given) round += 1;
    state = fresh();
    mark();
    told = false;
    write(said, '');
    ui.clear();
  }

  function tell() {
    told = true;
    toldAt = performance.now();
    const score = scored(), topped = score !== null && seed === null && score > before, beaten = score !== null && !!dare && score > dare.score;
    if (today) high = Math.max(high, bestOfDay(game.id, day), score);
    const extra = dare ? [[w.toBeat, dare.score]] : today ? [[w.today, high]] : [];
    const { title, lines: rows } = game.result(state);
    write(said, '');
    ui.result({ title, best: topped, beaten, dares: seed === null && !!readDare(dareText({ seed: dealt, round }, score)), lines: score === null ? rows : [...rows, ...extra, [w.best, topped ? score : before]] });
    if (topped || beaten) cheer();
  }

  async function share() {
    const now = performance.now();
    if (now - toldAt < GUARD_MS) toldAt = now;
    if (toldAt == now || now - sheetAt < SHEET_MS) return;
    const asker = state, score = scored();
    const link = `${location.origin}${location.pathname}?thach=${dareText({ seed: dealt, round }, score)}${lang == 'en' ? '&lang=en' : ''}`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      toldAt = sheetAt = now;
      try {
        return await navigator.share({ text: `${w.boast.replace('{score}', score).replace('{name}', t.title)} ${link}` });
      } catch (error) {
        if (error?.name == 'AbortError' || state !== asker) return;
      } finally {
        if (sheetAt == now) sheetAt = -SHEET_MS;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      if (state === asker) ui.link(link);
      return;
    }
    if (state !== asker) return;
    shell.note(w.copied);
    ui.copied();
  }

  function tick() {
    game.tick(state);
    if (!state.ended) return;
    endedAt = performance.now();
    letGo();
    keep();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const whole = Math.max(0, now - last), ms = Math.min(whole, 100);
    last = now;
    if (hold && !frozen && (hold.ms += ms) >= HOLD_MS) pause();
    const running = started && !frozen && !ui.paused && gone.hidden && !document.hidden;
    if (running || !started) clock += ms;
    if (running && !state.ended) owed = Math.min(owed + ms * TICKS / 1000, 6);
    for (; owed >= 1 && !state.ended; owed -= 1) tick();
    if (state.ended) owed = 0;
    if (meters) meters.hidden = told;
    const line = game.hud(state);
    write(count, started ? line.count : t.title);
    write(hint, started ? line.hint : pick ? '' : w.start);
    if (state.ended) {
      if (!told && now - endedAt >= BEAT_MS) tell();
    } else if (now - notedAt >= NOTE_MS) write(said, '');
    link.style.visibility = shared() ? 'hidden' : '';
    game.draw(state, { running, part: owed, ms: ui.paused ? 0 : ms, time: clock / 1000, whole });
  }

  const onLink = event => !!event.target.closest?.('#dare-link');

  function press(event) {
    if (onLink(event)) return;
    const key = event.type == 'keydown';
    wake();
    if (key && !event.repeat && (event.code == 'Escape' || event.code == 'KeyP')) return ui.paused ? resume() : pause();
    if (key && event.repeat && event.code == 'Enter') event.preventDefault();
    if (key && event.code == 'Space' && (event.repeat || (told && performance.now() - toldAt < GUARD_MS))) event.preventDefault();
    const onPause = event.pointerType == 'touch' && shared() && !!event.target.closest?.('#pause');
    if ((!onPause && event.target.closest?.('a, button')) || (key && event.code != 'Space' && !keys.includes(event.code))) return;
    event.preventDefault();
    if (event.repeat || !gone.hidden || ui.paused || event.target.closest?.('#card')) return;
    const [held, id] = key ? [down, event.code] : [fingers, event.pointerId];
    if (state.ended) {
      if (started && (!key || id == 'Space')) again();
      return;
    }
    if (pick && !started) return;
    if (onPause && !hold) holding({ id: event.pointerId, ms: 0 });
    if (key ? keys.includes(id) && !held.has(id) : !follows || !held.size) {
      if (started || game.move || !game.release) held.add(id);
      if (started || game.move) game.press?.(state, at(event));
    }
    if (!started) {
      write(how, '');
      if (news) write(news, '');
    }
    started = true;
  }

  function release(event) {
    const key = event.type == 'keyup';
    if (event.type == 'pointerup' && event.pointerType == 'touch' && event.target.closest?.('#pause')) liftedAt = event.timeStamp;
    if (hold && event.pointerId === hold.id) {
      holding(null);
      if (event.type == 'pointerup') shell.note(w.holdPause);
    }
    if (!(key ? down.delete(event.code) : fingers.delete(event.pointerId))) return;
    if (event.type == 'pointercancel') game.drop?.(state, false);
    else game.release?.(state, at(event));
  }

  function away() {
    letGo();
    owed = 0;
    if (live()) {
      game.drop?.(state, true);
      pause(true);
    } else if (!ui.paused) rest(document.hidden || !gone.hidden);
  }

  addEventListener('pointerdown', press);
  addEventListener('mousedown', event => { if (event.target.closest?.('#card') && !event.target.closest('button, #dare-link')) event.preventDefault(); });
  addEventListener('keydown', press);
  addEventListener('pointermove', event => {
    if (event.pointerId === hold?.id && !ui.near(event.clientX, event.clientY)) holding(null);
    if (fingers.has(event.pointerId)) game.move?.(state, at(event));
  });
  for (const type of ['pointerup', 'pointercancel', 'keyup']) addEventListener(type, release);
  addEventListener('blur', away);
  document.addEventListener('visibilitychange', away);
  for (const type of ['pointerup', 'touchend']) addEventListener(type, wake);
  for (const type of ['contextmenu', 'dblclick', 'gesturestart', 'selectstart']) addEventListener(type, event => { if (!onLink(event)) event.preventDefault(); });
  addEventListener('touchmove', event => { if (!onLink(event)) event.preventDefault(); }, { passive: false });
  addEventListener('pagehide', () => view?.free());
  addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  if (seed !== null) window.choi = { get state() { return state; }, get started() { return started; }, get lost() { return !gone.hidden; }, get paused() { return ui.paused; }, set frozen(still) { frozen = still; } };
  requestAnimationFrame(frame);
  return shell;
}
