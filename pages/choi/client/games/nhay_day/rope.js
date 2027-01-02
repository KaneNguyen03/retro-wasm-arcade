import { T } from '../../../../shared/client/parts.js';
import { THICK, ropeAt } from './view.js';

const LINKS = 40, SIDES = 7;
const RED = new T.Color(0xe8442f), CREAM = new T.Color(0xfff1c9), GOLD = new T.Color(0xffc21a), PLAIN = new T.Color(0xffffff), INK = new T.Color(0x07060c);

const tube = (radius, material) => {
  const shape = new T.BufferGeometry(), at = new Float32Array((LINKS + 1) * SIDES * 3), corners = [];
  for (let i = 0; i < LINKS; i++) for (let j = 0; j < SIDES; j++) {
    const a = i * SIDES + j, b = i * SIDES + (j + 1) % SIDES;
    corners.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
  }
  shape.setAttribute('position', new T.BufferAttribute(at, 3).setUsage(T.DynamicDrawUsage));
  shape.setIndex(corners);
  const mesh = new T.Mesh(shape, material);
  mesh.frustumCulled = false;
  return { mesh, at, radius };
};

export function rope(scene) {
  const colors = new Float32Array((LINKS + 1) * SIDES * 3);
  for (let i = 0; i <= LINKS; i++) for (let j = 0; j < SIDES; j++) (i % 4 < 2 ? RED : CREAM).toArray(colors, (i * SIDES + j) * 3);
  const paint = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
  const core = tube(THICK, paint), line = tube(THICK * 1.75, new T.MeshBasicMaterial({ color: INK, side: T.BackSide }));
  core.mesh.geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
  core.mesh.castShadow = true;
  scene.add(core.mesh, line.mesh);
  const along = new T.Vector3(), up = new T.Vector3(), side = new T.Vector3(), here = new T.Vector3(), to = new T.Vector3();
  return {
    draw(angle, glow) {
      up.set(0, Math.sin(angle), -Math.cos(angle));
      for (let i = 0; i <= LINKS; i++) {
        here.set(...ropeAt(i / LINKS, angle));
        along.set(...ropeAt(Math.min(i + 1, LINKS) / LINKS, angle)).sub(to.set(...ropeAt(Math.max(i - 1, 0) / LINKS, angle))).normalize();
        side.crossVectors(along, up);
        for (let j = 0; j < SIDES; j++) {
          const turn = j / SIDES * 2 * Math.PI, a = Math.cos(turn), b = Math.sin(turn);
          for (const { at, radius } of [core, line]) to.copy(here).addScaledVector(up, a * radius).addScaledVector(side, b * radius).toArray(at, (i * SIDES + j) * 3);
        }
      }
      paint.color.copy(PLAIN).lerp(GOLD, glow);
      for (const { mesh } of [core, line]) mesh.geometry.attributes.position.needsUpdate = true;
    },
  };
}
