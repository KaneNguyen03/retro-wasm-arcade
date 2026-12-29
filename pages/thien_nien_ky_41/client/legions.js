import{T,C,box,cyl,ball,tor,ext,loft,lathe,ringSkin,INK}from'./kit4.js';
import{V,lin,mix,strap,padAt,soldier}from'./marine.js';import{kit,beacon,tint}from'./classes.js';
import{PI,S2,frame,rope,talons,flow,ground,bend,hose,ribbon,tabard,sword}from'./suits.js';
const IR=0x59606c,SV=0xa9b6c2,GO=0xb0904e,BN=0xd8cba6,WD=0x4a3226;
/* every legion is the approved soldier from marine.js, untouched; only things worn or held are added */
const wear=(o,px,base=1.42)=>{const k=kit(px),root=soldier(o.f,{px,...o}),u=root.userData;ground(k,root,base);return{k,root,head:u.head,pads:u.parts.pads,parts:u.parts,left:u.left,...k}};
const flip=(s,q)=>s<0?q.map(([x,y])=>[-x,y]).reverse():q;
const taper=(k,g,id,P,r,c,o={},m=14)=>k.A(g,C('tp'+id,()=>{const n=P.length-1;let X=V(.31,.2,.93);return ringSkin(P.map((p,i)=>{const t=P[Math.min(n,i+1)].clone().sub(P[Math.max(0,i-1)]).normalize();X=X.clone().addScaledVector(t,-X.dot(t)).normalize();const Y=t.clone().cross(X),R=r(i/n);return Array.from({length:m},(_,j)=>{const a=j/m*6.28319;return p.clone().addScaledVector(X,Math.cos(a)*R).addScaledVector(Y,Math.sin(a)*R).toArray()})}))}),c,[0,0,0],o);
const rot=(P,a)=>P.map(([x,y])=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)]),arcP=(r0,r1,a0,a1,n=12)=>[...lin(a0,a1,n).map(a=>[Math.cos(a)*r1,Math.sin(a)*r1]),...lin(a1,a0,n).map(a=>[Math.cos(a)*r0,Math.sin(a)*r0])];
export const MARK={
 neo:e=>{e('a',[[-.055,.30],[.055,.30],[.055,-.40],[-.055,-.40]]);e('b',[[-.22,.20],[.22,.20],[.22,.11],[-.22,.11]]);e('c',arcP(.30,.41,PI*1.12,PI*1.88));e('d',[[-.50,-.10],[-.27,-.10],[-.40,.10]]);e('f',[[.27,-.10],[.50,-.10],[.40,.10]]);e('g',arcP(.055,.13,0,2*PI-.01,18).map(([x,y])=>[x,y+.40]))},
 lao:e=>{const q=P=>rot(P,-.6);e('a',q([[-.04,-.5],[.04,-.5],[.04,.2],[-.04,.2]]));e('b',q([[0,.58],[.17,.20],[.06,.24],[.15,.02],[.04,.08],[-.04,.08],[-.15,.02],[-.06,.24],[-.17,.20]]))},
 den:e=>{e('a',[[-.24,-.34],[.24,-.34],[.24,-.24],[-.24,-.24]]);e('b',[[-.20,-.20],[-.13,-.20],[-.13,.16],[-.20,.16]]);e('c',[[.13,-.20],[.20,-.20],[.20,.16],[.13,.16]]);e('d',[[-.27,.18],[.27,.18],[.09,.40],[-.09,.40]]);e('f',[[-.05,-.20],[.05,-.20],[.075,-.04],[0,.13],[-.075,-.04]])},
 ham:e=>{e('a',[[-.36,.32],[.36,.32],[.30,.17],[-.30,.17]]);e('b',[[-.27,.10],[.27,.10],[.20,-.06],[-.20,-.06]]);e('c',[[-.17,-.13],[.17,-.13],[0,-.46]])},
 chu:e=>{e('a',[[-.36,-.24],[.36,-.24],[.24,-.10],[.20,.18],[.10,.32],[-.10,.32],[-.20,.18],[-.24,-.10]]);e('b',arcP(0,.10,PI,2*PI,8).map(([x,y])=>[x,y-.29]));e('c',[[-.05,.36],[.05,.36],[.05,.46],[-.05,.46]])},
 sun:e=>{for(const s of S2)e('a'+s,flip(s,[[.05,-.12],[.22,-.10],[.38,.04],[.42,.24],[.34,.44],[.33,.22],[.24,.10],[.05,.06]]));e('c',[[-.13,-.02],[.13,-.02],[.08,-.36],[0,-.44],[-.08,-.36]])},
 vay:e=>{e('a',[[-.05,-.46],[.05,-.46],[.05,.10],[.12,.10],[0,.48],[-.12,.10],[-.05,.10]]);for(const s of S2)e('b'+s,flip(s,[[.05,-.22],[.30,-.08],[.38,.30],[.22,.06],[.05,-.06]]))},
 tra:e=>{e('a',[[.10,.44],[-.16,.40],[-.38,.16],[-.42,-.06],[-.22,.02],[-.12,-.08],[-.17,.12]]);e('b',[[-.40,-.14],[-.30,-.32],[-.06,-.44],[.22,-.38],[.36,-.22],[.10,-.26],[-.08,-.16],[-.20,-.08]])}};
