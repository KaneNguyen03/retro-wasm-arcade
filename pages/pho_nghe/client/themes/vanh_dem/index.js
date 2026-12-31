import { wear } from '../../theme.js';
import { build } from './figure.js';
import { icons } from './icons.js';
import { crafts, people, spare } from './names.js';
import { pictures } from './pictures.js';
import { centre, claim, props } from './props.js';
import { ice, ore, ridge, wreck } from './regions.js';
import { text } from './text.js';
import * as tools from './tools.js';

wear({
  id: 'vanh_dem', crafts, people, spare, text, icons, build, pictures, props, centre, claim, tools,
  maps: { rim: [ore, ice, ridge, wreck] },
  squares: {
    Start: { en: 'Main Gate', vi: 'Cổng Chính' }, Isle: { en: 'Blind Spot', vi: 'Vùng Mù' }, Fair: { en: 'Reactor', vi: 'Lò Điện' }, Flight: { en: 'Launch', vi: 'Bệ Phóng' },
    Chance: { en: 'Signal', vi: 'Tin Khẩn' }, Tax: { en: 'Supply', vi: 'Quân Nhu' }, Beach: { en: 'Drop Zone', vi: 'Bãi Đáp' },
  },
  light: { a: 0x7d8cc0, ai: 1.15, c: 0xd2deff, ci: 2.7, r: 0xff9a4a, ri: 2.6, p: [-4.6, 9.6, 6.2], rp: [6, 3, -6] },
  studio: { a: 0x5f6f9c, ai: 1.1, c: 0xd6e2ff, ci: 2.4, r: 0xff9a4a, ri: 3.4, rp: [6, 4, -5] },
  edge: 0x9fc4ff,
  paint: { base: 0x14161d, shelf: 0x242936, stand: 0x4b5568, trim: 0xd9a441, plain: 0x5f6a7d, deck: 0x333a49, stage: 0x3a4252, dust: 0x8d93a3, splash: [0x8fe6ff, 0xffd98a, 0x596377] },
});
