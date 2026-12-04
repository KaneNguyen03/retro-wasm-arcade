# Neon Arcade server

A Cloudflare Worker with a D1 database: guest accounts, optional Google
sign-in, server-recorded points and the weekly leaderboard. Everything about
it (API, data model, caps, provisioning, deploy, the card-game plan) is in
[`docs/backend.md`](../docs/backend.md).

```sh
npm ci
npx tsc --noEmit        # types
npx vitest run          # tests, inside workerd through Miniflare; no account, no network
TEST_CLOCK=+400d npx vitest run   # the same with the real clock 400 days on: no test may depend on the date
../scripts/wire-fixtures.sh       # record the wire goldens again (--check: compare and scan them)
npx wrangler d1 migrations apply DB --local && npx wrangler dev --local --var ALLOW_LOCALHOST:true
```

Do not deploy from here by hand without reading docs/backend.md first.
