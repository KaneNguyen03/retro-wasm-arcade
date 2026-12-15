// Tests run inside workerd (the Workers runtime) through Miniflare, with a
// local D1 database per test file: no Cloudflare account, no network.
import path from "node:path";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { wireFixtures } from "./test/wire-fixtures.mjs";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        main: "./test/worker.ts",
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations, TEST_CLOCK: process.env.TEST_CLOCK ?? "", GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", ALLOW_LOCALHOST: "true", TABLE_STAKES: "on", TABLE_POINTS: "on", WIRE_ALL: process.env.WIRE === "all" ? "1" : "", FUZZ_SEED: process.env.FUZZ_SEED ?? "", FUZZ_TABLES: process.env.FUZZ_TABLES ?? "", FUZZ_TABLE_HANDS: process.env.FUZZ_TABLE_HANDS ?? "" },
          serviceBindings: { WIRE: wireFixtures },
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
