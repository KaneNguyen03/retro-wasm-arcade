import { T, RES, mat } from './kit4.js';
import { cyl } from './parts.js';


const HALF = 512;
const simplify = (root, cell, foot) => {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert(), M = new T.Matrix4(), Q = new T.Matrix3(), v = new T.Vector3(), n = new T.Vector3();
  const cells = new Map(), sums = [], corners = new Map(), points = [], faces = new Map();
  const cellOf = () => {
    const id = Math.round(v.x / cell) + HALF + (Math.round(v.y / cell) + HALF) * 1024 + (Math.round(v.z / cell) + HALF) * 1048576;
    let c = cells.get(id);
    if (c == null) { cells.set(id, c = sums.length); sums.push([0, 0, 0, 0]); }
    const s = sums[c];
    s[0] += v.x;
    s[1] += v.y;
    s[2] += v.z;
    s[3]++;
    return c;
  };
  const lots = [], groups = new Map();
  root.traverseVisible(m => {
    if (!m.isMesh) return;
    const group = groups.get(m.parent) ?? groups.set(m.parent, groups.size).get(m.parent);
    for (const part of m.userData.parts ?? []) if (part.color) lots.push({ m, group, part });
  });
  lots.sort((a, b) => a.group - b.group || a.part.seq - b.part.seq);
  lots.forEach(({ m, part }, k) => {
    const paint = k + 1, { color, v: first, n: count } = part;
    const { position, normal } = m.geometry.attributes, index = m.geometry.index, at = new Int32Array(count), to = new Int32Array(count);
    M.multiplyMatrices(inverse, m.matrixWorld);
    Q.getNormalMatrix(M);
    for (let j = 0; j < count; j++) {
      v.fromBufferAttribute(position, first + j).applyMatrix4(M);
      at[j] = cellOf();
      n.fromBufferAttribute(normal, first + j).applyMatrix3(Q).normalize();
      const id = (at[j] * 512 + paint) * 8 + (n.x > 0 ? 1 : 0) + (n.y > 0 ? 2 : 0) + (n.z > 0 ? 4 : 0);
      let p = corners.get(id);
      if (p == null) { corners.set(id, p = points.length); points.push({ cell: at[j], n: new T.Vector3(), color }); }
      points[p].n.add(n);
      to[j] = p;
    }
    for (let j = part.i; j < part.i + part.m; j += 3) {
      const [a, b, c] = [index.getX(j) - first, index.getX(j + 1) - first, index.getX(j + 2) - first], q = [at[a], at[b], at[c]];
      if (q[0] == q[1] || q[1] == q[2] || q[0] == q[2]) continue;
      const [x, y, z] = [...q].sort((a, b) => a - b);
      faces.set((x * 65536 + y) * 65536 + z, [to[a], to[b], to[c], ...q]);
    }
  });
  for (const s of sums) for (let d = 0; d < 3; d++) s[d] /= s[3];
  const body = { position: [], normal: [], color: [], index: [] }, shell = { position: sums.flatMap(s => s.slice(0, 3)), index: [] };
  for (const p of points) {
    p.n.normalize();
    body.position.push(...sums[p.cell].slice(0, 3));
    body.normal.push(p.n.x, p.n.y, p.n.z);
    body.color.push(p.color.r, p.color.g, p.color.b);
  }
  for (const f of faces.values()) { body.index.push(f[0], f[1], f[2]); shell.index.push(f[3], f[4], f[5]); }
  for (const [g, y, color] of foot) {
    const from = body.position.length / 3, base = shell.position.length / 3, tint = new T.Color(color), { position, normal } = g.attributes;
    for (let j = 0; j < position.count; j++) {
      body.position.push(position.getX(j), position.getY(j) + y, position.getZ(j));
      body.normal.push(normal.getX(j), normal.getY(j), normal.getZ(j));
      body.color.push(tint.r, tint.g, tint.b);
      shell.position.push(position.getX(j), position.getY(j) + y, position.getZ(j));
    }
    for (const j of g.index.array) { body.index.push(from + j); shell.index.push(base + j); }
  }
  const make = ({ index, ...parts }) => {
    const g = new T.BufferGeometry();
    for (const k in parts) g.setAttribute(k, new T.Float32BufferAttribute(parts[k], 3));
    return g.setIndex(index);
  };
  const outline = make(shell);
  outline.computeVertexNormals();
  return [make(body), outline];
};

