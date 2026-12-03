/** Awaited I/O that gave no answer in time (see `within`). */
export class TimedOut extends Error {}

/** `work`'s outcome, or a `TimedOut` rejection after `ms` milliseconds, whichever comes first. */
export function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimedOut(`${what}: no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const unwrapped = new WeakMap<object, D1PreparedStatement>();
const QUERIES = new Set<string | symbol>(["first", "run", "all", "raw"]);

function timedStatement(statement: D1PreparedStatement, ms: number): D1PreparedStatement {
  const timed = new Proxy(statement, {
    get(target, prop) {
      if (prop === "bind") return (...values: unknown[]) => timedStatement(target.bind(...values), ms);
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (QUERIES.has(prop)) return (...args: unknown[]) => within(value.apply(target, args), ms, `D1 ${String(prop)}`);
      return value.bind(target);
    },
  });
  unwrapped.set(timed, statement);
  return timed;
}

/** The same D1 database, with every statement and batch run `within` `ms` milliseconds. */
export function timedDb(db: D1Database, ms: number): D1Database {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") return (query: string) => timedStatement(target.prepare(query), ms);
      if (prop === "batch") return (statements: D1PreparedStatement[]) => within(target.batch(statements.map((s) => unwrapped.get(s) ?? s)), ms, "D1 batch");
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
