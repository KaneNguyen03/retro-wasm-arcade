# The arcade server

Player accounts, points recorded by a server, a weekly leaderboard, and
free coins for the future card tables, on Cloudflare's free plan. Code in `server/` (TypeScript, a Cloudflare Worker
with a D1 database); the game's side is `src/online.rs` and
`web/arcade_net.js`. This page has the API, the data model, the limits and
why, the client, local development, provisioning and deploy, the free-plan
budget, and how the online card games build on it.

**Status:** deployed by the owner; the client's `API_BASE` in
`web/arcade_net.js` points at the production Worker. With `API_BASE` empty
the arcade keeps points on the device (see
[Provisioning and deploy](#provisioning-and-deploy)).

## What is and is not protected

Read this first.

- **Single-player games run in the browser.** The server never sees a run,
  only the score the page reports at the end. It refuses results no real run
  could produce (per-game caps on the score and on score per second, a
  minimum length, one result per run ticket, tickets that expire), and it
  computes the points itself. But anyone who reads the code can send a
  forged score **within those caps**, for example a good-but-plausible score
  every few minutes, up to the daily cap. The caps bound the damage (at
  most 1,000 points a day per account, at most 70 a run); they do not make
  the board fair. The weekly board for single-player games is a friendly
  board, not a competition with stakes.
- **Only games the server runs are fully fair.** The card game (Tiến lên)
  will run its rules on the server (in a Durable Object, below): the browser
  only sends moves, so its results cannot be forged.
- **Accounts are as safe as the device key in localStorage.** Anything that
  can read the arcade's localStorage (a browser extension, someone with the
  unlocked device) can take the key or the recovery code. A new recovery code
  (`POST /v1/me/recovery`) revokes every other device's key; device keys do
  not expire otherwise. Recovery codes are
  100 random bits and guesses are limited to 10 per address per hour.
- **Many accounts.** A guest account costs nothing, so one person can make
  several (limited to 20 per address per hour). Per-account caps do not stop
  a determined person with many accounts and addresses.
- **Rate limits by address** use the address Cloudflare reports
  (`CF-Connecting-IP`; `X-Forwarded-For` is ignored), and for IPv6 its /64,
  since one connection usually holds a whole /64. Someone with many IPv4
  addresses or many /64s still gets that many times the limits. Shared addresses (a school, a mobile carrier) share
  the limits; the per-address limits are set high for that reason.
- **Reads** (`/v1/me`, `/v1/leaderboard`) are limited per address in the
  memory of each Worker instance only: best effort, no database writes.

## Platform and the free plan

What Cloudflare's documentation said on 2026-11-28:

- **Workers Free:** 100,000 requests a day (reset 00:00 UTC; error 1027
  beyond), 10 ms CPU per request, 50 subrequests per request, 64 MiB
  uncompressed script (no compressed limit), 128 MB memory per isolate,
  5 cron triggers per account.
- **D1 Free:** 10 databases, 500 MB each, 5 GB per account, 5 million rows
  read and 100,000 rows written a day (reset 00:00 UTC; queries fail beyond),
  50 queries per Worker invocation (a `batch()` counts as one). Index
  updates count as extra rows written.
- **Durable Objects on Workers Free: yes, SQLite-backed only.** "Durable
  Objects are available both on Workers Free and Workers Paid plans", and on
  Free "Only Durable Objects with SQLite storage backend are available" (the
  key-value backend is Paid only). Free limits: 100,000 requests a day,
  13,000 GB-s of duration a day, 5 million rows read and 100,000 rows
  written a day, 5 GB stored in all, 100 classes. Billing counts incoming
  WebSocket messages at 20:1, and the tables count each one (no page says
  the daily limit takes 20 as one); outgoing messages and protocol pings
  are free; objects idle under the WebSocket Hibernation API are not billed
  for duration. The limits page is inconsistent about storage per object on
  Free (10 GB in its table, 1 GB in its FAQ); a card table needs kilobytes.
  These limits are the Cloudflare account's: production and the PoC share
  them. The tables count the Durable Object requests they cause and seat
  nobody new past 65,000 a day in the PoC's trial week (80,000 before it),
  30,000 once the bomb arena is switched on
  (`docs/online-tables.md`, "Durable Object requests").
- **This server uses no Durable Object yet.** Accounts, points and the board
  need no coordination beyond what D1 statements give, so they are plain
  Worker requests. Durable Objects come with the card tables.

### The daily limit

When one of the free plan's daily quotas is spent anyway (an estimate
missed, the PoC on the same account, an abuse the caps did not see),
Cloudflare fails every call of that kind until 00:00 UTC (07:00 in
Vietnam; public reports say the block can last minutes to hours past it).
`dailyLimitOf` (`server/src/limits/quota.ts`) tells such an error by Cloudflare's
own words:

