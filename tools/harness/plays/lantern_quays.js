"use strict";

const { BEACHES, invest } = require("../lib/quays");
const STEP = 0.033;
const DEALS = ["q_take", "q_build", "q_house2", "q_house3", "q_takeover", "q_keep", "q_alt"];
const HOUSES = [
  ["q_house3", "house3", 3],
  ["q_house2", "house2", 2],
  ["q_build", "house1", 1],
];

const probe = (st) => JSON.parse(st.probe);
const read = async (d) => probe(await d.state());

async function animate(d, left = 0) {
  for (let i = 0; i < 80; ++i) {
    const v = await read(d);
    const due = Math.ceil((v.moving - left) / STEP);
    if (v.state !== "moving" || due <= 0) return v;
    await d.speed(Math.min(64, due));
    await d.frames(1);
    await d.speed(1);
  }
  throw new Error("the animation never ended");
}

function ending(expect) {
  const investor = expect === "won" ? 0 : 1;
  return {
    expect,
    frames: 2400,
    async step(d, _, st, shot) {
      const v = probe(st);
      if (v.state === "setup") {
        await d.press("q_people2", 1);
        await d.press("q_start", 1);
      } else if (v.state === "results") {
        if (!["beaches", "line"].includes(v.win) || v.winners !== 1 << investor) {
          throw new Error(`seat ${investor + 1} should win by its lots: ${st.probe}`);
        }
        await d.frames(10);
        await shot(`board-${expect}`, `player ${investor + 1} wins by ${v.win}`);
        await d.press("q_finish", 1);
      } else if (v.state === "roll") {
        await d.press("q_roll", 1);
      } else if (v.state === "offer") {
        const pass = st.targets.q_alt ? "q_alt" : "q_take";
        await d.press(v.turn === investor ? invest(v) : pass, 1);
      }
      await animate(d);
    },
  };
}

