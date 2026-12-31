import { ALL } from './legions.js';
import { HEROES as chu } from './heroes/chu.js';
import { HEROES as neo } from './heroes/neo.js';
import { HEROES as den } from './heroes/den.js';
import { HEROES as lao } from './heroes/lao.js';
import { HEROES as sun } from './heroes/sun.js';
import { HEROES as vay } from './heroes/vay.js';
import { HEROES as ham } from './heroes/ham.js';
import { HEROES as tra } from './heroes/tra.js';
import { HEROES as ang } from './heroes/ang.js';
import { HEROES as sal } from './heroes/sal.js';
import { HEROES as car } from './heroes/car.js';
import { HEROES as min } from './heroes/min.js';
import { HEROES as dea } from './heroes/dea.js';
import { HEROES as gre } from './heroes/gre.js';
import { HEROES as cri } from './heroes/cri.js';
import { HEROES as rav } from './heroes/rav.js';

const CAST = { chu, neo, den, lao, sun, vay, ham, tra, ang, sal, car, min, dea, gre, cri, rav };
export const build = (id, px) => {
  const [legion, hero = 'soldier'] = id.split('.');
  if (hero == 'soldier' && ALL[legion]) return ALL[legion](px);
  const root = CAST[legion][hero](px), { b, bare } = root.userData.joints;
  if (bare) {
    b.head.position.y -= .037 * b.head.scale.y;
    b.head.scale.multiply({ x: 1.07, y: .89, z: 1.02 });
  }
  return root;
};