The platform also answers 503 `daily_limit` when one of its own daily
lines is spent, not Cloudflare's: the bomb arena's admit, past its count
outside a round (`docs/game-services.md`, "The day's count outside a
round").

- **D1**, documented
  (<https://developers.cloudflare.com/d1/observability/debug-d1/>): "Your
  account has exceeded D1's free tier daily row read limit." and the same
  for the row write limit.
- **Durable Objects**, not documented (the pricing page says only that
  "further operations of that type will fail with an error"): the texts
  reported in public, "Exceeded allowed rows read", "rows written", "volume
  of requests" or "duration in Durable Objects free tier." (for example
  OpenAIMP/cfagent#2280, superdupersimple/simple#21). They come from a
  table's storage, from its constructor's read, or from the Worker's call
  to a table or the lobby when no Durable Object code can run.

Every other error stays `500 internal`, the storage-size ones included
("Exceeded maximum DB size."): they do not reset at 00:00 UTC.

- **The Worker** answers any route that meets one with `503
  {"error": "daily_limit", "message", "resetsAt"}` (the next 00:00 UTC),
  a `Retry-After` header and CORS: D1 in every route, and a table or the
  lobby that cannot run. It answers a table's socket itself: it accepts the
  upgrade and closes it with 4006, as for full tables. A run's finish tells
  a spent quota before a replay (`CHECK constraint failed`, 409), so the
  run is banked on the device rather than dropped.
- **A table** that meets one, in any event or when it reads its state,
  stops: it writes nothing more and answers from memory for 10 minutes
  (never past 00:00 UTC), then reads its state again; a bill's spent quota
  lets its event finish and save first. A hand still in play when it
  stopped is voided at that read, or, after an eviction forgot the stop,
  at a new instance's first call (or the first after a timed-out event), if that call finds its turn begun more than a full turn plus 2 minutes before. Quick join asks the lobby for another
  table when one answers `daily_limit` (`docs/online-tables.md`, "When a
  daily quota is spent").
- **The client:** a run that gets a 5xx is banked on the device, as
  without a server (`src/online.rs`), and the profile says "on this
  device". A table's `daily_limit` refusal, or the close 4006, shows "The
  tables are full until 7:00 Vietnam time"; the page does not retry a
  resume that answers `daily_limit`. The owner's own words for these come
  with the limit screens (plan step 0.4).
- **Not verified, and not testable without a real quota:** that a Durable
  Object's text reaches the Worker whole; what Cloudflare does to a
  hibernated socket whose table cannot run; how long a block outlasts
  00:00 UTC. The tests give the documented and reported texts through the
  same seams the code uses (`server/test/quota.test.ts`,
  `daily-limit.test.ts`, `table-daily-limit.test.ts`).
- **Tested only in part:** the constructor's read is tested by calling
  `load()` on a live table (`reload` in `seams.ts`), not by building a
  new object whose first read fails (Miniflare drops a patched storage
  with the object), so a constructor that stopped calling `load()` would
  pass the tests; and the page's branch that stops at a `daily_limit`
  resume (`web/arcade_tables.js`) is checked only by reading it.

### Budget

Rows written are the scarcest resource (100,000 a day). Measured from the
statements in `server/src` (the router and its domain folders), including index rows:

| Action | Rows written, about |
| --- | --- |
| New guest account | 5 (account, device key and its index, rate counter). Made on the first visit, as the owner asked, so every visitor (bots included) costs these rows; making it at the first run instead would save them |
| A run: ticket | 3 (ticket and its index, rate counter) |
| A run: result | 8 to 10 (ticket, account, weekly row and its index, best score when beaten, the coin ledger row and its index, rate counter) |
| Nickname change | 2 |
| A bomb arena round (not switched on) | 11 to 38: `open` 4, each person and each address key with a guest; `result` the same and 1; and for each person who earned 4, with 1. A lone linked account that earns nothing writes 5 and 6 (`docs/game-services.md`, "The numbers at switch-on") |
| A bomb arena admit (not switched on) | 4 for a join (the hourly count, the day's count outside a round and its address's part, a guest's address record once the room took it), 5 for a new room (a second hourly count); 1 more for a wrong code, and the day's salt once a UTC day. A socket: 3 (the hourly count, the day's count and its address's part). None is on the tables' 25,000 tally |
| A hand at an online table | about 7 for one player, more with more people (the players' and addresses' daily counters, the hand count at all tables, the hand's hold and its release, the table's bills of its storage writes); a Tiến lên hand's weekly points (`TABLE_POINTS` on) 4 more for each person who earned (the `hand_points` row, the account, the week's row and its index) and 1 for the tally, and 1 more each when the clean-up deletes its row; every table counts the D1 rows of its deals, bills and banks of points, and deals at all tables stop at 25,000 a UTC day (`d1RowsAllTablesDay`), about 3,600 hands of one player, about 2,000 when they earn weekly points (about 12 rows a hand), or 1,500 of six people at six addresses (Poker, which earns none); the hands still in play, their weekly points and the bills still come, so at worst about 40,000 and those points, and the PoC's tables write about 2,500 at worst (deals stop at 1,500) (`docs/online-tables.md`) |

So about **12 rows per run**. With the tables (and the PoC's) at their worst, the other
57,000 hold about 4,000 runs and 1,700 new accounts a day. Requests: the
page sends simple requests, so each call is one Worker request: a run is 2
and each lobby visit 1 (2 for a new player). With the header form a
preflight doubled each keyed call, because Chromium does not cache the
preflight of a `cache: "no-store"` fetch (measured for plan 0.9a). So the
100,000 requests a day are not the first limit. The site's own files cost no
Worker request on `pages.dev`. On the custom domain that holds only while no
zone Worker route matches it, which is not verified. Reads: the board's top 50 are kept for 60 s in each
Worker isolate, and the player's own rank counts at most
`proto::BOARD_RANK_CAP` (1,000) rows ahead on the `weekly_board` index (the
higher scores first, then the equal scores reached earlier, up to what is
left of the cap, so players tied behind are never read). Each isolate also
keeps the week's 1,000th row, so a player behind it is told "1,000+" without
the count, and keeps each position's count for up to 5 minutes (see "Weekly
leaderboard"). Rows read per board view, measured in Miniflare: the key's
lookup 2, the player's own row 1, the count, and the top-50 fill (100: 50
index rows and 50 accounts) when the 60 s entry has expired:

| Board view | Rows read |
| --- | --- |
| Anonymous | 0; 100 when the entry has expired |
| Ranked up to 1,000 | about as many as the rank, up to about 1,005 near rank 1,000, the first time a position is counted; 3 for the same position again while its count is kept (up to 5 minutes); 100 more when the top 50's 60 s entry has expired |
| Ranked past 1,000 | 3; 103 when the entry has expired; about 2,105 for the first such view in an isolate in a week, and again when the week's 1,000th row has moved past the one kept. Before the 1,000th row was kept: about 1,005, and 1,105 when the entry had expired |

The worst cases against 5 million a day, measured in Miniflare over 60
simulated minutes at the read limit (120 views a minute from one address in
one isolate), with the viewers near rank 1,000 so that every rank is an
exact count:

| Views from one address | Rows read a minute | The day's 5 million last | Answers not fresh |
| --- | --- | --- | --- |
| one Ranking screen left open (1 view a minute) | about 300 a view (about 440,000 a day, 9%) | | none |
| 1 account | about 660 | about 126 h | none |
| 9 accounts, a 1-point run every 40 s each | about 7,260 | about 11.5 h | 70% |
| 120 accounts | about 19,670 in the first hour | never: past about 75 minutes the day's 1,500,000 count rows are spent, and views read only their own few rows | 17% in the first hour |

Before the budget for fresh rank counts, the last two read about 115,000
and 23,000 rows a minute (43 minutes and 3.6 hours). The 9 accounts stop at
their own 30 counts an hour each; the 120 stop at the address's 1,200 (forty
accounts at their own 30), then at the day's rows.

- **One address** makes at most 1,200 metered counts an hour (forty
  accounts at their own 30), about 1,200,000 count rows, so the day's
  1,500,000 below binds first. The rest is the views themselves (3 rows each) and, with runs,
  the top 50 refilled after each run (100 rows), which the write limit
  bounds: 1,200 write requests an hour per address, so about 600 runs.
- **Any number of addresses and accounts:** fresh counts read at most
  1,500,000 rows a UTC day (`LIMITS.rankRowsDay`). Past it, every view that
  needs a count answers not fresh until 00:00 UTC, and D1 keeps 3,500,000
  reads for everything else.
- **Writes:** the budget's own writes count in the tables' D1 tally (25,000
  a UTC day with the tables) and stop at the board's share of it (10,000),
  so board views alone never stop the tables, and the board and the tables
  together stay within the tables' share of D1's 100,000 rows written.
- **What remains:** every request costs a few rows (a board view 3, the key's
  lookup and the player's own row). At the read limit, 120 a minute per
  address in each isolate, that is about 520,000 rows a day per address:
  a matter for the read limiter, not for rank views.

Past these numbers, or with real money involved, the Workers Paid plan
(5 USD a month) is the step up.

## API

Base URL: the Worker's `workers.dev` address (see provisioning). JSON in and
out. Every call is a simple request, a POST whose JSON body goes as
`text/plain` with the device key as `"key"` and no custom header, for which
a browser sends no CORS preflight (plan 0.9a, PR B). Since plan 0.9b it is
the only form: an `Authorization` header and a key in the query string are
never read, the reads answer POST only, and a ticket, a room code or a
table id goes in the body, never in the path. An old page's GET read, PUT
nickname and finish by path get `404 not_found`. Its join or resume by path
gets `404 not_found` with the key in the body, but `401 unauthorized` with
the key in the header, since the table routes ask for the key first; a key
sent only in the header counts as none (`401 unauthorized`) on every route.
In a browser, a page from before plan 0.9a reaches none of this: its
preflight to send `Authorization` fails. Errors
are `{"error": "<code>", "message": "<text>"}` with the status below. A
missing or malformed key gets `401 unauthorized`; a well-formed key the
server does not know (revoked, signed out) gets `401 key_revoked`. After the
Origin check, the body is read first: over 2,048 bytes is 413, and a body that
is neither empty nor a JSON object is 400 `bad_json`, both before the key is
looked at. CORS
allows `https://arcade.tropicalphim.com`, `https://neon-arcade-f2w.pages.dev`
(`ALLOWED_ORIGINS` in `wrangler.toml`); a request from any other origin gets
403. A preflight (OPTIONS) from an allowed origin gets 204 with the origin
and no allowed methods or headers: the page's simple requests send none,
and an old page that asks to send `Authorization` fails its preflight. `http://localhost:<port>` and `http://127.0.0.1:<port>` are allowed only
when the Worker runs with `ALLOW_LOCALHOST=true`, which only development and
the tests set (`wrangler dev --var ALLOW_LOCALHOST:true`), never production.

Why the key may travel in the body of a simple request: no cross-site
request can carry it. The API has no credential the browser adds by itself.
It sets no cookie and reads none, uses no HTTP authentication, and reads the
address only to count limits. The key lives in the arcade origin's
localStorage, which only that origin's scripts can read. A POST from a page
on any other origin (one not on the list), a form's or a fetch's, always
carries `Origin` (that page's, or `null`), and `handle()` answers 403 to it
before routing, reading the body or touching D1
(`server/test/simple-requests.test.ts`). Another site's page can still send a
GET with no `Origin`, as an image or a link, but every GET but
`/v1/health` and a table's socket (which needs its one-use ticket) answers
404, and a GET carries no key; any other request with no `Origin` comes from
outside a browser and also needs the key. A cookie on the API would make the
Origin check the only defence for POSTs, and no defence at all for another
site's GETs (`docs/security.md`). The arcade's pages and the API are cross-site anyway,
their registrable domains being different, so a cookie would also be
third-party there. Bodies are never logged.

| Method and path | Auth | What |
| --- | --- | --- |
| `GET /v1/health` | no | `{"ok": true}` |
| `POST /v1/accounts` | no | New guest account: `201 {"id", "key", "recovery", "nickname": ""}`. The only time the key and code are sent. |
| `POST /v1/me` | yes | `{"id", "nickname", "total", "week", "runs", "today", "dailyCap", "weekId", "weekEndsAt", "google"}` |
| `POST /v1/me/nickname` | yes | `{"nickname": "..."}` → `{"nickname": "<cleaned>"}`; 400 empty after cleaning, 422 refused by the filter, 429 over 10 changes a day |
| `POST /v1/me/recovery` | yes | A new recovery code: `{"recovery", "otherDevicesSignedOut": true}`; the old code stops working and every other device's key is revoked (for a code that leaked) |
| `POST /v1/recover` | no | `{"code": "..."}` (case, spaces and dashes ignored; O reads as 0, I and L as 1) → `{"id", "key", "recovery", "nickname"}`: a new device key for that account; the account's other devices keep working. 404 unknown code |
| `POST /v1/google/nonce` | yes | `{"nonce"}` for Google Identity Services, derived from this device's key; 404 while Google sign-in is off |
| `POST /v1/google/link` | yes | `{"idToken", "switch"?}`: see [Google sign-in](#google-sign-in). 404 while Google sign-in is off |
| `POST /v1/signout` | yes | Ends this device's key. Only for a Google-linked account (409 for a guest account, which would otherwise be lost) |
| `POST /v1/runs` | yes | `{"game": "<id>"}` → `201 {"ticket", "game", "expiresAt"}` when a run begins |
| `POST /v1/runs/finish` | yes | `{"ticket", "score", "won", "seconds"}` when it ends → `{"points", "earned", "capped", "newBest", ...the /v1/me fields}`; 400 `bad_ticket` when the body's ticket is missing or malformed (checked after the key), 422 `{"error": "<reason>"}` refused (below), 409 `ticket_used` / `ticket_expired` (a ticket is spent once), 404 `unknown_ticket` |
| `POST /v1/coins` | yes | `{"coins", "floor", "dailyClaimed", "lostToday", "maxLossPerDay", "playToday", "playPerDay", "history": [last 20 ledger rows]}` |
| `POST /v1/coins/daily` | yes | the daily bonus and top-up: `{"bonus", "topup", "coins"}`; 409 `already_claimed` |
| `POST /v1/leaderboard` | optional | `{"week", "startsAt", "endsAt", "top": [{"rank", "nickname", "points", "total", "me"}], "me": {"rank", "points", "fresh"} | null}`: `fresh` is present, and false, only when the rank is the last one told this week rather than a fresh count, and `rank` is then absent when none was told (see "The budget for fresh rank counts") |
| `POST /v1/arena/rooms`, `POST /v1/arena/join` | yes | The bomb arena's admit: `{"key"}`, or `{"key", "code"}` → `{"room", "ticket", "socket"}`. Every path under `/v1/arena/` answers 503 `arena_off` on a deployment that binds no arena (production, until the switch-on; the PoC binds one), **before the body is read**; the socket route checks its upgrade, the code's and the ticket's shape first (400, 403) (the one exception to "the body is read first", above). Its checks, limits and refusals: `docs/game-services.md`, "The bomb arena's routes" |
| `GET /v1/arena/rooms/<code>/socket?ticket=…` | the ticket | The bomb arena room's socket, passed on untouched to the room with the ticket alone: 400, 403 `bad_ticket`, 503 `arena_off`, 429, 503 `daily_limit` before a room is touched (`docs/game-services.md`, "The bomb arena's routes") |

Rate-limited calls answer 429 `rate_limited`. Past one of the free plan's
daily quotas any call may answer 503 `daily_limit` (see "The daily
limit"). Times are milliseconds since
1970 (UTC). A cron trigger (`17 20 * * *`, 03:17 in Vietnam) deletes run
tickets older than three days and old rate-limit windows.

## Accounts

**Guests, without sign-up.** On the first visit, `web/arcade_net.js` asks
for an account and keeps its id, device key and recovery code in
localStorage (`retro-wasm-arcade:net.account`). The wasm never sees the key.
The server stores only SHA-256 hashes of keys and codes (both long random
values, so a plain hash is enough and costs no CPU).

**Nicknames** use the game's own rule, applied again on the server
(`server/src/auth/names.ts`, as `clean_nickname` in `crates/proto`; both take
the letters and the length from `crates/proto`): NFC, ASCII letters and
digits, the Vietnamese and Latin-1 letters the fonts draw, space, dot, dash,
underscore, at most 16 characters. A short abuse filter (English and Vietnamese written without
tones, matched on a folded form) refuses the obvious; it leaves alone
ordinary words that fold to something rude (các, lớn, buổi). Up to 10
changes a day. The page syncs it (`web/arcade_net.js`) and remembers the
name it last agreed with the server (`net.nick`): a name typed on this
device since then is sent; otherwise the server's name (changed on another
device) is taken. So two devices never undo each other's changes.

**Recovery code.** Profile, SHOW CODE shows it (and copies it); ENTER CODE
on another device joins that account. Before replacing an account with
points, the page warns and shows the current account's own code. The page
keeps the account it replaces under `net.replaced` only when it has a
recovery code; one signed in with Google comes back by signing in again.

### Google sign-in

Optional, on top of guest accounts; playing stays anonymous by default.
The OAuth client id (public configuration, not a secret; no client secret
exists or is needed) is set in both `server/wrangler.toml` and
`web/arcade_net.js`: `1038887476447-82m0o24ihql42nm06ptoluj5ghftr3q0.apps.googleusercontent.com`
(Google Cloud project `navora-499714`, client of type Web, authorised
JavaScript origins `https://arcade.tropicalphim.com` and
`https://neon-arcade-f2w.pages.dev`). The button shows only when a server
is set too (`API_BASE`). With the id empty the button is hidden and
`/v1/google/link` answers 404; the tests use their own test id. **The OAuth
consent screen must be published ("In production", not "Testing")**, or
only the listed test users can sign in.

- **Client:** Profile, SIGN IN WITH GOOGLE (shown when a server and a client
  id are set) opens a sheet over the canvas
  with Google's own button (Google Identity Services, loaded on demand from
  `accounts.google.com/gsi/client`). Google returns an ID token to the page;
  the page sends it to `/v1/google/link`.
- **Server:** verifies the token with Google's public keys (fetched from
  `https://www.googleapis.com/oauth2/v3/certs`, cached as long as Google's
  `Cache-Control` says, and again at most once a minute when a token names a
  key id not in the cache, since Google rotates its keys): RS256 signature,
  `iss` is `accounts.google.com`,
  `aud` is our client id, not expired and not before `iat`/`nbf` (60 s of
  clock skew), and its `nonce` is the one the server gave this device
  (`/v1/google/nonce`, a hash of the device key), so a leaked token cannot
  be replayed with another device's key. No client
  secret. **Only the subject id (`sub`) is stored**, in `accounts.google_sub`;
  email, name and picture are never read or kept.
- **First sign-in** links the current account to the Google account (one
  Google account, one game account: a unique index).
- **Second device:** if that Google account already has a game account and
  the device has another one, the server answers `other_account` with both
  totals and changes nothing. The page asks: "This Google account already
  has a game account (name, N points). Switch to it? The M points on this
  device stay on its guest account: signing out brings you back to them."
  If the player agrees, the page asks again with `switch: true` and gets a
  key for the linked account. **Nothing is merged and nothing is lost:** the
  guest account keeps its points and key; the page keeps it under
  `net.guest`. If the device already keeps an older guest there, this one
  goes under `net.replaced` instead (as ENTER CODE keeps the account it
  replaces), the question shows its recovery code with a Copy button, and
  signing out later brings back the earlier guest, not this one. Whether to
  keep it is decided by its recovery code, not by whether it is linked to
  Google: an account signed in with Google has none on this device, and
  comes back by signing in; the question then says so.
- **A game account already linked to Google A** cannot be linked to Google B
  (409).
- **Sign out** ends this device's key (`/v1/signout`) and goes back to the
  device's guest account if it had one, else to a new guest account. The
  points stay in the Google-linked account. Signing out ends only this
  device's own key. A `key_revoked` answer for an entry signed in with
  Google, one with no recovery code on this device (its key ended by a new
  recovery code made on another device, or dropped as the oldest of the
  account's five device keys), does the same as signing out.
- **In-app browsers** (Zalo, Facebook) block Google sign-in. The sheet and
  the profile say so and point to the recovery code, which always works.

## Points

A run asks for a ticket when it starts (`Hub::start` → `Ledger::start`) and
sends `score`, `won` and its length in seconds when it ends. The server:

1. checks the ticket: it must belong to the caller, be unspent and be less
   than **2 hours** old. It is spent in the same transaction as the credit
   (step 6), behind a CHECK that lets it be spent once: a result counts
   once even when sent twice at the same moment, and a credit that fails
   leaves the ticket usable for a retry;
2. measures the run as the time between ticket and result on its own clock,
   or the client's claim if shorter;
3. refuses it (`422`, nothing recorded) when the score is impossible
   (`judge` in `crates/core`, run in the server's wasm):

| Reason | Rule |
| --- | --- |
| `score_out_of_range` | not a whole number, or above the game's maximum |
| `game_has_no_win` | `won` for a game that cannot be won |
| `too_short` | a score above 0 in less than the game's minimum (2 s) |
| `win_too_fast` | a win quicker than the game's shortest possible win, unless it scores no more than a win at the deal can (Tiến lên: 900 or less passes from 2 s) |
| `scored_too_fast` | score above `burst + perSecond × seconds` |
| `unknown_game` | the ticket's game has no limits in `GAME_RULES` (a game taken out after its run started) |

4. computes points with the game's rule, `points_for` in `crates/proto`
   (the server runs that function in its wasm, `pointsFor` in
   `server/src/runs/games.ts`):
   0 for a score of 0, else half the square root of the score, 1 to 50, plus
   15 for a win and 5 for a new best. The new best is the server's own
   record per account and game, not the client's;
5. clips them to the **daily cap**, 1,000 points per account per day on the
   Vietnam clock (`proto::DAILY_POINTS`, shared with the weekly points of
   online hands: `docs/online-tables.md`, "Weekly points"; `capped: true`
   when clipped; the run still counts);
6. adds them to the account's total, the day's points and the week's row.

Steps 4 to 6, the coins the run earns and the coin ledger row are one D1
batch (one transaction). The new-best bonus, the daily point cap and the
daily coin cap are computed by the database from the rows as they are inside
that transaction (the outcome is written on the ticket first, then used),
so results sent at the same moment cannot pass a cap or both get the
new-best bonus. Every query is parameterised. Request bodies over 2 KB are
refused, by their declared length before they are read.

The caps per game (`GAME_RULES` in `crates/core`), from each game's scoring code,
set at about twice the fastest play we could construct so a strong player
is never refused. The server times a run from when its ticket reached it
(step 2), so the client holds the finish of a run that scored until its
ticket is 2.5 s old (`proto::MIN_RUN_SECONDS` and a margin): a late ticket
then cannot make that run `too_short`. The hold protects against
`too_short` only; a win near a game's shortest win is still judged on the
server's shorter count, except Xì dách's: a won Xì dách finish is held
until its ticket is 4.5 s old (`proto::XI_DACH_MIN_WIN_SECONDS` and 0.5 s;
`ticket_hold` in `src/online.rs`), since its quickest win is close to that
floor. No other game's hold changed: the client has no table of the other
games' shortest wins. Neither hold helps when:

- the device clock changes during the hold: moved forward, it releases the
  finish early; turned back, at once;
- the player switches account during it: the finish is refused;
- three more runs start within it: the server may give the held ticket's
  place to the newest;
- the page is closed during it: the held finish lives only in memory and is
  lost (at most 2.5 s, or 4.5 s for a Xì dách win, and only for a run that
  ended that soon after its ticket arrived).

| Game | Max score | Per second | Burst | Shortest win | Why |
| --- | --- | --- | --- | --- | --- |
| Hook Miner | 200,000 | 400 | 1,200 | no win | loads worth 20 to 600; a gem round trip takes about 1.5 s; a load on the hook at time-up still counts; levels chain while the quota is met |
| Link Tiles | 4,860 | 100 | 1,600 | 20 s | 48 pairs at 20 plus up to 50 combo (3,360), plus 5 a second left of 300 at the clear (1,500) |
| Star Flock | 500,000 | 400 | 600 | no win | 40 to 120 a bird, 200 a spare power-up, 300 a flock; three beams every 0.27 s at full power |
| Tiến lên (vs bots) | 3,000 | 60 | 1,000 | 15 s; 2 s at 900 or less | 300/150/60/0 for the place (`proto::TIEN_LEN_PLACE_POINTS`), 20 a round, 50 a chop, times the room (x1 to x3): about 2,580 at most, the place points at once at the end; a win by play means playing out 13 cards against three bots, so not under 15 s; a win at the deal (an instant win, about one hand in 88) scores the place points alone, at most 900 in the top room (`quick_win_score`, `proto::TIEN_LEN_QUICK_WIN_SCORE`), and its run lasts about 3.5 s or more, so a win of 900 or less passes from 2 s (a run scoring 0, won or lost, passes at any length and earns nothing); no coins at stake, and like any run its points earn play coins within the daily play cap |
| Poker (vs bots) | 610 | 60 | 610 | 2 s | 10 for each hand the player plays (a run is at most 5 hands, `HANDS` in `src/games/poker.rs`), then the chips won over the run, at most 500, at its end: 550 at most; the quickest hand, every bot folding to the player, still takes five bot turns of 0.48 s; practice chips, no coins at stake, and like any run its points earn play coins within the daily play cap |
| Bomb Factory (vs bots) | 625 | 150 | 25 | 4 s | 25 for taking part (the burst), and per bot its level's points (Easy 50, Normal 100) once for knocking it out and once for outlasting it: three Normal bots give 625 (`proto::BOMB_MAX_SCORE`). The 4 s is a judgment, set far below any win seen with the shipped bots, and the rate reaches the full 625 then (600 / 4 = 150 a second). The simulation's constants give no such floor: by them alone a robot can be out by its own canister from tick 48, if it stands on it, and by another robot's first canister from the high 80s of ticks, if it walks into that beam while it burns. Only how the shipped bots play prevents both: they never enter a burning tile. Reviewers' scans with the shipped bots, 2,400 rounds each, saw the earliest bot out at tick 173 and the earliest wins between 13 and 15 seconds; `src/games/bomb_factory.rs` scans 60 rounds on every test run. So the row is loose against real play. That is accepted: a run earns at most 27 points (32 once, with a new best), no more than the other games give, and the daily caps bind first. The server accepts `bomb_factory` runs once a Worker with this row is deployed (it was on 2026-12-18). The client lists the game and asks for no ticket only for a round a test's bot plays (`?auto=`, local pages only), which is no protection on the server. |
| Lantern Quays (one device) | 1,320 | 90 | 240 | 10 s | Seat 1 can build once for 40 and collect rent up to three times for 20 each per round, plus 120 for first place. A game on one device has no round limit, so `crates/quays` stops counting a seat's builds and rents at 1,200, and first place brings the ceiling to 1,320 (`proto::QUAYS_MAX_SCORE`). A roll scores nothing, and a decision waits for the roll's animation, so honest play stays far under the rate. Every win takes several purchases on separate turns, or a settlement by wealth after 20 minutes of play. The burst and lower win time allow for late ticket delivery. Private rooms never submit a result. |
| Solitaire (Xếp bài) | 1,044 | 30 | 600 | 15 s | 10 for each card on a foundation, and a win adds 600 less one a move (at least 100), both in `cards::solitaire`. No win takes fewer than 76 moves (52 cards home, each of the 24 stock cards drawn), so the ceiling is 520 + 600 - 76 = 1,044 (`proto::SOLITAIRE_MAX_SCORE`, held to the engine's constants by a client test); the wins the hints play in 10,000 deals take 97 to 198 moves, scores of 1,023 to 922 (995 on average). The burst is the whole win bonus, which comes with the last card; a lost game scores at most 510, under it, so the rate only binds a win. The 15 s is a judgment: the shortest of those wins, 97 moves of a click each, takes about 16 s at six clicks a second. The rate lets a full 1,044 arrive by then: (1,044 - 600) / 15, rounded up, 30 a second. A forged run earns at most 36 points (16 for the score, 15 for the win, 5 for a new best), 31 once its best stands; any of those honest wins earns 30. Hints (10 each) and undos (5 each) only take score away, so the ceiling holds. The server does not replay the moves, and the deal's seed is the client's own, not the ticket's: any client can solve its own deal in under a millisecond, so a replay or a dealt seed would stop no forger (`docs/cards.md`). The server accepts `solitaire` runs once a Worker with this row is deployed (it was on 2026-12-19). The client lists the game and asks for no ticket only for a test run (`?seed=`, whose probe shows the next hint), which is no protection on the server. |
| Xì dách (vs the dealer bot) | 600 | 23 | 510 | 4 s | 10 for each hand won (a run is ten hands), then the chips won over the run, at most 500, at its end, all in `cards::xi_dach`: 600 at most (`proto::XI_DACH_MAX_SCORE`, held to the engine's constants by a client test), which honest play reaches (ten hands won of ten; over 100,000 measured runs the 99th percentile is 580). The burst is the profit with the last hand's 10 (`proto::XI_DACH_LAST_HAND`); a lost run scores at most 70, under it, so the rate never refuses a lost run, and since 510 + 23 × 4 = 602 lets a full 600 pass from the 4 s floor on, a win is bound by the floor rather than the rate: the rate only bounds results not marked won. The 4 s is a judgment from the client's pacing: each hand is dealt by a tap at least 0.5 s after the tap before it (a tap that deals or settles a hand greys the buttons that long, so a quick second tap cannot skip a result), and the run is reported as its last hand settles, so even ten hands settled at the deal take 4.5 s (a hand settles at the deal about one time in ten, so about one run in 8 billion), and each hand played rather than settled at the deal adds 0.5 s: 6 s once three hands are played, as in all but about one run in 2 million. The quickest of 1,500 runs played by the fastest possible taps won in 8.6 s. A ticket that reaches the server late would shorten the server's count below the client's, so the client holds a won finish until its ticket is 4.5 s old (above); a normal win is older than that already and does not wait. Until 2026-12-20 the client also held the last result 2 s before it reported; that hold is gone, since a player who left during it lost the run. The rate lets a full 600 arrive by then: (600 - 510) / 4, rounded up, 23 a second. A forged run earns at most 32 points (12 for the score, 15 for the win, 5 for a new best), 27 once its best stands; an honest run at the cap earns 26 or 27. Practice chips, no coins at stake. The server does not replay the moves: the offline client holds the deck, so a cheat who reads it wins 68.7% of runs and could finish only its good tickets (`docs/cards.md`). The server accepts `xi_dach` runs once a Worker with this row is deployed (it was on 2026-12-20). The client lists the game and asks for no ticket only for a test run (`?seed=`), which is no protection on the server. |

Why the daily cap is 1,000: an honest evening of play earns 200 to 400
points (a run gives 5 to 30), so 1,000 is never reached by playing, and it
bounds what one forged account can add to a weekly board to 7,000.

**Limits per account and per address:**

| Limit | Value | Why |
| --- | --- | --- |
| Run tickets per account | 90 an hour | a run takes at least a few seconds to start and end; 90 is above any real hour of play |
| Open tickets per account | 3 | runs left mid-way leave tickets; the oldest is given up |
| Nickname changes | 10 a day | |
| Guest accounts per address | 20 an hour | households and schools share addresses |
| Recovery attempts per address | 10 an hour | 100-bit codes: guessing is hopeless, this stops log noise |
| Writes per address | 1,200 an hour | all of the above together, for a shared address |
| Reads per address | 120 a minute | per Worker instance, in memory |

The client measures run length with the page clock from start to end,
including pauses: a paused run only makes the score-per-second check
easier to pass, never harder.

## Coins are not money

Coins ("xu") are a free in-game currency that players will be able to wager
for fun at the online card tables, and lose. They are kept apart from
points: points rank the weekly board and are never spent or wagered; coins
never count on the board. These safeguards are fixed by the owner and hold
in the design (`server/src/coins/coins.ts`, `server/migrations/0002_coins.sql`):

- **Only ever earned, and free.** Coins come from playing (one coin per
  point a run earns, at most 200 a day), the daily login bonus (50), future
  challenges, and the daily top-up, which lifts a balance below the floor
  (500) back to it when the player claims the day's bonus. A new account has
  0 and reaches the floor with its first claim.
- **Never sold, never bought, never exchanged** for money, gift cards or
  real prizes. There is no payment code, no shop that sells coins and no way
  to cash out, and there must never be. Any future shop spends coins on
  cosmetic items only, and adds no route that turns money into coins.
- **Never transferable between players.** There is no gift, trade, send or
  request. The only way coins move from one account to another is the
  settlement of a hand at a server-run table, which is zero-sum over that
  hand's stakes (the payouts must add up to exactly the stakes held) and
  pays only players seated in that hand. A test checks that the send, gift,
  transfer, buy, purchase and redeem routes do not exist.
- **Wagers only at tables the server runs** (a Durable Object per table,
  `CardTable`). The escrow functions are not reachable over HTTP; a table
  calls them inside the Worker. Single-player games, whose scores come from
  the browser, never take or pay a stake.
- **Caps.** The most one seat can stake on one hand depends on the table
  tier (bronze 50, silver 200, gold 1,000). The most an account can lose at
  tables in a day (Vietnam clock) is 2,000 coins (`coin_settings`, enforced
  by a trigger, so a migration can change it without rebuilding a table); stakes in play count as
  lost until the hand settles, on the day they were staked (a hand held
  before midnight and settled after it changes nothing on the new day's
  count). The balance can never go below 0.
- **Everything is logged.** Every change to a balance writes a row to the
  append-only `coin_ledger` (reason, amount, balance after, reference: a
  run ticket, a day, a table hand) in the same transaction as the balance.
  The database refuses UPDATE and DELETE on the ledger.

The interface a table uses, all-or-nothing (a D1 batch is one transaction,
and the database's CHECK constraints roll it back when a rule is broken):

| Function | Does |
| --- | --- |
| `holdStakes(db, ref, tier, [{account, amount}], now)` | at the start of a hand: takes every seat's stake into escrow, or none (not enough coins, over the tier's stake, over the daily loss cap, unknown account, a reused hand reference) |
| `settleHand(db, ref, [{account, amount}], now, extra?)` | at the end: pays the held stakes out; zero-sum; at most once per hand. `extra` statements (the table's own bookkeeping, such as per-pair transfer caps against chip dumping) run in the same transaction; a broken CHECK constraint named `cap_...` among them throws `cap_conflict`, any other broken CHECK `extra_rejected`, and nothing is settled. Extra statements are trusted server code and must never write `accounts` or the coin tables; the last statement of every settlement and refund is a guard (CHECK `mint_guard`) that the seated players gained exactly the pot and the hand's ledger rows sum to zero, else `coins_not_conserved` and nothing happens |
| `refundHand(db, ref, now)` | on an abort: gives every stake back; at most once. A hand that holds nothing yet is closed for good (a `coin_hands` row, `settles` 1), so a hold that arrives later, one its table gave up waiting for, is refused and takes nothing |
| `refundStaleHands(db, now)` | the daily clean-up refunds hands left holding stakes for over 2 hours |

## Weekly leaderboard

Weeks start **Monday 00:00 in Vietnam (Asia/Ho_Chi_Minh, UTC+7, no daylight
saving), which is Sunday 17:00 UTC.** The week number is `proto::week_of`;
the server runs it in its wasm (`weekOf` in `server/src/shared/time.ts`), and the
client's offline count uses
`proto::week_of_day` on the device's own clock. The board is the top 50 by points earned that
week; ties go to whoever reached the total first. The player's own rank is
included even outside the top 50, counted at most to `proto::BOARD_RANK_CAP`
(1,000): a player further down is told `BOARD_RANK_CAP + 1`, which the
client shows as "1,000+" (English) or "1.000+" (Vietnamese). All-time totals
stay on the account.

Each Worker isolate keeps the week's top 50 for 60 s (`LIMITS.boardCacheMs`),
keyed by week, so a new week (Monday 00:00 in Vietnam) is never served from
last week's rows. The cache holds account ids only to mark the viewer's own
row; the ids never leave the server, and each answer marks `me` for its own
viewer. A run whose batch commits in the same isolate (one that scored
nothing included) or a nickname change drops the top 50, including rows a
read had already fetched before the change; another isolate's change shows
within 60 s. A run whose batch, or a rename whose update, reports an error
also drops them, since it may have been applied; a finish that is replayed
(409), refused (422) or rolled back by a CHECK does not. A read answers from
the rows it checked, whatever another request does to the cache meanwhile.
The player's own points are read on every view.

The player's own rank, and how old it can be:
- **In the top 50, with the list's points:** the list's rank, so the card and
  the highlighted row always agree. It is up to 60 s old for another
  isolate's change, and exact at once for a change made in this one.
- **Elsewhere:** a count of the players ahead of the player's position (its
  points and the time it reached them), kept by week in a map that each
  isolate replaces 5 minutes after it started it (`LIMITS.rankCountMs`), so
  a position counted late in the map's life is counted again sooner. Other
  players' changes, in this isolate or another, show in the rank within 5
  minutes; the player's own run is a new position and is counted afresh at
  once. A rename changes no count. At most `LIMITS.rankCountsKept` (10,000)
  positions are kept at once.
- **Behind the week's kept 1,000th row:** `BOARD_RANK_CAP + 1`, with no count
  (below).
- **Past a budget:** the last rank told this week, marked not fresh (see
  "The budget for fresh rank counts").
Views that miss together share one fill of the top 50 and one count per
position: the entry is kept from the moment its fill starts, and a fill or a
count that fails is dropped at once, so the next view tries again. The Worker
hands that shared work to `ctx.waitUntil`, so it keeps running when the
request that started it is cancelled. A view that finds a fill or count
pending for `LIMITS.boardWaitMs` (10 s) starts its own; views already waiting
stay with the work they joined until D1 answers or their client gives up (10 s
in the web client). An entry newer than a request's clock still serves it: it
is never older than what that request would read. The client asks for the
board only while Ranking is shown, at most every 60 s.

Each isolate also keeps the week's 1,000th row (its points and the time it
reached them), fetched when a player's count reaches the cap. A player behind
that row has at least 1,000 ahead and is told `BOARD_RANK_CAP + 1` with no
count; a player level with it or above gets the exact count, as before. The
row is kept by week alone, past the 60 s entry and past a change in the
isolate: within a week a row's points only go up (a run adds points above 0)
and no row is removed, so the week's 1,000th row only moves up, and a kept one
is never ahead of it. A count that reaches the cap while a kept row is in use
fetches it again, as part of the same fresh count (and of its budget). A
fetch that finishes late never replaces a kept row further up or one of a
newer week, and a fetch that fails changes nothing: the answer,
`BOARD_RANK_CAP + 1`, is already known, and the player's next fresh count
fetches again.

### The budget for fresh rank counts

A view that needs a fresh count (not in the top 50 with the list's points,
not behind the kept 1,000th row, and no count kept for the position) is
admitted first, in one D1 batch:

1. an upsert of the UTC day's `table_writes` row that reserves
   `LIMITS.rankReserveRows` (2,100, the count's worst case and the fetch of
   the 1,000th row) under `LIMITS.rankRowsDay` (1,500,000 rows a UTC day, at
   all isolates), and `LIMITS.rankBudgetWrites` (6) rows in the tables' D1
   tally (`d1_rows`, under `d1RowsAllTablesDay`: 25,000; `TABLE_D1_ROWS_DAY`
   in the PoC) and in the board's own share of it (`rank_writes`, under
   `LIMITS.rankWritesShare` of the tally: 10,000; 600 in the PoC), and
   only when the account has made fewer than
   `LIMITS.rankCountsPerAccountHour` (30) fresh counts this hour and the
   address fewer than `LIMITS.rankCountsPerIpHour` (1,200);
2. the account's count, on its own `weekly` row;
3. the address's count, in `rate_limits` (`rankcount:` and the salted hash).

Each of 2 and 3 runs only when the statement before it changed a row
(`changes() = 1`), so the three budgets are taken together or not at all,
and a refused view writes nothing. The day's ceilings hold on its first
count too, before its row exists. No hourly window moves back: a request
still on the hour before counts against the newer window. Views that miss
together share one admission and one count.

Settlement gives back the rows the count did not read (its own
`rows_read`, plus the fetch's) and corrects the writes. A count that read
fewer than `LIMITS.rankMeterRows` (200) rows, or that failed, also gives the
account's and the address's count back, so only an expensive count uses the
hourly allowances. Every successful count records the rank the player was
told (`seen_rank`, `seen_at` on the `weekly` row), in the settlement's own
statements, unless a count that started later has already recorded its own. An admission that fails is logged and answers not fresh,
like a refusal. A settlement that fails is logged and keeps the reservation
charged, until the next hour for the counts and the next UTC day for the
rows: the error only ever gives less service.

Past any budget the answer is not fresh: `"me": {"rank", "points", "fresh":
false}` with the last rank told this week, or without `rank` when none was.
The client shows that rank with "Rank from earlier", or "-" with "Rank shown
again later", and the player's points either way. Fresh ranks come back at
the next hour past the account's or the address's budget, and at 00:00 UTC
(07:00 in Vietnam) past the day's rows, the board's share or the tables'
tally. Answers that need no count are always fresh. The tables' 80,000 and
90,000 guards count Durable Object storage writes, a separate quota; the
budget writes D1 only, so it counts in the tables' D1 tally.

**Cost:** a view refused by the account's budget reads nothing more: that
budget is checked on the player's own row, already read. A view refused by
another budget reads 7 or 8 more rows (the reservation 3, or 4 once the
day's row exists, and the two chained statements 2 each, measured in
Miniflare) and writes nothing; it is not kept, so each refresh while that
budget is spent pays them again.
An admitted count writes 3 rows to reserve and 2 or 3 to settle: 5 for a
metered count, 6 for a cheaper one. All of them count in the tables' D1
tally, and the board's own share stops them at 10,000 of its 25,000 (600 of
the PoC's 1,500). So board views alone never close the tables: past the
share, fresh counts answer not fresh and the tables keep at least 15,000
rows (900 in the PoC). The board and the tables together stay within what
the tables' share of D1's 100,000 rows written a day gives them.

**The numbers behind the share and the address's budget:**
- **The board, honestly:** at the docs' scale (4,000 runs and about 1,000
  players a day), about 600 metered counts (players past rank 200, 1 or 2
  each) and about 225 cheaper ones (ranks 51 to 200) write about 4,350
  rows a day. A class of 40 players past rank 200 behind one address, each
  finishing a run and looking at Ranking every 4 minutes, makes about 600
  counts and 3,000 rows an hour. The share holds the first day plus about
  two such class-hours.
- **The tables, honestly:** about 500 hands a day on the free plan (the
  Durable Objects' duration is the first limit, "What that means for
  tables" in `docs/online-tables.md`), at 7 to about 30 D1 rows a hand
  (four people at four addresses who all earn: 10 at the deal, the bills,
  and 4 × 4 + 1 = 17 for their weekly points): at most about 15,000 rows, so
  a day of nothing but such hands takes the whole 15,000 the share leaves
  them, and their own tally (25,000) still stops their deals.
- **The address:** an honest player needs at most about 27 fresh counts an
  hour (12 from the 5-minute counts with Ranking open, 15 from a run every
  4 minutes), inside the account's 30. Forty players behind one address at
  their own 30 make 1,200, so a class of 40 never meets the address's
  budget before its players meet their own. The day's 1,500,000 rows and
  the board's share stay the hard ceilings: one address with 40 accounts
  could spend the day's rows in about an hour and a quarter (counts near
  rank 1,000, about 1,000 rows each), or the share in about an hour and
  forty minutes (counts near rank 200, 5 rows written each), after which
  every rank that needs a fresh count is from earlier until 00:00 UTC.

`RANK_BUDGET_TEST`, for development only (the online check runs `wrangler
dev` with it set to 1), meters every fresh count, sets the account's hourly
budget, and ranks top-50 viewers by count too, so the browser check's small
board can show a rank from earlier. No Wrangler config and no deploy script
may name it (`scripts/guardrails.sh`, with `ALLOW_LOCALHOST`).

## Data model

`server/migrations/0001_init.sql`, `0002_coins.sql` and `0008_rank_budget.sql`
(the tables' own are in `docs/online-tables.md`; the rank budget also adds
`rank_rows` and `rank_writes` to their `table_writes`, and
`0010_quays_awake.sql` adds `quays_ms`, Lantern Quays' awake time, and
`0011_arena_meter.sql` adds `arena_requests` and `arena_ms`, what the bomb
arena's rounds hold and use of the day, with the two tables below, and
`0014_arena_shares.sql` a share's second counter, `rate_limits.awake_ms`,
and a hold's `addresses`, and `0016_arena_opens.sql` the rounds opened,
`rate_limits.opens` for a share and `table_writes.arena_opens` for the
day). Times in ms since 1970 UTC; days and
weeks numbered on the Vietnam clock.

| Table | Holds |
| --- | --- |
| `accounts` | `id` (22 random characters), `nickname`, `recovery_hash`, `created_at`, `total`, `runs`, `day` + `day_points` (daily cap), `nick_day` + `nick_changes`, `google_sub` (unique, null until linked), and for coins (`0002_coins.sql`): `coins` (CHECK >= 0), `coin_day` + `coin_day_loss` (CHECK <= 2000) + `coin_day_play`, `coin_claim_day` |
| `device_keys` | `hash` of each device key, `account_id`, `created_at`; the newest 5 per account are kept |
| `tickets` | one per started run: `id`, `account_id`, `game`, `created_at`, `finished_at`, `score`, `points`, `verdict` (`ok`, `capped`, `abandoned` or the refusal reason); deleted after 3 days |
| `bests` | best score per account and game, for the new-best bonus |
| `hand_points` | one per online hand and account that earned (`0009_hand_points.sql`): `(hand, account_id)` → `game`, `at` (the deal), `earned` (before the daily cap), `points` (banked); the key makes a second bank of the hand change nothing; deleted after 8 days |
| `weekly` | `(week, account_id)` → `points`, `reached_at`; indexed by `(week, points DESC, reached_at)` for the board; and for the rank budget (`0008_rank_budget.sql`): `seen_rank` + `seen_at` (the last rank told this week), `fresh_hour` + `fresh_count` (fresh counts this hour) |
| `coin_ledger` | every coin change: `account_id`, `at`, `reason`, `amount`, `balance_after`, `ref`; append-only (triggers refuse UPDATE and DELETE) |
| `coin_hands` | one row per table hand with stakes held: `ref`, `tier`, `created_at`, `settles` (CHECK at most 1), `outcome` |
| `coin_holds` | the stakes of a hand in play: `(ref, account_id)` → `stake` |
| `rate_limits` | hourly counters keyed by kind and a **salted hash** of the address (never the address); deleted after a day. Also, keyed `quays:` and an account id, that account's Lantern Quays share of the day's awake time: the count is milliseconds and the window the UTC day (`docs/online-tables.md`, "Awake time"); and keyed `arena:` and an account id, its share of the bomb arena's requests, counted the same way, with its share of the arena's awake time beside it in `awake_ms` (`0014_arena_shares.sql`; 0 on every other row) and the rounds opened for it that day in `opens` (`0016_arena_opens.sql`; 0 on every other row); and keyed `arena:ip:` and an address key, what the guests at that address hold together, in the same two counters; and keyed `arena:outside`, the requests the arena's sittings may cost outside a round in the UTC day, 17 an admit and 1 a socket, and keyed `arena:outside:` and an address key, that address's part of it, at most half (`docs/game-services.md`, "The day's count outside a round") |
| `service_rounds` | one per round a game service opened (`0011_arena_meter.sql`): `(game, round)` → `room`, `seats` (every seat in seat order, as JSON: a person's account, `null` for a bot), `opened_at` (the platform's clock), `hold` (the reference of its hold on the day's meter, unique), and from `0012_round_settled.sql` `ranks` (the round's one outcome, claimed by the first `result` that fits; null before) and `settled_at` (when its give-back ran; null before); what ties a later `result` to its `open`; deleted after 8 days (`docs/game-services.md`) |
| `arena_holds` | one per round whose hold may still be given back: `ref` → `day` (UTC), `requests`, `awake_ms`, `seats`, and `addresses` (`0014_arena_shares.sql`: the address keys of its guests, as JSON, which its give-back reads; emptied by the first daily clean-up, at 20:17 UTC, after the hold's UTC day: 44 h 17 min after it was made at most); the amounts are already in that day's `table_writes` row; deleted at its `result`, or two days on |
| `arena_addresses` | one per guest account admitted to the bomb arena (`0015_arena_addresses.sql`): `account_id` → `day` (UTC) and `address` (the address key of its last admit: the address, IPv6 by /56, hashed with that UTC day's salt). The platform's own record of where a guest is, which `open` reads instead of the room's word; replaced by each admit; deleted at the first daily clean-up after its UTC day, where the clean-up runs (the PoC has none) |
| `meta` | the random salt for address hashes, made on first use; the card tables' salt of each Vietnam day (`tables_salt:`) and the bomb arena's of each UTC day (`arena_salt:`), each deleted by the daily clean-up once its day is over |

**Personal data:** none beyond the nickname the player types. No email, no
name from Google, no address stored (only salted hashes, kept a day; an
arena round's address keys, on its hold and as the key of the address's
counters, go at the first daily clean-up, 20:17 UTC, after the round's
UTC day: 44 h 17 min after it opened at most; a guest's record of its
arena admit and the salt of its key go at the same clean-up. That is
where the daily clean-up runs: the PoC has none, and keeps them).

## The client

- `web/arcade_net.js` holds the only two settings: `API_BASE` (the
  Worker's URL, empty today) and `GOOGLE_CLIENT_ID` (set). With
  `API_BASE` empty the page never makes a request and the arcade keeps
  points on the device, exactly as before. For tests, `?api=http://127.0.0.1:<port>`
  points a page at a local server; it is honoured only when the page itself
  is served from localhost, never on the live site. Only when the server
  answers `401 key_revoked` (a well-formed key it does not know or no longer
  accepts; any other 401, a proxy error or a timeout changes nothing), on
  any route, to a call made with the key the page still holds, does the
  page let that account go: an entry with a recovery code is kept under
  `net.lost` and a new guest account starts; an entry signed in with Google
  (no code on this device) goes back to the device's guest account, as
  signing out does. An answer for a key the page has replaced since (signed
  out in another tab, a call still in flight) changes nothing: not the
  account, nor the Google sign-in, the total or the nickname; a guest made
  while another tab stored an account gives way to that account
  (`tools/harness/lib/net.test.js`). Every call is a simple request, a POST
  with a JSON body and no custom header, and every keyed call carries the
  device key in that body (`/v1/accounts` and `/v1/recover` carry none), so
  the browser sends no CORS preflight (the online check counts none in the
  server's log).
- `src/online.rs`, `OnlineLedger` (in `Hub::new`, the one line that decides
  where points live): starts on the device's numbers while it connects,
  switches to the server's numbers when the server answers (the top bar
  then says "online" instead of "on this device"), and stays local when the
  server cannot be reached, retrying every minute. Online it asks for the
  player's numbers at the start, after the account on the device changes,
  and back at the hub from an online table, which banks its own points (once
  more 3 minutes later when the player left a hand in play: it banks when it
  ends); a run's finish carries the numbers, so nothing is polled. An
  answer for the account whose numbers the page holds (by the account id
  answers carry), with fewer runs than those (one that was overtaken), is
  not taken, nor is a finish for the
  account the page had before it switched. Points from another device or
  another tab show at the next load, table, or run begun after them. An
  account change in another tab shows at once: the page listens for the
  browser's `storage` event, forgets its own copy and reads the account
  again, never taking the event's value. A call this tab sends in the few
  milliseconds before the change reaches it still goes with the old key. A
  run under way when another tab changes the account is not recorded, its
  ticket being the other account's. A hand
  that ends more than 3 minutes after the player left it shows at the next
  load, table or run. A nickname push that could not reach the server is
  sent again at the next `/v1/me` (a load, or back from an online table); one
  the server refused or failed is not. On a page left open across Monday
  00:00 in Vietnam, "this week" shows last week's number until the next
  load, table or run. A run whose server
  cannot be reached at any point (it started offline, the server dropped
  while it was played, or the result could not be sent or got a 5xx) is
  banked on the device, as before, and the ledger goes back to the device's
  numbers until the server answers again: a player's result is never
  dropped. Only a result the server answers and refuses (an impossible
  score, a used or expired ticket, a limit) shows "not recorded". The device's own local points are
  not uploaded (they cannot be trusted); they stay in localStorage.
- Ranking shows the live board when online (LIVE), a LOADING chip while it
  loads, OFFLINE with a note when the server cannot be reached, and the old
  preview when no server is set. Profile shows the account card (where
  points live, SHOW CODE, ENTER CODE, and Google sign-in when set up).

## Local development and tests

```sh
cd server
npm ci
npx tsc --noEmit            # types
npx vitest run              # tests inside workerd through Miniflare, a local D1 per file
npx wrangler d1 migrations apply DB --local
npx wrangler dev --local --var ALLOW_LOCALHOST:true    # http://localhost:8787
```

None of these needs a Cloudflare account or the network (after `npm ci`).
Then open the built site with `?api=http://127.0.0.1:8787`.

- `server/test/accounts.test.ts`: accounts, hashing at rest, nicknames and
  the filter, recovery, device keys, CORS, per-address limits.
- `server/test/simple-requests.test.ts`: the key in the body of a simple
  request on every keyed route (and the bad keys refused), a foreign or
  `null` origin refused before any D1 call, no cookie, sign-out, a new
  recovery code, Google's nonce and a table seat under the body's key, reads
  as POST on the read limiter, the body's size and bad JSON; and the old
  forms refused: a key in the header alone (valid or revoked) is no key, the
  body's key is the one read, GET reads and the PUT nickname are 404, and so
  are a finish, a join and a resume by path, which spend and seat nothing;
  an old page's preflight gets no allowed methods or headers, another
  site's 403.
  The rest of the suite sends the body form too (`call()` in
  `server/test/helpers.ts`, all but a GET).
- `server/test/body-routes.test.ts`: the run ticket, the room code and the
  table id in the body (`proto::RUN_FINISH_PATH`, `TABLE_JOIN_PATH`,
  `TABLE_RESUME_PATH`): the key asked before the ticket, bad tickets,
  `daily_limit`; a join by code (a seat, unknown and malformed codes,
  removed, full, the wrong game) and wrong codes counted per address; a
  resume and `not_seated`; bad table ids refused before any limit.
- `server/test/runs.test.ts`: tickets (once only, expiry, ownership), every
  refusal, the server's clock, the points rule, new best, per-account and
  per-address limits, the daily cap across midnight in Vietnam.
- `server/test/leaderboard.test.ts`: the week boundary (a run a minute before
  Monday counts for last week), ordering and ties, own rank outside the top
  50, the 60 s cache (another viewer's `me` never shown, dropped on a change
  in the isolate, never across the Monday boundary, a read in flight kept to
  its own rows and never cached past a change), the rank cap and the rows
  its count reads however many tie, the week's 1,000th row (no count behind
  it, the exact rank level with it or above, kept past the 60 s and a change,
  fetched again once it has moved, never replaced by a late weaker fetch, an
  answer when the fetch fails, 3 rows a capped view once known), the count
  ahead of a position kept 5 minutes (3 rows for the same position
  again, the time reached part of the key, kept past the top 50's 60 s and
  past other players' runs, the player's own run counted afresh, counted
  again after 5 minutes), a top-50 viewer ranked from the list (the card
  equal to the highlighted row after another isolate's run), one fill and
  one count for views that miss together and none kept that failed, shared
  work that never settles or outlives its request, the top 50 dropped by a
  run that commits or reports an error after it may have been applied and
  kept for one replayed, refused or rolled back, the budget for fresh rank
  counts (metered from 200 rows; the account's, the address's and the day's
  budgets, each refusing without a write, the day's on its first count too,
  with the reads a refusal costs (none past the account's, 7 or 8 past
  another); the board's writes within its share of the tables' D1 tally,
  so board views alone never close the tables; forty accounts at their own
  hourly budget within the address's;
  no hourly window moved back by a request from the hour before; the
  tables' D1 tally equal to what the budget wrote; the address's budget
  taken atomically by five accounts at once; a cheap count's rank kept, and
  a newer count's rank kept when an older count settles last; the
  last rank this week, or none, marked not fresh; views that
  miss together admitted once; a failed count's rows given back; a failed
  admission answering not fresh, writing nothing, and logged; the
  fetch of the 1,000th row charged; `RANK_BUDGET_TEST`), the read limit,
  the daily clean-up and its cron.
- `server/test/coins.test.ts`: the daily bonus and top-up (once a day, even
  for two claims at once), coins from runs within their cap and apart from
  points, no send/buy/sell routes, the ledger append-only and the balance
  never below 0, stakes held all or none, zero-sum settlement at most once,
  tier and daily loss caps, refunds on abort and of stale hands.
- `server/test/google.test.ts`: ID token verification with keys made in the
  test (valid, wrong audience, issuer, expired, not yet valid, forged,
  unknown key, wrong algorithm, tampered), linking (a spent D1 quota is a
  503, not `link_conflict`), the second-device switch
  with no loss, one Google account per game account, sign-out.
- `server/test/quota.test.ts`: the free plan's daily-limit texts (D1's
  reads and writes with or without `D1_ERROR`, through `cause`; the four
  Durable Object ones) told apart from every other error, the storage-size
  ones included; the reset at the next 00:00 UTC.
- `server/test/daily-limit.test.ts`: the Worker's `503 daily_limit` (with
  `resetsAt`, `Retry-After` and CORS) for D1's spent writes and reads, a run's
  finish a 503 and never the replay's 409 (even for an error that names
  both, while a plain CHECK is still a 409), the health check without D1,
  other errors still 500, every table route when a table or the lobby
  cannot run, a table's own `daily_limit` passed on while its `busy` stays
  `busy`, and a table's socket answered by the Worker and closed with 4006.
- Rust: `src/online.rs` tests `OnlineLedger` against a scripted fake server
  (no server, online, refused, unreachable, the board, another account), and
  that the server's points constants, game list and nickname letters match
  the game's.
- `scripts/check.sh` runs the server tests as its `server` step (skipped with
  a message when Node.js is missing) and `tools/harness/online.js` as its
  `online` step: the arcade in Chromium against a local `wrangler dev`.
- The tests never depend on the real date. They call the Worker at `NOW`
  (Monday 30 November 2026, 10:00 in Vietnam: `server/test/helpers.ts`), and
  every card table in a test starts its clock at `NOW` too
  (`server/test/worker.ts`, the tests' entry module), so a table and the
  accounts, days and caps the test set up agree. A test that needs the real
  clock uses it only for real-clock things (alarms, elapsed time). To check
  this, run the suite with the real clock moved: `TEST_CLOCK=+400d npx vitest
  run` (400 days on), or `TEST_CLOCK=2035-01-07T16:59:40Z npx vitest run`
  (every test file starts there: 20 s before Monday 00:00 in Vietnam; an
  instant in the past is refused). It moves `Date.now()` inside workerd, and
  the Durable Objects' alarms with it, so they still fire on time
  (libfaketime hangs workerd). `scripts/check.sh` does not run it: it would
  double the server step.
- Every test reaches a card table only through `server/test/seams.ts`:
  `snapshot` (a copy of its state, with its clock, write count, alarm,
  storage, the hand, what a player sees, the table's actions this minute
  and a player's message counts), `patch` (edit the state, saved
  or not), `seeds` (the deals), `timers` (bot moves), `clock` (skew, hold,
  release), `dropAlarm` (the pending alarm removed), `drained` (the events
  it took in, handled), `vars` (bindings), `writes` (storage writes while
  something runs), `ioTimeout` (how long a D1 or lobby call may take),
  `failStorage` and `restoreStorage` (storage calls failing as a spent
  quota does, and back), `dailyStop` (a daily-limit stop's end, whether
  the table reads its state again, whether that read voids a hand in play
  (`voidPending`), and whether an alarm has come in since the instance
  began or the table last stopped (`byAlarm`)), `reload` (that read),
  `alarmNow` (the alarm handler, now), `chatHistory` (the chat lines kept
  in memory), `messageFromStandIn` and `closeOfStandIn` (a message, or a
  close, from a socket that is not the table's own), `legalMoves` (the
  moves the rules allow a seat now) and `drawSeeds` (seeds from the
  table's own source, as its next deals would draw them) and
  `internals`, which marks a test that still reads or replaces the engine's
  own fields: each such call needs a test hook in the engine's test build
  when the table moves to Rust
  ([ADR 0007](adr/0007-rust-core-thin-typescript-shell.md)). The helpers
  in `server/test/tables-helpers.ts` (`skew`, `advance`, `plainDeals`,
  `privateRoom`, `deal`) are built on the seams, and `inside`, the one call
  into a table, is private to `seams.ts`. `runDurableObjectAlarm` and
  `evictDurableObject` stay as they are.

### Wire fixtures

A recorded copy of what a page and the server say to each other, so that a
change meant to keep the wire as it is (typed messages, the table engine in
Rust: [ADR 0007](adr/0007-rust-core-thin-typescript-shell.md)) can prove it.

**The goldens.** `server/test/wire.test.ts` plays seventeen scenarios through the
same helpers as every other test, and each is kept as
`server/test/fixtures/wire/<scenario>.jsonl`:

| Scenario | Covers |
| --- | --- |
| accounts | a guest account, `/v1/me`, nickname (kept, refused), recovery as typed (spaces, lower case), a wrong code, a new code that signs out the old key, sign-out refused to a guest, no key, an unknown key, `/v1/health` |
| runs | a ticket, a finish, the same ticket again, an unknown game, a score no run can make, the board with and without a key |
| Tiến lên quick join | the wait, bots fill, a full hand against bots, PLAY AGAIN |
| Tiến lên private room | a wrong code, a code in lower case, auto-finish off, practice points, rule options, a bot seat, a guest's START, rules and kick refused, the host's kick (close 4004, no way back: 403), a full hand with two people (each told only their own weekly points, `result.earned` and `result.points`), setup, START again |
| Tiến lên chat | chat (cleaned), too soon, too long, not text, reactions (and a bad one), a sticker, a throw, the chat log on coming back, chat and fun turned off, a guest's `chatcfg` refused, leaving (close 1000) |
| Tiến lên refusals and closes | a frame that is not JSON, an unknown message, out of turn, a stale ply, bad cards, a second tab (4001), a used ticket (403), too many refusals (4008), too large (4009) |
| Tiến lên reconnect | the socket closes mid-hand, the seat goes offline, its turn is played for it, resume brings back the same seat and hand |
| Poker quick join | the wait, bots fill, a full hand against five bots |
| Poker private room | join by code, practice chips and blind, a bot seat, rule options refused, a full hand with two people and a bot, a sticker, PLAY AGAIN from both |
| Poker reconnect | the socket closes mid-hand, resume brings back the same seat and cards |
| Tiến lên alone in a room | the host's refusals before a hand (`not_playing`; `not_now` for auto-finish, chat and fun turned on; `already`, the one refusal with no `for`), a seat that does not exist, an empty chat line, every bot seat emptied, START with one at the table (`too_few`), the room closes (4002) |
| Tiến lên two people | no bots (`seated` 3); the rules' refusals (`cannot_pass_lead`, `not_in_hand`, `not_a_combination`, `must_include_lowest`, `does_not_beat`, with two cards sent up); a third on the waiting list (`"seat":-1` and `waiting` in the join, `you` -1, `seats[].next`, a sticker refused `not_seated`, leaving); the leader keeps the lead; auto-finish (`hand.auto`, `last.auto`: three pairs in a row); PLAY AGAIN from one (`ready`); both told their weekly points (`result.earned`, `result.points`) |
| Tiến lên won outright | coins at stake (`TABLE_STAKES` on): two stakes held, a new account that cannot stake (`stake.reason`), a deal won outright (`result.instant`, no play) and settled in the same event (`result.coins`, `staked`, `stake.mine`); its winner, at the table, told their weekly points (`result.earned`, `result.points`) |
| Tiến lên public table | chat refused at a public table, a move before the deal, a hand cut short (`aborted: "too_long"`: the seven keys of an aborted result), resuming a public table, too many messages (4008) |
| Tiến lên closed at the deal | signed out (4003) after a new recovery code, whose old key's socket is refused (401), the day's hands (4005, then 429 `daily_hands` on a join), the tables full (4006, then 429 `tables_full`) |
| Poker heads-up | two people, no bots; the rules' refusals (`cannot_check`, `nothing_to_call`, `bad_raise`) and a `play` at a Poker table; a raise, an all-in (a stack of 0) and a fold; in the results a full room (409 `table_full`), a code joined as Tiến lên (409 `wrong_game`) and a resume with no seat (404 `not_seated`); a hand cut short (`hand: null`) |

Not covered by a golden, and why:

- Not reachable over the wire: close 4000 (every socket gets its attachment
  as it is accepted, and a table closes its sockets before it drops its
  state); the refusal `hand_over` (a finished hand goes to the results in
  the same event); `no_table` and `refused` (fallbacks for an answer of the
  rules with no name); the socket's 403 `removed` (a kick deletes the
  account's tickets, and a join refuses the account first); the table's 426
  (the Worker checks the upgrade first).
- Reachable only at a cost no step needs, more hands or tens of KB of state
  for one value: `busy` (31 actions in a minute, 41 seat changes, or the
  room's chat cap); `table_full`, `too_many_tables` and `removed` for PLAY
  AGAIN (a connected player who lost the seat, two hands without a move);
  `raise_not_open` (a short all-in that does not reopen betting);
  `no_finish_on_twos`, and a bomb (`last.chop`), which need a seed that
  deals one; `rate_limited` on any route.
- Kept in the TypeScript shell
  ([ADR 0007](adr/0007-rust-core-thin-typescript-shell.md)): a table's queue
  and its time limits. Its 503 `busy` on the socket route, and the 1013
  close, which never reaches a client, are checked by
  `server/test/table-timeouts.test.ts`.
- The hard stop in the middle of a hand (`aborted: "tables_full"`, then 4006
  in the same event): it belongs in a scenario of its own.
- `too_fast` (a message dropped past a socket's 12 in 10 s) and the close
  for a second window past 12 within a minute. The one recorded burst, 37
  pings at a public table, never gets `too_fast` (pings are always
  answered) and stays in one window, so it is closed only at the 37th;
  `server/test/between-hands.test.ts` ("repeats and the socket limits")
  checks each case.
- Poker's chat, reactions, throws, setup, kick and closes: the same code as
  the recorded Tiến lên ones; only the view differs, and every Poker phase
  is recorded.
- Side pots: the Poker view has one `pot`, and `contributed` per seat.
- A play of more than one card that a person sends and the table accepts:
  bots' pairs, runs and straights, and auto-finish's three pairs in a row,
  are recorded.
- What only the Worker answers: OPTIONS (204), a foreign origin (403), the
  socket route's own 400 and 403, an unknown route (404), a body too large
  (413), `bad_json`, `bad_game`, `bad_seats`, `bad_room`, `bad_table`,
  `nickname_refused`, `too_many_tables` and `too_many_rooms` on a join,
  `no_table` and `no_code` (503), a 500, the runs' other refusals, Google
  sign-in (its tokens are signed with a key made fresh each run), the coins
  routes, and every response header (none is recorded; no client reads
  one); and the lobby's Durable Object calls (not on the wire).

**Format.** One JSON object per line. The first line names the scenario.
Then what the client side did, in order, each with its `step`:

- `control`: what a replay needs besides the wire: the clock held at the
  tests' `NOW`, table alarms run only by a step, the share links' base
  (`https://share.test/?room=`, set for these scenarios, so a change of a
  link's scheme or host fails), a table's clock moved (`skew`, with `alarm`
  when its alarm then ran), deals from fixed seeds (`deals: "plain"`:
  `plainDeals` in `server/test/tables-helpers.ts`; `deals: "outright"`, the
  first seeds that deal an outright win), stakes off, an account made old
  enough to stake (`account: "aged"`), the day's hands of a fresh account set
  (`handsToday`), the day's writes at all tables set and put back
  (`tableWritesToday`);
- `req` and `res`: an HTTP exchange (`route`; `at`, the request's clock less
  `NOW`; the address, `auth` (the bearer key: null, since the suite sends
  the key in the body), the origin; `status`);
- `open`: a socket opened with its ticket; `up`: a frame the client sent;
  `close` with `by: "client"`.

Then, socket after socket, what the server sent on it, in order: `down`
frames, and `close` with `by: "server"`, its code and reason. A body or frame
is `frame` when it is JSON that gives back the same bytes when written again
(`JSON.stringify`), and `payload` (the text as sent) otherwise. The order
between two sockets is not kept: it is not part of the protocol. A golden is
therefore what running its scenario again must give, not a tape that stands
on its own: the seeds are named, not written, and a server frame does not say
which step caused it.

Values made at random are replaced by numbered placeholders in order of first
use, found by where they appear, never by what they look like, so the
replacement cannot depend on the value drawn: `<key:N>` device keys,
`<recovery:N>` recovery codes (`<recovery:N:typed>` when typed another way),
`<id:N>` the value of an `"id"`, `<ticket:N>` the value of a `"ticket"`, a run
ticket in `/v1/runs/…/finish` and a socket's `?ticket=`, `<table:N>` the
random part of a public table id, `<room:N>` a room code (`:typed` in lower
case, in a `/rooms/` path or a body's `"code"`), `<hash:N>` a 64-hex hash, `<ip:N>` addresses. Nothing else is
replaced: hosts and schemes are kept as sent.

**Same bytes every run.** `Date.now()` is held at `NOW` in the scenarios, so
every table clock reading is exact; alarms are held in memory instead of set,
and run only when a step runs them (`advance`); deals come from fixed seeds and bots move at
once on the table's clock; a socket's messages are known to be handled (a
`ping` and its `pong`), and a close the server sends known to have arrived,
before another socket or a step acts; a scenario ends with the table waiting
for a person, or with every socket closed. Every scenario uses fresh
accounts, so a counter of one account is set and left; a scenario that moves
a counter every table shares (the day's writes) puts it back. A control line
names the value set, never one found, which would depend on the order of the
tests. The recordings were byte-identical over
repeated runs, alone (`-t`), in the whole suite and on a loaded machine.

**Commands.** `scripts/wire-fixtures.sh` records the goldens again over the
old ones, then removes any no scenario wrote (review the diff before
committing it). `scripts/wire-fixtures.sh --check` (the
`server` step of `scripts/check.sh`) runs the scenarios against the goldens,
fails on one no scenario wrote (or a file that is not `.jsonl`), and scans
them for anything that must not be published: a device key, a JSON Web
Token, a recovery code, a table id, a room code, an id or ticket left as it
was, a random-looking token, a hex digest, a UUID, an email address, a long
number (a Google account id), an address, a host other than loopback or a
reserved test name (`.test`, `.example`, `.invalid`), a `workers.dev` or
`pages.dev` host, or a live host name (from `server/wrangler.toml`,
`server/src/tables/config.ts` and `web/arcade_net.js`); it names the kind and
the line, never the value. A golden that differs fails its scenario, with the
first line that differs (once what the server says now has passed the same
scan). Both modes first run `server/test/wire-fixtures.self-test.mjs`
(`node --test`): a share link keeps its scheme and host, ids and tickets are
replaced whatever their letters (a seeded loop of 20,000), and the scan
catches a planted value of every kind above. `cargo test -p proto` reads
every `up` frame of the goldens: `proto::ClientMsg` must write each one back
byte for byte. A frame that is malformed on purpose needs a line in that
test's list (`MALFORMED` in `crates/proto/tests/client_msg.rs`), and so does
a chat text that `JSON.stringify` escapes differently: a tab or a line break
is `\t` or `\n` in a golden, `\u0009` or `\u000a` from `ClientMsg`. It also
flattens every `down` frame and `res` body into `key=value` lines as
`web/arcade_net.js` does, checks the text against that file's own `flatten`
(run in Node, which the test needs), and reads it with `proto::Fields` as the
client's old reader did.

**Other recordings, not goldens.** `WIRE=all npx vitest run` also writes what
every other test says to `harness-out/wire/tests/` (git-ignored), with the
real-time readings of the table clock (`startsIn`, `turnLeft`, a chat's
`at`) as `"<ms>"` and any origin but loopback as `<site:N>` (their share
links use the live site's base). These do not repeat byte for byte: some tests deal from
random seeds, let bots move on real timers or let alarms fire on their own,
or end while a frame is in flight. `WIRE=record` with
`tools/harness/online.js`, `reconnect.js` or `end-of-hand.js` writes what each
page says, from the real client, to `harness-out/wire/harness/` (only
against a server on loopback); a local
`wrangler dev` deals from random seeds and runs on the real clock, so these
are samples of the real client's frames, not goldens.

## Provisioning and deploy

For the owner, once. Nothing here touches `tropicalphim.com` or its DNS:
the Worker is served on the free `workers.dev` subdomain.

### 1. Cloudflare: database and Worker

```sh
cd server
npm ci
npx wrangler login                      # or export CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID
npx wrangler d1 create neon-arcade      # prints database_id = "<uuid>"
# keep that id out of the repository: put D1_DATABASE_ID=<uuid> in an env
# file of your own, outside the repository, and load it before a deploy
cd ..
D1_DATABASE_ID=<uuid> scripts/deploy-api.sh   # builds src/core.wasm, applies the migrations, publishes the Worker;
                                              # prints https://neon-arcade-api.<your-subdomain>.workers.dev
curl https://neon-arcade-api.<your-subdomain>.workers.dev/v1/health   # {"ok":true}
```

**The database id is not in the repository.** `server/wrangler.toml` holds
a placeholder (`00000000-0000-0000-0000-000000000000`; the PoC's ends in
`1`), which is all that local development and the tests need.
`scripts/deploy-api.sh` takes the real id from `D1_DATABASE_ID`, and
`scripts/deploy-api-poc.sh` the PoC's from `D1_DATABASE_ID_POC`. Each
writes a copy of the config with the id on its placeholder's line
(`server/wrangler.deploy.<random>.toml`: a name of its own, readable by
its owner only, git-ignored, removed when the script ends) and passes it
to every wrangler call with `--config`; the pinned wrangler has no
environment substitution in its config file. A bare `npx wrangler deploy`
or `d1 migrations apply --remote` from `server/` would name the
placeholder, not the database: deploy with the scripts. Cloudflare
refuses such a deploy: on 2026-12-18 a bare `wrangler deploy --env poc`
with the placeholder got "D1 binding 'DB' references database ... which
was not found [code: 10181]", and the PoC Worker kept running.

**What a script checks before it deploys anything**
(`scripts/deploy-api-d1.sh`, the same code for both):

| Check | Stops |
| --- | --- |
| The variable holds a database id | a missing variable, a placeholder, anything that is not an id |
| The two variables do not hold the same id | one id pasted on both lines of an env file |
| The tracked config holds the placeholder on exactly one line, a `database_id` line | an id pasted back into the file; a second line that would carry the id somewhere else, such as a Worker variable |
| Cloudflare says the id is the account's database named `neon-arcade` (the PoC script: `neon-arcade-poc`) | the two values swapped, which would run production's Worker on the PoC's database or apply an unmerged migration to production |

The last check runs `wrangler d1 list --json` before the migrations; its
answer is read and never shown. The first three need no wrangler call.

A D1 id is not a credential: it does nothing without an API token for the
account. It is kept out as an infrastructure id a public repository has no
need to show. The ids used until 2026-12-18 are still in this repository's
history, which was not rewritten.

**A deploy's output is not for public places.** The scripts never print
the id, but wrangler does: it shows the id on the terminal when it applies
migrations (masked in the Jenkins log, below). Do not paste a deploy's
output into an issue, a pull request or a chat. Wrangler also writes every
message to a log file, by default under its own config folder; the scripts
send it to a temporary folder they remove (`WRANGLER_LOG_PATH`). A wrangler
command run by hand writes no log file with `WRANGLER_WRITE_LOGS=false`
before it, which the scripts' own hint uses.

Wrangler asks before it applies migrations. Answering "no" skips them and
the script goes on to publish the Worker: to stop a deploy, press Ctrl-C.

`scripts/deploy-api.sh` builds `core.wasm` again before every deploy: a
Worker bundled with one built before a change to the rules
interface refuses it (`core.wasm speaks interface …`) at the first card
table, while `/v1/health` still answers. The first `wrangler deploy` on an
account without a `workers.dev` subdomain asks you to pick one. No secret
needs to be set: the salt for address hashes is made by the Worker on first
use and kept in D1.

### 2. Turn it on in the game

Put the URL in `web/arcade_net.js` (`var API_BASE = "https://neon-arcade-api.<subdomain>.workers.dev";`),
commit the URL (never the database id) on a branch, open a pull request, and
merge it: Jenkins deploys the site as usual. To turn the server off again,
set `API_BASE` back to `""`.

### 3. Jenkins (optional, for later deploys of the Worker)

The `Deploy API` stage in the `Jenkinsfile` runs `scripts/deploy-api.sh`
(D1 migrations, then `wrangler deploy`) after the site's deploy, on `main`
only, and **only when the job's environment has `DEPLOY_API=true`**. Until
then it is skipped. To enable it:

1. Give the `cloudflare-api-token` credential's token two more permissions:
   Account, Workers Scripts: Edit, and Account, D1: Edit (Cloudflare
   dashboard, My Profile, API Tokens, edit the token).
2. In Jenkins, Manage Jenkins, Credentials: add a credential of kind
   Secret text with the ID `d1-database-id`, holding the production
   database's id. The stage binds it as `D1_DATABASE_ID`, and Jenkins masks
   it in the build log. Do this before the next step: with `DEPLOY_API` on
   and no such credential, the stage fails.
3. In Jenkins, Manage Jenkins, System, Global properties, Environment
   variables (or the job's own configuration): `DEPLOY_API` = `true`.

`scripts/deploy-api.sh` refuses to run without `D1_DATABASE_ID`, and
when `server/wrangler.toml` sets `REQUEST_SPLIT`: the split of the
account's Durable Object requests is chosen in code (`REQUEST_SPLIT` in
`server/src/limits/budgets.ts`, `docs/online-tables.md`), never by a
variable. A Worker secret of that name would switch it too, so the
deploy's runbook checks `wrangler secret list` for it.
`scripts/test-deploy-api.sh` tests it and `scripts/deploy-api-poc.sh`
against a fake wrangler, every check in the table above for both: the id
reaches wrangler only in the generated config, on one line; the tracked
file is not changed; neither the id nor Cloudflare's list is printed; and
wrangler's log file is in a folder that is gone afterwards.

### 4. Google sign-in (optional)

In the Google Cloud console (console.cloud.google.com), with any Google
account:

1. Create a project (top bar, project picker, New project), e.g.
   "Neon Arcade".
2. **APIs and services, OAuth consent screen** (Google Auth Platform,
   Branding): app name "Neon Arcade", a support email, the app domain
   `arcade.tropicalphim.com` (home page `https://arcade.tropicalphim.com`),
   the authorised domains `tropicalphim.com` and `pages.dev`, a developer
   contact email. Audience: External. Scopes: only the defaults (`openid`,
   `email`, `profile`; the server reads none of them except the subject).
   Publish the app (Audience, Publish app) so it is not limited to test
   users; basic sign-in scopes need no Google verification.
3. **Credentials** (Clients), Create credentials, **OAuth client ID**,
   application type **Web application**, name "Neon Arcade web".
   **Authorised JavaScript origins:** `https://arcade.tropicalphim.com` and
   `https://neon-arcade-f2w.pages.dev` (add `http://localhost` and
   `http://localhost:8080` to try it locally). No redirect URIs are needed.
   No client secret is used.
4. Copy the client id (`<number>-<id>.apps.googleusercontent.com`) into
   `server/wrangler.toml` (`GOOGLE_CLIENT_ID = "..."`) and
   `web/arcade_net.js` (`var GOOGLE_CLIENT_ID = "...";`). It is not a
   secret. Deploy the Worker and the site. **Done** for project
   `navora-499714`; a Rust test keeps the two copies equal.
5. Make sure the consent screen is **In production** (Audience, Publish
   app), not Testing: in Testing only the listed test users can sign in.

## Ready for the card game

How an online Tiến lên table (four seats, bots in empty seats) will plug
into this, without changing what exists:

- **A Durable Object per table** (`class CardTable`, SQLite-backed, which the
  free plan allows), addressed by `idFromName(tableId)`. The Worker routes
  `GET /v1/tables/<id>/socket` (a WebSocket upgrade) to it after the usual
  auth: the page sends the device key (in the first message, or a short-lived
  ticket from `POST /v1/tables/<id>/join`, since browsers cannot set headers
  on WebSockets), the Worker resolves it to the account id with the same
  `device_keys` lookup, and passes the account id and nickname to the object.
  The object never sees the device key.
- **The object holds the game state** (deck, hands, turn, seats) in its own
  SQLite storage, so a table survives an eviction and a reconnect. It uses
  the **WebSocket Hibernation API** (`ctx.acceptWebSocket`), so an idle
  table costs no duration, and an **alarm** for turn timers and for bots.
  The tables count every incoming WebSocket message as one of the 100,000
  requests a day; outgoing ones are free: a 4-player hand is about 100.
- **The rules come from the game's own Rust crate** (the `crates/cards`
  workspace crate being written alongside, with no macroquad dependency),
  compiled to `wasm32-unknown-unknown` and imported by the Worker as a
  WebAssembly module (Wrangler bundles `.wasm` imports;
  `import rules from "./core.wasm"` and `new WebAssembly.Instance`). The
  server and the browser then run the same rules: the browser for showing
  legal moves, the object as the authority that deals, checks every move and
  plays the bots. Nothing found rules this out on the free plan: the
  uncompressed script limit is 64 MiB with no compressed limit, memory is
  128 MB per isolate including WebAssembly, and startup must finish within
  1 s (instantiating a small rules module is far inside that). The one
  constraint to design for is **10 ms of CPU per request on Workers Free**
  for the Worker that routes; the object itself has a far larger CPU budget
  per message (30 s by default, reset by each message). So the bots' search
  must run inside the object, not in the routing Worker. The crate needs a
  small C-like interface (deal from a seed, legal moves, apply a move, bot
  move) or `wasm-bindgen`-free exports, as the game already does for
  miniquad.
- **Coins:** a table that plays for coins calls `holdStakes` when a hand
  is dealt, `settleHand` when it ends and `refundHand` when it is abandoned
  (a player leaves for good, the object fails), with the hand's id as the
  reference (see [Coins are not money](#coins-are-not-money)). The
  object's own storage records which hands it has open, so after an
  eviction it refunds or settles them; the daily clean-up refunds any it
  missed. Bots never stake coins.
- **Chip dumping must be solved before tables play for coins.** Zero-sum
  settlement plus a free daily floor lets one person feed coins from many
  puppet accounts to a main account by losing on purpose (the security
  review showed 5 puppets giving 3,000 coins), which in effect moves coins
  between players. Planned, all before coin tables ship: a minimum account
  age and number of finished runs to sit at a coin table; top-up coins
  marked as not stakeable (only coins earned by play, the daily bonus and
  challenges can be staked); a cap on net coins moving between any two
  accounts per day and per week; random seating with no choosing
  tablemates; and flags for accounts that keep losing to the same
  opponent, reviewed before their coins count.
- **Points (built for Tiến lên, on in production through `TABLE_POINTS`):** when a hand ends,
  the object banks it in D1 itself (it has the same `DB` binding): for each
  person who earned, a `hand_points` row and the same account and week as
  `finishRun`, without a ticket (the server saw the whole game), under the
  offline rule and the same daily cap ([ADR 0009](adr/0009-online-hands-earn-weekly-points.md);
  `docs/online-tables.md`, "Weekly points"). The points show on the same
  weekly board; `POST /v1/leaderboard` with `{"game": "tien_len"}` could
  add a board of its own. Poker earns none yet.
- **Fairness:** a server-run game cannot be forged from the browser. What is
  left is collusion between players at one table and many accounts, which
  table matchmaking (random seats, no choosing tablemates for ranked play)
  and the per-account caps limit.
- **Table timeouts:** the object refunds a hand it gives up on at once
  (`refundHand`), not only through the daily clean-up, so stakes are not
  held for hours. Counting stakes as losses until settled means at most two
  gold hands at a time within the daily loss cap; tune the tiers and the cap
  together (`coin_settings`). `coin_holds` is indexed by account for "is
  this player already staked".
- **Lobby:** a `GET /v1/tables` list (or a matchmaking queue in one more
  Durable Object) and a `POST /v1/tables` to open one; seats filled by bots
  after a short wait.