/* a figure keeps the thickness of its first emblem for all of them */
export const mark=(k,g,n,s,c,p=[0,0,0],d=.03)=>{const q=k.grp(g,p,[0,0,0],s),e=(k.marks??={})[n]??=d/s;MARK[n]((i,P)=>k.F(q,ext('mk'+n+i+'/'+e.toFixed(4),P,e,.012),c,[0,0,0],{px:k.fine*.55}));return q};
const onPads=(k,pads,n,c,s=.50,a=1.02)=>pads.forEach(p=>{const m=k.grp(p,padAt(a,.02,.05).toArray());m.quaternion.setFromAxisAngle(V(0,1,0),1.5708-a);mark(k,m,n,s,c)});
const held=(k,root,r=[0,0,0])=>k.grp(k.grp(root,[-1.07,2.42,.66],r),[0,-2.42,0]);
const shaft=(k,w,h,c,m,Y=[1.35,2.0,2.85])=>{k.F(w,cyl(.05,.05,h,14),c,[0,h/2+.08,0],{px:k.px});for(const y of Y)k.F(w,cyl(.072,.072,.10,14),m,[0,y,0]);k.F(w,cyl(.03,.075,.2,8),m,[0,.12,0])};
const chain=(k,g,P,r,c)=>P.forEach((p,i)=>{const d=P[Math.min(i+1,P.length-1)].clone().sub(P[Math.max(0,i-1)]).normalize(),m=k.F(g,tor(r,r*.32),c,p.toArray(),{s:[1,1.35,1],px:k.fine*.8});m.quaternion.setFromUnitVectors(V(0,1,0),d);m.rotateY(i&1?1.5708:.2)});
export const bell=(k,g,p,s,c,rim,r=[0,0,0])=>{const q=k.grp(g,p,r,s);k.A(q,lathe('bll',[[.0,.52],[.16,.50],[.25,.38],[.30,.05],[.40,-.22],[.52,-.38],[.52,-.46],[.42,-.46],[.24,.0],[0,.30]],36),c);for(const y of[.30,-.16])k.F(q,tor(y>0?.275:.375,.028),rim,[0,y,0],{r:[1.5708,0,0]});k.F(q,ball(.13,16),rim,[0,-.52,0],{px:k.px*.8});k.F(q,tor(.10,.04),rim,[0,.60,0],{px:k.px*.8});return q};
const cape=(k,root,id,a,b,o={})=>flow(k,root,'cp'+id,{x0:-.52,x1:.52,y:3.12,z:-.80,len:2.75,dx:.12,wide:1.35,out:.22,folds:2.6,amp:.09,curl:.18,...o},a,b);
const apron=(k,root,id,c,o={})=>tabard(k,root,'ap'+id,{w:.44,y:2.02,len:1.35,z:.37,flare:.30,...o},c);
const tuft=()=>C('tuf',()=>ringSkin([[0,.07],[.12,.125],[.32,.135],[.55,.105],[.78,.058],[1,.004]].map(([t,r])=>Array.from({length:10},(_,j)=>{const a=j/10*6.28319;return[Math.cos(a)*r*1.12,t*.56,Math.sin(a)*r*.80-.16*t*t]}))));
const mantle=(k,root,cols)=>[[.66,.56,3.36,.24,-.42,.98,15],[.56,.48,3.47,.24,-.12,.88,13],[.42,.38,3.52,.22,.32,.74,10]].forEach(([X,Z,y,up,el,len,n],l)=>{for(let i=0;i<n;i++){const a=mix(-2.30,2.30,i/(n-1)),c=Math.max(0,Math.cos(a)),e=el+.16*c+.07*((i*5+l*3)%4-1.5),out=V(Math.sin(a)*1.1,0,-Math.cos(a)).normalize(),d=out.clone().multiplyScalar(Math.cos(e)).add(V(0,Math.sin(e),0)).normalize(),q=frame(root,V(Math.sin(a)*X,y+up*c,-Math.cos(a)*Z-.04),d,V(out.z,0,-out.x));q.scale.setScalar(len*(1+.07*((i*7+l)%3-1)));k.F(q,tuft(),cols[l][(i*3+l)%2],[0,0,0],{px:k.px*.7})}});
const shieldAt=(k,root)=>k.grp(root,[1.04,1.72,.66],[-.04,.24,.03]);

