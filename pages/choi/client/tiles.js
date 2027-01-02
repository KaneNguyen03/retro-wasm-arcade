import { GAMES } from './games.js';
import { HUB } from './hub.js';
import { TEXT } from './text.js';

export const TILES = [
  ...GAMES.filter(game => game.listed).map(game => ({ ...game, href: `${game.id}/`, lang: true, small: true })),
  ...HUB,
];

const crowd = (players, t) => {
  const [least, most = least] = [players].flat();
  return (most > 1 ? t.players : t.player).replace('{}', least == most ? least : `${least}–${most}`);
};

export const words = (tile, lang) => ({
  name: tile[lang],
  how: tile.how[lang],
  marks: [crowd(tile.players, TEXT[lang]), TEXT[lang].minutes.replace('{}', tile.minutes), TEXT[lang].ages],
});

export const link = (tile, lang) => (tile.lang && lang == 'en' ? `${tile.href}?lang=en` : tile.href);
