import{T,C,drape,mat,add,box,cyl,ball,tor,ext,loft,ringSkin,lathe,INK,EM}from'./kit4.js';
export const DARK=0x1b1d28,STEEL=0x59607a,BRASS=0xb0904e,CREAM=0xd8cba6;
export const V=(x,y,z)=>new T.Vector3(x,y,z),lin=(a,b,n)=>Array.from({length:n+1},(_,i)=>a+(b-a)*i/n),mix=(a,b,t)=>a+(b-a)*t,cl=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)),ss=(a,b,x)=>{const t=cl((x-a)/(b-a));return t*t*(3-2*t)};
const E0=[0,.006,.02,.045],K0=[.15,.72,.95,1],edge=(n)=>{const m=lin(.045,.955,n).slice(1,-1);return[[...E0,...m,...E0.map(x=>1-x).reverse()],[...K0,...m.map(()=>1),...[...K0].reverse()]]};
export const nrm=(f,u,v,s)=>{const h=2e-3,a=f(cl(u+h),v),b=f(cl(u-h),v),c=f(u,cl(v+h)),d=f(u,cl(v-h));return a.sub(b).cross(c.sub(d)).normalize().multiplyScalar(s)};
/* a bent plate with rounded edges over a surface f(u,v) */
export const shell=(k,f,nu,nv,th,s=1,us)=>C('sh'+k,()=>{let[U,KU]=edge(nu);if(us){U=us;KU=us.map((_,i)=>Math.min(1,.15+.85*Math.min(i,us.length-1-i)))}const[W,KV]=edge(nv);const R=U.map((u,i)=>{const o=[],q=[];W.forEach((v,j)=>{const p=f(u,v),n=nrm(f,u,v,s);o.push(p.clone().addScaledVector(n,th*Math.min(KU[i],KV[j])).toArray());q.unshift(p.clone().addScaledVector(n,-th*.25).toArray())});return[...o,...q]});const g=ringSkin(R);return s<0?g:g});
/* a band with bevelled corners swept along points; W and N give its width and outward directions */
export const strap=(k,P,W,N,w,t)=>C('st'+k,()=>ringSkin(P.map((p,i)=>{const e=Math.min(1,.35+.65*Math.min(i,P.length-1-i)),a=typeof w=='function'?w(i/(P.length-1)):w,c=Math.min(a,t)*.35;return[[-a,-t*.5],[-a,t-c],[-a+c*.3,t-c*.3],[-a+c,t],[a-c,t],[a-c*.3,t-c*.3],[a,t-c],[a,-t*.5]].map(([x,y])=>p.clone().addScaledVector(W[i],x).addScaledVector(N[i],y*e).toArray())})));
export const face=(m,n,up=V(0,1,0))=>{const z=n.clone().normalize(),x=up.clone().cross(z).normalize(),y=z.clone().cross(x);m.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(x,y,z));return m};
/* ---- helmet, origin at the ears ---- */
const HW=.25,HH=.285,HD=.315,A1=.95;
const edgeY=a=>{const q=Math.abs(a);if(q<A1)return .042+.088*(q/A1)**1.25;return mix(.13,mix(-.215,-.15,ss(1.9,2.9,q)),ss(A1,A1+.2,q))};
const skullAt=(a,s)=>{let r,y;if(s<1.5){const f=1.5-s;r=Math.cos(f)**.92;y=HH*Math.sin(f)}else{y=-(s-1.5)*HH;r=1-.10*(y/.25)**2}const p=.9,S=Math.sin(a),K=Math.cos(a),x=HW*r*Math.sign(S)*Math.abs(S)**p,z=HD*r*Math.sign(K)*Math.abs(K)**p;return V(x,y,z-(z>0?.0:-.0))};
const skull=(u,v)=>{const a=mix(-Math.PI,Math.PI,u),e=edgeY(a),end=e>0?1.5-Math.asin(e/HH):1.5-e/HH;const p=skullAt(a,Math.max(.004,v*end));if(Math.abs(a)<A1)p.z+=.034*ss(.7,1,v)*(1-(Math.abs(a)/A1)**4);return p};
const mTop=u=>{const q=Math.abs(u);return q<.1?.075:q<.24?mix(.075,-.022,ss(.1,.24,q)):-.022+.082*((q-.24)/.76)**1.15};
const mask=(u,v)=>{const q=Math.abs(u),y=mix(mTop(u),-.305+.035*q,v),t=cl((.03-y)/.33),w=mix(mix(.222,.128,ss(.02,.5,t)),.092,ss(.5,1,t));const zc=.268+.125*ss(0,.5,t)-.035*ss(.62,1,t);return V(u*w,y,zc-mix(.125,.12,t)*q**1.35)};
export function helmet(f,{keel=CREAM,filters=1,px=5,trim=BRASS,eye=EM,fine=px*.55}={}){const g=new T.Group(),A=(q,c,p=[0,0,0],o={})=>add(g,q,c,p,{px:fine,...o});
 A(ball(1,28),DARK,[0,-.02,.0],{s:[HW*.9,HH*.93,HD*.84],px:0});A(cyl(.15,.17,.14,20),DARK,[0,-.27,-.04],{px:0});
 const us=[0,...[...lin(-Math.PI,-A1-.24,12),...lin(-A1-.2,-A1,8),...lin(-A1+.03,A1-.03,22),...lin(A1,A1+.2,8),...lin(A1+.24,Math.PI,12)].slice(1,-1).map(a=>(a+Math.PI)/6.28319),1];
 A(shell('skull',skull,0,22,.022,1,us),f,[0,0,0],{px});
 A(shell('mask',(u,v)=>mask(u*2-1,v),44,18,.02,-1),f,[0,0,0],{px:fine*1.1});
 for(const s of[-1,1]){const n=V(s*.62,.05,.8),e=A(ext('eye',[[-.058,-.012],[-.046,.006],[.062,.046],[.072,.030],[.05,.004],[-.01,-.016]].map(([x,y])=>[x,y]),.012,.002),eye,[s*.108,.034,.226],{e:1,px:0});face(e,V(s*.42,.12,1));if(s<0)e.scale.x=-1;const co=add(e,ext('core',[[-.03,-.004],[.05,.032],[.055,.022],[.035,.008],[-.005,-.006]],.006,.001),0xffe08a,[0,0,.009],{e:1,px:0});
  for(const i of[0,1,2]){const u=s*(.24+i*.24),v=.54+i*.03,p=mask(u,v),n=V(s*.72,-.05,1).normalize();const m=A(box(.015,.115-i*.016,.02,.005),INK,p.clone().addScaledVector(n,.015).toArray(),{px:0});face(m,n)}
  if(filters){const c=new T.Group();c.position.set(s*.165,-.165,.2);face(c,V(s*.62,-.2,.8));g.add(c);const K=(q,k,p,o={})=>add(c,q,k,p,{px:fine*.9,...o});K(cyl(.055,.062,.1,20),STEEL,[0,0,.01],{r:[1.5708,0,0]});for(const i of[0,1,2])K(tor(.058,.009),DARK,[0,0,-.02+i*.028],{px:0});K(cyl(.045,.045,.02,20),DARK,[0,0,.06],{r:[1.5708,0,0],px:0});for(const i of[-1,0,1])K(box(.066-Math.abs(i)*.018,.010,.012,.004),STEEL,[0,i*.022,.071],{px:0})}else A(ext('chk',[[-.10,.12],[.07,.10],[.09,-.02],[.02,-.17],[-.07,-.10]],.03,.012),f,[s*.185,-.10,.185],{r:[0,s*1.0,0],s:[s,1,1]});
  A(cyl(.078,.088,.05,24),f,[s*.247,-.055,-.03],{r:[0,0,-s*1.5708]});A(cyl(.054,.054,.03,20),trim,[s*.268,-.055,-.03],{r:[0,0,-s*1.5708]});A(cyl(.03,.034,.03,6),DARK,[s*.28,-.055,-.03],{r:[0,0,-s*1.5708],px:0});}
 {const as=lin(-A1+.03,A1-.03,30),Q=as.map(a=>skull((a+Math.PI)/6.28319,1)),NN=as.map(a=>V(Math.sin(a)*1.1,.12,Math.cos(a)).normalize()),WW=as.map((a,i)=>{const d=Q[Math.min(i+1,30)].clone().sub(Q[Math.max(i-1,0)]);return NN[i].clone().cross(d).normalize()});Q.forEach((p,i)=>p.addScaledVector(WW[i],.012).addScaledVector(NN[i],.006));A(strap('brow',Q,WW,NN,t=>.021*Math.min(1,.3+5*Math.min(t,1-t)),.024),f,[0,0,0])}
 const P=[],W=[],N=[];for(const t of lin(.42,2.65,26)){const y=Math.sin(t),z=Math.cos(t),p=V(0,HH*y,HD*z);P.push(p);W.push(V(1,0,0));N.push(V(0,y/HH,z/HD).normalize())}
 if(keel!==null)A(strap('keel',P,W,N,t=>mix(.036,.026,t),.034),keel,[0,0,0]);
 return g}
