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
  await page.waitForSelector("#arcade-sheet input", { timeout: 60000 });
  if (name) await page.fill("#arcade-sheet input", name);
  await page.click("#arcade-sheet-ok");
  await page.waitForSelector("#arcade-sheet", { state: "detached", timeout: 60000 });
}

function statesOf(frames) {
  return frames.map((t) => { try { return JSON.parse(t); } catch { return null; } }).filter((m) => m && m.t === "state");
}

/**
 * Whether the table took a card the page's own seat played itself (not a
 * stand-in's, not an auto-finish) in hand `n`, from the `state` messages the
 * page received. Passes do not count: the server's auto-pass is also a pass
 * with `bot: false`, and it is not the player's move.
 */
function ownCard(frames, n) {
  return statesOf(frames).some((m) => m.last && m.last.seat === m.you && m.last.bot === false && !m.last.auto && m.last.move >= 0 && ((m.hand && m.hand.n === n) || (m.result && m.result.n === n)));
}

/** `ownCard` for the hand the page's last results are for. */
function ownPlay(frames) {
  const end = statesOf(frames).reverse().find((m) => m.phase === "results" && m.result);
  return !!end && ownCard(frames, end.result.n);
}

/**
 * The weekly points check over pages `{ own, earned, points }`: every page
 * that played a card of its own banked points, exactly what it earned (fresh
 * accounts, never capped); a page told what it earned was told it banked it;
 * and at least one page played, so the check is never empty.
 */
