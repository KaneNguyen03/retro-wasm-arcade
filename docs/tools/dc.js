const { start } = require('./lib');
(async () => {
  const s = await start(); const k = s.page.keyboard;
  await s.page.addInitScript(() => {
    window.__dc = 0; window.__idx = 0; window.__fr = 0;
    for (const P of [WebGLRenderingContext.prototype, (window.WebGL2RenderingContext||{}).prototype]) { if (!P) continue;
      for (const name of ['drawElements','drawElementsInstanced','drawArrays','drawArraysInstanced']) { const d = P[name]; if (d) P[name] = function (...a) { window.__dc++; window.__idx += (name.startsWith('drawElements') ? a[1] : a[2]); return d.apply(this, a); }; }
      const g = P.getExtension; P.getExtension = function (n) { const e = g.call(this, n); if (e && n === 'ANGLE_instanced_arrays' && !e.__w) { e.__w = 1; const d = e.drawElementsInstancedANGLE; e.drawElementsInstancedANGLE = function (...a) { window.__dc++; window.__idx += a[1]; return d.apply(this, a); }; } return e; }; }
    const f = () => { window.__fr++; requestAnimationFrame(f); }; requestAnimationFrame(f);
  });
  await s.page.reload(); await s.wait(2500);
  const probe = async n => { await s.page.evaluate(() => { window.__dc = 0; window.__idx = 0; window.__fr = 0; }); await s.wait(3000); const r = await s.page.evaluate(() => [window.__fr, window.__dc, window.__idx]); console.log(n, 'fps', (r[0] / 3).toFixed(1), 'draw calls/frame', (r[1] / r[0]).toFixed(1), 'tris/frame', Math.round(r[2] / r[0] / 3)); };
  await probe('menu');
  for (const [key, name] of [['1','hook'],['2','tank'],['3','link'],['4','star'],['5','bomb']]) { await k.press(key); await s.wait(3500); await probe(name); await k.press('Escape'); await s.wait(3000); }
  await s.close();
})();
