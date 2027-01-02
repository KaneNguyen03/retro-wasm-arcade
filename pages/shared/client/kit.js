import * as T from 'three';import{RoundedBoxGeometry}from'three/addons/geometries/RoundedBoxGeometry.js';import{mergeVertices}from'three/addons/utils/BufferGeometryUtils.js';
export{T};export const INK=0x07060c;
const g3=new T.DataTexture(new Uint8Array([48,48,112,190,255,255]),6,1,T.RedFormat);g3.minFilter=g3.magFilter=T.NearestFilter;g3.needsUpdate=true;
export const mats={};export const mat=(c,e=0)=>mats[c+'_'+e]??=e?new T.MeshBasicMaterial({color:c}):new T.MeshToonMaterial({color:c,gradientMap:g3,side:T.DoubleSide,shadowSide:T.BackSide});
export const RES={value:new T.Vector2(780,1688)};const hm={};const hull=px=>hm[px]??=new T.ShaderMaterial({side:T.BackSide,uniforms:{r:RES,t:{value:px}},vertexShader:'uniform vec2 r;uniform float t;void main(){vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);vec3 n=normalize(normalMatrix*normal);vec2 d=(projectionMatrix*vec4(n,0.)).xy;d=normalize(d+1e-5)*min(1.,length(n.xy)*1.6);p.xy+=d*t*2./r*p.w;gl_Position=p;}',fragmentShader:'void main(){gl_FragColor=vec4(.027,.024,.047,1.);}'});
const hg=new WeakMap();export const hullGeo=g=>{if(!hg.has(g)){let q=new T.BufferGeometry();q.setAttribute('position',g.attributes.position.clone());if(g.index)q.setIndex(g.index.clone());q=mergeVertices(q,1e-3);q.computeVertexNormals();hg.set(g,q)}return hg.get(g)};
export function add(p,g,c,[x=0,y=0,z=0]=[],{r=[0,0,0],s=1,px=5,e=0}={}){const m=new T.Mesh(g,mat(c,e));m.position.set(x,y,z);m.rotation.set(...r);Array.isArray(s)?m.scale.set(...s):m.scale.setScalar(s);m.castShadow=!e;m.receiveShadow=!e;if(px){const h=new T.Mesh(pace.owed?g:hullGeo(g),hull(px));pace.owed?.push(h);m.add(h)}p.add(m);return m}
const gc={};export const pace={left:Infinity,owed:null};export const C=(k,f)=>{if(gc[k])return gc[k];if(pace.left<=0)throw pace;const t=performance.now();gc[k]=f();pace.left-=performance.now()-t;return gc[k]};
export const forget=()=>{for(const k in gc)delete gc[k]};
export const box=(w,h,d,r=.05)=>C('b'+[w,h,d,r],()=>new RoundedBoxGeometry(w,h,d,2,Math.min(r,w/2.01,h/2.01,d/2.01)));
export const cyl=(a,b,h,n=20)=>C('c'+[a,b,h,n],()=>new T.CylinderGeometry(a,b,h,n));
export const ball=(r,a=24)=>C('s'+[r,a],()=>new T.SphereGeometry(r,a,16));
export const dome=(r)=>C('d'+r,()=>new T.SphereGeometry(r,24,12,0,6.2832,0,1.5708));
export const cap=(r,l)=>C('k'+[r,l],()=>new T.CapsuleGeometry(r,l,6,16));
export const tor=(R,r,a=6.2832)=>C('t'+[R,r,a],()=>new T.TorusGeometry(R,r,10,32,a));
export const lathe=(k,p,n=24)=>C('l'+k,()=>new T.LatheGeometry((p[0][1]>p[p.length-1][1]?[...p].reverse():p).map(a=>new T.Vector2(...a)),n));
export const ext=(k,p,d,bev=.02)=>C('e'+k,()=>{const s=new T.Shape(p.map(a=>new T.Vector2(...a)));const g=new T.ExtrudeGeometry(s,{depth:d,bevelEnabled:true,bevelSize:bev,bevelThickness:bev,bevelSegments:1});g.translate(0,0,-d/2);return g});
export const loft=(R,n=40)=>{const v=[],ix=[];for(const[y,w,d,z=0,x=0,e=2.5]of R)for(let i=0;i<n;i++){const a=i/n*6.28319,c=Math.cos(a),s=Math.sin(a),p=2/e;v.push(x+w*Math.sign(c)*Math.abs(c)**p,y,z+d*Math.sign(s)*Math.abs(s)**p)}const m=R.length;for(let r=0;r<m-1;r++)for(let i=0;i<n;i++){const a=r*n+i,b=r*n+(i+1)%n,c=a+n,d=b+n;ix.push(a,c,b,b,c,d)}for(const[r,f]of[[0,1],[m-1,0]]){const q=R[r],c=v.length/3;v.push(q[4]||0,q[0],q[3]||0);for(let i=0;i<n;i++){const a=r*n+i,b=r*n+(i+1)%n;f?ix.push(c,a,b):ix.push(c,b,a)}}if(R[0][0]>R[m-1][0])for(let i=0;i<ix.length;i+=3)[ix[i],ix[i+1]]=[ix[i+1],ix[i]];const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setIndex(ix);g.computeVertexNormals();return g};