export function neo(px=5){const{k,root,head,pads,A,F}=wear({f:0x9f1f28,trim:SV,sh:0x23252e,mark:null,keel:SV,eye:0xffb23a,pose:'hold'},px);onPads(k,pads,'neo',0xe6e2d6,.56);
 const w0=held(k,root,[0,0,.10]);shaft(k,w0,3.95,WD,SV);const w=k.grp(w0,[0,.90,0],[0,0,0],.77);A(w,box(.22,.50,.24,.05),IR,[0,3.98,0]);A(w,ext('anc',[...lin(-.12,PI+.12,20).map(a=>[Math.cos(a)*.78,Math.sin(a)*.52]),...lin(PI+.05,-.05,20).map(a=>[Math.cos(a)*.59,Math.sin(a)*.28])],.18,.03),SV,[0,3.78,0]);for(const s of S2)A(w,ext('anf'+s,flip(s,[[.46,-.02],[.94,.08],[.72,-.52]]),.24,.03),0x9f1f28,[0,3.76,0]);F(w,cyl(.02,.09,.30,8),SV,[0,4.42,0],{px});
 for(const y of[0,1,2])chain(k,root,lin(-2.6,2.6,13).map(a=>V(.90+.24*Math.sin(a),2.40-y*.11,.08+y*.05+.25*Math.cos(a))),.040,SV);chain(k,root,lin(-1,1,15).map(t=>V(t*.40,1.93-.20*(1-t*t),.36+.10*(1-t*t))),.040,SV);
 apron(k,root,'n',BN);mark(k,root,'neo',.42,0x9f1f28,[0,1.36,.52]);cape(k,root,'n',0x23252e,0x5c1218);return root}

