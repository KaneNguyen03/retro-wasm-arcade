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
        await d.press(build && targets.q_build ? "q_build" : !build && targets.q_alt ? "q_alt" : "q_take", 1);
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
    } finally {
      await d.page.evaluate(([k, value]) => value === null ? localStorage.removeItem(k) : localStorage.setItem(k, value), [key, saved]);
    }
  },
};
