// Tests run inside workerd (the Workers runtime) through Miniflare, with a
// local D1 database per test file: no Cloudflare account, no network.
import path from "node:path";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations, GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com" } },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
      // The per-address limit test sends over a thousand requests.
      testTimeout: 60_000,
    },
  };
});
