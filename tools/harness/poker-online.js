"use strict";
const path = require("path");
const wire = require("./lib/wire");
const { MS_BASE, MS_PER_FRAME, SOCIAL_GAP_FRAMES } = require("./lib/driver");
const { printRecord } = require("./lib/report");
module.exports = async function runPoker(browser, site, api, opts, Driver) {
  wire.scenario("poker-online");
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
  // The name sheet a player with no nickname sees before a first table.
  const nameFirst = async (p, name) => {
    await p.page.waitForSelector("#arcade-name-sheet input", { timeout: 60000 });
    if (name) await p.page.fill("#arcade-name-sheet input", name);
    await p.page.click("#arcade-name-ok");
    await p.page.waitForSelector("#arcade-name-sheet", { state: "detached", timeout: 60000 });
  };
  const open = async (viewport) => {
    const context = await browser.newContext({ viewport: {width: viewport.width,height:viewport.height}, deviceScaleFactor:viewport.dpr,hasTouch:viewport.touch,isMobile:viewport.touch });
    const page = await context.newPage(); const cdp = await context.newCDPSession(page);
    const p = {context,page,viewport,d:new Driver(page,cdp,viewport),messages:[],seen:[],acts:[]}; players.push(p);
    page.on("pageerror", e => rec.issues.push({kind:"page error",text:String(e)}));
    page.on("websocket", ws => {
      ws.on("framereceived", f => { try {p.messages.push(JSON.parse(String(f.payload)));p.seen.push(Date.now());}catch (_) {rec.issues.push({kind:"protocol",text:"non-JSON websocket message"});} });
      ws.on("framesent", f => { try {const m=JSON.parse(String(f.payload)); if(m.t==="act")p.acts.push([m.ply,Date.now()]);}catch (_) {rec.issues.push({kind:"protocol",text:"non-JSON websocket message sent"});} });
    });
    return p;
  };
  try {
    const a = await open({name:"desktop",width:1100,height:700,dpr:1,touch:false});
    const b = await open({name:"phone-portrait",width:390,height:844,dpr:2,touch:true});
    const query = {seed:1,step:33,glow:1,api:api.url};
    await a.d.open(site.url,{...query,game:"poker"});
    await until(a,v=>v.phase==="rooms"); await click(a,"Create"); await nameFirst(a,"Lan"); await until(a,v=>v.tablePhase==="waiting");
    const link = await a.page.evaluate(()=>window.arcadeTables.link());
    const url = new URL(link);
    check("Poker room link selects Poker",url.searchParams.get("g")==="poker");
    await b.d.open(site.url,{...query,room:url.searchParams.get("room"),g:"poker",cards:1,glow:0});
    await nameFirst(b,"Bảo"); await until(b,v=>v.tablePhase==="waiting");
    let va = await until(a,v=>v.levels&&v.levels.length===6&&v.levels.filter(l=>l===-1).length===2);
    check("a Poker room opens with the beginner bots; the friend takes the first one's seat",JSON.stringify(va.levels)==="[-1,-1,0,1,0,0]",JSON.stringify(va.levels));
    await click(a,"SeatOff(4)"); await until(a,v=>v.levels[4]===-2);
    await click(a,"SeatOff(5)"); await until(a,v=>v.levels[5]===-2);
    await click(a,"SeatOff(2)"); await until(a,v=>v.levels[2]===-2);
    await click(a,"SeatOff(3)"); await until(a,v=>v.levels[3]===-2);
    va = await probe(a);
    check("alone with the friend, START is on (two players)",va.buttons.Start&&va.buttons.Start[2]&&va.buttons["SeatAdd(2)"]&&va.buttons["SeatAdd(3)"]);
    await click(a,"SeatAdd(3)"); await until(a,v=>v.levels[3]===1);
    await click(a,"SeatLevel(3)"); va = await until(a,v=>v.levels[3]===0);
    const vb0 = await until(b,v=>v.levels&&v.levels[3]===0);
    await click(a,"ChipsMore"); await until(a,v=>v.chips===2000);
    const vb1 = await until(b,v=>v.chips===2000&&v.blind===20);
    check("the host's practice chips reach the friend (2000, blinds 10/20)",vb1.chips===2000&&!vb1.buttons.ChipsMore,JSON.stringify([vb1.chips,vb1.blind]));
    check("the host's setup reaches the friend: one Easy bot, three empty seats",JSON.stringify(vb0.levels)==="[-1,-1,-2,0,-2,-2]"&&!Object.keys(vb0.buttons).some(k=>k.startsWith("Seat")),JSON.stringify(vb0.levels));
    await a.d.frames(6); await b.d.frames(6);
    await shot(a,"waiting"); await shot(b,"waiting");
    const cb=(await until(b,v=>v.chat&&v.chat.mode==="on")).chatButtons;
    await b.d.point(cb.chat_open[0],cb.chat_open[1],1); await b.d.frames(3);
    await b.page.waitForSelector("#arcade-chat-input",{state:"visible",timeout:10000});
    await b.page.fill("#arcade-chat-input","All in? Không dám đâu :) \u{1F642} A\u{2660} K\u{2666}");
    await b.page.press("#arcade-chat-input","Enter");
    const chatAt=await b.page.evaluate(()=>window.arcade.frame);
    const seen=await until(a,v=>v.chat&&v.chat.lines.length>0);
    check("Poker: a chat message crosses the private room",seen.chat.lines.at(-1)==="All in? Không dám đâu :) \u{1F642} A\u{2660} K\u{2666}",seen.chat.lines.at(-1));
    await b.d.frames(4); await shot(b,"chat-panel");
    await a.d.frames(4); await shot(a,"chat-bubble");
    const cl=(await probe(b)).chatButtons; await b.d.point(cl.chat_close[0],cl.chat_close[1],1); await b.d.frames(2);
    const acted=new Map(),calls=[],steps=[];
    const step=label=>steps.push([label,Date.now()]);
    const during=t=>steps.reduce((l,[n,at])=>at<=t?n:l,"the start");
    const serve=async()=>{
      let pending=false;
      for(const p of [a,b]) {
        const i=p.messages.findLastIndex(m=>m.t==="state");
        const s=i<0?null:p.messages[i];
        if(!s||s.phase!=="playing"||!s.hand||s.hand.turn!==s.you||acted.get(p)===`${s.hand.n}:${s.hand.ply}`)continue;
        pending=true;
        const v=await probe(p);
        const call=v&&v.buttons.Call;
        if(!v||!v.ready||v.ply!==s.hand.ply||!call||!call[2]){await p.d.frames(1);continue;}
        const from=p.acts.length,pressed=Date.now();
        await p.d.point(call[0],call[1],1);acted.set(p,`${s.hand.n}:${s.hand.ply}`);
        const released=Date.now();
        const ownAct=()=>p.acts.slice(from).find(([ply])=>ply===s.hand.ply);
        const turnOver=()=>{const j=p.messages.findLastIndex(m=>m.t==="state");const l=j<0?null:p.messages[j];return !l||!l.hand||l.hand.n!==s.hand.n||l.hand.ply!==s.hand.ply||l.hand.turn!==l.you;};
        let out=ownAct();
        for(let k=0;k<60&&!out&&!turnOver();k++){await p.d.frames(1);out=ownAct();}
        const sent=out?out[1]:released;
        calls.push({page:p===a?"desktop":"phone",ply:s.hand.ply,left:s.hand.turnLeft-(sent-p.seen[i]),total:s.hand.turnTotal,began:during(p.seen[i]),lag:out?sent-pressed:null});
      }
      return pending;
    };
    const meanwhile=async(work)=>{
      let done=false;
      const w=work();
      w.then(()=>{done=true;},()=>{done=true;});
      while(!done)if(!await serve())await new Promise(r=>setTimeout(r,100));
      return w;
    };
    const playing=async(p)=>{
      for (let i=0;i<600;i++) {await serve();const v=await probe(p);if(v&&v.tablePhase==="playing")return;await p.d.frames(1);}
      throw new Error("Poker state did not arrive: "+JSON.stringify(await probe(p)));
    };
    await b.d.reach(chatAt+SOCIAL_GAP_FRAMES,MS_BASE+SOCIAL_GAP_FRAMES*MS_PER_FRAME);
    step("the start");
    await click(a,"Start");
    await playing(a); await playing(b);
    check("two pages share the same Poker table", await a.page.evaluate(()=>window.arcadeTables.table()) === await b.page.evaluate(()=>window.arcadeTables.table()));
    step("the desktop screenshot"); await meanwhile(()=>shot(a,"playing"));
    step("the phone screenshot"); await meanwhile(()=>shot(b,"playing"));
    step("the betting loop");
    let pa=null,pb=null;
    for (const end=Date.now()+360000;Date.now()<end;) {
      pa=await probe(a);pb=await probe(b);
      if(pa&&pb&&pa.tablePhase==="results"&&pb.tablePhase==="results")break;
      if(!await serve())await new Promise(r=>setTimeout(r,100));
    }
    step("the results");
    {const f=(await probe(b)).chatButtons; await b.d.point(f.fun_open[0],f.fun_open[1],1); await b.d.frames(2);
     const r=(await probe(b)).chatButtons; await b.d.point(r.react_4[0],r.react_4[1],1); await b.d.frames(2);}
    const ranOut=p=>new Set(p.messages.filter(m=>m.t==="state"&&m.hand&&m.hand.n===1&&m.last&&m.last.bot&&m.last.seat===m.you).map(m=>m.hand.ply)).size;
    const sec=ms=>(ms/1000).toFixed(1);
    const slow=calls.reduce((x,c)=>!x||c.left/c.total<x.left/x.total?c:x,null);
    rec.notes.push(`${slow?`the slowest Call was sent with ${sec(slow.left)} s of its ${sec(slow.total)} s turn left (${slow.page}, ply ${slow.ply}, its turn began during ${slow.began})`:"no Call was sent"}; turns that ran out: desktop ${ranOut(a)}, phone ${ranOut(b)}`);
    rec.notes.push(`steps of the hand: ${steps.slice(0,-1).map(([n,at],k)=>`${n} ${sec(steps[k+1][1]-at)} s`).join(", ")}`);
    rec.notes.push(`Calls, time left of the turn: ${calls.map(c=>`${c.page} ply ${c.ply} ${sec(c.left)}/${sec(c.total)} s (began during ${c.began}; ${c.lag===null?"no act seen, timed when the press ended":`act sent ${c.lag} ms after the press began`})`).join("; ")}`);
    const called=await a.page.evaluate(()=>[ARCADE_PROTO.POKER_CALL,ARCADE_PROTO.POKER_CHECK]);
    const own=p=>p.messages.some(m=>m.t==="state"&&m.hand&&m.hand.n===1&&m.last&&!m.last.bot&&m.last.seat===m.you&&called.includes(m.last.move));
    check("each page's own Call reached the table",own(a)&&own(b),`turns that ran out: desktop ${ranOut(a)}, phone ${ranOut(b)}`);
    check("both pages reach showdown",pa&&pb&&pa.tablePhase==="results"&&pb.tablePhase==="results");
    const states=p=>p.messages.filter(m=>m.t==="state");
    const result=states(a).filter(m=>m.phase==="results"&&m.hand&&m.hand.n===pa.hand).at(-1);
    check("showdown reveals the non-folded hands",result&&result.hand.shown.filter(Boolean).length>=2);
    check("the empty seat was dealt nothing",result&&result.hand.shown[2]===0&&result.hand.stacks[2]===0&&result.result.units[2]===0);
    check("practice chips conserved (three seats of 2000)",result&&result.hand.stacks.reduce((x,y)=>x+y,0)===6000);
    check("Poker moves no coins",result&&!result.stake.on&&result.result.coins.every(x=>x===null));
    for(let i=0;i<300&&!a.messages.some(m=>m.t==="react");i++)await a.d.frames(1);
    check("reaction crossed the table",a.messages.some(m=>m.t==="react"));
    await shot(a,"results");await shot(b,"results");
    // Results last 15 s, then the server deals again by itself: on a slow
    // machine the screenshots above can take that long. Tap PLAY AGAIN while
    // the results are up; either way a second hand must start.
    for (const p of [a,b]) { const v=await probe(p); if (v&&v.tablePhase==="results"&&v.buttons.Again&&v.buttons.Again[2]) await click(p,"Again"); }
    await until(a,v=>v.hand===pa.hand+1);await until(b,v=>v.hand===pa.hand+1);
    check("play again starts a second hand",true);
    await until(b,v=>v.tablePhase==="playing");
    await b.d.press("menu",2); await b.d.frames(2);
    const asked=await b.d.state();
    check("leaving a Poker hand from the app bar asks first",asked.paused&&asked.targets.stay&&asked.targets.lobby,JSON.stringify(Object.keys(asked.targets)));
    await b.d.frames(10); await shot(b,"leave-sheet");
    await b.d.press("lobby",2);
    check("then it leaves for the lobby",await b.d.until(x=>x.screen==="menu"&&!x.moving,90));
    await b.d.frames(8); await shot(b,"seat-kept");
    await b.d.reveal("poker"); await b.d.press("poker",2);
    await b.d.until(x=>x.screen==="game"&&!x.moving,90);
    const back=await probe(b);
    const same=await b.page.evaluate(()=>window.arcadeTables.table())===await a.page.evaluate(()=>window.arcadeTables.table());
    check("back from the lobby, the friend is at the same Poker table",back&&back.phase==="play"&&same,JSON.stringify([back&&back.phase,same]));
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
          if(other){
            const theirs=BigInt(other);
            const cardFields={mine:m.hand.mine,board:m.hand.board,...Object.fromEntries((m.hand.shown||[]).map((c,i)=>["shown."+i,c]))};
            for(const [k,v] of Object.entries(cardFields)){
              if(v&&(BigInt(v)&theirs)!==0n)leaks.push(`other hole cards before showdown (hand ${m.hand.n}, ${k}=${v}, theirs ${other})`);
            }
          }
        }
      }
    }
    for(const p of [a,b])await p.context.close().catch(()=>{});
    // A host on a phone: a six-seat room, the seat setup.
    const c = await open({name:"phone-portrait",width:390,height:844,dpr:2,touch:true});
    let t0=Date.now();
    await c.d.open(site.url,{...query,game:"poker"},180000);
    rec.notes.push(`the phone host's page: load and first frames in ${Math.round((Date.now()-t0)/1000)} s (first-frame wait 180 s)`);
    await until(c,v=>v.phase==="rooms"); await click(c,"Create"); await nameFirst(c); await until(c,v=>v.tablePhase==="waiting"&&v.levels&&v.levels.length===6);
    await click(c,"SeatOff(2)"); await until(c,v=>v.levels[2]===-2);
    await c.d.frames(6);
    await shot(c,"host-setup");
    for (const seat of [1,3,4,5]) { await click(c,`SeatOff(${seat})`); await until(c,v=>v.levels[seat]===-2); }
    const vc = await probe(c);
    check("alone in a Poker room, START is off",vc.buttons.Start&&!vc.buttons.Start[2],JSON.stringify(vc.buttons.Start));
    await shot(c,"host-alone");
    const code = new URL(await c.page.evaluate(()=>window.arcadeTables.link())).searchParams.get("room");
    const e = await open({name:"desktop",width:1100,height:700,dpr:1,touch:false});
    t0=Date.now();
    await e.d.open(site.url,{...query,game:"poker"},180000);
    rec.notes.push(`the page joining by code: load and first frames in ${Math.round((Date.now()-t0)/1000)} s (first-frame wait 180 s)`);
    await until(e,v=>v.phase==="rooms");
    e.page.once("dialog",dl=>dl.dismiss().catch(()=>{}));
    await click(e,"Code");
    const ve = await until(e,v=>v.phase==="rooms"&&!v.online);
    check("Nhập mã: a cancelled prompt stays on the entry screen, nothing joined",ve.phase==="rooms"&&!ve.online,JSON.stringify([ve.phase,ve.online]));
    e.page.once("dialog",dl=>dl.accept(code).catch(()=>{}));
    await click(e,"Code"); await nameFirst(e,"Chi"); await until(e,v=>v.tablePhase==="waiting");
    const vc2 = await until(c,v=>v.levels&&v.levels.filter(l=>l===-1).length===2);
    const sameRoom = await e.page.evaluate(()=>window.arcadeTables.table()) === await c.page.evaluate(()=>window.arcadeTables.table());
    check("Nhập mã joins the room by its code: two players in the host's room",sameRoom,JSON.stringify(vc2.levels));
    await shot(e,"joined-by-code");
    check("every message respects Poker hole-card and deck privacy",leaks.length===0&&a.messages.length+b.messages.length>20,leaks.join(", ")||`${a.messages.length+b.messages.length} messages checked`);
  } catch(e) {rec.issues.push({kind:"harness",text:String(e.stack||e)});}
  finally {for(const p of players)await p.context.close().catch(()=>{});}
  rec.seconds=(Date.now()-started)/1000;
  check("no page errors or harness issues",rec.issues.length===0,rec.issues.map(i=>`${i.kind}: ${String(i.text).split("\n").slice(0,3).join(" ")}`).join(" | "));
  // Passes only when every check ran and passed, and nothing else went wrong
  // (a harness exception or page error is an issue).
  rec.ok=rec.checks.length>=10&&rec.checks.every(c=>c.ok)&&rec.issues.length===0;
  printRecord(rec);
  return [rec];
};
