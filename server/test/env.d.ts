// Types of the test bindings (`env` from cloudflare:test) and of the Worker's
// own exports (`exports` from cloudflare:workers).
import type { D1Migration } from "cloudflare:test";

declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options: { eager: true; import: "default" }): Record<string, T>;
  }
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      ALLOWED_ORIGINS?: string;
      GOOGLE_CLIENT_ID?: string;
      ALLOW_LOCALHOST?: string;
      SHARE_BASE?: string;
      TABLE_BOARD?: string;
      TABLE_DUEL?: string;
      TABLES: DurableObjectNamespace<import("../src/tables/table").CardTable>;
      LOBBY: DurableObjectNamespace<import("../src/tables/lobby").TableLobby>;
      TEST_MIGRATIONS: D1Migration[];
      TEST_CLOCK: string;
      WIRE: Fetcher;
      FAKE_PLATFORM: Fetcher;
      ARENA_ROOMS: DurableObjectNamespace;
      WIRE_ALL: string;
      FUZZ_SEED: string;
      FUZZ_TABLES: string;
      FUZZ_TABLE_HANDS: string;
    }
    interface GlobalProps {
      mainModule: typeof import("../src/index");
    }
  }
}
export {};
