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

**What a game registers on the platform**, in the platform's own code,
before its service may call: its id, its seats, the rule that turns places
into points, the longest a round may last, and the most a round may cost
(awake milliseconds, requests, storage writes). Every call is checked
against it.

**Refused at the door, whatever else the message holds**, with the answer
`bad_request`:

- a game id that is not registered for a game service: an unknown id, or
  the id of a card game or of a game that only has score runs;
- a round key that is not 16 to 32 characters of `A-Z`, `a-z`, `0-9`, `-`
  and `_`;
- more seats, or more ranks, than the game has seats; in `result`, more
  ranks than the round's `open` had seats;
- the same account twice in one message;
- a place that is not a whole number from 1 to the number of seats.

`bad_request` is permanent, for every call: the same message gets the same
answer, so a room never sends it again. Nothing is written.

**Retries have a floor.** A room that sends a call again waits at least 30
seconds after its last try, and twice as long after each failure, up to 6
hours between tries. Only an answer that says "not now" is retried; a
permanent one never is.

### `open`: open a round

Before a round starts, once per round.

| Sent | |
| --- | --- |
| `room` | The room's id |
| `round` | A random key the room makes and saves before the round starts. Never the room's code |
| `seats` | Per human seat: the account id, the key's hash, the address's hash |

The room does not say how long the round may last or what it may cost:
the platform counts the game's registered most. A room that could choose a
number could choose a small one.

The platform, in **one D1 batch**, and **only when the whole reservation
is made**, that is when the day has room for the round and no seat's key
is revoked:

- **stores the round**: the game, the round key, its seats' accounts and
  the time on the platform's own clock (opened-at). The row is kept at
  least as long as `hand_points` rows are (`HAND_POINTS_KEPT_MS`, 8 days).
  It is what ties a later `result` to this `open`;
- **counts the round's whole cost now**: it adds the game's registered
  most for one round to the day's usage row (`table_writes`): awake time,
  requests, storage writes and the D1 rows of the round's own batches.
  Nothing is settled later, so no counter waits for a call that may not
  come;
- counts the round on each account's daily counter.

| Answer | Meaning | What it leaves |
| --- | --- | --- |
| `ok` | The reservation is made: now, or by an earlier `open` with this key | The row, the usage and the counts, once |
| `daily_limit` | The game's share of the day is spent | Nothing: no row, no usage, no count |
| `revoked`, with the seats to close | A seat's key is revoked | Nothing. The room closes those seats and opens again with the seats that are left |
| `bad_request` | Refused at the door | Nothing |

A repeated `open` with the same key writes nothing more: the round's row
is already there, and the answer is `ok` again. Because a refused `open`
leaves no row, a `result` for it is an unknown round.

### `seats`: report seats

When someone sits or leaves, when the room closes, and **again every 20
minutes while anyone sits**, changed or not: the lobby forgets a room it
has not heard from in 30 minutes, and a forgotten room would let its host
open a third. A report that got no answer is sent again with the seats as
they are then, not as they were.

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

When a round ends. The room saves the result in its own storage before it
calls.

| Sent | |
| --- | --- |
| `room` | The room's id |
| `round` | The round key given to `open` |
| `ranks` | Per seat the round was opened with: the account id, the place it finished in, and `own` |
| `used` | What the round cost, as the room counted it: awake milliseconds, requests, storage writes |

Not sent: the game's id, a time, points, coins, totals, a day or a week.

**Ranks come from the judge's replay** of the round's log in the room
([ADR 0011](adr/0011-arena-lockstep-with-a-server-clock.md)), never from
what a client says.

**`own` is the own-move rule**, the one the card tables use
([ADR 0009](adr/0009-online-hands-earn-weekly-points.md)): it is true only
if the person's own socket sent the seat's moves, and the bot played none
of that seat's turns in the round. So a person who dropped, had one turn
played by the bot and came back has `own` false for that round, as a
person who never came back has. Such a seat keeps its place in the
ranking, so the others' places stay right. It is in v1 because the
contract only grows: a rule added later would not bind a room written
before it.

The platform:

- **refuses a round it did not open.** It reads the round's row from
  `open`. No row: `unknown_round`. So a round key made up afterwards, or
  one whose `open` was refused, credits nobody, and no round skips the
  daily count that `open` makes;
- **refuses a round time in the future, or older than 7 days**
  (`CREDIT_LASTS_MS`). The time is opened-at, on the platform's own clock,
  so the room cannot choose it: it is never in the future, and a result
  that arrives more than 7 days after it gets `too_old`;
- **credits only the seats that were opened.** A rank for an account that
  is not among the round's stored seats is refused with the whole message
  (`bad_result`);
- **computes the points** from the places, by the rule registered for that
  game on the platform, and never from a number the room sent. A seat with
  `own` false gets none;