export function lao(px=5){const{k,root,head,pads,A,F}=wear({f:0xc4b189,trim:0x7a5230,mark:null,keel:0x6b4a33,eye:0xff8a2a,pose:'hold'},px);
 mantle(k,root,[[0x553927,0x5f4230],[0x7a5638,0x6b4a33],[0xa67c52,0x966e48]]);cape(k,root,'l',0x4a2f20,0x6b4a33,{len:2.5});
 const w=held(k,root,[0,0,.07]);shaft(k,w,3.7,WD,IR);A(w,ext('hrp',[[0,1.05],[.20,.42],[.075,.50],[.24,.02],[.075,.10],[.07,-.14],[-.07,-.14],[-.075,.10],[-.24,.02],[-.075,.50],[-.20,.42]],.10,.03),0xf0e6cc,[0,3.78,0]);rope(k,root,bend(V(-1.14,3.52,.68),V(-1.95,2.72,.80),V(-1.10,2.12,.70),24),.040,0xd8c49a,0x9c7f52);
 for(let i=0;i<5;i++){const a=mix(-.62,.62,i/4);F(root,ext('fang',[[-.045,.05],[.045,.05],[.03,-.08],[0,-.17],[-.03,-.08]],.05,.012),0xf0e6cc,[Math.sin(a)*.46,1.90-.03*Math.cos(a*2),.24+.18*Math.cos(a)],{r:[-.1,a*.8,0],px:k.fine*.8})}
 apron(k,root,'l',0x6b4a33,{len:1.0,w:.52});mark(k,root,'lao',.44,0xf0e6cc,[0,1.40,.52]);return root}

export function den(px=5){const CL=BN,{k,root,head,pads,left,A,F,grp}=wear({f:0x4b2c8c,trim:0xc08a3c,mark:null,keel:0xc08a3c,eye:0xffc83c,pose:'hold'},px);onPads(k,pads,'den',0xffd77a,.54);
 {const S=(u,v)=>{const a=mix(-2.45,2.45,u)+PI,y=mix(-.40,.44,v),r=Math.sqrt(Math.max(.02,1-(Math.max(0,y)/.47)**2));return V(Math.sin(a)*(.37*r+.02),y+.02,Math.cos(a)*(.40*r+.02)-.04)};const g=grp(root,[0,3.54,0],[0,0,0],1.12),ts=lin(-1,1,40),rimP=t=>{const a=t*2.2,y=.03+.45*Math.cos(a*.72)-.10;return V(Math.sin(a*.80)*.36,y,.22-.10*Math.abs(t)**2)};
  A(g,C('cow',()=>{const m=28,R=[];for(let i=0;i<=18;i++){const t=i/18,z=mix(.24,-.46,t),w=.375*Math.sqrt(Math.max(.03,1-Math.max(0,(t-.35)/.70)**2)),h=.47*Math.sqrt(Math.max(.03,1-Math.max(0,(t-.30)/.75)**2)),o=[],q=[];for(let j=0;j<=m;j++){const a=mix(-2.35,2.35,j/m),x=Math.sin(a)*w,y=Math.cos(a)*h*(Math.cos(a)<0?1.05:1)-.02+.10*Math.max(0,Math.cos(a))**6*(1-t);o.push([x,y,z]);q.unshift([x*.90,y*.90,z])}R.push([...o,...q])}return ringSkin(R)}),CL);
  F(root,C('cwl',()=>loft([[3.14,.56,.46,-.04],[3.18,.60,.50,-.04],[3.30,.50,.44,-.03],[3.36,.44,.40,-.03]].map(r=>[...r,0,2.2]),40)),CL,[0,-.02,-.02],{px})}
 {const w=held(k,root,[0,0,.05]);const q=grp(w,[0,2.62,0]);sword(k,q,'d',{len:2.35,w0:.15,blade:0x7f92a6,edge:0xe2e8ee,guard:0xc08a3c,grip:0x3b2350,core:0xffc83c})}
 {const p=V(.86,2.02,.36);chain(k,root,lin(0,1,4).map(t=>V(.88,1.86-.26*t,.40)),.045,0xc08a3c);beacon(k,root,[.88,.78,.40],.72,0xc08a3c,0xffc83c)}
 apron(k,root,'d',CL,{w:.52,len:1.55,flare:.42});mark(k,root,'den',.44,0x4b2c8c,[0,1.32,.53]);cape(k,root,'d',0xb8a67e,CL);return root}

