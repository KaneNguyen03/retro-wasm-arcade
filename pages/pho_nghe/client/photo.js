import { T, RES } from './kit.js';
import { lit } from './parts.js';
import { build } from './figure.js';
import { model } from './tokens.js';

const taken = new Map();

export const photo = (renderer, what, w, h) => {
  const key = [what, w, h].join();
  if (taken.has(key)) return taken.get(key);
  const room = new T.Scene(), light = lit(room, 5), person = typeof what == 'string', figure = person ? build(what, 3.4) : model(what);
  light.shadow.mapSize.set(512, 512);
  const { size = 1 } = figure.userData.joints ?? {}, at = person ? 3.0 * size : 0, lens = new T.PerspectiveCamera(person ? 9.2 : 11, w / h, 1, 40);
  figure.scale.setScalar(size);
  figure.rotation.y = person ? .16 : -.35;
  room.add(figure);
  lens.position.set(0, at + (person ? .3 : 1.6), 18);
  lens.lookAt(0, at + (person ? .1 : 0), 0);
  const size0 = renderer.getSize(new T.Vector2()), ratio = renderer.getPixelRatio(), res = RES.value.clone();
  renderer.setPixelRatio(1);
  renderer.setSize(w * 2, h * 2, false);
  RES.value.set(w * 2, h * 2);
  renderer.render(room, lens);
  const canvas = document.createElement('canvas');
  canvas.width = w * 2;
  canvas.height = h * 2;
  canvas.getContext('2d').drawImage(renderer.domElement, 0, 0);
  light.shadow.dispose();
  RES.value.copy(res);
  renderer.setPixelRatio(ratio);
  renderer.setSize(size0.x, size0.y, false);
  const url = canvas.toDataURL();
  taken.set(key, url);
  return url;
};
