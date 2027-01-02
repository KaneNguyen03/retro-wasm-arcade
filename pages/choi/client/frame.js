const ROLL = 10;
const CSS = `
#pause { grid-column: 3; grid-row: 1; display: grid; place-content: center; grid-auto-flow: column; gap: 5px; width: 46px; height: 46px; padding: 0; border: 2.5px solid #07060c; border-radius: 10px; background: #efe3c6 }
#pause i { display: block; width: 5px; height: 16px; border-radius: 2px; background: #07060c }
#panel, #card { position: fixed; left: 0; right: 0; z-index: 5; display: grid; justify-items: center; gap: 10px; color: #07060c; text-align: center }
#panel[hidden], #card[hidden] { display: none }
#panel { z-index: 6; top: 0; bottom: 0; place-content: center; padding: 20px; background: rgba(12, 11, 22, .45) }
#panel > div, #card > div { display: grid; gap: 10px; width: min(100%, 340px); padding: 16px; border: 2.5px solid #07060c; border-radius: 14px; background: #fff7df }
#card { bottom: calc(10px + env(safe-area-inset-bottom, 0px)); padding: 0 10px; pointer-events: none }
#card > div { pointer-events: auto }
#panel h2, #card h2 { margin: 0; font-size: 18px }
#panel button, #panel a, #card button { display: flex; align-items: center; justify-content: center; min-height: 46px; margin: 0; padding: 0 16px; border: 2.5px solid #07060c; border-radius: 10px; background: #efe3c6; color: #07060c; font: inherit; text-decoration: none }
#panel button:focus-visible, #panel a:focus-visible, #card button:focus-visible, #pause:focus-visible { outline: 3px solid #3f97d6; outline-offset: 2px }
#card button { min-height: 52px; background: #4fa35a; color: #fff; font-size: 17px }
#card dl { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; margin: 0; font-size: 15px; text-align: left }
#card dd { margin: 0; text-align: right }
#card .fresh { margin: 0; padding: 4px 8px; border: 2px solid #07060c; border-radius: 8px; background: #ffd76a; color: #07060c; font-size: 14px }
#card .fresh[hidden] { display: none }
@media (min-aspect-ratio: 1/1) {
  #card { left: auto; right: calc(10px + env(safe-area-inset-right, 0px)); width: 340px; padding: 0 }
}
`;

export const el = (tag, parent, text = '', id = '') => {
  const node = parent.appendChild(document.createElement(tag));
  node.textContent = text;
  if (id) node.id = id;
  return node;
};

export function frame({ bar, root, back, words: t, pause, resume, sound, again }) {
  el('style', document.head, CSS);
  const button = el('button', bar, '', 'pause');
  button.type = 'button';
  button.setAttribute('aria-label', t.pause);
  el('i', button);
  el('i', button);
  button.onclick = pause;

  const panel = el('div', document.body, '', 'panel'), sheet = el('div', panel);
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', t.paused);
  el('h2', sheet, t.paused);
  const go = el('button', sheet, t.resume, 'go'), voice = el('button', sheet, '', 'sound'), leave = el('a', sheet, t.lobby, 'leave');
  go.type = voice.type = 'button';
  leave.href = back;
  go.onclick = resume;
  let loud = true;
  const label = () => {
    voice.textContent = loud ? t.soundOn : t.soundOff;
    voice.setAttribute('aria-pressed', String(loud));
  };
  voice.onclick = () => {
    loud = !loud;
    label();
    sound(loud);
  };
  panel.addEventListener('keydown', event => {
    if (event.code == 'Tab') {
      const stops = [go, voice, leave], at = stops.indexOf(document.activeElement);
      event.preventDefault();
      stops[(at + (event.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
    }
  });

  const card = el('div', document.body, '', 'card'), slip = el('div', card);
  card.hidden = true;
  card.setAttribute('role', 'dialog');
  const reason = el('h2', slip), fresh = el('p', slip, t.fresh), rows = el('dl', slip), more = el('button', slip, t.again, 'again');
  fresh.className = 'fresh';
  fresh.id = 'card-best';
  rows.id = 'card-rows';

  more.type = 'button';
  more.onclick = again;
  root.tabIndex = -1;

  return {
    holding(on) { button.className = on ? 'held' : ''; },
    near(x, y) {
      const { left, top, right, bottom } = button.getBoundingClientRect();
      return x >= left - ROLL && x <= right + ROLL && y >= top - ROLL && y <= bottom + ROLL;
    },
    open(on) {
      loud = on;
      label();
      panel.hidden = false;
      go.focus();
    },
    close() {
      panel.hidden = true;
      (card.hidden ? root : more).focus();
    },
    get paused() { return !panel.hidden; },
    result({ title, lines, best }) {
      reason.textContent = title;
      card.setAttribute('aria-label', title);
      fresh.hidden = !best;
      card.setAttribute('aria-describedby', best ? 'card-best card-rows' : 'card-rows');
      rows.replaceChildren();
      for (const [name, value] of lines) {
        el('dt', rows, name);
        el('dd', rows, String(value));
      }
      card.hidden = false;
      more.focus();
    },
    clear() {
      if (card.hidden) return;
      card.hidden = true;
      root.focus();
    },
  };
}