export function ham(px=5){const OR=0xd98a26,{k,root,head,pads,A,F,N,grp}=wear({f:0x5f7128,trim:OR,mark:null,keel:IR,eye:0xfff0b0,pose:'hold'},px);onPads(k,pads,'ham',0xf0d9a0,.54);
 {const q=grp(head,[0,.235,.225],[-.42,0,0]);A(q,cyl(.105,.12,.11,24),OR,[0,0,0],{r:[1.5708,0,0]});N(q,cyl(.080,.080,.03,22),0xfff0b0,[0,0,.055],{r:[1.5708,0,0],e:1});for(const a of[.785,-.785])F(q,box(.18,.014,.02,.004),IR,[0,0,.075],{r:[0,0,a],px:0})}
 for(const s of S2){A(root,cyl(.17,.17,.80,20),OR,[s*.24,3.52,-.92]);F(root,cyl(.182,.182,.07,20),IR,[s*.24,3.76,-.92]);A(root,ball(.17,18),OR,[s*.24,3.91,-.92],{s:[1,.6,1]});F(root,cyl(.04,.04,.14,10),IR,[s*.24,4.04,-.92]);hose(k,root,V(s*.24,3.20,-.98),V(s*.75,2.3,-.75),V(s*.40,2.14,.12),.05,[0x2c3038,IR],14)}
 {const w=held(k,root,[0,0,.05]);shaft(k,w,3.0,0x2a2d37,OR,[1.35,2.0]);A(w,cyl(.30,.24,.42,24),IR,[0,3.16,0]);F(w,cyl(.325,.325,.09,24),OR,[0,3.34,0],{px});const d=grp(w,[0,3.38,0],[0,0,0],.82);A(d,C('drl',()=>loft([[0,.36,.36],[.25,.33,.33],[.8,.20,.20],[1.30,.07,.07],[1.45,.01,.01]].map(r=>[...r,0,0,2]),28)),SV);const Q=lin(0,1,70).map(t=>{const a=t*6*PI,r=mix(.375,.05,t**.92);return V(Math.cos(a)*r,.04+1.32*t,Math.sin(a)*r)});F(d,strap('drs',Q,Q.map(()=>V(0,1,0)),Q.map(p=>V(p.x,0,p.z).normalize()),t=>.05*(1-t*.6),.07),0x3b414d,[0,0,0],{px:k.fine*.8})}
 {const a=V(.52,3.42,-.80),b=V(1.24,4.12,-.55),c=V(1.62,3.62,.20);[[a,b],[b,c]].forEach(([p,q],i)=>{k.limb(root,'sv'+i,p,q,[[0,.11,.11],[.5,.085,.085],[1,.10,.10]].map(r=>[...r,0,0,3]),OR);A(root,ball(.145,18),IR,p.toArray())});A(root,ball(.135,18),IR,c.toArray());const w=frame(root,c,V(.10,-.62,.78).normalize(),V(1,0,0));w.scale.setScalar(.82);for(const s of S2)A(w,ext('clw'+s,flip(s,[[.02,.05],[.22,.12],[.34,.36],[.26,.66],[.10,.80],[.16,.50],[.12,.34],[.02,.24]]),.12,.02),SV)}
 return root}

export function chu(px=5){const{k,root,head,pads,A,F,N,grp}=wear({f:0x1f54b0,trim:0xd2a04a,mark:null,keel:0xe6e9ee,eye:0x8fe6ff,pose:'hold'},px);onPads(k,pads,'chu',0xffffff,.54);
 {const fr=grp(root,[0,3.10,-.98]);for(const s of S2)A(fr,box(.11,1.75,.11,.03),0x3a4152,[s*.52,.55,0]);A(fr,box(1.36,.15,.18,.04),0xd2a04a,[0,1.45,0]);for(const s of S2)F(fr,ball(.10,14),0xd2a04a,[s*.71,1.45,0],{px});bell(k,fr,[0,.98,0],.70,0xc7903c,0xf0cd7c)}
 {const w=held(k,root,[0,0,.09]);shaft(k,w,3.35,0x2a2d37,0xd2a04a);bell(k,w,[0,3.72,0],.72,0x1f54b0,0xd2a04a,[PI,0,0]);F(w,cyl(.01,.09,.34,10),0xd2a04a,[0,4.28,0],{px})}
 {const P=bend(V(.92,1.92,.46),V(.98,1.5,.56),V(.90,1.02,.46),12);ribbon(k,root,'cpv',P,.14,0xe9dfc4);for(let i=2;i<11;i++)N(root,box(.17,.015,.01,.003),0x6a5236,P[i].clone().add(V(0,0,.03)).toArray())}
 apron(k,root,'c',0xe6e9ee,{len:1.15});mark(k,root,'chu',.40,0x1f54b0,[0,1.44,.51]);cape(k,root,'c',0x16356e,0xb9c4d6);return root}

