import { T, RES } from './kit.js';
import { kit, lit } from './parts.js';
import { theme } from './theme.js';

const taken = new Map();

export const photo = (renderer, what, w, h) => {
  const key = [what, w, h].join();
  if (taken.has(key)) return taken.get(key);
  const room = new T.Scene(), light = lit(room, 5, theme.studio), person = typeof what == 'string', figure = person ? theme.build(what, 3.4) : new T.Group();
  if (!person) theme.pictures[what](kit(3.4), figure);
  light.castShadow = false;
  const { size = 1, eye = 0 } = figure.userData.joints ?? {}, at = eye * size, lens = new T.PerspectiveCamera(person ? 9.2 : 11, w / h, 1, 40);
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
  RES.value.copy(res);
  renderer.setPixelRatio(ratio);
  renderer.setSize(size0.x, size0.y, false);
  const url = canvas.toDataURL();
  taken.set(key, url);
  return url;
};
