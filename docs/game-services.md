# Game services: contract v1

How the platform and a game service speak to each other
([ADR 0013](adr/0013-game-hub-platform-and-game-services.md)).

**This is a design. Nothing here is built.** No game service exists, and the
platform has none of these calls yet. The first service, the bomb arena, is
written against this page, and three facts it rests on are measured on the
PoC first ("Not verified", below).

## Who is who

| | The platform | A game service |
| --- | --- | --- |
| What | Today's Worker, same name and address | One Worker script per real-time game |
| Holds | Accounts, points, coins, every quota, the weekly board, the card tables, the lobby | One Durable Object class: the game's rooms |
| D1 | The only binding | None |
| Cron | Yes | None |
| Public address | Yes: the one address the page calls | None: no `workers.dev` address, no route |
| Deployed by | The owner (`scripts/deploy-api.sh`) | The owner, before the platform that binds it |

An offline game needs none of this: it is a game id, its limits and the
score-run route (`docs/adding-a-game.md`). A new online card game needs none
either: it goes into the card table class in the platform.

## The path of a player

Unchanged from a card table. The page calls the platform's address and
nothing else.

1. The page sends its device key to the platform.
2. The platform checks the account, the address limits, the lobby's cap and
   the day's budget. It asks the room to admit the player; the room answers
   with a one-use ticket.
3. The page opens the socket on the platform's address with that ticket.
   The platform passes the upgrade on to the room.

A game service never receives a device key or an address. It receives an
account id, the hash of the key and the salted hash of the address, as a
card table does.

## The calls

A room calls the platform; the platform never trusts what is in the message
for who is calling. The game's id comes from the binding the call arrived
on, set in that service's own config, not from the caller's words.

Three calls change something. A fourth only reads.

### `open`: open a round

Before a round starts, once per round.

| Sent | |
| --- | --- |
| `room` | The room's id |
| `round` | A random key the room makes and saves before the round starts. Never the room's code |
| `seats` | Per human seat: the account id, the key's hash, the address's hash |
| `seconds` | The longest the round may last |

The platform, in **one D1 batch**:

- reserves the round's awake time and D1 rows in the day's usage row
  (`table_writes`), and refuses when the game's share of the day is spent;
- counts the round on each account's daily counter;
- reads whether any seat's key was revoked.

It answers `ok`, `daily_limit`, or `revoked` with the seats to close. The
round key is the hold's reference, so a second `open` with the same key
reserves nothing more while the hold stands.

### `seats`: report seats

When someone sits or leaves, and when the room closes.

| Sent | |
| --- | --- |
| `room` | The room's id |
| `accounts` | Who sits there now |
| `host` | The host's account, for a private room |
| `closed` | True when the room is gone |

The platform passes it to the one lobby object. The cap of two tables and
two hosted rooms per account is counted there for every game, so it is not
multiplied by the number of services.

### `result`: report a result

When a round ends. The room saves the result in its own storage first,
calls, and deletes it on an answer. Without an answer it tries again on an
alarm, for up to 7 days.

| Sent | |
| --- | --- |
| `room` | The room's id |
| `round` | The round key given to `open` |
| `at` | When the round started |
| `ranks` | Per human seat: the account id and the place it finished in |
| `used` | What the round cost, as the room counted it: awake milliseconds, requests, storage writes |

Not sent: the game's id, points, coins, totals, a day or a week.

The platform:

- **refuses a round time in the future, or older than 7 days**
  (`CREDIT_LASTS_MS`): the room supplies `at`, so it is checked;
- **computes the points** from the ranks, by the rule registered for that
  game on the platform, and never from a number the room sent;
- **credits them once, in the existing `bank()` batch**: per seat the
  `hand_points` row with the account's daily cap applied in the statement,
  the account and the week only when that row is new, then the rows in the
  usage tally. One batch, all or nothing. The row's key is the game's id,
  `:` and the round key;
- settles the round's usage against what `open` reserved, in that batch,
  tied to the hold: a result sent again finds no hold and bills nothing
  more.

**A repeated result credits nothing more.** The `hand_points` key makes the
second insert a no-op, and the account and the week change only for a new
row. The answer to a repeat is what the first one banked, so a room whose
first answer was lost learns the truth.

### `revoked`: is a key still good (read only)

**When a socket opens**, the room asks whether the key's hash is revoked,
and closes the socket if it is. A card table reads this from D1 itself; a
game service has no D1, and `open` alone would leave a signed-out key able
to open a socket between rounds. It writes nothing.

## Money

- The platform is the only script with a D1 binding, so it is the only
  writer of points and coins. ADR 0013 keeps ADR 0010's invariant word for
  word: one credit is never split across two batches, Workers, databases or
  domains.
- `result` adds no money code: it ends in the `bank()` that online card
  hands already use, and `server/test/credit-batches.test.ts` keeps pinning
  that batch.
- **Coins are not in contract v1.** No call names them. Table stakes stay
  off and stay inside the platform's card code.
- The worst a faulty game service can do: have its own game's registered
  points credited per seat per round, inside each account's daily cap.

## Once only

| What | Its key |
| --- | --- |
| A round's reservation (`open`) | The round key, as the hold's reference |
| A round's points (`result`) | `hand_points (hand, account_id)`, with `hand` = game id, `:`, round key |
| A round's usage (`result`) | The hold: settled in the batch that deletes it |
| A seat report (`seats`) | None needed: it replaces what the lobby held for that room |

## Not verified

Three facts about the platform are **not verified**. Each is measured on
the PoC before the first room is written, and the number goes into this
page.

| Fact | If it holds | If it does not |
| --- | --- | --- |
| The free plan's daily count takes 20 incoming socket messages as one Durable Object request. Cloudflare's [pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/) gives that ratio "for billing purposes" only, and says its metrics show actual usage | An arena round costs about 70 requests | About 1,070 a round: the day holds about 70 rounds, not 290. Budgets are set from the 1 to 1 count until it is measured |
| A service-binding call does not count toward the 100,000 Worker requests a day | The contract costs no Worker request | About 6 a round; small either way |
| A socket can be handed to another Worker's object: the upgrade passed on through a Durable Object binding with `script_name` | The room lives in its own Worker, as decided | The room lives in the platform's script: the independence is lost, the game is kept |

The request numbers above are the plan's estimates for a four-player arena
round: no round has been played on Cloudflare.

Also not checked, with their fallbacks:

- That the pinned wrangler and test plugin let a binding carry the game's
  id to the platform. Fallback: one entrypoint per game.
- What one `result` call costs the platform in CPU.

The 1 to 1 question can be answered without a PoC round: compare one UTC
day of the Cloudflare dashboard's Durable Object requests with
`table_writes.requests` for that day.

## Versions

The contract only grows. A field is added on the platform first and used by
a game service in a later change, so the two deploy on their own.
