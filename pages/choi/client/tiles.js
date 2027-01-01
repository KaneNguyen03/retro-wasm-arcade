import { GAMES } from './games.js';
import { HUB } from './hub.js';
import { TEXT } from './text.js';

export const TILES = [
  ...GAMES.filter(game => game.listed).map(game => ({ ...game, href: `${game.id}/`, lang: true, small: true })),
  ...HUB,
];

export const words = (tile, lang) => ({
  name: tile[lang],
  how: tile.how[lang],
  marks: [TEXT[lang].players.replace('{}', tile.players), TEXT[lang].minutes.replace('{}', tile.minutes), TEXT[lang].ages],
});

export const link = (tile, lang) => (tile.lang && lang == 'en' ? `${tile.href}?lang=en` : tile.href);
