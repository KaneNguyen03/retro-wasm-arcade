// Applies the schema to the test database before each test file.
import { applyD1Migrations, env, runInDurableObject } from "cloudflare:test";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

const clock: { now: () => number; shift: number } = ((globalThis as any).__testClock ??= { now: Date.now, shift: 0 });
const shift = clockShift(env.TEST_CLOCK);
if (shift !== 0 || clock.shift !== 0) await shiftAlarms();
clock.shift = shift;
Date.now = shift === 0 ? clock.now : () => clock.now() + clock.shift;

function clockShift(spec: string): number {
  if (!spec) return 0;
  const days = /^\+(\d+)d$/.exec(spec);
  if (days) return Number(days[1]) * 86_400_000;
  const at = Date.parse(spec);
  if (Number.isNaN(at)) throw new Error(`TEST_CLOCK: "${spec}" is neither +<n>d nor an instant`);
  if (at < clock.now()) throw new Error(`TEST_CLOCK: ${spec} is in the past`);
  return at - clock.now();
}

async function shiftAlarms(): Promise<void> {
  const stub = env.LOBBY.get(env.LOBBY.idFromName("test-clock"));
  const proto = await runInDurableObject(stub, (_lobby, state) => Object.getPrototypeOf(state.storage));
  if (proto.__shifted) return;
  const { setAlarm, getAlarm } = proto;
  proto.setAlarm = function (at: number | Date, options?: unknown) {
    return setAlarm.call(this, Number(at) - clock.shift, options);
  };
  proto.getAlarm = async function (options?: unknown) {
    const at = await getAlarm.call(this, options);
    return at === null ? null : at + clock.shift;
  };
  proto.__shifted = true;
}
