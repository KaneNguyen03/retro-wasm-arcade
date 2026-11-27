// Plays Bomb Maze with a small pixel-reading bot until it wins (or runs out of tries).
const { start } = require('./lib'); const { decode } = require('./png');
const COLS = 13, ROWS = 11, TILE = 44;
(async () => {
  const s = await start(); const k = s.page.keyboard;
  const errors = []; s.page.on('console', x => { if (x.type() === 'error') errors.push(x.text()); });
  const S = 720 / 640, W = 1280 / S, H = 640, kf = (H - 80) / (ROWS * TILE);
  const ox = 12 + (W - 24 - COLS * TILE * kf) / 2, oy = 68;
  const px = (c, r, dx = 0, dy = 0) => [(ox + ((c + 0.5) * TILE + dx) * kf) * S, (oy + ((r + 0.5) * TILE + dy) * kf) * S];
  const near = (p, q, tol = 45) => Math.abs(p[0] - q[0]) < tol && Math.abs(p[1] - q[1]) < tol && Math.abs(p[2] - q[2]) < tol;
  const WISPS = [[255, 41, 199], [163, 92, 255], [56, 255, 107]];
  const key = (c, r) => r * COLS + c, inb = (c, r) => c >= 0 && r >= 0 && c < COLS && r < ROWS;
  const pillar = (c, r) => c % 2 === 1 && r % 2 === 1;
  const STEP = [[1, 0, 'ArrowRight'], [-1, 0, 'ArrowLeft'], [0, 1, 'ArrowDown'], [0, -1, 'ArrowUp']];
  const shot = async () => decode(await s.page.screenshot());
  const panel = img => { const p = img.px(W / 2 * S, (H / 2 - 140 + 1.5) * S); return near(p, [56, 255, 107], 40) ? 'won' : near(p, [255, 56, 77], 40) ? 'lost' : null; };
  const readMap = img => { const crate = new Set(), wisp = new Set();
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { if (pillar(c, r)) continue; const [R, G, B] = img.px(...px(c, r, -10, -15)); if (R > 100 && R > G + 30 && G > B + 15) crate.add(key(c, r)); }
    for (let hy = 0; hy < ROWS * 2 - 1; hy++) for (let hx = 0; hx < COLS * 2 - 1; hx++) { const p = img.px(...px(hx / 2, hy / 2, 9, 4)); if (WISPS.some(w => near(p, w))) for (const c of [Math.floor(hx / 2), Math.ceil(hx / 2)]) for (const r of [Math.floor(hy / 2), Math.ceil(hy / 2)]) wisp.add(key(c, r)); }
    return { crate, wisp }; };
  const playerAt = (img, c, r) => [-10, -8, -6].some(dy => { const [R, G, B] = img.px(...px(c, r, 0, dy)); return R > 235 && G > 205 && B > 130 && B < 235; });
  const bfs = (srcs, open) => { const d = new Map(), prev = new Map(), q = []; for (const a of srcs) { d.set(key(...a), 0); q.push(a); }
    while (q.length) { const [c, r] = q.shift(); for (const [dx, dy] of STEP) { const n = [c + dx, r + dy]; if (!inb(...n) || d.has(key(...n)) || !open(...n)) continue; d.set(key(...n), d.get(key(c, r)) + 1); prev.set(key(...n), [c, r]); q.push(n); } }
    return { d, prev }; };
  const pathTo = (prev, to) => { const out = []; let at = to; while (prev.has(key(...at))) { out.unshift(at); at = prev.get(key(...at)); } return out; };
  const blastOf = (b, crate) => { const cells = [b], broken = []; for (const [dx, dy] of STEP) for (let i = 1; i <= 2; i++) { const n = [b[0] + dx * i, b[1] + dy * i]; if (!inb(...n) || pillar(...n)) break; cells.push(n); if (crate.has(key(...n))) { broken.push(n); break; } } return { cells, broken }; };
  const cellOf = kk => [kk % COLS, Math.floor(kk / COLS)];
  let me = [0, 0];
  const stepTo = async to => { const st = STEP.find(([dx, dy]) => me[0] + dx === to[0] && me[1] + dy === to[1]); if (!st) return false;
    await k.down(st[2]); await s.wait(120); await k.up(st[2]);
    for (let i = 0; i < 6; i++) { await s.wait(i ? 70 : 110); if (playerAt(await shot(), ...to)) { me = to; return true; } }
    return false; };
  const locate = img => { for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (!pillar(c, r) && playerAt(img, c, r)) return [c, r]; return null; };

  for (let attempt = 1; attempt <= +(process.env.TRIES || 12); attempt++) {
    await k.press(attempt === 1 ? '5' : 'r'); await s.wait(attempt === 1 ? 1800 : 600); me = [0, 0];
    let result = null, bombs = 0; const t0 = Date.now();
    while (!result && Date.now() - t0 < 170000) {
      let img = await shot(); result = panel(img); if (result) break;
      const found = locate(img); if (found) me = found;
      const { crate, wisp } = readMap(img);
      if (wisp.size === 0) { await s.wait(400); continue; }
      const floor = (c, r) => !pillar(c, r) && !crate.has(key(c, r));
      const wd = bfs([...wisp].map(cellOf), floor).d;                       // path distance from any wisp
      const safe = (c, r) => floor(c, r) && (wd.get(key(c, r)) ?? 99) >= 2;
      const mine = bfs([me], safe);
      let best = null;
      for (const [kk, dist] of mine.d) { const b = cellOf(kk); const { cells, broken } = blastOf(b, crate); const inBlast = new Set(cells.map(c => key(...c)));
        const esc = bfs([b], floor); let hide = null;
        for (const [hk, hd] of esc.d) { if (hd > 6 || inBlast.has(hk)) continue; const w = Math.min(wd.get(hk) ?? 99, 12); if ((wd.get(hk) ?? 99) < 3) continue; if (!hide || w - hd * 0.3 > hide.v) hide = { cell: cellOf(hk), v: w - hd * 0.3 }; }
        if (!hide) continue;
        let hits = 0; for (const c of cells) { const w = wd.get(key(...c)); if (w !== undefined && w <= 3) hits += 4 - w; }
        const wdist = Math.min(...[...wisp].map(cellOf).map(w => Math.abs(w[0] - b[0]) + Math.abs(w[1] - b[1])));
        const v = hits * 60 + broken.length * 25 - wdist * 4 - dist * 1.5;
        if (hits === 0 && broken.length === 0) continue;
        if (!best || v > best.v) best = { b, v, hide: hide.cell, esc, hits }; }
      if (!best) { // nothing useful in reach: back away from wisps and look again
        let far = null; for (const [kk, d] of mine.d) { const w = wd.get(kk) ?? 99; if (d <= 5 && (!far || w > far.w)) far = { cell: cellOf(kk), w }; }
        if (far) for (const st of pathTo(mine.prev, far.cell)) if (!(await stepTo(st))) break;
        await s.wait(250); continue; }
      let ok = true; for (const st of pathTo(mine.prev, best.b)) { if (!(await stepTo(st))) { ok = false; break; }
        const w = readMap(await shot()).wisp; if ([...w].some(x => { const c = cellOf(x); return Math.abs(c[0] - me[0]) + Math.abs(c[1] - me[1]) <= 2; }) && best.hits === 0) { ok = false; break; } }
      if (!ok) continue;
      await k.press('Space'); bombs++; const placed = Date.now(); await s.wait(60);
      const out = bfs([me], floor);
      for (const st of pathTo(out.prev, best.hide)) if (!(await stepTo(st))) break;
      if (process.env.SHOTS && bombs === 2) await s.shot('bomb-fuse');
      while (Date.now() - placed < 2450) await s.wait(40);
      if (process.env.SHOTS && bombs === 2) { await s.wait(130); await s.shot('bomb-blast'); }
      await s.wait(700);
    }
    console.log('attempt', attempt, result || 'timeout', 'bombs', bombs, 'seconds', Math.round((Date.now() - t0) / 1000));
    if (result === 'won') { await s.wait(600); await s.shot('bomb-win-panel'); break; }
    if (result === 'lost' && attempt === 1) await s.shot('bomb-lost-panel');
  }
  await k.press('Escape'); await s.wait(900); console.log('scores', JSON.stringify(await s.ls())); console.log('console errors', errors.length);
  await s.close();
})().catch(e => { console.error(e); process.exit(1); });