/* ---- body ---- */
export const pw=(x,p)=>Math.sign(x)*Math.abs(x)**p;
const curve=(K,y)=>{for(let i=0;i<K.length-1;i++){const a=K[i],b=K[i+1];if((y-a[0])*(y-b[0])<=0){const t=ss(0,1,(y-a[0])/(b[0]-a[0]))*.5+cl((y-a[0])/(b[0]-a[0]))*.5;return a.slice(1).map((q,j)=>mix(q,b[j+1],t))}}return(Math.abs(y-K[0][0])<Math.abs(y-K[K.length-1][0])?K[0]:K[K.length-1]).slice(1)};
/* a tube round a centre line: K rows [y,w,d,x,z], angle 0 = front */
export const tube=(K,p=.75,rid=0)=>(a,y)=>{const[w,d,x=0,z=0]=curve(K,y),s=Math.sin(a),c=Math.cos(a);return V(x+w*pw(s,p),y,z+d*pw(c,p)+(c>0?rid*Math.max(0,1-Math.abs(s)*2.6):0))};
export const wrap=(f,y0,y1,a0=-Math.PI,a1=Math.PI)=>(u,v)=>{const a=mix(a0,a1,u);return f(a,mix(y0,typeof y1=='function'?y1(a):y1,v))};
const CH=[[3.24,.40,.30],[3.14,.485,.37],[2.98,.535,.41],[2.74,.535,.42],[2.54,.47,.36],[2.38,.38,.29]],chest=tube(CH,.72);
export const PX=.47,PD=.475,padR=y=>y>0?Math.sqrt(Math.max(0,1-(y/.45)**2))**.92:1+.05*(-y/.36);
export const padAt=(a,y,o=0)=>V((PX+o)*padR(y)*pw(Math.cos(a),.8),y,(PD+o)*padR(y)*pw(Math.sin(a),.86));
export const pad=(u,v)=>{const a=mix(-1.5708,1.5708,u),yb=-.27-.09*Math.cos(a)**2,sm=1.5708-yb/.45,s=mix(.05,sm,v),y=s<1.5708?.45*Math.cos(s):-(s-1.5708)*.45;return padAt(a,y)};
const along=(f,ts)=>{const P=ts.map(f);return P};
export function soldier(f,{px=5,trim=BRASS,eye=EM,sh=f,mark=CREAM,cloth=0,hat=1.08,pose='stand',kind='line',keel=CREAM}={}){const root=new T.Group(),fine=px*.55,grp=()=>{const q=new T.Group();root.add(q);return q},heavy=kind=='heavy',guard=kind=='guard',master=kind=='master';let g=grp();const trunk=g;const A=(q,c,p=[0,0,0],o={})=>add(g,q,c,p,{px,...o}),F=(m,q,c,p=[0,0,0],o={})=>add(m,q,c,p,{px:fine,...o});
 const limb=(id,a,b,R,c,m=g,o={})=>{const len=a.distanceTo(b),Y=b.clone().sub(a).normalize(),X=Y.clone().cross(V(0,0,1)).normalize(),Z=X.clone().cross(Y);const q=add(m,C('LM'+id+len.toFixed(3),()=>loft(R.map(r=>[r[0]*len,...r.slice(1)]),36)),c,[a.x,a.y,a.z],{px,...o});q.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(X,Y,Z));return q};
 const ribs=(id,a,b,r,n,m=g)=>limb('rb'+id,a,b,Array.from({length:n*2+1},(_,i)=>[i/(n*2),r*(i%2?1:.86),r*(i%2?1:.86),0,0,2]),DARK,m,{px:fine});
 const at=(m,geo,c,p,n,o={},up)=>{const q=F(m,geo,c,p.toArray(),o);face(q,n,up);return q};
 /* trunk */
 A(C('suit',()=>loft(Array.from({length:19},(_,i)=>{const y=1.98+i*.04;return[y,(i%2?.335:.30),(i%2?.255:.23),0,0,2.6]}),40)),DARK,[0,0,0],{px:fine});
 A(C('hips',()=>loft([[1.75,.10,.14],[1.83,.30,.21],[1.98,.40,.25],[2.1,.37,.25]],36)),DARK);
 A(shell('chest',wrap(chest,3.235,a=>{const q=Math.abs(a);return 2.62-.22*ss(.12,.85,q)+.06*ss(1.9,2.8,q)}),44,14,.03),f);
 const belly=tube([[2.76,.30,.36],[2.56,.31,.375],[2.38,.28,.345],[2.24,.23,.30]],.86);A(shell('belly',wrap(belly,2.76,a=>2.27+.09*Math.abs(a)**1.6,-1.0,1.0),20,12,.03),f);
 const low=tube([[2.32,.25,.29],[2.1,.24,.285]],.86);A(shell('low',wrap(low,2.33,2.08,-.78,.78),14,8,.022),f,[0,0,0],{px:fine});
 A(C('belt',()=>loft([[1.985,.40,.285],[2.0,.42,.30],[2.125,.42,.30],[2.14,.40,.285]],40)),0x4b3524);
 A(box(.24,.2,.09,.03),STEEL,[0,2.06,.31]);A(cyl(.066,.066,.05,6),trim,[0,2.06,.36],{r:[1.5708,0,0],px:fine});
 if(!guard)for(const s of[-1,1]){const p=new T.Group();p.position.set(s*.27,2.03,.285);p.rotation.y=s*.42;g.add(p);F(p,box(.19,.21,.12,.03),0x6a4a30,[0,-.01,0],{px});F(p,box(.2,.1,.135,.03),0x7d5a3b,[0,.06,.004]);F(p,ball(.018,10),trim,[0,.03,.075],{px:0})}
 A(C('cod',()=>loft([[2.02,.165,.17,.10],[1.95,.17,.20,.09],[1.85,.13,.19,.07],[1.78,.075,.14,.04]].map(r=>[...r,0,2.8]),32)),f);
 for(const s of[-1,1]){const t=new T.Group();t.position.set(s*.47,1.90,-.02);t.rotation.z=s*.2;g.add(t);F(t,box(.05,.42,.36,.024),f,[0,-.04,0],{px});F(t,box(.03,.06,.3,.012),trim,[s*.022,-.19,0],{px:0})}
 /* sigil: a lantern with rays, spread over the chest */
 {const q=y=>chest(0,y);const L=F(g,ext('lamp',[[-.05,-.10],[.05,-.10],[.068,-.06],[.068,.05],[.0,.115],[-.068,.05],[-.068,-.06]],.03,.012),trim,[0,2.86,q(2.86).z+.028]);L.rotation.x=-.02;F(L,box(.05,.085,.02,.008),eye,[0,-.012,.024],{e:1,px:0});F(L,box(.012,.1,.03,.004),trim,[0,-.012,.03],{px:0});
 for(const s of[-1,1])for(const i of[0,1,2]){const ts=lin(0,1,10),P=ts.map(t=>chest(s*(.17+t*(.66-i*.08)),2.955-i*.075+t*(.15-i*.03)-.03*Math.sin(t*3.1))),N=ts.map((t,j)=>{const a=s*(.17+t*(.66-i*.08));return V(Math.sin(a)*.9,.05,Math.cos(a)).normalize()}),W=P.map((p,j)=>{const d=P[Math.min(j+1,10)].clone().sub(P[Math.max(j-1,0)]);return d.cross(N[j]).normalize().multiplyScalar(s)});P.forEach((p,j)=>p.addScaledVector(N[j],.03));F(g,strap('ray'+s+i,P,W,N,t=>.027-.017*t,.022),trim,[0,0,0],{px:fine*.8})}}
 for(const s of[-1,1])for(const[a,y]of[[.62,2.66],[.86,2.55],[1.02,2.72],[1.02,2.92]]){const p=chest(s*a,y),n=V(Math.sin(s*a),0,Math.cos(a));at(g,ball(.016,8),trim,p.addScaledVector(n,.034),n,{px:0})}
 /* collar */
 const col=add(g,lathe('collar',[[.31,-.10],[.43,-.10],[.445,.02],[.425,.13],[.40,.165],[.365,.165],[.345,.13],[.335,-.02],[.31,-.10]],44),f,[0,3.225,.03],{px,r:[.42,0,0],s:[1,1.1,1.04]});add(col,tor(.432,.014),trim,[0,.085,0],{r:[1.5708,0,0],px:0});
 add(g,cyl(.32,.34,.2,24),DARK,[0,3.12,-.03],{px:0});
 /* power pack with two signal drums */
 if(!guard&&!master&&kind!='gravis'){const p=new T.Group();p.position.set(0,3.0,-.56);g.add(p);F(p,box(.80,.78,.36,.09),f,[0,.04,0],{px});F(p,box(.46,.62,.14,.05),STEEL,[0,-.02,-.19]);for(const i of[0,1,2,3])F(p,box(.36,.05,.06,.02),DARK,[0,.18-i*.13,-.27],{px:0});F(p,box(.5,.16,.26,.05),f,[0,.46,.02],{px});F(p,box(.3,.05,.2,.02),trim,[0,.55,.02],{px:fine*.8});
 for(const s of[-1,1]){const d=new T.Group();d.position.set(s*.45,.42,-.02);d.rotation.set(-.25,0,-s*.62);p.add(d);F(d,cyl(.175,.19,.32,24),f,[0,.02,0],{px});F(d,cyl(.195,.195,.05,24),trim,[0,-.08,0]);F(d,cyl(.15,.15,.05,24),DARK,[0,.19,0],{px:0});for(const i of[-1,0,1])F(d,box(.24-Math.abs(i)*.06,.03,.028,.008),eye,[0,.212,i*.07],{e:1,px:0});F(d,tor(.165,.024),STEEL,[0,.195,0],{r:[1.5708,0,0]});F(d,cyl(.13,.10,.22,16),STEEL,[0,-.22,0])}}
 /* legs */
 g=grp();const legs=g;
 for(const s of[-1,1]){const h=V(s*.25,1.88,-.01),k=V(s*.425,1.15,.05),K='g'+s,x=y=>s*mix(.555,.425,cl((y-.2)/.95)),z=y=>mix(-.045,.03,cl((y-.2)/.95));
  limb('th',h,k,[[-.06,.18,.2],[.06,.245,.265],[.32,.272,.295],[.72,.245,.262],[.98,.205,.225]].map(r=>[...r,0,0,3]),f);
  ribs('kn'+s,V(s*.40,1.34,.02),V(s*.44,1.0,.02),.215,4);
  const t=[1.40,1.28,1.10,.80,.5,.28,.17].map((y,i)=>[y,[.285,.262,.25,.262,.285,.318,.33][i],[.30,.275,.262,.275,.30,.335,.345][i],x(y),z(y)]),gr=tube(t,.78,.03);
  A(shell(K,wrap(gr,a=>0,0),2,2,.01),f,[0,0,0],{px:0}).visible=false;
  const top=a=>{const c=Math.cos(a);return c>.2?1.02+.0*c:mix(1.02,1.16,ss(.2,-.6,c))};
  A(shell(K+'b',(u,v)=>{const a=mix(-Math.PI,Math.PI,u);return gr(a,mix(top(a),.19,v))},44,16,.028),f);
  const cw=tube([[1.46,.30,.335,s*.375,.045],[1.34,.272,.30,s*.392,.045],[1.02,.262,.285,s*.438,.03]],.8);
  A(shell(K+'c',(u,v)=>{const a=mix(-2.2,2.2,u),q=Math.abs(a);return cw(a,mix(1.43-.12*ss(.9,2.2,q),q<.62?1.30+.0*q:mix(1.30,1.06,ss(.62,1.0,q)),v))},40,10,.03),f);
  const kn=A(ball(.2,28),f,[s*.435,1.155,.155],{s:[1,1.04,.92]});F(kn,tor(.105,.017),trim,[0,0,.175],{px:0});F(kn,cyl(.04,.05,.03,6),trim,[0,0,.2],{r:[1.5708,0,0],px:0});
  A(shell(K+'r',wrap(tube(t.map(r=>[r[0],r[1]+.02,r[2]+.02,r[3],r[4]]),.78,.03),.30,.205),44,4,.026),trim,[0,0,0],{px:fine});
  for(const e of[-1,1]){const y=.44,p=gr(e*.8,y),n=V(Math.sin(e*.8),0,Math.cos(e*.8));at(g,ball(.017,8),trim,p.addScaledVector(n,.036),n,{px:0})}
  for(const i of[0,1,2]){const y=.86-i*.09,p=gr(s*1.571,y);const m=F(g,box(.02,.028,.2,.006),INK,[p.x+s*.024,y,p.z],{px:0})}
  const ft=new T.Group();ft.position.set(s*.565,0,-.03);ft.rotation.y=s*.24;g.add(ft);const O=(id,a,b,R,c,o)=>limb(id,a,b,R.map(r=>[...r]),c,ft,o);
  O('sole',V(0,.05,-.36),V(0,.05,.74),[[0,.19,.05],[.03,.24,.055],[.5,.268,.055],[.88,.262,.055],[.97,.225,.055],[1,.19,.05]].map(r=>[...r,0,0,4]),DARK);
  O('mid',V(0,.20,-.33),V(0,.19,.36),[[0,.17,.12],[.06,.215,.14],[.6,.235,.16],[1,.225,.14]].map(r=>[...r,0,0,3.4]),f);
  O('band',V(0,.2,.27),V(0,.19,.41),[[0,.245,.14],[.15,.262,.155],[.85,.262,.148],[1,.245,.135]].map(r=>[...r,0,0,3]),STEEL,{px:fine});
  O('toe',V(0,.185,.39),V(0,.15,.71),[[0,.235,.12],[.1,.246,.125],[.5,.242,.118],[.82,.222,.10],[.96,.195,.08],[1,.17,.06]].map(r=>[...r,0,0,3.6]),f)}
 /* arms */
 g=grp();const arms=g,pads=[];
 const J=[-1,1].map(s=>({sh:V(s*.67,3.0,0),el:V(s*.80,2.44,-.03),wr:V(s*.875,1.995,.09)}));
 if(kind=='gravis')Object.assign(J[1],{el:V(1.0,2.52,.10),wr:V(.98,2.36,.52)});if(pose!='stand'){Object.assign(J[0],{el:V(-.97,2.47,.02),wr:V(-1.06,2.42,.44)});kind!='gravis'&&Object.assign(J[1],{el:V(.98,2.48,-.12),wr:V(.80,2.10,.20)})}
 for(const i of[0,1]){const s=i?1:-1,j=J[i],d=j.wr.clone().sub(j.el).normalize();
  ribs('ua'+i,j.sh,j.el,.15,6);const el=A(ball(.155,24),f,j.el.clone().addScaledVector(d,-.02).toArray(),{s:[1,1.05,1.05]});F(el,cyl(.07,.08,.05,6),STEEL,[s*.14,0,0],{r:[0,0,1.5708]});
  const a=j.el.clone().addScaledVector(d,.07);limb('fa',a,j.wr,[[0,.135,.15],[.05,.168,.185],[.45,.178,.195],[.9,.158,.172],[1,.14,.15]].map(r=>[...r,0,0,3.6]),f);
  const fa=new T.Group();fa.position.copy(a.clone().lerp(j.wr,.42));fa.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(d.clone().negate().cross(V(0,0,1)).normalize(),d.clone().negate(),V(0,0,1)));g.add(fa);F(fa,box(.045,.26,.22,.02),f,[s*.175,.0,0]);F(fa,box(.02,.05,.1,.01),eye,[s*.2,.06,0],{e:1,px:0});
  limb('cu',j.wr.clone().addScaledVector(d,-.07),j.wr.clone().addScaledVector(d,.045),[[0,.16,.172],[.2,.182,.196],[.8,.182,.196],[1,.16,.172]].map(r=>[...r,0,0,3.6]),f,g,{px});
  const h=new T.Group();h.position.copy(j.wr.clone().addScaledVector(d,.20));if(pose!='stand'&&(!i||kind=='gravis'))h.rotation.set(-1.35,0,0);else h.rotation.set(-.12,0,s*.06);h.scale.setScalar(i&&kind=='gravis'?1.75:1.32);if(i)root.userData.left=h;g.add(h);F(h,box(.15,.2,.22,.045),DARK,[-s*.02,.02,0],{px});F(h,box(.05,.15,.21,.02),f,[s*.062,.035,0]);for(const q of[0,1,2,3])F(h,box(.13,.085,.056,.022),STEEL,[-s*.03,-.085,.082-q*.056]);F(h,box(.055,.14,.07,.025),STEEL,[-s*.05,-.02,.125],{r:[.25,0,0]});
  /* shoulder */
  const p=new T.Group();p.position.set(s*.455,2.99,-.02);p.rotation.z=s*.085;p.scale.x=s;pads.push(p);g.add(p);
  F(p,shell('lame',(u,v)=>{const a=mix(-1.45,1.45,u);return padAt(a,mix(-.22,-.45-.05*Math.cos(a)**2,v),-.045)},30,8,.024),STEEL,[0,0,0],{px});
  F(p,shell('pad',pad,40,20,.032),sh,[0,0,0],{px});
  {const ts=lin(-2.2,2.2,44),y=t=>Math.abs(t)<1.5708?.45*Math.cos(t):-(Math.abs(t)-1.5708)*.45,P=ts.map(t=>{const q=y(t);return V(.03,q,Math.sign(-t)*PD*padR(q))}),N=ts.map(t=>{const a=Math.min(1.5708,Math.abs(t));return V(0,Math.cos(a),-Math.sign(t)*Math.sin(a))}),W=ts.map(()=>V(1,0,0));F(p,strap('ptr',P,W,N,.045,.05),trim,[0,0,0],{px:fine*1.2})}
  {const as=lin(-1.5,1.5,34),P=as.map(a=>padAt(a,-.27-.09*Math.cos(a)**2+.035)),N=as.map(a=>V(Math.cos(a),0,Math.sin(a))),W=as.map(()=>V(0,1,0));F(p,strap('ptb',P,W,N,.042,.05),trim,[0,0,0],{px:fine*1.2})}
  {const m=new T.Group();m.position.copy(padAt(0,.07,.034));m.rotation.set(0,1.5708,0);m.rotateX(-.12);p.add(m);const c=mark;for(const[i,q]of[[0,[[-.17,-.13],[-.055,-.13],[-.11,.05],[-.18,.13]]],[1,[[-.035,-.13],[.045,-.13],[.045,.10],[-.03,.21]]],[2,[[.065,-.13],[.17,-.13],[.17,.0],[.10,.10]]]])F(m,ext('fin'+i,q,.012,.006),c,[0,0,0],{px:0})}
  for(const a of[-1.1,-.55,0,.55,1.1]){const q=padAt(a,-.235-.09*Math.cos(a)**2,.05);F(p,ball(.017,8),STEEL,q.toArray(),{px:0})}
 }
 if(pose=='spear'){const w=new T.Group();w.position.set(-1.07,0,.66);g.add(w);F(w,cyl(.045,.045,3.75,12),0x3a2c22,[0,1.95,0],{px});for(const y of[1.5,2.0,2.95])F(w,cyl(.062,.062,.1,12),trim,[0,y,0]);F(w,cyl(.03,.07,.2,8),STEEL,[0,.12,0]);F(w,box(.2,.3,.16,.04),f,[0,3.78,0],{px});F(w,box(.07,.16,.02,.008),eye,[0,3.78,.085],{e:1,px:0});F(w,box(.62,.1,.12,.03),STEEL,[0,3.97,0]);
  F(w,ext('t0',[[-.06,0],[.06,0],[.075,.42],[0,.68],[-.075,.42]],.05,.02),0xaeb6c8,[0,4.0,0],{px});for(const e of[-1,1])F(w,ext('t1'+e,[[e*.2,0],[e*.31,0],[e*.33,.30],[e*.25,.5],[e*.22,.28]],.05,.02),0xaeb6c8,[0,4.0,0],{px})}
 const W=(x=-1.07,z=.66)=>{const w=new T.Group();w.position.set(x,0,z);w.userData.weapon=1;g.add(w);return w},pole=(w,h,c=0x3a2c22)=>{F(w,cyl(.05,.05,h,12),c,[0,h/2+.1,0],{px});for(const y of[1.5,2.0,2.95])if(y<h)F(w,cyl(.068,.068,.1,12),trim,[0,y,0])};
 if(pose=='hammer'){const w=W();pole(w,3.5,0x2a2c38);F(w,box(.95,.42,.44,.05),STEEL,[0,3.62,0],{px});for(const e of[-1,1]){F(w,box(.16,.54,.56,.05),f,[e*.46,3.62,0],{px});F(w,box(.03,.3,.32,.02),eye,[e*.55,3.62,0],{e:1,px:0})}F(w,box(.3,.2,.47,.03),trim,[0,3.62,0]);F(w,cyl(.03,.09,.22,6),trim,[0,3.94,0]);
  const h=new T.Group();h.position.set(1.02,1.86,.62);h.rotation.set(-.04,.28,.03);g.add(h);const out=[[-.52,1.0],[0,1.2],[.52,1.0],[.58,.2],[.42,-.72],[0,-1.12],[-.42,-.72],[-.58,.2]],inn=out.map(([x,y])=>[x*.8,y*.82+.01]);F(h,ext('sh0',out,.1,.03),trim,[0,0,0],{px});F(h,ext('sh1',inn,.1,.02),f,[0,0,.05]);F(h,ext('sl',[[-.17,-.34],[.17,-.34],[.23,-.2],[.23,.17],[0,.40],[-.23,.17],[-.23,-.2]],.06,.02),trim,[0,.05,.12]);F(h,box(.17,.32,.04,.02),eye,[0,.0,.17],{e:1,px:0});F(h,box(.035,.4,.05,.01),trim,[0,.0,.185],{px:0});F(h,box(.24,.035,.05,.01),trim,[0,.0,.185],{px:0});for(const[x,y]of[[-.44,.8],[.44,.8],[-.38,-.6],[.38,-.6]])F(h,ball(.035,10),STEEL,[x,y,.09],{px:0})}
 if(pose=='glaive'){const w=W();pole(w,3.6,0x5a1c1c);F(w,cyl(.12,.09,.22,8),trim,[0,3.72,0],{px});F(w,ext('gl',[[-.09,0],[.11,0],[.30,.22],[.41,.60],[.36,1.0],[.17,1.38],[-.07,1.60],[-.03,1.2],[-.10,.92],[-.28,.80],[-.11,.62],[-.13,.3]],.06,.02),0x8fa3b5,[0,3.8,0],{px});F(w,ext('gl2',[[-.03,.14],[.05,.14],[.12,.6],[.06,1.12],[.0,.7]],.115,.004),eye,[0,3.8,0],{e:1,px:0})}
 if(pose=='sword'){const w=W();F(w,cyl(.05,.05,.62,12),0x3a2c22,[0,2.42,0],{px});F(w,ball(.1,14),trim,[0,2.06,0]);F(w,box(.74,.12,.16,.04),trim,[0,2.76,0],{px});F(w,box(.13,.17,.18,.04),eye,[0,2.76,0],{e:1,px:0});F(w,ext('sw',[[-.16,0],[.16,0],[.14,1.62],[0,2.0],[-.14,1.62]],.05,.03),0xcfd6e2,[0,2.84,0],{px});F(w,ext('sw2',[[-.035,.08],[.035,.08],[.03,1.35],[0,1.5],[-.03,1.35]],.085,.004),eye,[0,2.86,0],{e:1,px:0});
  const l=new T.Group();l.position.set(.86,1.12,.42);l.scale.setScalar(.95);g.add(l);F(l,tor(.09,.018),trim,[0,.42,0]);F(l,cyl(.05,.19,.16,6),trim,[0,.27,0],{px});F(l,cyl(.13,.13,.32,6),eye,[0,.03,0],{e:1,px:0});for(let i=0;i<6;i++){const a=i*1.0472;F(l,box(.03,.34,.03,.008),trim,[Math.cos(a)*.15,.03,Math.sin(a)*.15])}F(l,cyl(.18,.15,.07,6),trim,[0,-.16,0],{px})}
 const CL=cloth||0x7a1f24;
 root.userData.parts={trunk,legs,arms,pads};if(master){g=trunk;A(drape([[2.06,.44,.33,.62,.0],[1.6,.46,.44,.60,.03],[1.0,.50,.52,.58,.07],[.52,.54,.57,.56,.1]],{n:26,th:.03,jag:.05,folds:5}),CL,[0,0,0],{r:[0,Math.PI,0]});const e=F(g,box(.5,.07,.05,.015),trim,[0,.62,.56],{px:0});e.visible=false;
  const c=grp();add(c,drape([[3.24,.62,.34,1.5,.0],[3.0,.86,.52,1.42,.03],[2.2,1.0,.66,1.25,.06],[1.2,1.12,.84,1.15,.10],[.16,1.26,1.06,1.08,.13]],{n:54,th:.04,jag:.06,folds:7,z0:-.08}),CL,[0,0,0],{px})}
 g=root;const hd=helmet(f,{px,trim,eye,keel});hd.scale.setScalar(hat);hd.position.set(0,3.535,-.01);g.add(hd);g.userData.head=hd;
 if(0){const L=new T.Group();L.position.set(0,.30,-.02);hd.add(L);const Q=(q,c,p,o={})=>add(L,q,c,p,{px:fine,...o});Q(cyl(.15,.19,.07,6),trim,[0,0,0],{px});Q(ext('fl',[[-.075,0],[.075,0],[.09,.11],[.03,.2],[.0,.31],[-.05,.2],[-.09,.1]],.05,.01),eye,[0,.04,0],{e:1,px:0});Q(ext('fl2',[[-.035,0],[.035,0],[.04,.07],[0,.17],[-.04,.07]],.07,.004),0xffe08a,[0,.05,0],{e:1,px:0});for(let i=0;i<6;i++){const a=i*1.0472+.52;Q(box(.026,.32,.026,.006),trim,[Math.cos(a)*.135,.19,Math.sin(a)*.135])}Q(cyl(.02,.19,.16,6),trim,[0,.42,0],{px});Q(cyl(.008,.03,.2,6),trim,[0,.58,0]);
  root.scale.set(1.06,1.13,1.06);pads.forEach(p=>{p.scale.multiplyScalar(.86)});trunk.scale.x=.95}
 if(master){const w=new T.Group();w.position.set(0,3.62,-.42);root.add(w);const Q=(q,c,p,o={})=>add(w,q,c,p,{px:fine,...o});Q(tor(.62,.055),trim,[0,0,0],{px});Q(tor(.46,.026),trim,[0,0,0]);for(let i=0;i<8;i++){const a=i*.7854+.3927,b=new T.Group();b.rotation.z=a;w.add(b);const Z=(q,c,p,o={})=>add(b,q,c,p,{px:fine,...o});Z(cyl(.028,.028,.5,8),trim,[0,.55,0]);Z(cyl(.055,.035,.2,10),CREAM,[0,.80,0],{px});Z(ball(.045,10),eye,[0,.93,0],{e:1,px:0})}
  root.scale.setScalar(1.06)}
 if(heavy){legs.scale.set(1.3,.84,1.34);trunk.scale.set(1.34,.98,1.4);trunk.position.set(0,-.24,.0);arms.scale.set(1.3,1,1.28);arms.position.y=-.24;pads.forEach(p=>{p.scale.multiplyScalar(1.12);p.scale.x*=1.0;p.position.y+=.13});hd.position.set(0,3.17,.2);hd.scale.setScalar(1.06);
  const h=new T.Group();h.position.set(0,3.02,-.02);root.add(h);const hf=(u,v)=>{const a=mix(1.15,2*Math.PI-1.15,u),y=mix(0,.62-.2*ss(1.9,1.1,Math.min(a,6.28319-a)),v);return V(Math.sin(a)*(.52-.07*v),y,Math.cos(a)*(.5-.05*v))};add(h,shell('hood',hf,34,10,.07),f,[0,0,0],{px});const ts=lin(0,1,30),P=ts.map(t=>hf(t,1)),N=P.map(()=>V(0,1,0)),Wd=P.map((p,i)=>V(p.x,0,p.z).normalize());add(h,strap('hoodr',P,Wd,N,.05,.045),trim,[0,0,0],{px:fine});
  root.scale.setScalar(1.08)}
 return root}
