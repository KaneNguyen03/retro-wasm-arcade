"use strict";

function probeOf(st) {
  try {
    return st.probe ? JSON.parse(st.probe) : null;
  } catch (e) {
    return null;
  }
}

async function tableMove(d) {
  const p = probeOf(await d.state());
  if (!p || p.screen !== "playing" || !p.ready) return false;
  const want = new Set(p.hint || []);
  const same = (q) => q.cards.every((c, k) => c.sel === want.has(k));
  if (!p.lead && want.size > 0) {
    const first = Math.min(...want);
    for (let n = 0; n < 24; n++) {
      const q = probeOf(await d.state());
      if (!q || !q.ready) return true;
      if (same(q)) {
        await d.point(q.play[0], q.play[1], 1);
        return true;
      }
      await d.point(q.cards[first].x, q.cards[first].y, 1);
    }
  }
  for (let k = 0; k < p.cards.length; k++) {
    if (p.cards[k].sel !== want.has(k)) {
      await d.point(p.cards[k].x, p.cards[k].y, 1);
      const again = probeOf(await d.state());
      if (!again || !again.ready) return true;
      p.cards = again.cards;
    }
  }
  const [x, y] = p.hint ? p.play : p.pass;
  await d.point(x, y, 1);
  return true;
}

async function nameFirst(page, name) {
  await page.waitForSelector("#arcade-name-sheet input", { timeout: 60000 });
  if (name) await page.fill("#arcade-name-sheet input", name);
  await page.click("#arcade-name-ok");
  await page.waitForSelector("#arcade-name-sheet", { state: "detached", timeout: 60000 });
}

module.exports = { probeOf, tableMove, nameFirst };
