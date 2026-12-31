import { T, box, loft, cyl, ball, tor, ext } from '../../shared/client/kit.js';
import { PI, V, key, kit, rng as rand } from '../../shared/client/parts.js';

export { T, PI, V, box, loft, cyl, ball, tor, kit, rand };
export const lerp = (a, b, t) => a + (b - a) * t;
export const slab = (pts, depth, bev = .025) => ext(key('ops', ...pts.flat(), depth, bev), pts, depth, bev);

export const ringSkin=(Rs)=>{const n=Rs[0].length,v=[],ix=[];for(const q of Rs)for(const p of q)v.push(...p);for(let i=0;i<Rs.length-1;i++)for(let j=0;j<n;j++){const a=i*n+j,b=i*n+(j+1)%n,c=a+n,d=b+n;ix.push(a,b,c,b,d,c)}for(const[i,f]of[[0,0],[Rs.length-1,1]])for(let j=1;j<n/2;j++){const a=i*n+j-1,b=i*n+j,c=i*n+n-j,d=i*n+n-1-j;f?ix.push(a,b,c,b,d,c):ix.push(a,c,b,b,c,d)}const g=new T.BufferGeometry();let vol=0;for(let i=0;i<ix.length;i+=3){const[a,b,c]=[ix[i]*3,ix[i+1]*3,ix[i+2]*3];vol+=v[a]*(v[b+1]*v[c+2]-v[b+2]*v[c+1])+v[a+1]*(v[b+2]*v[c]-v[b]*v[c+2])+v[a+2]*(v[b]*v[c+1]-v[b+1]*v[c])}if(vol<0)for(let i=0;i<ix.length;i+=3)[ix[i],ix[i+1]]=[ix[i+1],ix[i]];g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setIndex(ix);g.computeVertexNormals();return g};

export const prof = stops => t => {
  for (let i = 1; i < stops.length; i++) {
    const [a, x] = stops[i - 1], [b, y] = stops[i];
    if (t <= b) return lerp(x, y, (t - a) / (b - a || 1));
  }
  return stops[stops.length - 1][1];
};

export const tube = (points, radius, { n = 14, seg = 28, flat = 1, tension = .5 } = {}) => {
  const curve = new T.CatmullRomCurve3(points, false, 'catmullrom', tension);
  const frames = curve.computeFrenetFrames(seg, false);
  const rings = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, p = curve.getPointAt(t), r = typeof radius == 'function' ? radius(t) : radius;
    const N = frames.normals[i], B = frames.binormals[i];
    rings.push(Array.from({ length: n }, (_, j) => {
      const a = j / n * PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r * flat;
      return [p.x + N.x * c + B.x * s, p.y + N.y * c + B.y * s, p.z + N.z * c + B.z * s];
    }));
  }
  return ringSkin(rings);
};

export const coil = (from, to, R, turns, r, { R1 = R } = {}) => {
  const axis = to.clone().sub(from), len = axis.length();
  axis.normalize();
  const u = V(0, 0, 1).cross(axis).normalize(), v = axis.clone().cross(u);
  const steps = Math.round(turns * 14), pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, a = t * turns * PI * 2, q = lerp(R, R1, t);
    pts.push(from.clone().addScaledVector(axis, t * len).addScaledVector(u, Math.cos(a) * q).addScaledVector(v, Math.sin(a) * q));
  }
  return tube(pts, r, { n: 8, seg: steps * 2 });
};
