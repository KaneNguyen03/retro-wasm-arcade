// Drives one page of the arcade through `window.arcade` (web/arcade_hooks.js).
// Everything is timed in frames of the game, never in wall-clock time: under
// software rendering a frame can take a second, on a GPU 16 ms.
"use strict";

// Wall-clock allowance per frame before the page is declared stuck.
const MS_PER_FRAME = 6000;
const MS_BASE = 30000;
const SOCIAL_GAP_FRAMES = 95;
// Frames a page draws before `open` returns; a page in lockstep is opened
// with ?hold=OPEN_FRAMES.
const OPEN_FRAMES = 3;
// How far a thumb slides from where it put the stick down: past its dead
// middle and its leash (src/hud.rs).
const STICK_SLIDE = 40;

class Driver {
  // `viewport` is an entry of VIEWPORTS in check.js.
  constructor(page, cdp, viewport) {
    this.page = page;
    this.cdp = cdp;
    this.viewport = viewport;
    this.touch = viewport.touch;
  }

  // A copy of window.arcade.
  state() {
    return this.page.evaluate(() => JSON.parse(JSON.stringify(window.arcade)));
  }

  // On a page opened with ?hold= (lockstep), lets it draw `n` more frames.
  // Returns the frames drawn so far.
  grant(n) {
    return this.page.evaluate((k) => {
      const a = window.arcade;
      if (typeof a.hold === "number") a.hold += k;
      return a.frame;
    }, n);
  }

  held() {
    return this.page.evaluate(() => typeof window.arcade.hold === "number");
  }

  async reach(frame, timeout) {
    await this.page.waitForFunction((target) => window.arcade.frame >= target, frame, { timeout });
  }

  // Waits until `n` more frames have been drawn.
  async frames(n) {
    await this.reach((await this.grant(n)) + n, MS_BASE + n * MS_PER_FRAME);
  }

  // Waits until `test(window.arcade)` holds, for at most `maxFrames` frames.
  // `test` runs in the page. Returns whether it came true. In lockstep the
  // test runs after every frame.
  async until(test, maxFrames) {
    if (await this.held()) {
      const by = Date.now() + MS_BASE + maxFrames * MS_PER_FRAME;
      const met = () => this.page.evaluate(`Boolean((${test.toString()})(window.arcade))`);
      for (let i = 0; i < maxFrames && !(await met()); i++) {
        await this.reach((await this.grant(1)) + 1, Math.max(1, by - Date.now()));
      }
      return met();
    }
    const start = await this.page.evaluate(() => window.arcade.frame);
    const source = `(${test.toString()})(window.arcade) || window.arcade.frame >= ${start + maxFrames}`;
    await this.page.waitForFunction(source, null, { timeout: MS_BASE + maxFrames * MS_PER_FRAME });
    return this.page.evaluate(`Boolean((${test.toString()})(window.arcade))`);
  }

  // Game updates per frame, 1 to 64: fast-forwards through a wait. Input held
  // meanwhile lasts that many updates per frame, so steer at speed 1 or 2.
  async speed(n) {
    await this.page.evaluate((value) => (window.arcade.speed = value), n);
  }

  // Frames the page draws while the browser draws `ticks` animation frames:
  // 0 in lockstep.
  idleFrames(ticks) {
    return this.page.evaluate(
      ([n, ms]) =>
        new Promise((resolve, reject) => {
          const from = window.arcade.frame;
          let left = n;
          const tick = () => (--left > 0 ? requestAnimationFrame(tick) : resolve(window.arcade.frame - from));
          requestAnimationFrame(tick);
          setTimeout(() => reject(new Error(`${n} browser frames took over ${ms} ms`)), ms);
        }),
      [ticks, MS_BASE + ticks * MS_PER_FRAME]
    );
  }

  // Mean wall-clock time per frame, in ms, over the next `n` frames.
  // Single frame gaps are bursty under software rendering, so this measures
  // the whole span. In lockstep the frames are granted together, so they
  // run back to back, and the page times them; null if it saw too few.
  async frameTime(n) {
    if (await this.held()) {
      return this.page.evaluate(
        ([k, ms]) =>
          new Promise((resolve, reject) => {
            const a = window.arcade;
            const end = a.frame + k + 1;
            let first = null;
            a.hold += k + 1;
            const tick = () => {
              if (first === null && a.frame > end - k - 1 && a.frame < end) first = [a.frame, a.at];
              if (a.frame < end) return requestAnimationFrame(tick);
              resolve(first && (a.at - first[1]) / (a.frame - first[0]));
            };
            requestAnimationFrame(tick);
            setTimeout(() => reject(new Error(`${k + 1} frames took over ${ms} ms`)), ms);
          }),
        [n, MS_BASE + (n + 1) * MS_PER_FRAME]
      );
    }
    const read = () => this.page.evaluate(() => [window.arcade.frame, window.arcade.at]);
    await this.frames(1);
    const [f0, t0] = await read();
    await this.frames(n);
    const [f1, t1] = await read();
    return (t1 - t0) / (f1 - f0);
  }