export function sun(px=5){const DK=0x3a3036,{k,root,head,pads,A,F,N,grp}=wear({f:0xd39a1c,trim:DK,mark:null,keel:DK,eye:0xff5a2a,pose:'hold'},px);onPads(k,pads,'sun',DK,.58);
 for(const s of S2){taper(k,head,'hn'+s,bend(V(s*.19,.15,-.03),V(s*.66,.08,.0),V(s*.56,.60,.12),18),t=>.095*(1-t)**.8+.004,0xe8dcc0);F(head,tor(.095,.028),IR,[s*.235,.145,-.028],{r:[0,1.5708,s*.1]})}
 {const w0=held(k,root,[0,0,.12]);shaft(k,w0,3.45,WD,IR);const w=k.grp(w0,[0,.54,0],[0,0,0],.85);A(w,box(.98,.52,.52,.06),IR,[0,3.62,0]);for(const s of S2){A(w,box(.17,.64,.64,.05),0x3b414d,[s*.52,3.62,0]);N(w,box(.02,.37,.37,.02),0xff5a2a,[s*.61,3.62,0],{e:1});N(w,box(.17,.045,.02,.006),0xff5a2a,[s*.27,3.62,.265],{e:1})}F(w,box(.19,.59,.59,.03),0xd39a1c,[0,3.62,0],{px})}
 {const h=shieldAt(k,root),o=[[-.50,1.02],[0,.88],[.50,1.02],[.57,.26],[.43,-.72],[0,-1.14],[-.43,-.72],[-.57,.26]];A(h,ext('tsh',o,.11,.03),DK);F(h,ext('tsi',o.map(([x,y])=>[x*.84,y*.87]),.11,.02),0xd39a1c,[0,0,.045]);mark(k,h,'sun',1.10,DK,[0,.02,.13],.05);for(const[x,y]of[[-.42,.83],[.42,.83],[-.47,.1],[.47,.1],[-.34,-.70],[.34,-.70]])F(h,ball(.042,10),SV,[x,y,.09],{px:k.fine*.6})}
 apron(k,root,'s',0x7e1d22,{len:1.10});cape(k,root,'s',0x5c1218,0x8f2028,{wide:1.5,dx:-.25});return root}

