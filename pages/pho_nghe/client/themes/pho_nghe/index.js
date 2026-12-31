import { flag } from '../../parts.js';
import { wear } from '../../theme.js';
import { bay } from './bay.js';
import { centre } from './centre.js';
import { dunes } from './dunes.js';
import { dyes } from './dyes.js';
import { build } from './figure.js';
import { flowers } from './flowers.js';
import { icons } from './icons.js';
import { kilns } from './kilns.js';
import { kites } from './kites.js';
import { market } from './market.js';
import { crafts, people, spare } from './names.js';
import { pictures } from './pictures.js';
import { props } from './props.js';
import { snow } from './snow.js';
import { text } from './text.js';
import * as tools from './tools.js';

wear({
  id: 'pho_nghe', crafts, people, spare, text, icons, build, pictures, props, centre, tools,
  maps: { inner: [kilns, market, snow, dyes], outer: [bay, dunes, flowers, kites] },
  squares: {
    Start: { en: 'Start', vi: 'Khởi hành' }, Isle: { en: 'Isle', vi: 'Đảo' }, Fair: { en: 'Fair', vi: 'Hội Phố' }, Flight: { en: 'Flight', vi: 'Bay' },
    Chance: { en: 'Chance', vi: 'Cơ hội' }, Tax: { en: 'Tax', vi: 'Thuế' }, Beach: { en: 'Beach', vi: 'Biển' },
  },
  claim: (k, g, color) => flag(k, g, [0, 0, 0], color, 1.7),
  light: { a: 0x9a96b8, ai: 1.05, c: 0xfff2de, ci: 3.0, r: 0xff9a5a, ri: .8, p: [-4.6, 9.6, 6.2] },
  studio: {},
  paint: { base: 0x2a2734, shelf: 0x3a3648, stand: 0x6a6580, trim: 0xe2b063, plain: 0x8d97a4, deck: 0x5a566c, stage: 0xe6cf9f, dust: 0xe9dcc0, splash: [0x3d9bd0, 0x7fcbe8, 0xffffff] },
});
