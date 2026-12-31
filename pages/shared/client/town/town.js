import { kilns } from './kilns.js';
import { market } from './market.js';
import { snow } from './snow.js';
import { dyes } from './dyes.js';
import { bay } from './bay.js';
import { dunes } from './dunes.js';
import { flowers } from './flowers.js';
import { kites } from './kites.js';
export { props } from './props.js';
export { model } from './tokens.js';

export const worlds = {
  kilns: ['Kiln Lane', ['Clay', 'Firewood', 'Glaze', 'Roof Tile', 'Big Kiln'], 0xf09a5c],
  market: ['Old Market', ['Fruit', 'Rice', 'Tea', 'Noodle', 'Sweet Soup'], 0xf0b95c],
  snow: ['Snow Hill', ['Snowball', 'Salt', 'Pine', 'Mist', 'Cabin'], 0x6cc4e6],
  dyes: ['Dye Yard', ['Indigo', 'Turmeric', 'Thread', 'Cotton', 'Silk'], 0x6f8fe8],
  bay: ['Windy Bay', ['Wave', 'Sail', 'Anchor', 'Buoy', 'Harbour'], 0x4fb3c9],
  dunes: ['Sand Hills', ['Seashell', 'Pineapple', 'Breeze', 'Well', 'Lookout'], 0xe8bd5a],
  flowers: ['Flower Wood', ['Roots', 'Moss', 'Mushroom', 'Leaf', 'Blossom'], 0xf08fb4],
  kites: ['Kite Field', ['Grass', 'Bamboo', 'Paper', 'String', 'Whistle'], 0x8cc66a],
};
export const maps = { inner: [kilns, market, snow, dyes], outer: [bay, dunes, flowers, kites] };
export const specialVi = { Start: 'Khởi hành', Isle: 'Đảo', Fair: 'Hội Phố', Flight: 'Bay', Chance: 'Cơ hội', Tax: 'Thuế', Beach: 'Biển' };
