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

/**
 * Whether a page's own seat played a card of its own (not a stand-in's, not
 * an auto-finish) in the hand its last results are for, from the `state`
 * messages it received. Passes do not count: the server's auto-pass is also
 * a pass with `bot: false`, and it is not the player's move.
 */
function ownPlay(frames) {
  const states = frames.map((t) => { try { return JSON.parse(t); } catch { return null; } }).filter((m) => m && m.t === "state");
  const end = [...states].reverse().find((m) => m.phase === "results" && m.result);
  if (!end) return false;
  const n = end.result.n;
  return states.some((m) => m.last && m.last.seat === m.you && m.last.bot === false && !m.last.auto && m.last.move >= 0 && ((m.hand && m.hand.n === n) || (m.result && m.result.n === n)));
}

/**
 * The weekly points check over pages `{ own, earned, points }`: every page
 * that played a card of its own banked points, exactly what it earned (fresh
 * accounts, never capped), and a page told what it earned was told it banked
 * it. When no page played a card itself (on a slow runner stand-ins can take
 * every turn), no page is owed points: that passes, and the step notes it.
 */
function pointsTold(pages) {
  return pages.every((p) => (!p.own || p.points > 0) && (p.earned === null || p.points === p.earned));
}

/**
 * Every hand a page was dealt, from the `state` messages it received, as
 * keys of the table, the hand's number and its cards: a hand is another
 * player's only at the same table and in the same hand (one card left can
 * be both pages' in different hands).
 */
function handsHeld(frames) {
  const out = new Set();
  for (const f of frames) {
    try {
      const m = JSON.parse(f);
      if (m.hand && m.hand.mine) out.add(`${m.table}:${m.hand.n}:${m.hand.mine}`);
    } catch {
      continue;
    }
  }
  return out;
}

/** Whether a `state` message holds a hand that the other page held at the same table, in the same hand (`theirs`: its `handsHeld`). */
function otherHand(msg, theirs) {
  return !!(msg.hand && msg.hand.mine) && theirs.has(`${msg.table}:${msg.hand.n}:${msg.hand.mine}`);
}

/**
 * Whether a tap on the probe's target `name`, pressed at `at`, is tried
 * again, from the probe `pr` some frames later: only when it did not do what
 * `done` asks and the table has since moved the target (a hand dealt or
 * ended between the probe the tap read and the press). A target that stayed
 * where it was pressed and did nothing is a failure, not a retry.
 */
function retap(at, pr, name, done) {
  return !(pr && done(pr)) && String(pr && pr[name]) !== String(at);
}

module.exports = { probeOf, tableMove, nameFirst, ownPlay, pointsTold, handsHeld, otherHand, retap };