function pointsTold(pages) {
  return pages.some((p) => p.own) && pages.every((p) => (!p.own || p.points > 0) && (p.earned === null || p.points === p.earned));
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

/** Whether the probe shows the chat panel, a seat's sheet or the sticker sheet: then every tap is the chat's. */
function modal(pr) {
  return Boolean(pr && pr.chat && (pr.chat.open || pr.chat.menu >= 0 || (pr.fun && pr.fun.sheet)));
}

/**
 * One try at a table's ⋯ sheet over a hand in play, on a page driven
 * through `t`: `state()` gives `{ paused, probe }`, `settle()` waits a tap
 * guard (0.35 s of the page's time), `toggle()` presses ⋯ (a second press
 * closes the sheet), `shown()` runs once the sheet is up over the hand,
 * `wait()` lets the table move on.
 *
 * `null` when there is no hand to open it over now: the deal still runs, the
 * page shows its own turn at either of two probes a `settle()` apart, a move
 * came in between them, or the hand ended first, also between the probe and
 * the press (the sheet is then closed again). The caller tries again, on the
 * next hand when this one is over. The two probes make a press on the page's
 * own turn rare, not impossible: a turn shows as the page's own only after
 * the card's flight to the pile (up to 0.85 s) and the guard. Such a press
 * still passes, once the turn clock moves the page's seat. Otherwise what
 * was seen: whether the sheet opened, the hand and ply
 * under it, the first move or the results that came in under it
 * (`[screen, ply]`; `null` if none in `waitMs`, or if the page left the
 * table), whether the sheet was still up then, and whether it is closed at
 * the end.
 */
async function sheetOverHand(t, waitMs = 45000) {
  const live = (pr) => Boolean(pr && pr.screen === "playing" && pr.phase === "play");
  const before = (await t.state()).probe;
  if (!live(before) || before.ready) return null;
  await t.settle();
  const now = (await t.state()).probe;
  if (!live(now) || now.ready || now.ply !== before.ply) return null;
  await t.toggle();
  const up = await t.state();
  if (!live(up.probe)) {
    if (up.paused) await t.toggle();
    return null;
  }
  const under = { opened: up.paused, hand: up.probe.hand, from: up.probe.ply, seen: null, still: false, closed: !up.paused };
  if (!up.paused) return under;
  await t.shown();
  for (const end = Date.now() + waitMs; !under.seen && Date.now() < end; ) {
    const q = (await t.state()).probe;
    if (!q || (q.screen !== "playing" && q.screen !== "results")) break;
    if (q.screen === "results" || q.ply > under.from) under.seen = [q.screen, q.ply];
    else await t.wait();
  }
  under.still = (await t.state()).paused;
  if (under.still) await t.toggle();
  under.closed = !(await t.state()).paused;
  return under;
}

/**
 * When a table at the results of hand `n` deals by itself (ms, on the clock
 * of `times`), from the last results state of that hand among a page's
 * WebSocket messages `frames`, each received at `times[i]`: that time plus
 * the state's `startsIn`. `null` without such a state.
 */
function resultsDue(frames, times, n) {
  for (let i = frames.length - 1; i >= 0; i--) {
    const m = statesOf([frames[i]])[0];
    if (m && m.phase === "results" && m.result && m.result.n === n && typeof m.startsIn === "number") return times[i] + m.startsIn;
  }
  return null;
}

/**
 * When a page first heard of a hand after hand `after` (ms, on the clock of
 * `times`): the arrival of its first state whose `hand.n` or `result.n` is
 * above it. A hand won outright at the deal is never in play: its first
 * state is its results. `null` when there is none.
 */
function nextHandAt(frames, times, after) {
  const i = frames.findIndex((f) => statesOf([f]).some((m) => handOf(m) > after));
  return i < 0 ? null : times[i];
}

/**
 * The first hand after hand `after` that a page heard of, from its WebSocket
 * messages `frames`: its number, and the kind of outright win at the deal
 * when its results name one (`null` otherwise). A hand won outright never
 * shows as in play: its first state is its results. `null` when there is no
 * such hand yet.
 */
function handAfter(frames, after) {
  const all = statesOf(frames);
  const n = all.map(handOf).find((k) => k > after);
  if (!n) return null;
  const won = all.find((m) => m.result && m.result.n === n && m.result.instant);
  return { n, outright: won ? won.result.instant.kind : null };
}

const handOf = (m) => (m.hand && m.hand.n) || (m.result && m.result.n) || 0;

/** The last hand a page heard of, from its WebSocket messages `frames`: 0 when none. */
function lastHand(frames) {
  return Math.max(0, ...statesOf(frames).map(handOf));
}

/**
 * Whether START dealt a hand on both pages, from each page's probe `screen`
 * and WebSocket `frames`, `before` being the last hand the room had dealt:
 * `{ ok, n, outright }`. Both pages must have heard of the same hand after
 * `before`, and both show it in play, or both be at its results with each
 * page's results naming an outright win at the deal (`outright`: its kind).
 */
function startDealt(pages, before) {
  const heard = pages.map((p) => handAfter(p.frames, before));
  const same = heard.every((h) => h && h.n === heard[0].n);
  const outright = same && heard.every((h) => h.outright) ? heard[0].outright : null;
  const ok = same && pages.every((p) => p.screen === "playing" || (outright !== null && p.screen === "results"));
  return { ok, n: same ? heard[0].n : null, outright };
}

/**
 * What two PLAY AGAIN taps at a private room's results showed. `screens` is
 * what each page showed at its own tap, `tapLeft` the ms the results still
 * had to run at the last tap (by `resultsDue`), `dealLeft` the same when
 * both pages had heard of the next hand (by `nextHandAt`; `null`: never).
 *
 * "timer": a page no longer showed the results, or the room's own deal was
 * under 5 s away, too close to tell who dealt. The caller takes the next
 * hand's results. "dealt": the next hand came while the results had over a
 * second left to run, so the taps dealt it. "nothing": tapped in
 * time, and the next hand came only when the room's own deal was due, or
 * never.
 */
function playAgain(screens, tapLeft, dealLeft) {
  if (!screens.every((x) => x === "results") || tapLeft === null || tapLeft <= 5000) return "timer";
  return dealLeft !== null && dealLeft > 1000 ? "dealt" : "nothing";
}

module.exports = { probeOf, tableMove, nameFirst, ownCard, ownPlay, pointsTold, handsHeld, otherHand, retap, modal, sheetOverHand, resultsDue, nextHandAt, handAfter, lastHand, startDealt, playAgain };