  // Loads the page and waits for the wasm to draw a few frames.
  // `query` is for example { game: "hook_miner", seed: 1, step: 33 }.
  async open(baseUrl, query, firstFramesMs = 60000) {
    const url = new URL(baseUrl);
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, String(value));
    }
    await this.page.goto(url.toString(), { waitUntil: "load" });
    await this.page.waitForFunction((n) => window.arcade && window.arcade.frame >= n, OPEN_FRAMES, { timeout: firstFramesMs });
  }

  async target(name) {
    const rect = (await this.state()).targets[name];
    if (!rect) {
      throw new Error(`no "${name}" target on screen`);
    }
    return rect;
  }

  // Presses the mouse button or a finger at a page position for `frames` frames.
  async pressAt(x, y, frames = 2) {
    if (this.touch) {
      await this.touches([{ x, y }], frames);
    } else {
      await this.page.mouse.move(x, y);
      await this.page.mouse.down();
      await this.frames(frames);
      await this.page.mouse.up();
    }
    await this.frames(1);
  }

  // Holds one or more fingers down for `frames` frames.
  async touches(points, frames = 2) {
    const touchPoints = points.map((p, id) => ({ x: Math.round(p.x), y: Math.round(p.y), id }));
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
    await this.frames(frames);
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  // Clicks or taps the middle of a named target.
  async press(name, frames = 2) {
    const r = await this.target(name);
    await this.pressAt(r.x + r.w / 2, r.y + r.h / 2, frames);
  }

  // Scrolls the lobby by about `dy` CSS pixels (positive: further down) with
  // the mouse wheel on the desktop or a finger drag on touch screens, then
  // lets any fling settle.
  async scrollBy(dy) {
    const x = this.viewport.width / 2;
    const mid = this.viewport.height / 2;
    if (!this.touch) {
      await this.page.mouse.move(x, mid);
      await this.page.mouse.wheel(0, dy);
      await this.frames(4);
      return;
    }
    // A long drag would start off the window (the browser then scrolls the
    // page) or above the sheet's scrolling rows (they only take presses that
    // start on them): do it in pieces of at most 40% of the window, which
    // start and end near the middle.
    const most = this.viewport.height * 0.4;
    if (Math.abs(dy) > most) {
      const piece = Math.sign(dy) * most;
      await this.scrollBy(piece);
      return this.scrollBy(dy - piece);
    }
    const from = mid + dy / 2;
    const steps = 6;
    const point = (y) => [{ x: Math.round(x), y: Math.round(y), id: 0 }];
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from) });
    await this.frames(1);
    for (let i = 1; i <= steps; i++) {
      await this.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(from - (dy * i) / steps) });
      await this.frames(1);
    }
    // Hold still a moment so the release carries no fling.
    await this.frames(2);
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await this.frames(12);
  }

  // Scrolls the lobby until the target `name` is wholly in view (the hub
  // only reports targets that can be pressed). Returns whether it appeared.
  async reveal(name, maxSteps = 10) {
    for (let i = 0; ; i++) {
      const st = await this.state();
      if (st.targets[name]) {
        return true;
      }
      if (i >= maxSteps) {
        return false;
      }
      // Down until the end, then back up from the top.
      const down = st.scroll < st.scrollMax - 1;
      await this.scrollBy(down ? this.viewport.height * 0.45 : -st.scrollMax - 200);
    }
  }

  // Clicks or taps the field at a fraction of its width and height.
  async point(fx, fy, frames = 2) {
    const r = await this.target("field");
    await this.pressAt(r.x + r.w * fx, r.y + r.h * fy, frames);
  }

  // Drags from field fraction (ax, ay) to (bx, by), holding for `frames`.
  async drag(ax, ay, bx, by, frames = 12) {
    const r = await this.target("field");
    const a = { x: r.x + r.w * ax, y: r.y + r.h * ay };
    const b = { x: r.x + r.w * bx, y: r.y + r.h * by };
    if (this.touch) {
      await this.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...a, id: 0 }] });
      await this.frames(Math.floor(frames / 2));
      await this.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...b, id: 0 }] });
      await this.frames(Math.ceil(frames / 2));
      await this.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await this.page.mouse.move(a.x, a.y);
      await this.page.mouse.down();
      await this.frames(Math.floor(frames / 2));
      await this.page.mouse.move(b.x, b.y, { steps: 3 });
      await this.frames(Math.ceil(frames / 2));
      await this.page.mouse.up();
    }
    await this.frames(1);
  }

  // Holds keyboard keys (Playwright names, e.g. "ArrowLeft", "Space") down
  // for `frames` frames. Desktop only.
  async keys(names, frames = 2) {
    for (const name of names) {
      await this.page.keyboard.down(name);
    }
    await this.frames(frames);
    for (const name of names) {
      await this.page.keyboard.up(name);
    }
    await this.frames(1);
  }

  // Puts a thumb down on the stick's ring at rest where it has one (a
  // phone on its side), else in the middle of its zone, then, a frame
  // later, slides it (dx, dy in -1..1); the `also` points (the action
  // button) go down with it and stay. Returns the release.
  async thumb(dx, dy, also = []) {
    const { stick, ring } = (await this.state()).targets;
    const at = (x, y, id) => ({ x: Math.round(x), y: Math.round(y), id });
    const [cx, cy] = ring ? [ring.x + ring.w / 2, ring.y + ring.h / 2] : [stick.x + stick.w / 2, stick.y + stick.h / 2];
    const rest = also.map((p, i) => at(p.x, p.y, i + 1));
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at(cx, cy, 0), ...rest] });
    await this.frames(1);
    await this.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [at(cx + dx * STICK_SLIDE, cy + dy * STICK_SLIDE, 0), ...rest] });
    return () => this.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  // Holds a direction (dx, dy in -1..1) and optionally the action button for
  // `frames` frames: arrow keys and Space on desktop, the on-screen stick and
  // button on touch screens.
  async pad(dx, dy, frames = 2, action = false) {
    if (!this.touch) {
      const names = [];
      if (dx) names.push(dx < 0 ? "ArrowLeft" : "ArrowRight");
      if (dy) names.push(dy < 0 ? "ArrowUp" : "ArrowDown");
      if (action) names.push("Space");
      if (names.length === 0) {
        return this.frames(frames);
      }
      return this.keys(names, frames);
    }
    const targets = (await this.state()).targets;
    const points = [];
    if (action) {
      const a = targets.action || targets.field;
      points.push({ x: a.x + a.w / 2, y: a.y + a.h / 2 });
    }
    if ((dx || dy) && targets.stick) {
      const release = await this.thumb(dx, dy, points);
      await this.frames(frames);
      await release();
    } else if (points.length === 0) {
      return this.frames(frames);
    } else {
      await this.touches(points, frames);
    }
    await this.frames(1);
  }

  // The game's main button: Space, the on-screen action button, or a tap on
  // the field for games without a pad.
  action(frames = 2) {
    return this.pad(0, 0, frames, true);
  }

  // On a touch screen the hub only shows the pad after the first touch.
  async wake() {
    if (this.touch) {
      const r = await this.target("field");
      await this.pressAt(r.x + r.w / 2, r.y + r.h / 2, 1);
    }
  }

  // Answers the page's sheet (web/arcade_sheet.js) once one whose text
  // matches `text` is up: types `answer` into its field when it is a string,
  // then presses OK, or Cancel when `answer` is false. Returns its text.
  async sheet(answer = true, text = /./) {
    const s = this.page.locator("#arcade-sheet").filter({ hasText: text });
    await s.waitFor({ timeout: MS_BASE * 2 });
    const said = await s.innerText();
    if (typeof answer === "string") await s.locator("input").fill(answer);
    await s.locator(answer === false ? "#arcade-sheet-cancel" : "#arcade-sheet-ok").click();
    return said;
  }
}

// Input for a game that has no play script: sweeps the field with clicks or
// taps and works the pad, one step per call.
async function mash(d, step) {
  const k = step % 8;
  const cell = Math.floor(step / 2);
  const fx = 0.1 + 0.8 * ((cell % 5) / 4);
  const fy = 0.15 + 0.7 * ((Math.floor(cell / 5) % 4) / 3);
  if (k % 2 === 0) {
    await d.point(fx, fy, 2);
  } else if (k === 1) {
    await d.pad(1, 0, 3, true);
  } else if (k === 3) {
    await d.pad(0, 1, 3, false);
  } else if (k === 5) {
    await d.pad(-1, 0, 3, true);
  } else {
    await d.pad(0, -1, 3, false);
  }
}

module.exports = { Driver, mash, OPEN_FRAMES, MS_BASE, MS_PER_FRAME, SOCIAL_GAP_FRAMES };