module.exports = {
  lockstep: true,
  score: {
    frames: 200,
    async step(d, _, st) {
      const { state } = probe(st);
      if (state === "setup") await d.press("q_start", 1);
      else if (state === "roll" && st.targets.q_roll) await d.press("q_roll", 1);
      else if (state === "offer" && st.targets.q_take) await d.press("q_take", 1);
      else {
        await d.speed(48);
        await d.frames(1);
        await d.speed(1);
      }
    },
  },
  endings: [ending("won"), ending("lost")],
  async extra({ d, viewport, check, shot, open }) {
    const key = "retro-wasm-arcade:ui.lang";
    const motion = "retro-wasm-arcade:ui.motion";
    const saved = await d.page.evaluate((keys) => keys.map((k) => [k, localStorage.getItem(k)]), [key, motion]);
    const roll = (keyboard) => (keyboard ? d.keys(["Space"], 1) : d.press("q_roll", 1));
    const choose = async (keyboard, name) => {
      if (!keyboard) return d.press(name, 1);
      const { targets } = await d.state();
      for (let i = DEALS.filter((k) => targets[k]).indexOf(name); i > 0; --i) await d.keys(["ArrowRight"], 1);
      return d.keys(["Space"], 1);
    };
    try {
      await d.page.evaluate((k) => localStorage.setItem(k, "2"), key);
      await open();
      const setup = (await d.state()).targets;
      check("offline room controls are inactive", !setup.q_create && !setup.q_join);
      await d.press("q_people1", 1);
      check("selecting one person again keeps all three bots", (await read(d)).bots === 3);
      await d.press("q_help", 1);
      await shot("guide", "How to play in Vietnamese");
      await d.press("q_page", 1);
      check("the rules have a second page", (await read(d)).state === "guide" && !!(await d.state()).targets.q_page);
      await shot("special", "rent, the festival and flights");
      await d.press("q_back", 1);
      await d.press("q_people4", 1);
      await d.press("q_start", 1);
      const start = await read(d);
      check("four people and no bots start together", start.people === 4 && start.bots === 0 && start.place === 0 && start.worth.every((x) => x === 2_000_000));
      await d.frames(45);
      await shot("start", "four players on Start");
      if (viewport.name === "phone-portrait") {
        await d.point(0.136, 0.382, 1);
        const preview = await read(d);
        check("tapping Bali previews the plot and leaves the turn unchanged", preview.inspect === 9 && preview.ply === start.ply && preview.worth.join() === start.worth.join());
        await shot("inspect", "Bali price and prospective rent");
        await d.point(0.136, 0.382, 1);
        check("tapping the plot again restores the goals", (await read(d)).inspect === -1);
      }
      const turns = [];
      const opening = [];
      const seen = new Set();
      const wanted = ["beach", "takeover", "house1", "house2", "house3", "pick", "arrows"];
      for (let i = 0; i < 40 && !wanted.every((k) => seen.has(k)); ++i) {
        const keyboard = !viewport.touch && i < 4;
        const before = await read(d);
        if (before.state !== "roll") break;
        await roll(keyboard);
        if (!i) {
          const flying = await animate(d, 2.0);
          const { targets } = await d.state();
          check("no choice is offered while the dice fly", flying.state === "moving" && !Object.keys(targets).some((k) => DEALS.includes(k) || k === "q_roll"), Object.keys(targets).join(", "));
          await shot("dice", "two dice in flight");
          const walking = await animate(d, 1.3);
          await shot("walk", "the piece hops from square to square");
          const further = await animate(d, 0.7);
          check("the piece is still walking between the two pictures", walking.state === "moving" && further.state === "moving" && further.moving < walking.moving, `${walking.moving} then ${further.moving}`);
          await shot("walk-on", "the same walk, a few squares on");
        }
        await animate(d);
        const { targets, probe: text } = await d.state();
        const v = JSON.parse(text);
        if (i < 4) {
          turns.push(before.turn);
          opening.push(v.dice);
          check("seat " + (i + 1) + " moves by the sum of two dice", v.turn === i && v.place === v.dice[0] + v.dice[1] && v.dice.every((n) => n >= 1 && n <= 6) && !targets.q_roll, text);
        }
        if (!i) {
          await shot("offer", "land and choose a transaction");
          check("a landing is seen close up, with a button for the whole board", v.view === "close" && !!targets.q_map, text);
          await d.press("q_map", 1);
          const whole = await read(d);
          check("the map button shows the whole board and leaves the turn unchanged", whole.view === "map" && whole.ply === v.ply && whole.state === "offer", JSON.stringify(whole));
          await d.frames(45);
          await shot("map", "the whole board while choosing");
          await d.press("q_map", 1);
          check("the map button returns to the close-up", (await read(d)).view === "close");
        }
        const at = v.place;
        const house = HOUSES.find(([k, name]) => targets[k] && !seen.has(name));
        if (targets.q_pick && !seen.has("pick")) {
          seen.add("pick");
          check("a festival or flight offers arrows and a choice", Boolean(targets.q_prev && targets.q_next && targets.q_take), Object.keys(targets).join(", "));
          check("a lot is picked on the whole board", v.view === "map", text);
          await d.frames(45);
          await shot("pick", "choose a lot for the festival, the crew or a flight");
          await d.press("q_pick", 1);
          await animate(d, 0.55);
          await shot("picked", "the festival, crew or flight is placed");
          const after = await animate(d);
          check("the choice is taken and the turn passes", after.ply === v.ply + 1 && after.state === "roll", JSON.stringify(after));
        } else if (targets.q_pick && !seen.has("arrows")) {
          await d.press("q_next", 1);
          const next = await read(d);
          if (next.picked && next.picked !== v.picked) {
            seen.add("arrows");
            await shot("pick-next", "another destination after the next arrow");
          }
          await d.press("q_prev", 1);
          const previous = await read(d);
          check("the arrows return to the first destination without using a turn", previous.picked === v.picked && previous.ply === v.ply);
          await shot("pick-prev", "the original destination restored");
          await d.press("q_take", 1);
          await animate(d);
        } else if (targets.q_takeover && !seen.has("takeover")) {
          seen.add("takeover");
          await shot("takeover", "pay rent or take the lot over");
          await choose(keyboard, "q_takeover");
          await animate(d, 0.55);
          await shot("takeover-done", "the lot changes hands");
          const after = await animate(d);
          check("a takeover moves the lot to the payer as it stands", v.owners[at] >= 0 && v.owners[at] !== v.turn && after.owners[at] === v.turn && after.levels[at] === v.levels[at], `lot ${at}: seat ${v.owners[at]} to ${after.owners[at]}, level ${v.levels[at]} to ${after.levels[at]}`);
        } else if (house) {
          const [button, name, houses] = house;
          seen.add(name);
          await choose(keyboard, button);
          await animate(d, 0.55);
          await shot(name, `building up to house ${houses}`);
          const after = await animate(d);
          check(`${button} builds house ${houses}`, after.owners[at] === v.turn && v.levels[at] <= houses && after.levels[at] === houses + 1, `lot ${at}: level ${v.levels[at]} to ${after.levels[at]}, owner ${after.owners[at]}`);
        } else if (BEACHES.includes(at) && v.owners[at] < 0 && !seen.has("beach")) {
          seen.add("beach");
          await choose(keyboard, "q_take");
          await animate(d, 0.55);
          await shot("beach", "buying a beach");
          const after = await animate(d);
          check("a beach is bought", after.owners[at] === v.turn && after.levels[at] === 1, `lot ${at}: level ${after.levels[at]}, owner ${after.owners[at]}`);
        } else {
          await choose(keyboard, "q_take");
          await animate(d);
        }
        if (i === 3) {
          const next = await read(d);
          check("one turn each, then the second player opens round two", turns.join() === "0,1,2,3" && next.turn === 1 && next.ply === 8 && next.round === 2, JSON.stringify(next));
          await d.frames(45);
          await shot("four", "pass the device between four players");
          await d.press("q_assets", 1);
          check("the property ledger opens", (await read(d)).state === "assets");
          await shot("ledger", "cash and property values");
          await d.press("q_back", 1);
          const back = await read(d);
          check("inspecting assets preserves the turn", back.state === "roll" && back.ply === 8 && back.turn === next.turn && back.worth.join() === next.worth.join());
        }
      }
      check("buy a beach, take it over, build houses 1 to 3, choose a lot and switch destinations", wanted.every((k) => seen.has(k)), `only ${[...seen].join(", ")}`);
      await d.frames(45);
      await shot("built", "the board with its houses");
      if (!viewport.touch) {
        const before = await read(d);
        await d.speed(64);
        await d.frames(Math.ceil(1200 / (64 * STEP)));
        await d.speed(1);
        check("a local timeout asks before settling", (await read(d)).state === "settle" && !!(await d.state()).targets.q_confirm);
        await shot("settle", "continue or settle by wealth");
        await d.press("q_back", 1);
        const playing = await read(d);
        check("continuing keeps the same turn", playing.state === "roll" && playing.ply === before.ply);
        await d.press("q_assets", 1);
        await d.press("q_settle", 1);
        await d.press("q_confirm", 1);
        const done = await read(d);
        check("a confirmed settlement ranks by wealth", done.state === "results" && done.win === "wealth");
        await d.page.evaluate((k) => localStorage.setItem(k, "2"), motion);
        await open();
        await d.press("q_people4", 1);
        await d.press("q_start", 1);
        const replay = [];
        for (let i = 0; i < opening.length; ++i) {
          await roll(false);
          replay.push((await animate(d)).dice);
          await d.press("q_take", 1);
          await animate(d);
        }
        check("reduced motion and different purchases leave the same dice for all four players", opening.length === 4 && replay.join() === opening.join(), JSON.stringify({ opening, replay }));
      }
    } finally {
      await d.page.evaluate((items) => {
        for (const [k, value] of items) {
          if (value === null) localStorage.removeItem(k);
          else localStorage.setItem(k, value);
        }
      }, saved);
    }
  },
};