const ink = px => new T.ShaderMaterial({
  side: T.BackSide,
  uniforms: { r: RES, t: { value: px } },
  vertexShader: `uniform vec2 r; uniform float t;
    void main() {
      vec4 q = modelViewMatrix * instanceMatrix * vec4(position, 1.);
      q.z -= .07;
      vec4 p = projectionMatrix * q;
      vec3 n = normalize(normalMatrix * mat3(instanceMatrix) * normal);
      vec2 d = (projectionMatrix * vec4(n, 0.)).xy;
      d = normalize(d + 1e-5) * min(1., length(n.xy) * 1.6);
      p.xy += d * t * 2. / r * p.w;
      gl_Position = p;
    }`,
  fragmentShader: 'void main() { gl_FragColor = vec4(.027, .024, .047, 1.); }',
});

export const minis = ({ scene, fx, soldiers, colors, stands, cell = .12 }) => {
  const paint = new T.MeshToonMaterial({ vertexColors: true, gradientMap: mat(0xffffff).gradientMap, side: T.DoubleSide }), line = ink(2.2);
  const group = new T.Group(), state = stands.map(p => p && { seat: -1, want: -1, size: 0, y: 0, turn: 0 });
  group.renderOrder = 9;
  scene.add(group);
  const kinds = soldiers.map((o, p) => {
    const pair = simplify(o, cell, [[cyl(1.32, 1.42, .30, 22), -.15, colors[p]], [cyl(1.02, 1.02, .04, 22), .01, 0x15131c]]);
    return pair.map((g, j) => {
      const m = new T.InstancedMesh(g, j ? line : paint, stands.length);
      m.count = 0;
      m.frustumCulled = false;
      group.add(m);
      return m;
    });
  });
  const M = new T.Matrix4(), turn = new T.Quaternion(), place = new T.Vector3(), scale = new T.Vector3(), up = new T.Vector3(0, 1, 0), dim = new T.Color(0x4a4658), full = new T.Color(0xffffff);
  let lit = null;
  const lay = () => {
    kinds.forEach(([body, shell], p) => {
      let n = 0;
      state.forEach((s, i) => {
        if (!s || s.seat != p || s.size < .01) return;
        place.copy(stands[i].at);
        place.y += s.y;
        M.compose(place, turn.setFromAxisAngle(up, s.turn), scale.setScalar(stands[i].size * s.size));
        body.setMatrixAt(n, M);
        shell.setMatrixAt(n, M);
        body.setColorAt(n++, lit && !lit.includes(i) ? dim : full);
      });
      body.count = shell.count = n;
      body.visible = shell.visible = n > 0;
      body.instanceMatrix.needsUpdate = shell.instanceMatrix.needsUpdate = true;
      if (body.instanceColor) body.instanceColor.needsUpdate = true;
    });
  };
  const leave = async (s, i, now) => {
    fx.dust(stands[i].at, 6, .8);
    await fx.run(.20, u => { if (s.want == now) { s.size = 1 - u; s.y = u * 1.2; s.turn = u * 5; lay(); } });
  };
  return {
    kinds, lay,
    seats: () => state.map(s => s ? s.want : -1),
    async own(i, seat, quiet) {
      const s = state[i];
      if (!s || s.want == seat) return;
      s.want = seat;
      if (quiet) { Object.assign(s, { seat, size: seat < 0 ? 0 : 1, y: 0, turn: 0 }); lay(); return; }
      if (s.seat >= 0) await leave(s, i, seat);
      if (s.want != seat) return;
      s.seat = seat;
      s.turn = 0;
      if (seat < 0) { s.size = 0; lay(); return; }
      let landed = false;
      await fx.run(.46, u => {
        if (s.want != seat) return;
        s.size = u < .6 ? fx.ease.out(u / .6) : 1;
        s.y = u < .6 ? 3 * (1 - (u / .6) ** 2) : .35 * Math.sin((u - .6) / .4 * Math.PI);
        if (u >= .6 && !landed) { landed = true; fx.dust(stands[i].at, 7, .8); }
        lay();
      });
      if (s.want == seat) { s.size = 1; s.y = 0; lay(); }
    },
    hop(i) {
      const s = state[i];
      if (!s || s.seat < 0) return;
      fx.run(.62, u => { s.y = 1.1 * Math.abs(Math.sin(u * Math.PI * 2)) * (1 - u * .5); s.turn = Math.sin(u * Math.PI * 2) * .5; if (u >= 1) s.y = s.turn = 0; lay(); });
    },
    light(list) { lit = list.length ? list : null; lay(); },
    pick(x, y, camera, v) {
      return state.findIndex((s, i) => {
        if (!s || s.seat < 0) return false;
        const { at, size } = stands[i], { x: x0, y: y0 } = v.copy(at).project(camera), high = v.copy(at).setY(at.y + 4.6 * size).project(camera).y;
        const wide = Math.abs(v.copy(at).setX(at.x + 1.6 * size).project(camera).x - x0);
        return Math.abs(x - x0) < wide && y > y0 - wide && y < high;
      });
    },
  };
};
