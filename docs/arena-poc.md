# The Arena PoC: three facts to measure before the first game service

A runbook for the owner. It settles the three facts that
[`docs/game-services.md`](game-services.md) lists under "Not verified", and
measures the awake time of one scripted match.

**This branch is not merged and deploys nowhere by itself.** The kit is a
measurement room, not the game. Production is not touched: no change to
`server/wrangler.toml`, to `server/src`, to a route or to a migration.

## What Cloudflare's docs settle, and what they leave

Read on 2026-12-20.

### 1. How incoming socket messages count against 100,000 Durable Object requests a day

**Not settled by the docs.**

- The [pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/)
  gives the Free plan "100,000 / day" requests, and the ratio in a footnote
  of the paid column: "For compute requests billing-only, a 20:1 ratio is
  applied to incoming WebSocket messages to factor in smaller messages for
  real-time communication. For example, 100 WebSocket incoming messages
  would be charged as 5 requests for billing purposes. The 20:1 ratio does
  not affect Durable Object metrics and analytics, which reflect actual
  usage." No sentence says which count the Free plan's daily limit uses.
- The same footnote settles two smaller things: "A request is needed to
  create a WebSocket connection. There is no charge for outgoing WebSocket
  messages, nor for incoming WebSocket protocol pings."
- The [metrics page](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/)
  says where the messages show: "If a WebSocket connection uses WebSocket
  Hibernation, incoming WebSocket messages are instead represented in
  `durableObjectsInvocationsAdaptiveGroups`."

So the analytics show every message, by Cloudflare's own word, whatever the
limit counts. **Only a number shown against the limit can settle it**, or
Cloudflare's answer in writing ("What the analytics cannot tell", below).

### 2. Whether calls between the platform and a game service count against 100,000 Worker requests a day

**Settled for the paid plan, not said for the Free plan.**

