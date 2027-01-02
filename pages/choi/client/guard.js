import { el } from './frame.js';
import { WORDS } from './words.js';

const SLOW_MS = 15000;
const CSS = `
#unloaded { position: fixed; top: 0; bottom: 0; left: 0; right: 0; display: grid; align-content: center; justify-items: center; gap: 12px; padding: 20px; background: #f3bd90; text-align: center }
#unloaded p { max-width: 320px; margin: 0; color: #07060c; font-size: 16px }
#unloaded a { margin: 0 }
#unloaded button { min-height: 46px; padding: 0 18px; border: 2.5px solid #07060c; border-radius: 10px; background: #efe3c6; color: #07060c; font: inherit }
#unloaded button:focus-visible, #unloaded a:focus-visible { outline: 3px solid #1f6fb0; outline-offset: 2px }
`;

function tell(why) {
  if (document.querySelector('canvas')) return;
  const lang = new URLSearchParams(location.search).get('lang') == 'en' ? 'en' : 'vi', w = WORDS[lang], told = document.querySelector('#unloaded p');
  if (told) {
    told.textContent = w[why];
    return;
  }
  document.documentElement.lang = lang;
  el('style', document.head, CSS);
  const panel = el('div', document.querySelector('main'), '', 'unloaded');
  panel.setAttribute('role', 'alert');
  el('p', panel, w[why]);
  el('button', panel, w.reload).onclick = () => location.reload();
  el('a', panel, w.hub).href = lang == 'en' ? '../?lang=en' : '../';
  const wait = new MutationObserver(() => {
    if (!document.querySelector('canvas')) return;
    wait.disconnect();
    panel.remove();
  });
  wait.observe(document.body, { childList: true });
}

const slow = setTimeout(() => tell('slow'), SLOW_MS);
addEventListener('load', () => {
  clearTimeout(slow);
  tell('unloaded');
});
