// Plays Link Tiles to a win by reading the board from screenshots.
const fs = require('fs'), path = require('path');
const { start } = require('./lib'); const { decode } = require('./png');
const SH = process.env.SHOTS;
(async () => {
  const s = await start(); const k = s.page.keyboard, m = s.page.mouse;
  const errors = []; s.page.on('console', x => { if (x.type() === 'error') errors.push(x.text()); });
  const S = 720 / 640, W = 1280 / S, H = 640;
  const area = { x: 12, y: 68, w: W - 24, h: H - 80 }, kf = Math.min(area.w / 728, area.h / 520);
  const ox = area.x + (area.w - 728 * kf) / 2, oy = area.y + (area.h - 520 * kf) / 2;
  const at = (r, c, dx = 0, dy = 0) => [(ox + ((c + 0.5) * 52 + dx) * kf) * S, (oy + ((r + 0.5) * 52 + dy) * kf) * S];
  await k.press('3'); await s.wait(3000);
  const read = async () => {
    await m.move(4, 300); await s.wait(60);
    const img = decode(await s.page.screenshot());
    const g = Array.from({ length: 10 }, () => Array(14).fill(0)); const ids = new Map();
    for (let r = 1; r <= 8; r++) for (let c = 1; c <= 12; c++) {
      const [R, G, B] = img.px(...at(r, c, -16, -16));
      if (!(R > 215 && G > 195 && B > 150)) continue;
      const key = img.px(...at(r, c, -21.6, 0)).join(',');
      if (!ids.has(key)) ids.set(key, ids.size + 1);
      g[r][c] = ids.get(key);
    }
    return { g, kinds: ids.size };
  };
  const D = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const link = (g, a, b) => { // returns number of turns of the best path, or -1
    let best = -1; const seen = new Set(); const q = D.map((_, d) => [a[0], a[1], d, 0]);
    while (q.length) { const [r, c, d, t] = q.shift(); const key = r + ',' + c + ',' + d + ',' + t; if (seen.has(key)) continue; seen.add(key);
      const nr = r + D[d][0], nc = c + D[d][1];
      if (nr >= 0 && nc >= 0 && nr < 10 && nc < 14) { if (nr === b[0] && nc === b[1]) { if (best < 0 || t < best) best = t; } else if (g[nr][nc] === 0) q.push([nr, nc, d, t]); }
      if (t < 2) for (let e = 0; e < 4; e++) if (e !== d && !(D[e][0] === -D[d][0] && D[e][1] === -D[d][1])) q.push([r, c, e, t + 1]); }
    return best; };
  const moves = g => { const cells = []; for (let r = 1; r <= 8; r++) for (let c = 1; c <= 12; c++) if (g[r][c]) cells.push([r, c]);
    const out = []; for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) { const a = cells[i], b = cells[j]; if (g[a[0]][a[1]] !== g[b[0]][b[1]]) continue; const t = link(g, a, b); if (t >= 0) out.push({ a, b, t }); } return { out, left: cells.length }; };
  let first = await read(); console.log('symbol kinds seen on the dealt board:', first.kinds);
  let twoTurn = false, cleared = 0;
  for (let step = 0; step < 80; step++) {
    const { g } = await read(); const { out, left } = moves(g);
    if (left === 0) break;
    if (!out.length) { console.log('no move found with', left, 'tiles left'); await s.shot('link-stuck'); break; }
    out.sort((x, y) => y.t - x.t); const mv = twoTurn ? out[out.length - 1] : out[0];
    await m.click(...at(...mv.a)); await s.wait(90);
    if (step === 0) await s.shot('link-selected');
    await m.click(...at(...mv.b));
    if (!twoTurn && mv.t === 2) { await s.wait(110); await s.shot('link-two-turn-laser'); twoTurn = true; console.log('two-turn laser captured at move', step + 1, JSON.stringify(mv)); }
    else if (step === 1) { await s.wait(110); await s.shot('link-laser-' + mv.t + '-turn'); }
    cleared++; await s.wait(560);
    if (cleared === 12) await s.shot('link-midgame');
  }
  await s.wait(700); await s.shot('link-win-fireworks'); await s.wait(1600); await s.shot('link-win-panel');
  console.log('pairs clicked', cleared, 'two-turn laser seen', twoTurn);
  await k.press('Escape'); await s.wait(900); console.log('scores', JSON.stringify(await s.ls())); console.log('console errors', errors.length);
  await s.close();
})().catch(e => { console.error(e); process.exit(1); });
