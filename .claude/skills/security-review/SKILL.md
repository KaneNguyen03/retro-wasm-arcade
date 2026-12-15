---
name: security-review
description: Independent security review of a Neon Arcade pull request. Required, in addition to the code review, for every PR touching server/, accounts, Google sign-in, points, the leaderboard, coins or wagers, web/arcade_net.js, src/online.rs, dependencies or CI secrets. Covers what to try in each area, what passing looks like, and the report format; critical and high findings block the merge.
---

# Security review

You are the second pair of eyes, not the author. Read the diff with
`gh pr diff <n>` and the files around it; do not take the PR description's
word for what the code does. `docs/backend.md` is the design (read "What is
and is not protected" and "Coins are not money" first); the code is
`server/src/**/*.ts`, `server/migrations/*.sql`, `web/arcade_net.js`,
`src/online.rs`. `docs/security.md` has the process.

## 1. Run the automated half

```sh
scripts/security.sh                 # RustSec, npm audit, lockfiles, origins, gitleaks
scripts/security.sh --history       # also every commit of HEAD, for a PR that touches secrets or CI
(cd server && npm ci && npx vitest run)
```

Any `x` line is a finding. `SKIPPED` means a tool is missing:
install it (`scripts/install-security-tools.sh`), do not review without it.
New entries in `deny.toml` `ignore`, `.gitleaks.toml` allow-lists or
`guardrails:allow` markers are findings unless the PR explains each one.

## 2. Check each area

For each item: try it (a vitest case in `server/test/` against `handle()`
with a local D1 is the cheapest attack harness; never a deployed server),
and pass it only when you saw the code or a test refuse it.

**Accounts and tokens**
- Device keys (`nak_…`) and recovery codes are stored only as SHA-256 hashes
  (`device_keys.hash`, `accounts.recovery_hash`); grep the diff for any
  INSERT/UPDATE that stores the raw value or returns it after creation.
- Key parsing is strict (`keyOf()`: one regex for the header and the
  body); a missing, malformed or revoked key is 401 on every authenticated
  route, including new ones.
  Keys never appear in URLs, logs, error messages or the wasm.
- Recovery: guesses rate-limited per address; a new code revokes the old;
  recovering does not reveal whether a code exists beyond the 404.
- Google ID token (`server/src/auth/google.ts`): try a token with the wrong
  `aud`, wrong `iss`, expired (`exp` beyond 60 s skew), future `nbf`/`iat`,
  `alg: none` or HS256, a bad signature, an unknown `kid`. All must fail.
  The rule for keys: they come only from `googleapis.com/oauth2/v3/certs`;
  a `kid` not in the cache triggers one fresh fetch (at most about once a
  minute, so forged `kid`s cannot hammer Google), and a `kid` still unknown
  after it is refused, never "skip the check". Check what the code does
  today against this rule: a cache that never refetches on an unknown `kid`
  breaks sign-in after Google rotates keys (low: availability, not access).
  Only `sub` is read and stored.
- Linking and switching: one Google subject per account (unique index); an
  account linked to Google A cannot be relinked to B; `switch` hands out a
  key only for the account that subject owns; the guest account is never
  merged, emptied or deleted; signing out a guest is refused.

**Coins and wagers** (`server/src/coins/`, `0002_coins.sql`)
- No minting: coins come only from runs (capped daily), the daily bonus
  and the top-up, each once per day (try two claims at once with
  `Promise.all`), and settlement. Grep for every `UPDATE accounts SET coins`.
- No double-spend or double-settle: `holdStakes`, `settleHand`, `refundHand`
  each at most once per hand ref (try twice, try concurrently, try settle
  after refund and refund after settle). Settlement is zero-sum over that
  hand's stakes and pays only seated players.
- Every balance change and its `coin_ledger` row are in one `db.batch()`;
  the CHECK constraints (coins >= 0, daily loss <= 2000, settles <= 1) are
  what make it all-or-nothing. A read-then-write in two statements is a
  race: a finding.
- The ledger stays append-only (UPDATE/DELETE triggers). Stale hands are
  refunded by the cron.
- No route moves coins between accounts, and none buys, sells, cashes out
  or redeems them; the escrow functions are not reachable over HTTP
  (the routes test in `coins.test.ts` must still cover any new route). Any
  payment code, price, or coin-for-money wording is critical.

**Points and scores**
- A run ticket is spent in one statement (`finished_at IS NULL`), belongs to
  the caller, expires in 2 h; replaying a finish is 409. Points are computed
  on the server (`proto::points_for` in its wasm, through `runs/games.ts`), never
  taken from the request.
- Per-game caps (`GAME_RULES` and `judge` in `crates/core`: max score, per
  second, burst, shortest win) and the 1,000 daily cap still apply on every
  path that adds points, including new games and card tables. A new game
  without limits must be refused.
- Browser-run scores stay forgeable within the caps: that is known and
  documented, and so are the play coins they earn (one per point, at most
  200 a day, by the owner's design). A PR that lets stakes or prizes depend
  on them, or pays coins from them past the daily play cap, is high.
- Many accounts: guests are free, so per-account caps multiply. Ask what
  one person with 20 accounts gains (coins pooled by losing on purpose at a
  shared table, a board padded with forged runs) and whether the PR makes it
  worse.

**Abuse**
- Rate limits: per account (tickets, nicknames) and per address
  (accounts, recovery, writes), keyed by the salted hash of
  `CF-Connecting-IP`; a new write route needs one.
- CORS: only the two production origins and loopback; another `Origin` is
  403; no `*`, no reflected origin, no credentials mode. The API sets and
  reads no cookie, and the Origin check runs before routing, the body and D1:
  a key in a simple request's body is safe only while both hold.
- Request size: bodies over `LIMITS.maxBody` are 413; prefer refusing on
  `Content-Length` before reading the body. Try a large body and deep JSON.
- Enumeration: ids are 128-bit random; no route lists accounts or reveals
  whether a key, code or Google subject exists beyond what the flow needs.

**Injection**
- SQL: every value goes in through `?` placeholders and `.bind(…)`.
  Allowed in the SQL text: constant fragments written in the code, such as
  a template literal or helper that inserts a fixed column name or a fixed
  subquery chosen from literals in the source (`index.ts` builds its daily
  cap subquery this way). Not allowed: anything from the request, the
  database, the environment or another function's result interpolated
  into the SQL text (`${nickname}`, `${req…}`, a column name taken from
  input, a number formatted into the string). That is critical, even when
  the value "looks safe" or was validated. When a fragment is
  interpolated, trace every caller to a literal.
- Nickname and any user text: cleaned by `auth/names.ts` on the server (NFC,
  allowed letters, 16 chars, filter) whatever the client sent; in
  `web/arcade_net.js` set with `textContent`, never `innerHTML`; passed to
  the wasm as data, never `eval`ed; not written to logs.
- Logs: `console.*` prints no key, code, token, address or request body.

**Secrets and config**
- Nothing secret in the repo: `wrangler.toml` `[vars]` hold only public
  values (allowed origins, Google client id). A real secret would be a
  Worker secret (`wrangler secret put`), never a var. No `.dev.vars`.
- Errors return a code and a short message; 500s never include stack
  traces, SQL or internal values.
- CI: Cloudflare credentials only through Jenkins `credentials()`, only in
  deploy stages, never echoed. The GitHub token (commit status) only inside
  `githubStatus` in the `Jenkinsfile`: on curl's stdin, never in a URL, an
  argument or the log.

**Supply chain**
- `Cargo.lock` and every `package-lock.json` committed; `npm ci`, not
  `npm install`, in scripts; versions pinned.
- Each new dependency is justified in the PR (what it does, why not a few
  lines of our own, maintainer, licence). Fewer is better in `server/`.
- The page loads scripts only from our origin, plus Google's sign-in script
  on demand; a wasm or JS plugin from anywhere else is high.

**Privacy**
- Stored: nickname, Google `sub`, salted address hashes for a day. No email,
  name, picture, raw address, device fingerprint or analytics. New columns
  holding personal data are high.

## 3. Report

Post it as a PR comment (`gh pr comment <n> --body-file …`), and write it
without secrets: describe a leaked value by file and line, never quote it.

```markdown
## Security review: PR #<n> (<head sha>)
Verdict: BLOCK (critical or high open) | PASS (medium and low may follow up)
Automated: scripts/security.sh <pass/fail, skipped tools>; server tests <pass/fail>

### Critical
- `server/src/coins/coins.ts:120`: <what is wrong>.
  Attack: <who does what, step by step, and what they gain>.
  Fix: <the change>.
### High
### Medium
### Low
### Checked and fine
<areas from section 2 you tried and saw refused, one line each>
### Not checked
<what you could not try, and why>
```

Severity: **critical**: minting or moving coins, taking over an account,
a leaked secret, SQL injection, money anywhere near coins. **High**:
bypassing a cap or rate limit at scale, forging Google sign-in, stored
XSS, personal data kept, a plugin from another origin. **Medium**: a
weakness that needs unusual conditions or only harms the attacker's own
account. **Low**: hardening and hygiene.
Critical and high block the merge until fixed and re-reviewed.
