"use strict";

const probe = (st) => JSON.parse(st.probe);

async function animate(d) {
  await d.speed(48);
  await d.frames(1);
  await d.speed(1);
}

function ending(expect) {
  return {
    expect,
    frames: 260,
    async step(d, _, st) {
      const v = probe(st);
      if (v.state === "setup") {
        await d.press("q_people2", 1);
        await d.press("q_start", 1);
      } else if (v.state === "results") {
        await d.press("q_finish", 1);
      } else if (v.state === "moving") {
        await animate(d);
      } else {
        await d.press("q_roll", 1);
        await animate(d);
        const { targets } = await d.state();
        const build = (v.turn === 0) === (expect === "won");
        const pass = targets.q_takeover ? "q_takeover" : targets.q_alt ? "q_alt" : "q_take";
        await d.press(build && targets.q_build ? "q_build" : build ? "q_take" : pass, 1);
        await animate(d);
      }
    },
  };
}

module.exports = {
  lockstep: true,
  score: {
    frames: 100,
    async step(d, _, st) {
      if (st.targets.q_start) {
        await d.press("q_start", 1);
        await d.frames(10);
      } else if (st.targets.q_roll) await d.press("q_roll", 1);
      else if (st.targets.q_take) await d.press("q_take", 1);
      else await animate(d);
    },
  },
  endings: [ending("won"), ending("lost")],
  async extra({ d, viewport, check, shot, open }) {
    const key = "retro-wasm-arcade:ui.lang";
    const saved = await d.page.evaluate((k) => localStorage.getItem(k), key);
    try {
      await d.page.evaluate((k) => localStorage.setItem(k, "2"), key);
      await open();
      const setup = (await d.state()).targets;
      check("offline room controls are inactive", !setup.q_create && !setup.q_join);
      await d.press("q_help", 1);
      await shot("guide", "How to play in Vietnamese");
      await d.press("q_back", 1);
      await d.press("q_people4", 1);
      await d.press("q_start", 1);
      const start = probe(await d.state());
      check("four people and no bots start together", start.people === 4 && start.bots === 0 && start.place === 0 && start.worth.every((x) => x === 2_000_000));
      await shot("start", "four players on Start");
      const turns = [];
      for (let i = 0; i < 4; ++i) {
        const st = await d.state();
        turns.push(probe(st).turn);
        if (!viewport.touch && !i) await d.keys(["Space"], 1);
        else await d.press("q_roll", 1);
        if (!i) {
          await d.frames(7);
          await shot("dice", "two dice in flight");
        }
        await animate(d);
        const offer = await d.state();
        const v = probe(offer);
        check("seat " + (i + 1) + " moves by the sum of two dice", v.turn === i && v.place === v.dice[0] + v.dice[1] && v.dice.every((n) => n >= 1 && n <= 6) && !offer.targets.q_roll);
        if (!i) await shot("offer", "land and choose a transaction");
        if (!viewport.touch && !i) {
          if (offer.targets.q_build) await d.keys(["ArrowRight"], 1);
          await d.keys(["Space"], 1);
        } else await d.press(offer.targets.q_build ? "q_build" : "q_take", 1);
        await animate(d);
      }
      const next = probe(await d.state());
      check("one turn each, then the second player opens round two", turns.join() === "0,1,2,3" && next.turn === 1 && next.ply === 8);
      await shot("four", "pass the device between four players");
      await d.press("q_assets", 1);
      await shot("ledger", "cash and property values");
      await d.press("q_back", 1);
      check("inspecting assets preserves the turn", probe(await d.state()).ply === 8);
      const seen = { pick: false, takeover: false };
      for (let i = 0; i < 160 && !(seen.pick && seen.takeover); ++i) {
        const st = await d.state();
        const v = probe(st);
        if (v.state === "results") break;
        if (st.targets.q_roll) {
          await d.press("q_roll", 1);
        } else if (st.targets.q_pick && !seen.pick) {
          seen.pick = true;
          check("a festival or flight offers arrows and a choice", !!(st.targets.q_prev && st.targets.q_next && st.targets.q_take));
          await shot("pick", "choose a lot for the festival or a flight");
          await d.press("q_next", 1);
          await shot("pick-next", "the arrow moves the choice to another lot");
          await d.press("q_pick", 1);
          await animate(d);
          await shot("picked", "the festival or flight is placed");
        } else if (st.targets.q_takeover && !seen.takeover) {
          seen.takeover = true;
          await shot("takeover", "pay rent or take the lot over");
          await d.press("q_takeover", 1);
        } else if (st.targets.q_take) {
          await d.press(st.targets.q_build ? "q_build" : "q_take", 1);
        }
        await animate(d);
      }
      check("a festival or flight choice came up in play", seen.pick);
    } finally {
      await d.page.evaluate(([k, value]) => value === null ? localStorage.removeItem(k) : localStorage.setItem(k, value), [key, saved]);
    }
  },
};
