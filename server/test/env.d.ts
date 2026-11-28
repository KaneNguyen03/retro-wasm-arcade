// Types of the test bindings (`env` from cloudflare:test) and of the Worker's
// own exports (`exports` from cloudflare:workers).
import type { D1Migration } from "cloudflare:test";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      ALLOWED_ORIGINS?: string;
      GOOGLE_CLIENT_ID?: string;
      ALLOW_LOCALHOST?: string;
      TEST_MIGRATIONS: D1Migration[];
    }
    interface GlobalProps {
      mainModule: typeof import("../src/index");
    }
  }
}
export {};
