const { start } = require('./lib');
const fps = (page, ms=3000) => page.evaluate(ms => new Promise(r => { let n=0; const t0=performance.now(); const f=()=>{ n++; if (performance.now()-t0<ms) requestAnimationFrame(f); else r(Math.round(n*1000/(performance.now()-t0))); }; requestAnimationFrame(f); }), ms);
(async () => {
  const s = await start({ viewport: { width: +process.env.W || 1280, height: +process.env.H || 720 } }); const k = s.page.keyboard;
  console.log('gl', await s.page.evaluate(() => { const c=document.createElement('canvas').getContext('webgl'); const e=c.getExtension('WEBGL_debug_renderer_info'); return e?c.getParameter(e.UNMASKED_RENDERER_WEBGL):'?'; }));
  console.log('menu', await fps(s.page));
  for (const [key, name] of [['1','hook'],['2','tank'],['3','link'],['4','star'],['5','bomb']]) {
    await k.press(key); await s.wait(2500); console.log(name, await fps(s.page)); await k.press('Escape'); await s.wait(2500);
  }
  await s.close();
})().catch(e => { console.error(e); process.exit(1); });
