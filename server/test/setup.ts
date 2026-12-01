// Applies the schema to the test database before each test file, and moves
// the clock when TEST_CLOCK asks (docs/backend.md, "Local development and tests").
import { applyD1Migrations, env } from "cloudflare:test";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

const realNow: () => number = ((globalThis as any).__realDateNow ??= Date.now);
const shift = clockShift(env.TEST_CLOCK);
Date.now = shift === 0 ? realNow : () => realNow() + shift;

function clockShift(spec: string): number {
  if (!spec) return 0;
  const days = /^\+(\d+)d$/.exec(spec);
  if (days) return Number(days[1]) * 86_400_000;
  const at = Date.parse(spec);
  if (Number.isNaN(at)) throw new Error(`TEST_CLOCK: "${spec}" is neither +<n>d nor an instant`);
  if (at < realNow()) throw new Error(`TEST_CLOCK: ${spec} is in the past, where every alarm would be due at once`);
  return at - realNow();
}
