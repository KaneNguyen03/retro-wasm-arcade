export const DUEL = 6;

export const CHARM_ART = [
  '<path d="M2 3h9v4H2z" fill="#c9cede"/><path d="M6 7h2.500v8H6z" fill="#b5763c"/><path d="M11 4h2v2h-2z" fill="#8d97a4"/>',
  '<path d="M2 3h12l-2 9H4z" fill="none" stroke="#6fd0f0" stroke-width="1.500"/><path d="M5 3l1.500 9M8 3v9M11 3l-1.500 9M2.800 6h10.400M3.400 9h9.200" stroke="#6fd0f0" stroke-width="1"/><path d="M6 12h4v2.500H6z" fill="#8d97a4"/>',
  '<path d="M6 1h4v2H6zm0 12h4v2H6z" fill="#8d97a4"/><path d="M4 3h8l1 5-1 5H4L3 8z" fill="#ff7a1a"/><path d="M6.500 5h3l.500 3-.500 3h-3L6 8z" fill="#ffd23a"/>',
  '<path d="M2 5h12v7H2z" fill="#d6423c"/><ellipse cx="8" cy="5" rx="6" ry="2.500" fill="#f0e2c8"/><path d="M2 12q6 3 12 0" fill="none" stroke="#ffc83c" stroke-width="1.500"/><path d="M10 1l4 2.500" stroke="#b5763c" stroke-width="1.500"/>',
  '<path d="M8 14 1.500 6.500Q8-1 14.500 6.500z" fill="#8cf08c"/><path d="M8 14 4.500 3.800M8 14V2.500M8 14l3.500-10.200" stroke="#2f7d4a" stroke-width="1"/><circle cx="8" cy="14" r="1.500" fill="#b5763c"/>',
];

export const charmIcon = c => `<svg viewBox="0 0 16 16" aria-hidden="true">${CHARM_ART[c]}</svg>`;

export const duelStep = (mine, theirs) => DUEL | mine << 6 | theirs << 12;

export const pickOfKey = e => e.ctrlKey || e.metaKey || e.altKey ? 0 : ['1', '2', '3'].indexOf(e.key) + 1;

export const duelOpen = s => s.duel >= 0;
