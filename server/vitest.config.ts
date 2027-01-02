// Tests run inside workerd (the Workers runtime) through Miniflare, with a
// local D1 database per test file: no Cloudflare account, no network.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fakeControl, fakePlatform } from "./test/fake-platform.mjs";
import { wireFixtures } from "./test/wire-fixtures.mjs";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, "migrations"));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "arena-room-"));
  execFileSync(path.join(__dirname, "node_modules/.bin/wrangler"), ["deploy", "--config", "wrangler.toml", "--dry-run", "--outdir", out], { cwd: path.join(__dirname, "../services/arena"), env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "ignore", "inherit"] });
  const built = fs.readdirSync(out).filter((f) => /\.(js|wasm)$/.test(f)).sort((a, b) => Number(b.endsWith(".js")) - Number(a.endsWith(".js")));
  const arena = built.map((f) => ({ type: f.endsWith(".js") ? ("ESModule" as const) : ("CompiledWasm" as const), path: f, contents: fs.readFileSync(path.join(out, f)) }));
  fs.rmSync(out, { recursive: true });
  return {
    plugins: [
      cloudflareTest({
        main: "./test/worker.ts",
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations, TEST_CLOCK: process.env.TEST_CLOCK ?? "", GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", ALLOW_LOCALHOST: "true", TABLE_STAKES: "on", TABLE_POINTS: "on", TABLE_BOARD: "on", TABLE_DUEL: "on", WIRE_ALL: process.env.WIRE === "all" ? "1" : "", FUZZ_SEED: process.env.FUZZ_SEED ?? "", FUZZ_TABLES: process.env.FUZZ_TABLES ?? "", FUZZ_TABLE_HANDS: process.env.FUZZ_TABLE_HANDS ?? "" },
          serviceBindings: { WIRE: wireFixtures, FAKE_PLATFORM: fakeControl },
          durableObjects: { ARENA_ROOMS: { className: "ArenaRoom", scriptName: "arena" } },
          workers: [
            {
              name: "arena",
              modules: arena,
              compatibilityDate: "2026-11-01",
              durableObjects: { ROOMS: { className: "ArenaRoom", useSQLite: true } },
              serviceBindings: { PLATFORM: fakePlatform },
              bindings: { TICK_MS: "1", TEST_HOOKS: "1" },
            },
          ],
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
      // Generous for a busy 2-core build server.
      testTimeout: 60_000,
    },
  };
});