- **credits them once, in the existing `bank()` batch**: per seat the
  `hand_points` row with the account's daily cap applied in the statement,
  the account and the week only when that row is new, then the rows in the
  usage tally. One batch, all or nothing, exactly as an online card hand's.
  The row's key is the game's id, `:` and the round key;
- **records `used` on the round's row, in a second batch of its own**, as
  a card table's bill is apart from its `bank()`. Each number is cut to
  the game's registered most, and it is written once, while the row has
  none. It is a measurement, so that the owner can set the count against
  the use. **It changes no counter:** the round was counted at `open`, at
  the registered most, and v1 gives nothing back.

**Why the count is made at `open` and never settled.** A count that waited
for `result` would miss every round whose result came late or never, for
all three numbers. Counted at `open`, at the most, the day's row can only
be too high: for awake time, requests, storage writes and D1 rows alike.

**Between the two batches.** If the first commits and the second does not,
the points are banked and every counter is as `open` left it; only the
measurement is missing, and the answer is still `ok`. A result sent again
credits nothing and may record it. If the first batch fails, nothing is
banked.

**A round with no result**, voided by a deploy or by a room lost for good,
needs no call. Its cost was counted at `open`, nobody is credited, and its
row is cleaned up with the `hand_points` rows of its age.

**Its answers, and what the room does with each:**

| Answer | Meaning | The room |
| --- | --- | --- |
| `ok`, with what each account banked | Banked now, or by an earlier copy of this result | deletes its saved result |
| `unknown_round`, `too_old`, `bad_result`, `bad_request` | Permanent: sending it again cannot change it | deletes its saved result, and logs it |
| `daily_limit`, any other error, no answer | Not now | **keeps its saved result** and tries again on an alarm, no sooner than the retry floor above allows, for up to 7 days from the round's start |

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
  hands already use, with that batch's statements and order unchanged, and
  `server/test/credit-batches.test.ts` keeps pinning it. The room's
  measurement is recorded in a batch of its own, after it.
- **Coins are not in contract v1.** No call names them. Table stakes stay
  off and stay inside the platform's card code.
- The worst a faulty game service can do with points: have its own game's
  registered points credited, per round it opened, to seats that sat in
  that round, inside each account's daily cap.
- The worst it can do with quota: **its usage is its own word.** A room
  that reports less than it used spends more of the account's Durable
  Object quota than the platform counts, and a spent day stops every
  object, card tables included. The platform counts every round at the
  game's registered most, whatever the room says, which bounds the count,
  not the use.

## Once only

| What | Its key |
| --- | --- |
| A round's row, its usage and its counts (`open`) | The game and the round key: the round's row |
| A round's points (`result`) | `hand_points (hand, account_id)`, with `hand` = game id, `:`, round key |
| A round's measurement (`result`) | The round's row: written once, while it has none |
| A seat report (`seats`) | None needed: it replaces what the lobby held for that room |

## Not verified

Three facts about the platform are **not verified**. Each is measured on
the PoC before the first room is written, and the number goes into this
page.

| Fact | If it holds | If it does not |
| --- | --- | --- |
| The free plan's daily count takes 20 incoming socket messages as one Durable Object request. Cloudflare's [pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/) gives that ratio "for billing purposes" only, and says its metrics show actual usage | An arena round costs about 70 requests | About 1,070 a round: the day holds about 70 rounds, not 290. Budgets are set from the 1 to 1 count until it is measured |
| A service-binding call does not count toward the 100,000 Worker requests a day | The contract costs no Worker request | About 10 a round (an `open`, a `result`, about four seat reports and a `revoked` for each of four sockets); small either way |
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

## Open points before implementation

From the last review of this page. None changes a rule above; each is
settled before the first service is written.

- **Cost between rounds.** A room that stays awake while people sit
  between rounds is counted nowhere: `open` counts a round, not the wait.
- **The same key with other seats.** An `open` whose key is already
  stored, but with different seats, has no defined answer.
- **`own` in the worst-case statements.** Here and in ADR 0013 they do not
  say that a faulty room can call a bot-played seat the person's own. The
  two checks ADR 0013 names for the first service also need a third beside
  them.
- **A heading under `result`.** "Refuses a round time in the future, or
  older than 7 days" names a time the room no longer sends; it should say
  what is checked now: the age from opened-at.
- **`revoked` in ADR 0013.** Its summary of the contract names three calls
  and leaves the fourth out.
- **`docs/architecture.md`, "Server domains".** "The code moved into them"
  now follows the game-service sentences, so "them" no longer points at
  the domain folders.
- **The pull request that added this page** (#184) has two slips in its
  description, found by the review. The page is the contract, not that
  description.

## Versions

The contract only grows. A field is added on the platform first and used by
a game service in a later change, so the two deploy on their own.