export function vay(px=5){const TE=0x14807c,HI=0xc3ced6,{k,root,head,pads,A,F,grp}=wear({f:TE,trim:HI,mark:null,keel:null,eye:0xfff0a0,pose:'hold'},px);onPads(k,pads,'vay',HI,.56);
 const LT=0x1fa39a,fan=(q,id,R,p,r,d,base,rib)=>{const h=grp(q,p,r),o=[...base];R.forEach(([a,l],i)=>{const b=R[i+1];o.push([Math.cos(a)*l,Math.sin(a)*l]);if(b)for(const t of[.2,.4,.6,.8]){const m=mix(a,b[0],t),e=mix(l,b[1],t)*(1-d*Math.sin(t*PI)**.8);o.push([Math.cos(m)*e,Math.sin(m)*e])}});A(h,ext('fin'+id,o,.05,.014),LT);for(const[a,l]of R)F(h,cyl(rib*.45,rib,l*1.05,8),HI,[Math.cos(a)*l*.525,Math.sin(a)*l*.525,.03],{r:[0,0,a-1.5708],px:k.fine*.8});return h};
 fan(head,'c',lin(.42,PI-.42,6).map(a=>[a,.50+.24*Math.sin(a)**2]),[0,.06,-.10],[-.10,0,0],.13,[[-.2,-.02],[.2,-.02]],.026);
 for(const s of S2)fan(root,'b'+s,(s>0?[.06,.42,.78,1.14]:[PI-1.14,PI-.78,PI-.42,PI-.06]).map((a,i)=>[a,[1.10,1.55,1.62,1.25][s>0?i:3-i]]),[s*.36,2.86,-.92],[0,s*.10,0],.16,[[-.09,-.05],[.09,-.05]],.036);
 {const w=held(k,root,[0,0,.09]);shaft(k,w,3.35,0x7e1d22,HI);A(w,ext('gla',[[-.09,0],[.09,0],[.20,.20],[.32,.66],[.26,1.10],[.02,1.52],[-.02,1.10],[-.09,.60],[-.26,.44],[-.10,.30]],.06,.025),0xdfe8ee,[0,3.40,0]);F(w,ext('glb',[[.0,.12],[.08,.14],[.17,.62],[.10,1.10],[.03,1.26],[.02,.7]],.10,.004),0x4fd8cc,[0,3.42,0],{px:0});for(let i=0;i<3;i++)ribbon(k,w,'vr'+i,bend(V(-.05,3.34,0),V(-.40-.06*i,3.20,.10),V(-.34-.10*i,2.62-.1*i,.06),9),.045,i&1?HI:0xb02a30)}
 apron(k,root,'v',HI,{len:1.0});mark(k,root,'vay',.36,0x0f5c5a,[0,1.52,.50]);cape(k,root,'v',0x7e1d22,0xb02a30,{len:2.1,dx:.55,wide:1.45,out:.35});return root}

export function tra(px=5){const MG=0xc42f78,IV=0xf0ecf4,{k,root,head,pads,parts,A,F,N,grp}=wear({f:0x2c2338,trim:MG,mark:null,keel:MG,eye:0xff5aa8,pose:'stand'},px);tint(head,[0x2c2338,IV]);onPads(k,pads,'tra',IV,.56);
 {const J=[[.02,1.02],[.15,.68],[-.06,.42],[.11,.10],[-.10,-.20],[.09,-.53],[-.02,-1.02]],R0=1.04;for(const s of S2){const arc=lin(0,1,22).map(t=>{const a=mix(PI/2,-PI/2,t);return[s*Math.cos(a)*R0,Math.sin(a)*R0]}),o=s>0?[...arc,...[...J].reverse()]:[...arc.reverse(),...J],q=grp(root,[s*.11,3.72+(s>0?-.12:.10),-1.12],[0,0,s*-.13]);A(q,ext('moo'+s,o.reverse(),.10,.02),s<0?IV:MG);for(const[x,y,r]of s<0?[[-.60,.40,.16],[-.72,-.10,.10]]:[[.60,.34,.18],[.74,-.16,.09]])N(q,cyl(r,r,.02,22),s<0?0xc9c2d6:0x962058,[x,y,.075],{r:[PI/2,0,0]})}}
 for(const s of S2){const el=V(s*.80,2.44,-.03),wr=V(s*.875,1.995,.09),d=wr.clone().sub(el).normalize(),h=grp(root,wr.clone().addScaledVector(d,.20).toArray(),[-.12,0,s*.06],1.75);talons(k,h,s,0xff7ac0,IV)}
 for(const s of S2)for(let i=0;i<5;i++)A(root,ext('fth',[[-.07,0],[.07,0],[.11,-.40],[.045,-.90],[-.02,-1.02],[-.095,-.42]],.035,.012),i&1?0x54437a:0x7d69a8,[s*(.34+.075*i),2.04-.01*i,.33-.13*i],{r:[-.10+.06*i,s*(.25+.30*i),s*(.10+.075*i)],px:k.fine*1.3});
 apron(k,root,'t',0x8c1f56,{len:.95});cape(k,root,'t',0x1b1524,0x8c1f56,{wide:1.5,dx:.2,out:.3});return root}
export const ALL={neo,lao,den,ham,chu,sun,vay,tra};
