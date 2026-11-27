const { start } = require('./lib');
(async () => {
  const s = await start(); const k = s.page.keyboard;
  await s.wait(1500); await s.shot('t-menu');
  for (const [key, name, ms] of [['1','hook',2500],['2','tank',4000],['3','link',1800],['4','star',3500],['5','bomb',1500]]) {
    await k.press(key); await s.wait(250); await s.shot('t-wipe-' + name); await s.wait(ms);
    if (name === 'hook') { await k.press('Space'); await s.wait(900); }
    if (name === 'tank') { await k.down('Space'); await k.down('ArrowUp'); await s.wait(900); await k.up('ArrowUp'); await k.up('Space'); }
    if (name === 'bomb') { await k.down('ArrowRight'); await s.wait(500); await k.up('ArrowRight'); await k.press('Space'); await k.down('ArrowLeft'); await s.wait(600); await k.up('ArrowLeft'); await k.down('ArrowDown'); await s.wait(500); await k.up('ArrowDown'); await s.wait(600);}
    await s.shot('t-' + name);
    await k.press('Escape'); await s.wait(700);
  }
  await s.close();
})().catch(e => { console.error(e); process.exit(1); });