- The [Workers pricing page](https://developers.cloudflare.com/workers/platform/pricing/#service-bindings):
  "Requests made from your Worker to another worker via a Service Binding do
  not incur additional request fees." Its example is "billed as: One request
  (for the initial invocation of Worker A)". The box under it reads "Only
  available on Workers Standard pricing", and the
  [limits page](https://developers.cloudflare.com/workers/platform/limits/#daily-requests)
  says only: "Accounts on the Workers Free plan have a daily request limit
  of 100,000 requests".
- A call to a room through a Durable Object binding is not a Worker request
  at all: it is a Durable Object request, one for each `fetch` ("Includes
  HTTP requests, RPC sessions, WebSocket messages, and alarm invocations").
  That is settled, and it is the route recommended below. What is left
  open is the other direction, the room calling the platform through a
  service binding: about 10 calls a round.
- The same page settles the socket's cost to the platform: "WebSocket
  connections made to a Worker are charged as a request, representing the
  initial `Upgrade` connection made to establish the WebSocket. WebSocket
  messages routed through a Worker do not count as requests."

**It does not need settling before the room is written.** Budget those
calls as counted: 10 a round at 225 rounds a day is 2,250 of 100,000, about
2 %. The measurement is cheap, so it is in the kit.

### 3. Whether a player's socket can end in a Durable Object of another Worker

**The docs name both halves, and no sentence joins them. Proved locally,
by both routes.**

- The [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#durable-objects)
  gives a Durable Object binding `script_name`: "The name of the Worker
  where the Durable Object is defined, if it is external to this Worker."
- The [service bindings page](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/):
  "You can deploy a Worker that is not reachable via the public Internet,
  and can only be reached via an explicit Service binding that another
  Worker declares."
- The proof is `server/test/arena-poc.test.ts`, in the server's suite: two
  Workers in the Workers runtime, a socket opened on the platform's routes
  and answered by the Arena PoC Worker's room, through the cross-script
  binding and through the service binding, and both routes reaching the
  same room. The driver did the same over real sockets against a local
  `wrangler dev` of the two Workers.
- Left for the PoC run: one socket by each route on Cloudflare itself,
  where the Arena Worker has no address at all. It costs 3 Worker requests
  and 4 Durable Object requests.

**Recommended: the cross-script binding (`script_name`).** It is the path a
card table's socket takes today (`tableSocket`), with one more word in the
binding. Every call from the platform to a room is then a Durable Object
request, which the docs count plainly, and no Worker in between runs for
it. The service binding adds a Worker invocation to every socket and call,
needs a `fetch` handler in the game service that maps a room's name to its
object a second time, and its count on the Free plan is the open point
above. Keep the service binding for the one direction that needs it: the
room calling the platform.

## Does fact 1 need settling at all? Yes

**A round sends more than the plan's 1,000 messages.** 40 rounds of the
bots in `crates/arena`, with an input sent only when it changes and at
most one message a tick:

| A client sends at most one message every | Mean a round | Most in a round |
| --- | --- | --- |
| tick (50 ms) | 1,330 | 1,982 |
| 2 ticks (100 ms) | 1,056 | 1,571 |
| 4 ticks (200 ms) | 813 | 1,225 |

That is 4.2 changes a second for each seat still in play. Bots are not
people, so it is a stand-in until real rounds are counted. Add about 100
hash reports (four clients, one every 5 s) and about 20 other requests.

| | A round | Arena's 30,000 requests a day | Arena's 3,500 GB-s a day |
| --- | --- | --- | --- |
| 1 to 1 | about 1,450 (2,100 when all four last to the clock) | **about 20 rounds** (14 to 28) | about 225 rounds |
| 20 to 1 | about 95 (125) | about 315 rounds | **about 225 rounds** |

**At 1 to 1 the design is not enough for the target.** 20 rounds are 80
seats a day: one online round a day for a tenth of 500 to 1,000 players,
or three rounds each for about 30 of them. At 20 to 1 duration binds
first, at about 225 rounds or 900 seats. The answer moves the plan by a
factor of 11, so it is worth the run. Two levers exist whatever it says: a
client that sends at most every 2 or 4 ticks (21 % or 39 % fewer messages,
for up to 50 or 150 ms more delay on an input), and Arena's share of the
100,000.

## The kit

| | |
| --- | --- |
| `services/arena-poc/src/index.js`, `wrangler.toml` | The Arena PoC Worker, `neon-arcade-arena-poc`: one Durable Object class on the hibernation API, no D1, no secret, no cron, `workers_dev = false`, no route. While its clock runs it sends every socket a packet every 50 ms from a timer in memory, as ADR 0011 has the room do, and it counts what it is sent. It refuses a ninth socket, more than 2,400 ticks and more than 2,500 messages |
| `services/arena-poc/platform.ts`, `platform-bindings.toml` | The PoC platform's side: the routes `/v1/arena-poc/...` in front of the platform's own handler, and the two bindings. Off unless `ARENA_POC` is `on` and the caller shows `ARENA_POC_KEY`; no committed config sets either or names Arena |
| `scripts/deploy-arena-poc.sh` | Deploys both to the PoC. It adds the bindings to its own copy of `server/wrangler.toml`, as `scripts/deploy-api-d1.sh` makes it, and passes the switch and the key on the command line |
| `services/arena-poc/driver.mjs` | Plays the scripted matches and makes the calls. Prints the worst it can cost before it starts and what it sent when it ends; fails if the room did not count every message |
| `services/arena-poc/analytics.mjs` | Reads the three datasets before and after. It asks Cloudflare which fields exist and queries only those |

## Before

1. **Pick a time with room to spare**, not the last hours of a UTC day. All
   readings below are taken inside one UTC day: the limits and the sums
   start again at 00:00 UTC.
2. Set, in the shell and nowhere else:

   ```sh
   export D1_DATABASE_ID_POC=...        # as for scripts/deploy-api-poc.sh
   export ARENA_POC_KEY="$(openssl rand -hex 16)"
   export ARENA_POC_BASE=https://...    # the PoC platform's address, no path
   export CLOUDFLARE_ACCOUNT_ID=...          # for analytics.mjs
   export CLOUDFLARE_ANALYTICS_TOKEN=...     # a token that may read Account Analytics
   ```

   The deploy authenticates as `scripts/deploy-api-poc.sh` does.
   `analytics.mjs` uses `CLOUDFLARE_API_TOKEN` when the other is not set.

3. Check the field names. This reads the schema only:

   ```sh
   node services/arena-poc/analytics.mjs fields
   ```

   It should list `workersInvocationsAdaptive` with `sum { requests
   subrequests errors }` and `dimensions { scriptName }`,
   `durableObjectsInvocationsAdaptiveGroups` with `sum { requests }`, and
   `durableObjectsPeriodicGroups` with `sum { cpuTime }`. Those names are
   in Cloudflare's docs. These are from memory, and the tool leaves out
   whichever does not exist: `durableObjectsPeriodicGroups` `sum {
   duration activeTime inboundWebsocketMsgCount }` (GB-s, microseconds,
   messages), `max { activeWebsocketConnections }`, and the dimensions
   `scriptName` and `namespaceId` on the two Durable Object datasets. **If
   `duration` is missing, the awake time cannot be read this way:** what
   `fields` printed says which field holds it instead. It also prints every dataset named after Workers
   or Durable Objects: one that speaks of billing or usage is worth a look.
4. **Write down what the dashboard shows against the daily limits**, with
   the time: Workers requests today, Durable Object requests today,
   Durable Object duration today. The Durable Objects page has "View
   account-level Durable Objects usage" in Cloudflare's docs; the Workers
   overview and the account's usage pages are the other places to look.
   These numbers, not the analytics, are what can tell 1 to 1 from 20 to 1.
   If the dashboard shows no number against a limit, say so: see "What the
   analytics cannot tell".

## Deploy

```sh
scripts/deploy-arena-poc.sh
```

It publishes `neon-arcade-arena-poc` first, then `neon-arcade-api-poc`
with the measurement routes; every platform call passes `--env poc`. Wrangler
prints the database id on the terminal: do not paste the output anywhere
public.

Check it, at a cost of 3 Worker requests and 4 Durable Object requests.
Each should print the room's answer, `{"t":"hello","sockets":1,"incoming":1}`:

```sh
node services/arena-poc/driver.mjs socket --via object
node services/arena-poc/driver.mjs socket --via service
```

That is fact 3 on Cloudflare. If `--via object` fails and `--via service`
works, the room cannot be reached across scripts and the socket needs the
service route; if both fail, the room lives in the platform's script, as
ADR 0013 says.

## Measure

Take a snapshot before each step, wait 10 minutes after it, then take the
difference. Run the difference again a few minutes later: use it when two
readings agree. Read the dashboard's numbers at the same moments.

```sh
node services/arena-poc/analytics.mjs snapshot ~/arena-poc-before.json
node services/arena-poc/driver.mjs match --via object
node services/arena-poc/analytics.mjs diff ~/arena-poc-before.json
```

Then the same three lines around each of:

```sh
node services/arena-poc/driver.mjs calls --via service
node services/arena-poc/driver.mjs calls --via object
node services/arena-poc/driver.mjs calls --via back
```

Keep, for each step, what the driver printed, what `diff` printed and the
dashboard's numbers before and after: together they are the result.

### The match: 4 sockets, 500 messages each, 120 s

The driver sends 4 socket upgrades and 2,001 incoming messages (2,000 and
one that starts the clock), 4.17 a second for each socket, which is what
the bots send. The room sends 9,600 packets, which are free.

| Reading | If 20 messages count as one | If each counts |
| --- | --- | --- |
| **Durable Object requests against the daily limit** (dashboard) | **grows by about 105** | **grows by about 2,005** |
| `durableObjectsInvocationsAdaptiveGroups`, `requests`, Arena's script | about 2,005 either way, by the docs. About 105 here would itself say 20 to 1 | about 2,005 |
| `workersInvocationsAdaptive`, `requests`, `neon-arcade-api-poc` | 4 | 4 |
| `workersInvocationsAdaptive`, `requests`, `neon-arcade-arena-poc` | no row | no row |
| `durableObjectsPeriodicGroups`, `duration`, Arena's namespace | 15.4 to 17 GB-s | the same |

Closing the 4 sockets may add up to 4 to the request numbers.

**The awake time.** 120 s at 128 MB is 15.36 GB-s, the plan's 15. The
driver prints the room's own clock (`clockMs`, a little over 120,000: a
timer drifts) and its GB-s. Up to 10 s more before the object sleeps would
be 1.3 GB-s; the docs say that wait is not billed. `duration` near 15.4 to
17 confirms the plan. Twice that or more means something keeps the room
awake after the round, and the room must be changed before it is built on.

### The calls: 10 requests to the platform, 20 calls in each

| Step | The 200 calls go | Workers requests against the daily limit grows by | `workersInvocationsAdaptive`, `requests` | Durable Object requests |
| --- | --- | --- | --- | --- |
| `--via service` | platform to the Arena Worker, service binding | **10 if they are free, 210 if they count** | platform 10; Arena 200 if a call shows as an invocation of the Worker called | 0 |
| `--via object` | platform to the room, cross-script binding | 10; 210 only if an object's request were also a Worker request | platform 10; Arena no row | 200 |
| `--via back` | the room to the platform, service binding | **10 if they are free, 210 if they count** | platform 10, or 210 if a call shows as an invocation | 10 |

## What the analytics cannot tell

- **The GraphQL datasets report what happened, not what the limit
  counted.** For the match, Cloudflare says so in as many words. For the
  calls, 200 invocations of the Worker called may be listed whether or not
  the daily limit counts them.
- **So facts 1 and 2 are settled only by a number shown against the
  limit:** the dashboard's usage of the day. If it grows by about 105 after
  the match, the limit counts 20 to 1; by about 2,005, 1 to 1.
- **If the dashboard shows only the same raw count as the analytics, or no
  number against the limit, this run cannot settle fact 1.** What then
  settles it is Cloudflare's answer in writing to one question: "Does the
  Workers Free plan's limit of 100,000 Durable Object requests a day apply
  the 20:1 ratio to incoming WebSocket messages, as billing does?" Until
  then the budgets stay at 1 to 1. It is worth asking now, whatever the run
  shows.
- **Never run the account towards a limit to see where it stops.** A spent
  day stops every live table.
- The run cannot tell how a real round's messages are spread, what a real
  phone sends, or what the judge's replay costs: the room here steps no
  rules.

## What the whole measurement costs

At the worst reading of every step: the two socket checks, one match and
the three sets of calls.

| | Worker requests | Durable Object requests | Duration |
| --- | --- | --- | --- |
| Two socket checks | 3 | 4 | under 1 GB-s |
| One match | 4 | 2,009 | about 17 GB-s |
| Calls, `service` | 210 | 0 | none |
| Calls, `object` | 210 | 200 | under 1 GB-s |
| Calls, `back` | 210 | 10 | under 1 GB-s |
| **Total** | **637** | **2,223** | **about 19 GB-s** |
| With a second match, to confirm | 641 | 4,232 | about 36 GB-s |

No D1 row is written beyond what a PoC deploy's migrations write, and the
room writes nothing to storage. The limits for this work were 2,000 Worker
requests, 5,000 Durable Object requests and 100 GB-s. The driver refuses a
match of more than 8 sockets, 600 messages a socket or 120 s, more than 2
matches a run, and more than 10 requests of 20 calls.

## Teardown

In this order: a script the platform still binds is never deleted
(ADR 0013).

1. Put the PoC platform back. This deploys the committed config: the
   platform's own entry, no Arena binding, no switch, no key.

   ```sh
   scripts/deploy-api-poc.sh
   ```

2. Check that the routes are gone and the platform answers: the first
   prints `{"error":"not_found"...}` with 404, the second `{"ok":true}`.

   ```sh
   curl -s "$ARENA_POC_BASE/v1/arena-poc/pong?key=$ARENA_POC_KEY"
   curl -s "$ARENA_POC_BASE/v1/health"
   ```

3. Delete the Arena PoC Worker, with its Durable Object namespace. Do not
   pass `--force`: if wrangler says another Worker depends on it, step 1
   did not take.

   ```sh
   (cd server && npx wrangler delete --config ../services/arena-poc/wrangler.toml)
   ```

4. `unset ARENA_POC_KEY`, and delete the snapshot files.

## Not checked

- Anything on Cloudflare: every proof above is local, in the Workers
  runtime that wrangler ships.
- `analytics.mjs` against Cloudflare's real API. It was run against a
  stand-in that answers as the docs describe. It only reads.
- That a binding can carry the game's id to the platform, and what one
  `result` call costs in CPU: both still open in `docs/game-services.md`.
