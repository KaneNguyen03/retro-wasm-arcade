import { T, RES, mats } from './kit.js';

const KINDS = {
  ink: {
    is: m => m.isShaderMaterial && m.uniforms.r === RES && m.vertexShader.includes('uniform float t;'),
    make: m => new T.ShaderMaterial({ side: m.side, uniforms: { r: RES }, vertexShader: m.vertexShader.replace('uniform float t;', 'attribute float t;'), fragmentShader: m.fragmentShader }),
  },
  paint: {
    is: (m, kept) => m.isMeshToonMaterial && kept.has(m),
    make: m => Object.assign(m.clone(), { color: new T.Color(0xffffff), vertexColors: true, onBeforeCompile: m.onBeforeCompile }),
  },
  flat: {
    is: (m, kept) => m.isMeshBasicMaterial && kept.has(m),
    make: m => Object.assign(m.clone(), { color: new T.Color(0xffffff), vertexColors: true }),
  },
};
const worn = {};

const collectLots = src => {
  const lots = new Map();
  src.traverseVisible(m => {
    if (!m.isMesh) return;
    const key = m.material.uuid + m.castShadow + m.receiveShadow;
    let lot = lots.get(key);
    if (!lot) {
      lot = { seq: lots.size, material: m.material, meshes: [] };
      lots.set(key, lot);
    }
    lot.meshes.push(m);
  });
  return lots;
};

const ensureWorn = lots => {
  const kept = new Set(Object.values(mats));
  const list = [...lots.values()];
  for (const lot of list) lot.kind = Object.keys(KINDS).find(k => KINDS[k].is(lot.material, kept));
  for (const [kind, { make }] of Object.entries(KINDS)) {
    if (worn[kind]) continue;
    const first = list.find(lot => lot.kind == kind);
    if (first) worn[kind] = make(first.material);
  }
};

const groupByWear = lots => {
  const together = new Map();
  for (const lot of lots.values()) {
    const [{ castShadow, receiveShadow }] = lot.meshes;
    const wear = worn[lot.kind] ?? lot.material;
    const key = wear.uuid + castShadow + receiveShadow;
    let group = together.get(key);
    if (!group) {
      group = { wear, castShadow, receiveShadow, lots: [] };
      together.set(key, group);
    }
    group.lots.push(lot);
  }
  return together;
};

const countBuffers = list => {
  let nv = 0, ni = 0;
  for (const lot of list) {
    for (const { geometry: g } of lot.meshes) {
      const c = g.attributes.position.count;
      nv += c;
      ni += g.index ? g.index.count : c;
    }
  }
  return { nv, ni };
};

const writeVertices = (attrs, xform, dst, color, offset) => {
  const { p, n, c } = attrs, { e, t } = xform, { P, N, C } = dst;
  const { r, g: green, b: blue } = color ?? {};
  for (let i = 0, j = 0, o = offset * 3; i < c; i++, j += 3, o += 3) {
    const x = p[j], y = p[j + 1], z = p[j + 2];
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    P[o] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
    P[o + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
    P[o + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
    if (n) {
      const nx = n[j], ny = n[j + 1], nz = n[j + 2];
      const X = t[0] * nx + t[3] * ny + t[6] * nz;
      const Y = t[1] * nx + t[4] * ny + t[7] * nz;
      const Z = t[2] * nx + t[5] * ny + t[8] * nz;
      const k = 1 / (Math.sqrt(X * X + Y * Y + Z * Z) || 1);
      N[o] = X * k;
      N[o + 1] = Y * k;
      N[o + 2] = Z * k;
    }
    if (C) {
      C[o] = r;
      C[o + 1] = green;
      C[o + 2] = blue;
    }
  }
};

const writeIndices = (index, c, flipped, I, a, b) => {
  const x = index?.array, corners = index ? index.count : c;
  const second = flipped ? 2 : 1, third = flipped ? 1 : 2;
  for (let i = 0; i < corners; i += 3, b += 3) {
    I[b] = a + (x ? x[i] : i);
    I[b + second] = a + (x ? x[i + 1] : i + 1);
    I[b + third] = a + (x ? x[i + 2] : i + 2);
  }
  return b;
};

const writeLot = (lot, inverse, M, Q, dst, state) => {
  const { seq, material, meshes } = lot;
  const first = state.a, start = state.b, width = material.uniforms?.t?.value;
  for (const m of meshes) {
    M.multiplyMatrices(inverse, m.matrixWorld);
    Q.getNormalMatrix(M);
    const g = m.geometry, pos = g.attributes.position, c = pos.count, u = g.attributes.uv?.array;
    writeVertices({ p: pos.array, n: g.attributes.normal?.array, c }, { e: M.elements, t: Q.elements }, dst, material.color, state.a);
    if (dst.U && u) dst.U.set(u.subarray(0, c * 2), state.a * 2);
    if (dst.W) dst.W.fill(width, state.a, state.a + c);
    state.b = writeIndices(g.index, c, M.determinant() < 0, dst.I, state.a, state.b);
    state.a += c;
  }
  return { seq, color: material.color, v: first, n: state.a - first, i: start, m: state.b - start };
};

const buildMergedMesh = ({ wear, castShadow, receiveShadow, lots: list }, inverse, M, Q) => {
  list.sort((a, b) => a.material.id - b.material.id);
  const { nv, ni } = countBuffers(list);
  const tinted = wear == worn.paint || wear == worn.flat, lined = wear == worn.ink;
  const dst = {
    P: new Float32Array(nv * 3),
    N: new Float32Array(nv * 3),
    I: new Uint32Array(ni),
    U: tinted || lined ? null : new Float32Array(nv * 2),
    C: tinted ? new Float32Array(nv * 3) : null,
    W: lined ? new Float32Array(nv) : null,
  };
  const state = { a: 0, b: 0 };
  const parts = list.map(lot => writeLot(lot, inverse, M, Q, dst, state));
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(dst.P, 3));
  g.setAttribute('normal', new T.BufferAttribute(dst.N, 3));
  if (dst.U) g.setAttribute('uv', new T.BufferAttribute(dst.U, 2));
  if (dst.C) g.setAttribute('color', new T.BufferAttribute(dst.C, 3));
  if (dst.W) g.setAttribute('t', new T.BufferAttribute(dst.W, 1));
  g.setIndex(new T.BufferAttribute(dst.I, 1));
  const mesh = new T.Mesh(g, wear);
  Object.assign(mesh, { castShadow, receiveShadow, frustumCulled: false });
  mesh.userData.parts = parts;
  return mesh;
};

export function* baking(src) {
  src.updateMatrixWorld(true);
  const inverse = src.matrixWorld.clone().invert(), out = new T.Group();
  const lots = collectLots(src);
  ensureWorn(lots);
  const together = groupByWear(lots);
  const M = new T.Matrix4(), Q = new T.Matrix3();
  for (const entry of together.values()) {
    yield;
    out.add(buildMergedMesh(entry, inverse, M, Q));
  }
  return out;
}
export const bake = src => {
  const work = baking(src);
  let step;
  do step = work.next(); while (!step.done);
  return step.value;
};
