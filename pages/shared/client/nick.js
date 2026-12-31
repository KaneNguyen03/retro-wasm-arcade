const LONG = 14;
const split = s => typeof Intl.Segmenter == 'function' ? [...new Intl.Segmenter().segment(s)].map(x => x.segment) : [...s];
export const cut = s => split(s).slice(0, LONG).join('');
export const tidy = s => cut(split(String(s ?? '').slice(0, 2000).normalize('NFC'))
  .map(c => /\p{Extended_Pictographic}/u.test(c) ? c : c.replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/\p{C}/gu, ' ')).join('').replace(/\s+/gu, ' ').trim()).trim();
