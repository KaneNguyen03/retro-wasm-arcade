"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: sleep } = require("node:timers/promises");

const PREFIX = "architecture-test-";
const HOUR_S = 3600;

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  test(`a run ended by ${signal} leaves no folder, and only old ones of its kind were cleared`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
    try {
      const aged = (name, hours) => {
        fs.mkdirSync(path.join(dir, name));
        fs.writeFileSync(path.join(dir, name, "file"), "x");
        const then = Date.now() / 1000 - hours * HOUR_S;
        fs.utimesSync(path.join(dir, name), then, then);
        return name;
      };
      const stale = aged(`${PREFIX}stale1`, 7);
      const kept = [aged(`${PREFIX}young1`, 5), aged(`${PREFIX}notes-of-mine`, 7), aged("other", 7), `${PREFIX}linked`];
      const then = Date.now() / 1000 - 7 * HOUR_S;
      fs.symlinkSync("other", path.join(dir, kept[3]));
      fs.lutimesSync(path.join(dir, kept[3]), then, then);

      const child = spawn(process.execPath, [path.join(__dirname, "test.js")], { env: { ...process.env, TMPDIR: dir }, stdio: ["ignore", "ignore", "inherit"] });
      const ended = once(child, "exit");
      const own = () => fs.readdirSync(dir).filter((name) => name !== stale && !kept.includes(name));
      while (!own().length && child.exitCode === null) await sleep(20);
      assert.strictEqual(own().length, 1);
      child.kill(signal);

      assert.deepStrictEqual(await ended, [null, signal]);
      assert.deepStrictEqual(fs.readdirSync(dir).sort(), [...kept].sort());
      assert.ok(fs.existsSync(path.join(dir, "other/file")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
