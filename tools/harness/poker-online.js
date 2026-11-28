"use strict";
const path = require("path");
module.exports = async function runPoker(browser, site, api, opts, Driver) {
  const rec = { viewport: "desktop+phone", screen: "online-poker", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  const players = [];
  const started = Date.now();
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const probe = async (p) => { try { return JSON.parse((await p.d.state()).probe); } catch (_) { return null; } };
  const until = async (p, test) => {
    for (let i = 0; i < 600; i++) { const v = await probe(p); if (v && test(v)) return v; await p.d.frames(1); }
    throw new Error("Poker state did not arrive: " + JSON.stringify(await probe(p)));
  };
  const click = async (p, action) => {
    const v = await probe(p); const b = v && v.buttons[action];
    if (!b || !b[2]) throw new Error("Poker button disabled or missing: " + action);
    await p.d.point(b[0], b[1], 1);
  };
  const shot = async (p, label) => {
    const file = `${p.viewport.name}--online-poker-${label}.png`;
    await p.page.screenshot({ path: path.join(opts.out, file), timeout: 120000 });
    rec.shots.push({ file, label: `${p.viewport.name}: Poker ${label}` });
  };
  const open = async (viewport) => {
    const context = await browser.newContext({ viewport: {width: viewport.width,height:viewport.height}, deviceScaleFactor:viewport.dpr,hasTouch:viewport.touch,isMobile:viewport.touch });
    const page = await context.newPage(); const cdp = await context.newCDPSession(page);
    const p = {context,page,viewport,d:new Driver(page,cdp,viewport),messages:[]}; players.push(p);
    page.on("pageerror", e => rec.issues.push({kind:"page error",text:String(e)}));
    page.on("websocket", ws => ws.on("framereceived", f => { try {p.messages.push(JSON.parse(String(f.payload)));}catch (_) {rec.issues.push({kind:"protocol",text:"non-JSON websocket message"});} }));
    return p;
  };
  try {
    const a = await open({name:"desktop",width:1100,height:700,dpr:1,touch:false});
    const b = await open({name:"phone-portrait",width:390,height:844,dpr:2,touch:true});
    const query = {seed:1,step:33,glow:1,api:api.url};
    await a.d.open(site.url,{...query,game:"poker"});
    await until(a,v=>v.phase==="rooms"); await click(a,"Online");
    await until(a,v=>v.phase==="online");
    for(let i=0;i<4;i++) await click(a,"Fewer");
    await click(a,"Create"); await until(a,v=>v.tablePhase==="waiting");
    const link = await a.page.evaluate(()=>window.arcadeTables.link());
    const url = new URL(link);
    check("Poker room link selects Poker",url.searchParams.get("g")==="poker");
    await b.d.open(site.url,{...query,room:url.searchParams.get("room"),g:"poker"});
    await until(b,v=>v.tablePhase==="waiting");
    await shot(a,"waiting"); await shot(b,"waiting");
    await click(a,"Start");
    await until(a,v=>v.tablePhase==="playing"); await until(b,v=>v.tablePhase==="playing");
    check("two pages share the same Poker table", await a.page.evaluate(()=>window.arcadeTables.table()) === await b.page.evaluate(()=>window.arcadeTables.table()));
    await shot(a,"playing"); await shot(b,"playing");
    await click(b,"React");
    let guard=0;
    while (++guard<300) {
      const va=await probe(a),vb=await probe(b);
      if(va.tablePhase==="results"&&vb.tablePhase==="results")break;
      let moved=false;
      for(const p of [a,b]) {const v=await probe(p);if(v.ready){await click(p,"Call");moved=true;}}
      if(!moved){await a.d.frames(2);await b.d.frames(2);}
    }
    const pa=await probe(a),pb=await probe(b);
    check("both pages reach showdown",pa.tablePhase==="results"&&pb.tablePhase==="results");
    const states=p=>p.messages.filter(m=>m.t==="state");
    const result=states(a).filter(m=>m.phase==="results").at(-1);
    check("showdown reveals both non-folded hands",result&&result.hand.shown.filter(Boolean).length===2);
    check("practice chips conserved",result&&result.hand.stacks.reduce((x,y)=>x+y,0)===2000);
    check("Poker moves no coins",result&&!result.stake.on&&result.result.coins.every(x=>x===null));
    check("reaction crossed the table",a.messages.some(m=>m.t==="react"));
    await shot(a,"results");await shot(b,"results");
    await click(a,"Again");await click(b,"Again");
    await until(a,v=>v.hand===2);await until(b,v=>v.hand===2);
    check("play again starts a second hand",true);
    const leaks=[];
    for(const [p,q] of [[a,b],[b,a]]) {
      const holes=new Map(states(q).filter(m=>m.hand&&m.hand.mine).map(m=>[m.hand.n,m.hand.mine]));
      for(const m of p.messages){
        const text=JSON.stringify(m);
        if(/"(?:seed|deck|runout|holes|owners)":/.test(text))leaks.push("private state key");
        if(m.t!=="state"||!m.hand)continue;
        if(m.phase==="playing"){
          if(m.hand.shown.some(Boolean))leaks.push("premature showdown cards");
          const other=holes.get(m.hand.n);
          if(other&&text.includes(String(other)))leaks.push("other hole cards before showdown");
        }
      }
    }
    check("every message respects Poker hole-card and deck privacy",leaks.length===0&&a.messages.length+b.messages.length>20,leaks.join(", ")||`${a.messages.length+b.messages.length} messages checked`);
  } catch(e) {rec.issues.push({kind:"harness",text:String(e.stack||e)});}
  finally {for(const p of players)await p.context.close().catch(()=>{});}
  rec.seconds=(Date.now()-started)/1000;
  // Passes only when every check ran and passed, and nothing else went wrong
  // (a harness exception or page error is an issue).
  rec.ok=rec.checks.length>=9&&rec.checks.every(c=>c.ok)&&rec.issues.length===0;
  return [rec];
};
