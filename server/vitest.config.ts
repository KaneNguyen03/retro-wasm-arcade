// Tests run inside workerd (the Workers runtime) through Miniflare, with a
// local D1 database per test file: no Cloudflare account, no network.
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fakeControl, fakePlatform } from "./test/fake-platform.mjs";
import { wireFixtures } from "./test/wire-fixtures.mjs";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, "migrations"));
  const arena = await build({ entryPoints: [path.join(__dirname, "../services/arena/src/index.ts")], bundle: true, format: "esm", platform: "neutral", target: "es2022", write: false, external: ["cloudflare:workers", "*.wasm"] });
  return {
    plugins: [
      cloudflareTest({
        main: "./test/worker.ts",
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations, TEST_CLOCK: process.env.TEST_CLOCK ?? "", GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", ALLOW_LOCALHOST: "true", TABLE_STAKES: "on", TABLE_POINTS: "on", WIRE_ALL: process.env.WIRE === "all" ? "1" : "", FUZZ_SEED: process.env.FUZZ_SEED ?? "", FUZZ_TABLES: process.env.FUZZ_TABLES ?? "", FUZZ_TABLE_HANDS: process.env.FUZZ_TABLE_HANDS ?? "" },
          serviceBindings: { WIRE: wireFixtures, FAKE_PLATFORM: fakeControl },
          durableObjects: { ARENA_ROOMS: { className: "ArenaRoom", scriptName: "arena" } },
          workers: [
            {
              name: "arena",
              modules: [
                { type: "ESModule", path: "index.js", contents: arena.outputFiles[0].text },
                { type: "CompiledWasm", path: "core.wasm", contents: fs.readFileSync(path.join(__dirname, "src/core.wasm")) },
              ],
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
