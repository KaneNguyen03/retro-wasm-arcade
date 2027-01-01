# Game services: contract v1

How the platform and a game service speak to each other
([ADR 0013](adr/0013-game-hub-platform-and-game-services.md)).

**Built, and not yet reachable.** The platform's side of the calls (PRs 2
and 3: `server/src/services/`; and, before PR 5, the meter's three gaps
closed: awake time given back and shared by account, the room's count
charged above the hold, and a share for the guests at one address) and
the first game service's room, the bomb
arena's (PR 4: `services/arena`, "The arena's room", below), are built and
tested. So are the platform's door for the room's calls (the `ArenaCalls`
entrypoint) and the two routes that admit a player (PR 6a), the socket's
route, the service's PoC twin with the PoC's binding and round lines, and
the service's deploy script (PR 6b). Since PR 11 production binds the
arena too, once the owner has deployed it ("Deploying the switch-on",
below); a deployment without the binding answers `arena_off` on every
route. The platform facts it rests on were measured on
the PoC on 2026-12-20 ("Measured, and still open", below): the socket's
route and a round's awake time are settled. Two questions are not: how the
daily limit counts socket messages, and whether a room's calls to the
platform through a service binding count toward the Workers' daily
requests.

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
   The platform passes the upgrade on to the room, through a Durable Object
   binding that names the game service's script (`script_name`): the way a
   card table's socket reaches its object today, with one more word in the
   binding. No Worker of the game service runs for it.

A game service never receives a device key or an address. It receives an
account id, the hash of the key and the salted hash of the address, as a
card table does.

### The bomb arena's routes

The paths are in `crates/proto` (`ARENA_ROOMS_PATH`, `ARENA_JOIN_PATH`,
`ARENA_SOCKET_END`); the code is `server/src/services/rooms.ts`.

| Route | Body | Answers |
| --- | --- | --- |
| `POST /v1/arena/rooms` | `{ key }` | `{ room, ticket, socket }`: a new room's code, its host's one-use ticket, and the path its socket opens on |
| `POST /v1/arena/join` | `{ key, code }` | The same, for the room of that code (lower case is taken) |
| `GET /v1/arena/rooms/<code>/socket?ticket=…` | an upgrade | The room's 101, or its refusal, as the room gives it |

An admit checks in this order, cheapest first. **Nothing is written, and
no object is touched, before step 3; no object is touched before step
6.** A test holds the order (`server/test/arena-admit.test.ts`).

1. **Is the arena there?** A deployment with no binding to the arena's
   rooms answers 503 `arena_off` to every path under `/v1/arena/`, before
   the body is read. That is how the arena is switched off: production
   binds them since the switch-on (PR 11); taking the binding out of
   `server/wrangler.toml` and deploying switches it off again.
2. **The key.** No key: 401 `unauthorized`. A key no account has, or has
   any more: 401 `key_revoked`, the one answer that makes a page forget
   its key.
3. **The address's hourly limits:** 150 admits, and 20 new rooms
   (`LIMITS.arenaAdmitsPerIpHour`, `arenaRoomsPerIpHour`), by the key the
   daily shares count by: an IPv4 address or an IPv6 /56 (PR 11; it was
   the /64 before): 429 `rate_limited`. Sized for a class of 30 on one
   Wi-Fi address: five admits each an hour.
4. **A join's code.** Past 20 wrong codes an hour from the address, the
   card tables' own count of them, every code is refused (429), so
   guessing learns nothing. A code that is not eight letters of the room
   codes' alphabet is one wrong code: 404 `unknown_room`.
5. **The day's count** of what the arena costs outside a round, and the
   address's part of it ("The day's count outside a round", below): 503
   `daily_limit`, with `resetsAt`.
6. **The lobby's cap** of two tables and two hosted rooms an account, the
   card tables' own: 409 `too_many_tables`, `too_many_rooms`. The check
   holds the seat it passes: the lobby counts it as taken for 90 s
   (`SEAT_PROMISE_MS`) from the admit, whatever is reported of the seat
   in that time. Only the room's answer that it has no such code gives
   it back sooner. So admits raced inside a ticket's 60 s count each
   other (PR 8b). Every other refusal of the room keeps the promise for
   its 90 s, since an earlier ticket of that account may still wait
   there, and a seat left inside 90 s of its admit stays counted. So a
   player who tries three rooms inside 90 s can read "you are already at
   two tables" while sitting nowhere. A promise counts for the card
   tables' caps too.
7. **The room's admit.** Its refusals come back as they are: 404
   `unknown_room` (one wrong code counted), 409 `room_full`, `playing`,
   `room_exists`, 429 `busy`. Only once the room has taken the admit is a
   guest's address key recorded (`open`, below). A linked account's
   address key is not sent to the room at all.

The room's code is eight letters of the card rooms' alphabet, made by the
platform; the room's object is named by it.

A socket checks, in this order, and touches no room before the last:

1. an upgrade, and the code's shape: 400 `bad_request`;
2. the ticket's shape (24 characters of `A-Z a-z 0-9 - _`): 403
   `bad_ticket`;
3. the arena's presence: 503 `arena_off`;
4. the address's hourly limit, 300 upgrades
   (`LIMITS.arenaSocketsPerIpHour`), by the IPv4 address or the IPv6 /56:
   429 `rate_limited`;
5. the day's count and the address's part, 1 each: 503 `daily_limit`.

Then the room is asked for `/socket` with the ticket alone, in a URL the
platform writes. A client never reaches the room's `/admit` or `/test`,
and no other path under `/v1/arena/` reaches a room; a test holds both.
The room's answer comes back as it is: its 101, or 403 `bad_ticket`, 401
`key_revoked`, 409, 503. A browser sees no status of a refused upgrade:
the page asks for a ticket again, and the admit says why. The room is
asked with one header, `upgrade`, and nothing else the page sent: no
address reaches it (PR 8b). The lobby's cap is not asked again at the
socket: the admit's check already holds the seat (step 6). The ticket is
not held to the address it was asked from ("Still open", after the
trial).

## The calls

A room calls the platform, through a service binding: the one direction
that needs one. The platform reaches a room only through the object
binding above. The platform never trusts what is in the message for who is
calling. The game's id comes from the binding the call arrived on, set in
that service's own config, not from the caller's words.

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
- more seats, or more ranks, than the game has seats; no person among
  them;
- the same account twice in one message;
- a place that is not a whole number from 1 to the number of seats.

`bad_request` is permanent, for every call: the same message gets the same
answer, so a room never sends it again. Nothing is written.

**Retries have a floor.** A room that sends a call again waits at least 30
seconds after its last try, and twice as long after each failure, up to 6
hours between tries. Only an answer that says "not now" is retried; a
permanent one never is. **One exception: `open`.** A room never sends it
again by itself. It is sent again when the host starts again, however
soon, with the same round key ("The arena's room", Start); a sitting's
ten messages between two rounds bound how often.

### `open`: open a round

Before a round starts, once per round.

| Sent | |
| --- | --- |
| `room` | The room's id |
| `round` | A random key the room makes before the round starts and keeps in memory: an eviction voids the round and its key with it. It is saved only when `open` got no answer, for the next start to send the same `open` again. Never the room's code |
| `seats` | Every seat of the round, people and bots, in seat order: for a person, the account id, the key's hash and the address's hash (`null` for an account linked to Google: the platform sends the room none); for a bot, `null`. A bot that takes a dropped person's seat during the round is still that person's seat. The address's hash is held to its shape and not read: the platform has its own record (below) |

The room does not say how long the round may last or what it may cost:
the platform counts the game's registered most. A room that could choose a
number could choose a small one.

The platform, in **one D1 batch**, and **only when the whole reservation
is made**, that is when the day has room for the round and no seat's key
is revoked:

- **stores the round**: the game, the round key, its seats in seat order
  (each person's account, `null` for a bot) and the time on the
  platform's own clock (opened-at). The row is kept at
  least as long as `hand_points` rows are (`HAND_POINTS_KEPT_MS`, 8 days).
  It is what ties a later `result` to this `open`;
- **holds the round's whole cost now** ("The meter: contract v2", below):
  it adds the game's registered most for a round of its people, requests
  and awake time, to the day's usage row (`table_writes`), and the D1
  rows of this batch to the arena's own row line (`arena_rows`, PR 11).
  No counter waits for a call that may not come: a
  round that never reports stays counted in full, and `result` gives back
  what a round did not use. A room's storage writes are not registered
  yet, so nothing counts them ("Still open");
- takes the round's whole hold, requests and awake time, from each
  seat's account's share of the day: 10,000 requests and 5,468,750 ms,
  a quarter of each of the arena's lines;
- takes it once more from **the address key of each guest in the
  round**, each key once: the guests at one address share one account's
  two caps together. An account linked to Google is no guest (the
  owner's rule for the card tables): the platform reads that from its
  own accounts before the batch, never from the room, and the address of
  such a seat is charged nothing. **Which address is a guest's is the
  platform's own record too:** the admit route makes the key (the
  address, IPv6 by /56, hashed with a salt of the UTC day, the day the
  shares count by) and records it, one row an account
  (`arena_addresses`), replaced by each admit the room takes. `open` reads that record
  and never the address the room sends. An address with a guest in a round
  pays the round's whole hold, linked seats in it included; a round of
  linked accounts only charges no address. The address keys a hold
  charged are kept in two places: with the hold, for its give-back,
  until its `result`; and as the key of each address's share. Both go
  at the first daily clean-up (20:17 UTC) after the hold's UTC day: 44 h
  17 min after the `open` at most, and for the share 20 h 19 min at
  least.

| Answer | Meaning | What it leaves |
| --- | --- | --- |
| `ok` | The reservation is made: now, or by an earlier `open` with this key, room and seats whose round is not settled | The row, the hold and the shares, once |
| `daily_limit` | The game's share of the day is spent, or the day has opened its most rounds | Nothing: no row, no hold, no share |
| `revoked`, with the seats to close | A seat's key is revoked, or is not that account's; or a guest's seat has no record of an admit on this UTC day. For a guest that means: **this seat must be admitted again**, which works while the room is still there (below) | Nothing. The room closes those seats (4003) and tells the others; the host's next start opens with the seats that are left |
| `daily_hands`, with the seats to close | A seat's account, or a guest seat's address, has no room left in its share of the day, for the round's requests or its awake time, or has opened its share of the day's rounds. A full address names every guest seat at it | Nothing. The room closes those seats (4005, as a card table does) and tells the others; the host's next start opens with the seats that are left |
| `bad_request` | Refused at the door, or the key was opened before with another room or other seats, or its round is settled (PR 11) | Nothing |

When several apply, `revoked` is answered before `daily_hands`, and that
before `daily_limit`. A repeated `open` with the same key writes nothing
more: the round's row is already there, and the answer is `ok` again
while the round is not settled, `bad_request` once it is: an honest room
never opens a settled key again, and a faulty one gets no round without a
hold (PR 11, the item planned as PR 8e).
A room repeats an `open` only for the layout it was sent with. **Once the
seats change, a kept key is not used again:** the next start makes a new
key, and the first key's hold, if the platform made one, lasts to the end
of its UTC day.
Because a refused `open` leaves no row, a `result` for it is an unknown
round.

Also refused at the door: no seat at all, a room id that is not 1 to 40
characters of `A-Z`, `a-z`, `0-9`, `-` and `_`, an account id that is not
an account id's shape, a key's hash that is not 64 hex digits, an
address's hash that is neither `null` nor 32 hex digits.

**A guest with no record of today.** A guest's record is of the UTC day
of its last admit. A sitting that crosses 00:00 UTC has yesterday's, so
the first `open` after midnight answers `revoked` for that seat: the room
closes it with 4003 and the player asks for a ticket again, which makes
today's record. That is what keeps an address at one key a UTC day. It is
not a revoked key: the client must not forget its key on a 4003 from a
room ("Still open", for PR 7). **The ticket can be had only while the room
is there.** A room keeps its record 60 s after an `open` answered
`revoked` (`TICKET_MS`), so the code still admits those seats for that
long even when all of them were closed. After that a room nobody sits in
is gone, and its code answers `unknown_room` and counts a wrong code. A
round already open is not touched: a repeated `open` with its key is
answered `ok` whatever the records say by then, until it is settled. The record
is kept until the first daily clean-up (20:17 UTC) after its UTC day, 44 h
17 min at most, and its salt goes with it. The PoC runs that clean-up too
(`17 20 * * *`, `[env.poc.triggers]` in `server/wrangler.toml`).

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

The platform passes it to the one lobby object, as a private table named
by the game's id, `:` and the room's id. The cap of two tables and two
hosted rooms per account is counted there for every game, so it is not
multiplied by the number of services. It answers `ok`, or `bad_request`
for more accounts than the game has seats, an account twice, or a host
who is not among them. Each call costs the lobby one request and one
storage write, which no meter counts yet ("Still open").

### `result`: report a result

When a round ends. The room saves the result in its own storage before it
calls.

| Sent | |
| --- | --- |
| `room` | The room's id |
| `round` | The round key given to `open` |
| `ranks` | Exactly the seats `open` laid out, in the same order: for a person's seat, its account, its place and `own`; for a bot's, the place alone. Or an empty array, **an empty result**: the round was opened and never began |
| `used` | What the round cost, as the room counted it: `requests`, its count of every request it received for the round (messages, socket upgrades and closes, admits, alarms), with what the wait before the round cost ("The arena's room"). The platform charges it between a floor and twice the hold; above the hold it raises the day's count only, never a share ("The meter: contract v2") |

Not sent: the game's id, a time, points, coins, totals, a day or a week.

**Built** (PR 3: `result` in `server/src/services/calls.ts`; nothing
routes to it yet). Places are 1 the best, shared when even, as the arena
gives them (`arena::Event::End`): each place is 1 more than the number of
places better than it, so 1, 1, 3, 4 is a round and 1, 1, 2, 3 is not.
Bots are seats: a person ahead of two bots earns for both, and only the
bots `open` named can be ranked, so a round of one person cannot be
reported with bots behind it.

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
- **refuses a round opened more than 7 days ago** (`CREDIT_LASTS_MS`,
  `too_old`). The age is counted from opened-at, on the platform's own
  clock, so the room cannot choose it. Seven days is a card hand's
  credit's: the `hand_points` row that makes a second copy bank nothing
  is kept 8 days (`HAND_POINTS_KEPT_MS`), so no credit is banked after its
  row could be gone, and the room retries for up to 7 days;
- **credits only the seats that were opened, all of them, where `open`
  put them, and in the room that opened them.** Ranks that are not the
  stored seats one for one (a person where a bot was, a bot where a person
  was, a seat more or less), another room, or places the game cannot end
  in, refuse the whole message (`bad_result`);
- **claims the round's one outcome.** The first copy that fits the round
  stores its ranks on the round's row (`service_rounds.ranks`, migration
  `0012`), and only while none are stored; every copy, racing or later,
  then reads the stored ranks back and banks those, never its own. Two
  copies sent at once with other places bank one outcome;
- **computes the points** from the stored places, by the rule registered
  for that game on the platform, and never from a number the room sent. A
  seat with `own` false gets none;
- **credits them once, in the existing `bank()` batch**: per seat the
  `hand_points` row with the account's daily cap applied in the statement,
  the account and the week only when that row is new, then the rows in the
  usage tally. One batch, all or nothing, exactly as an online card hand's.
  The row's key is the game's id, `:` and the round key;
- **gives back, in a second batch of its own**, as a card table's bill is
  apart from its `bank()`, what the round did not use of its hold:
  requests by the room's count, awake time by the platform's own clock
  ("The meter: contract v2", below). Just before that batch it reads the
  address keys the hold charged. Then it marks the round settled
  (`service_rounds.settled_at`, migration `0012`). A settled round, or
  one whose credit is banked, is answered with what it banked and
  nothing more is written, even when a later copy names other places,
  and even past the 7 days;
- **takes an empty result for a round that was opened and never began**
  (PR 8c): `ranks` is an empty array. Only the room is held to the
  round's row, so another room's empty result is `bad_result`; no seat is
  compared, since none is named. `[]` is claimed as the round's one
  outcome, as any outcome is. No points are worked out: the game's rule
  is not asked and `bank()` is not called. The hold gives back as for any
  result at that instant, requests by the room's count and awake time by
  the platform's own clock, and the round is settled. Once an empty
  result is settled it is final: a later copy with places is answered
  `ok` with nothing banked and writes nothing. While the empty outcome is
  claimed and not yet settled (its give-back failed), such a copy banks
  nothing either, and completes the give-back and the settle. If a copy
  with places claimed the outcome first and its credit failed, an empty
  copy banks that outcome, as every copy does. No `ranks`, or one that is
  not an array, is `bad_request`.

**Why the count is made at `open` and never settled** (v1; for the arena
the hold and give-back of contract v2 replace it, below). A count that waited
for `result` would miss every round whose result came late or never, for
all three numbers. Counted at `open`, at the most, the day's row can only
be too high: for awake time, requests, storage writes and D1 rows alike.
(v2 has one case where `result` raises a count: a round that used more
than its hold adds up to one more hold to the day's requests.)

**Between the batches.** If the credit fails, `result` fails: nothing is
banked or given back and the round is not settled, but its outcome stays
claimed, and the copy the room sends again banks that outcome. **If the
give-back fails, the answer is still `ok`**: the room deletes its saved
result and never sends it again, so the hold stays counted in full for its
day. That errs on the safe side and is meant, with one exception: a round
that used more than its hold is then counted at the hold, and what it used
above it is missed. A fault in the read of the hold's addresses is the
same case. A copy sent anyway before the round is settled gives back then.
**An empty outcome's failed give-back is not answered `ok`:** the call
fails, so the room gets no answer, keeps its saved result and sends it
again (30 s later, then twice as long each time, "The arena's room"), and
the copy that gets through gives back. The give-back is all an empty
result is for, and no credit waits on its answer.

**A round with no result**, voided by a deploy or by a room lost for good,
needs no call. Its cost was counted at `open`, nobody is credited, and its
row is cleaned up with the `hand_points` rows of its age. A round that was
opened and never began is the other case, and it has a result: the room
reports it with an empty result, so its hold does not wait for the day's
end.

**Its answers, and what the room does with each:**

| Answer | Meaning | The room |
| --- | --- | --- |
| `ok`, with what each account banked | Banked now, or by an earlier copy of this result | deletes its saved result |
| `unknown_round`, `too_old`, `bad_result`, `bad_request` | Permanent: sending it again cannot change it | deletes its saved result, and logs it |
| Any error, no answer | Not now | **keeps its saved result** and tries again on an alarm, no sooner than the retry floor above allows, until 7 days after it sent `open`: that is no later than the platform's opened-at, so no retry lands on `too_old` |

**A repeated result credits nothing more.** The claimed ranks make every
copy bank the same outcome, the `hand_points` key makes a second insert a
no-op, and the account and the week change only for a new row. The answer
to a repeat is what the first one banked, so a room whose first answer was
lost learns the truth.

### `revoked`: is a key still good (read only)

**When a socket opens**, the room asks whether the key's hash is revoked,
and closes the socket if it is. A card table reads this from D1 itself; a
game service has no D1, and `open` alone would leave a signed-out key able
to open a socket between rounds. It writes nothing. It is sent `key`, the
hash, and answers `ok` with `revoked` true or false (a hash the platform
has never seen is revoked), or `bad_request` for anything but 64 hex
digits.

## Money

- The platform is the only script with a D1 binding, so it is the only
  writer of points and coins. ADR 0013 keeps ADR 0010's invariant word for
  word: one credit is never split across two batches, Workers, databases or
  domains.
- `result` adds no money code: it ends in the `bank()` that online card
  hands already use, with that batch's statements and order unchanged, and
  `server/test/credit-batches.test.ts` keeps pinning it. The meter's
  give-back is a batch of its own, after it, and can neither undo nor
  block it; the read of the hold's addresses stands under the same guard.
- **Coins are not in contract v1.** No call names them. Table stakes stay
  off and stay inside the platform's card code.
- The worst a faulty game service can do with points: have its own game's
  registered points credited, per round it opened, to seats that sat in
  that round, inside each account's daily cap. `own` is the room's word,
  whether or not the person played.
- An empty result gives a room nothing that `own` false did not: either
  banks nothing for the round and is charged the same. A room that sent
  one for a round that was played would lose its seats that round's
  points, for good; the room makes one only where no round begins.
- The worst it can do with quota, in v2, by what the platform measures
  itself and what it takes the room's word for:
  - **awake time:** the platform charges the time from its own `open` to
    its own `result`, and 4 s (10 s before PR 10); no field of the body
    is read. A room that reports and then stays awake is counted low,
    never below that. One that reports straight after `open` and plays on
    is charged 4 s a round and is awake 130 s. Awake time then no longer
    stops it; the request floor did, at 1,580 opens a day: about 26,300 GB-s of real
    awake time, against the plan's 13,000. Before the give-back such a
    room stopped at 168 opens, 2,800 GB-s. Since PR 8d the cap on opens
    stopped it at 640 a day, about 10,650 GB-s, and since PR 11 at 240,
    about 4,000 GB-s ("The meter: contract v2", below);
  - **requests:** `used.requests` is its word, between a floor the
    platform works out and twice the hold it stored. It can raise the
    arena's own day count by one hold a round, to 96,000 at most; never a
    share, never below the floor, never the card tables' count;
  - **D1 rows:** racing copies of one `result` no longer each tally the
    give-back's rows: since PR 8b only the copy whose statement settled
    the round does. Each copy still tallies the credit's own rows, 1 and
    4 for each seat that earned, 13 at most, written or not, so about
    1,900 copies still fill the 25,000 (25,000 / 13 = 1,923; "Still
    open"). Before PR 8b, 25 copies added 325 for 61 rows written;
  - **the address:** guest or linked, and which address a guest is at,
    are the platform's own reads (PR 6a). The hash a room sends is not
    read, so it can neither dodge an address's share nor spend another
    address's. What is left is the player's: a guest who is admitted
    again from another address is counted at that one from then on, as
    its own account's share still is.
- Not fixed: **a repeated `open` for a round already settled answers
  `ok` and holds nothing.** A room that plays again on a spent key is
  not counted for it. It earns nobody a point: the round's outcome is
  claimed once.
- The worst it can do with seats: **`seats` takes bare account ids**,
  with no key. A faulty service can report any account as sitting in its
  rooms, and so hold that account's two tables and two hosted rooms in
  the lobby until it reports them gone, or for 30 minutes after its last
  report. It cannot seat anyone at a card table, nor credit or charge
  anything. The room's name is its to choose too (any 1 to 40 letters,
  digits, `_` and `-`), under its own game: the platform names the table
  by the binding's game. Its report ends no promised seat of the lobby
  (PR 8b): a promise ends by its time or by the platform's own release,
  so a service can free no seat early.

## Once only

| What | Its key |
| --- | --- |
| A round's row, its usage and its counts (`open`) | The game and the round key: the round's row |
| A round's outcome (`result`) | The round's row: its `ranks`, stored by the first copy that fits, only while none are |
| A round's points (`result`) | `hand_points (hand, account_id)`, with `hand` = game id, `:`, round key |
| A round's give-back (`result`) | Its `arena_holds` row: every statement reads the hold, and the batch deletes it last; the address keys to give back to are read from that row, never from the body; then `service_rounds.settled_at`, set in the same batch, sends no copy to it again |
| A seat report (`seats`) | None needed: it replaces what the lobby held for that room |

## Measured, and still open

Measured on the PoC on 2026-12-20 ("The PoC measurement", below), with a
measurement room that is not the game, and on 2026-12-26 with the game's
own room and page (PR 10, "The PoC measurement of 2026-12-26", below).

| Fact | State | So |
| --- | --- | --- |
| A socket opened on the platform can end in another Worker's object | **Settled: yes, by both routes.** Through a Durable Object binding with `script_name`, and through a service binding that passes the upgrade on. The game service had no address at all | The room lives in its own Worker, as decided. The route is the object binding ("The path of a player") |
| A round's awake time | **Settled: 15.4 GB-s for 120 s.** The match's object showed 15.36 GB-s and 120.02 s active at 128 MB, for a clock that ran 120.00 s: nothing measurable after it. **With the game (PR 10):** a round's room is awake from its `open` to its `result` and 0.07 to 0.10 s more; one nobody watched, 2.6 to 2.9 s more; a room whose people sit on between rounds is awake 2 ms a message and nothing else | The plan's 15 GB-s a round holds. `arenaAwakeUnseenMs` is 4 s, from these numbers |
| What the platform's calls to a room cost, through the object binding | **Settled in the analytics:** 200 calls showed as 200 Durable Object requests and no invocation of the game service's Worker; not read against the daily limit | The platform's calls to a room should cost no Worker request |
| Whether the free plan's daily count takes 20 incoming socket messages as one Durable Object request | **Open.** The analytics showed every message, as Cloudflare's [pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/) says they do, so they cannot tell ("What settles the count", below). PR 10 found no number against the daily limit that the deploy token can read: the analytics datasets have no billed count, and the pricing page, read again on 2026-12-26, names the ratio only for billing | Budgets are set from the 1 to 1 count |
| Whether a room's call to the platform, through a service binding, counts toward the 100,000 Worker requests a day | **Open, and small.** Each call showed as an invocation of the Worker called, in both directions. The [Workers pricing page](https://developers.cloudflare.com/workers/platform/pricing/#service-bindings) says such calls "do not incur additional request fees", and a box after it reads "Only available on Workers Standard pricing" | Budgeted as counted: about 10 a round (an `open`, a `result`, about four seat reports and a `revoked` for each of four sockets) |

Also not checked, with their fallbacks:

- That the pinned wrangler and test plugin let a binding carry the game's
  id to the platform. Fallback: one entrypoint per game.
- What one `result` call costs the platform in CPU.

### A round's requests

Forty rounds of the bots in `crates/arena`, with an input sent only when it
changes. Bots are not people: these stand in until real rounds are
counted.

| A client sends at most one message every | Messages a round, mean | Most |
| --- | --- | --- |
| tick (50 ms) | 1,330 | 1,982 |
| 2 ticks (100 ms) | 1,056 | 1,571 |
| 4 ticks (200 ms) | 813 | 1,225 |

That is 4.2 changes a second for each seat still in play. A round also
has about 100 hash reports (four clients, one every 5 s) and about 20
other requests. With a share for the arena of 30,000 requests and 3,500
GB-s a day (the plan's first numbers; the owner has since set 60,000
requests, "The registered round" below):

| | Requests a round | Rounds a day in 30,000 requests | Rounds a day in 3,500 GB-s |
| --- | --- | --- | --- |
| 1 to 1, a message a tick | about 1,450 (2,100 at most) | **about 20** | about 225 |
| 1 to 1, at most every 2 ticks | about 1,175 (1,690) | **about 25** | about 225 |
| 1 to 1, at most every 4 ticks | about 935 (1,345) | **about 32** | about 225 |
| 20 to 1, a message a tick | about 90 (125) | about 330 | **about 225** |

- **At 1 to 1 requests bind first, not duration.** ADR 0011 names
  duration as the meter that binds first; that holds only at 20 to 1. 20
  to 32 rounds are 80 to 128 seats a day.
- **The levers:** the send window (2 ticks cost up to 50 ms more delay on
  an input, 4 ticks up to 150 ms), and the arena's share of the 100,000.
- **`open` counts a round at its registered most, not at these means**, so
  the day holds fewer rounds than the table says. The most is whatever cap
  on a seat's messages the room itself enforces.

### The registered round

The owner's decision of 2026-12-20: build the rooms now, count every
socket message as one request, and give the arena **60,000 Durable Object
requests a day**. `open` refuses at 80 %, 48,000 (40,000 of 50,000 since
the owner's split of 2026-12-26, "The split at switch-on"). Registered in
`crates/proto` and generated into `server/src/gen/proto.ts`, where the
phone trial can still move them:

- **the send window, 4 ticks** (`ARENA_SEND_WINDOW`): a client's
  message has a code for each of 4 ticks, and the room plays them one a
  tick from its arrival. Two messages with codes are at least 4 ticks
  apart: a change after a quiet window goes out on its own tick, one
  inside a window waits for its end, 150 ms at most. A hash goes with the
  next message with codes, or alone on the 7th tick after the last one at
  the soonest, and a message with codes may follow it on the next tick.
  Over a round that is never more than a message for every 4 ticks
  (`proto::ArenaSender`);
- **a seat's cap, 600 messages a round** (`ARENA_SEAT_MESSAGES`): the
  window's own ceiling, one a window, so it never binds an honest client
  however a person plays. The hash of the round's end goes in one message
  after it (`ArenaSender::end`), among the 30 others;
- **a round's most, 2,430 requests** (`ARENA_ROUND_REQUESTS`: four caps
  and 30 for the sockets, the starts and the end hashes) and **130 s
  awake** (`ARENA_ROUND_AWAKE_MS`, 16.6 GB-s);
- **the points from places** (`arcade_core::hand_points::arena`): a seat
  scores by the seats it finished ahead of, 23 points at most and 32 a
  round; the last place and a round all drew earn nothing. A bot that
  plays a seat only after its robot is out does not take `own` away.

What a seat's client sends, at once when idle and else once a window,
hash reports included, over 3,000 rounds of the bots
(`crates/core/tests/arena.rs`, which `scripts/check.sh` runs):

| | Mean | Most |
| --- | --- | --- |
| A seat | 213 | 459 |
| A round | 748 | 1,498 |
| A round of four, with its 30 others | 853 | |

Holding every code for a window, as the page did until 2026-12-28, sent
202 and 441 a seat, 707 and 1,413 a round, and 808 a round of four.

A first count with another stream of tick numbers gave 462 at most at 4
ticks, 405 at 5, 345 at 6 and 270 at 8.

**The delay**, from a key press to the player's own robot moving, on a
phone with a 100 ms round trip (ADR 0011 links here):

| A client sends | Typical | Worst | Tiles walked first, at 4 / 7 tiles a second |
| --- | --- | --- | --- |
| each change | about 160 ms | about 270 ms | 0.6 / 1.1 |
| **at once when idle, else every 4 ticks (registered)** | **about 160 ms after a quiet window** | **about 420 ms** | **0.6 / 1.1** |
| every 4 ticks, always (until the owner found it slow, 2026-12-28) | about 310 ms | about 420 ms | 1.2 / 2.2 |
| every 8 ticks | about 510 ms | about 620 ms | 2.0 / 3.6 |

At 8 ticks a dodge from another seat's canister in overtime, with one
range pickup, lands about 1.63 s after it was planted, past its 1.6 s
fuse; at 4 ticks, about 1.43 s. So the window is 4 and the budget is kept
by the meter below, not by a longer window.

**Where a room lives.** A room's object is placed when its code is first
asked for, by the admit that makes it (`arenaRooms` in
`server/src/services/rooms.ts`), and does not move afterwards. That call
asks for `apac-se`, Southeast Asia, near players in Vietnam (`apac` could
also be its northeast); without the wish it is placed near where the
host's request came in. It is a wish, not a promise. The
socket goes from Cloudflare's edge straight to the room: the platform's
Worker passes the upgrade on and is on the path of no message after it. A
player whose network enters Cloudflare far away (`colo` in
`/cdn-cgi/trace`) goes there first and then to the room, wherever it is.

**The ping in the round** (`Ping` in `src/games/bomb_factory/online.rs`),
such as "100-150 ms" in the status panel, costs no message, and is two figures because no
better can be had for nothing. An input sent after 8 quiet ticks is played
on the room's first tick after it arrives, so the round trip is longer
than the tick before that one says and no longer than the tick that plays
it: a tick, 50 ms, apart. Inputs go out as a tick comes in, so more of them
do not narrow it: 101 and 149 ms both read 100-150. The page hears a tick
only on its next frame, so each figure can also be a frame high: 17 ms at
60 frames a second, 33 at 30. The upper one is therefore over the true
round trip by up to about 95 ms at either rate, about 110 on a link up to
20 ms late: read it as "at most", not as the delay.
It is the median of the last 8, so a spike does not stay in it, without
those whose two ticks were handled together or over 100 ms apart, as after
a spell in the background. One over 10 s old is dropped, and with none the
row reads "—", as for a player who stands still. It is hidden once the round is lost or over.

**What sending at once changes for a tap.** The message that goes out on
the press has to fill its four codes, and fills them with the direction
pressed, so a tap shorter than the window walks 4 ticks: 0.8 of a tile at
4 tiles a second (a Crab's start; 0.67 for a Turtle, 0.87 for a Duck). A direction pressed and let go inside a window already open is
played for one tick at its end. A plant is never lost: it goes on the
first tick of the next message.

**A code** is the direction pressed last and the one still held across
it; `Arena::heading` chooses between them on the state of the tick, the
same offline, on every client and in the judge. A direction held on the
same axis is no code: the reader refuses it and the heading ignores it.
**The online client (PR 7) sends this raw pair** (with the touch stick the
one held may be the lane the page chose for a turn, once for each turn
asked), never a direction
resolved on its own state, which is ticks behind the room's: the
client's `held()` is split from `heading()` for that.

**The cap bounds requests only because the room enforces it**:
Cloudflare counts every incoming message, used or not. So the room
(`services/arena`, built in PR 4, "The arena's room" below):

- closes a seat's socket on a message past its cap, and takes no
  comeback in that round. The one message of the round's end is let
  through past the cap: a seat that used all 600 sends it as its 601st;
- paces each seat to one message a window: a message's codes start no
  sooner than one window after the previous message's started, so
  sending more often than once a window buys nothing. The page itself
  sends a change at once after a quiet window, so a modified client gains
  nothing on it there;
- past the cap plays the seat's code 0, not its last code: a held
  direction walks a robot onto floor that is switched off, where the last
  seconds are played.

**Where the judge runs, and what it costs.** The room loads the same rules
wasm as the platform, `server/src/core.wasm`, built once by
`scripts/build-rules-wasm.sh`, and steps the judge's round in it
(`ArenaRound` in `server/src/core.ts`): a round's verdict is that arena's.
The judge of a whole log (`judgeArena`, `ar_judge`) and the sealed form of
`ArenaLog` are called by no Worker, only by tests, as oracles: the tests
hold the room's verdict to them. No log leaves the room, so none is
sealed or signed, and the room keeps no secret (ADR 0011, amended
2026-12-22).
The platform needs only `ar_points`, and the routing Worker never judges
(the architecture check lets a game service take only `ArenaRound` from
`core.ts`). A round to the clock
costs, in that wasm under V8 on the build machine, about 46 ms of CPU (64
ms the first time) when four bots play it, and under 1 ms with none: the
bots dominate. Natively the code review measured 33.9 ms.

**A Durable Object's CPU limit on the Free plan is left open by the
docs.** [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
gives "CPU per request | 30 seconds (default)" with no plan named, and
also says "Durable Objects are Worker scripts, and have the same per
invocation CPU limits as any Workers do", linking to
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/#account-plan-limits),
where "CPU time" is "10 ms" on Workers Free (both read 2026-12-20). The
card tables have run their bots in objects on the Free plan, but nothing
measured their CPU. So:

- **the PoC trial measured it** (PR 10, "The PoC measurement of
  2026-12-26", below): no event of the arena's rooms was stopped
  (`exceededCpuErrors` 0 in every minute), and the largest event used
  106.2 ms of CPU: the close after which a round nobody watched was
  played to its end at once by four bots, from its first tick (63.0 ms
  with two). Rounds people played cost
  4.2 to 5.2 ms of CPU a second, and their largest event 25.9 ms. So an
  object on the Free plan is not held to Workers Free's 10 ms an
  invocation; whether its limit is the 30 s the Durable Objects page
  names was not tried;
- **PR 4 does not depend on it**: the room steps the judge's arena with
  the round, a tick at a time as it sends each tick (about 20 µs a tick
  in the wasm with four bots), so no event carries more than a few ticks
  of it, and the verdict at the end is the arena it already holds. One
  case carries more since PR 8d: a round nobody watches any more is
  played to its end on timers, with no incoming event between its turns
  ("Still open"). A
  whole-log `replay` is then needed only when the room has lost that
  arena, and an eviction voids the round anyway (ADR 0011). The stepping
  interface is built (interface 16: `ar_new`, `ar_step`, `ar_state`,
  `ar_free`; `ArenaRound` in `server/src/core.ts`; since interface 17
  `ar_new` takes the round's map too, since 18 each seat's animal). It is the judge's own
  steps (`arcade_core::arena::Round`, which `judge` and `replay` now play
  a log with), so the room's arena cannot differ from the judge's. A tick
  a log may not hold is refused and changes nothing. A trap loses every
  handle in the isolate: a lost round steps no more, and its room plays
  its own log into a new one a few hundred ticks an event
  (`ArenaRound.replay`), never a whole round in one call.

### The meter: contract v2

**Built**: `open`'s half in PR 2 (`server/src/services/`,
`server/src/limits/arena.ts`, migration `0011`), with `seats` and
`revoked`, and `result` with its give-back in PR 3 (`giveBack` in
`server/src/limits/arena.ts`). Amended 2026-12-22, before PR 5 (migration
`0014`): awake time is given back by the platform's clock and has a share
per account, a round's count above its hold is charged to the day, and
the guests at one address share a cap. Nothing reaches them yet: no
deployment binds the arena and there is no client. The room (PR 4) calls
them through a binding to the `ArenaCalls` entrypoint (PR 6a,
`server/src/services/entry.ts`). The meter holds a round's most and gives back
what it did not use, as the tables' awake-time meter does
(`docs/online-tables.md`, "Awake time"):

- **`open` holds** the round's registered most by its people (630,
  1,230, 1,830 or 2,430 requests: 600 a person and the 30 others; a
  bot's seat holds nothing) and 130 s awake, in its one batch. It
  refuses when the day's held and counted requests would pass 40,000
  (`TABLE_LIMITS.arenaRequestsDay`), or its awake time 21,875 s
  (`arenaAwakeMsDay`: 2,800 GB-s of the arena's 3,500, at 128 MB): both
  from the owner's split (`REQUEST_SPLIT`, "The split at switch-on",
  below); when the batch's own rows have no room under the arena's own
  D1 row line (`arenaD1RowsDay`, 10,000; the card tables' line before
  PR 11), or when the round could still run at 00:00 UTC (opened less than
  130 s before it): a hold is counted on the day of its `open`, and a
  round that spilled into the next day would spend that day's quota
  uncounted. So PR 4's room starts its round as soon as `open` answers.
- **Held and counted are one number**: the hold is added to the day's own
  row (`table_writes.arena_requests`, `arena_ms`), and a row of its own
  (`arena_holds`) says what a give-back may still take off. The hold's
  reference is minted by the platform at `open`, unique to the round
  (`service_rounds.hold`).
- **Each account's share** is 10,000 requests and 5,468,750 ms awake a
  UTC day, a quarter of each of production's lines
  (`arenaRequestsPerAccountDay`, `arenaAwakeMsPerAccountDay`; a quarter
  of a deployment's own line would let the PoC, with two rounds, open
  none), taken at `open` for each person's seat at the round's
  whole hold, as the tables' awake-time meter takes a game's whole time
  from each player. Both counters are on one row (`arena:<account>` in
  `rate_limits`, its `count` and its `awake_ms`; a share's window never
  moves back for a table or room whose clock lags). A seat past either
  is answered `daily_hands`.
- **The guests at one address share one account's caps**
  (`arena:ip:<hash>`, `arenaRequestsPerAddressDay`,
  `arenaAwakeMsPerAddressDay`): each address key with a guest in the
  round takes the round's whole hold once, however many of its guests
  sit in it. Accounts linked to Google are exempt, and their address is
  charged nothing for their seat: the owner's rule for the card tables.
  A full address is answered `daily_hands` with its guest seats. It
  bounds one address key (an IPv4 address, or an IPv6 /56), not one
  person: a class on one school address shares it, and so do strangers
  behind one mobile carrier's address.
- **`result` gives back** what the round did not use, and is accepted only
  from the room, by its binding. The room counts every incoming message
  and socket upgrade before any refusal, so its count is the server's
  own, not a client's word.
- **The charge is clamped in SQL**: the room's count is charged as a
  whole number (rounded up), no lower than a floor and no higher than
  twice the hold (`arenaChargeMost`). A count that is missing or not a
  number is charged as exactly the hold: no request goes back, none is
  added. The floor is the hash reports each person's client must have
  sent (one every `ARENA_HASH_EVERY` ticks) over as many ticks as the
  round can have run by the platform's own clock, from `open` to
  `result`, and the 30 others.
- **Up to the hold, what was not used goes back** to the day, to each
  person's share and to each address the hold charged. **Above the hold,
  the excess lands on the day's row only.** A share and an address never
  end above what `open` put on them: a seat is closed at its 601st
  message, so what is above the hold is requests from anyone who reaches
  the room, and charged to the shares one flood would halve an honest
  seat's day. The day's count may then end above its line. That refuses
  the next `open`; no round in play is touched.
- **Awake time goes back by the platform's own clock**: a round is
  charged the time from its `open` to its `result` and 4 s
  (`arenaAwakeUnseenMs`), at most the 130 s it held, and the rest goes
  back to the day, each share and each address. The 4 s is for what that
  clock does not see (the wake before `open` and after `result`, a
  sitting's wakes outside its rounds), as measured on the PoC in PR 10
  ("The PoC measurement of 2026-12-26", below): 3 s for the countdown's
  timer, which can outlast the result of a round nobody watched, and 1 s
  for a sitting's admit and messages. It was 10 s before PR 10, an
  allowance nobody had measured. A round of 7.5 s is charged 11,500 ms;
  one of 126 s or more the whole 130,000; a `result` stamped before its
  `open` 4,000, never 0. Nothing the room sends is read for it.
- **It goes back to the hold's own day** (`arena_holds.day`), even when
  `result` arrives after 00:00 UTC, and to each share for that day; a
  share that has moved on to a later day gets nothing back.
- **It happens once**: its statement runs only while the round's hold is
  there, before the statement that deletes it, in one batch, as
  `table_holds` does.
- **An arena hold does not expire** after 21 minutes as a table's does
  (`TABLE_LIMITS.holdLastsMs`): it lasts to the end of the UTC day, or is
  charged in full when it expires. A round that never reports keeps its
  hold, as in v1. As built, the hold is in its UTC day's own count from
  `open` on and only a give-back takes any of it off, so nothing has to
  expire.
- At the mean use of a round of four, about 853 requests, the day holds
  about **45 rounds of four** one after another (the last ones still need
  room for a whole hold; 46 by the mean alone); at most 16 can be held at
  once. An account's share holds 4 rounds of four at once, and about 9 a
  day at the mean (the last still needs room for a whole hold). A class
  of guests on one address has the same together: 4 rounds of four at
  once and about 9 a day; signed in with Google, each of them has an
  account's own.
- **The PoC's round lines** (`[env.poc.vars]`, since PR 11): its
  `ARENA_REQUESTS_DAY` 5,600 and `ARENA_AWAKE_MS_DAY` 5,200,000 lower
  production's lines, as every variable does (a typo gives 0). Its
  tables' stop of 3,000 and its arena's 5,600 / 0.8 = 7,000, which holds
  its 1,400 outside rounds, are its 10,000 of the owner's split. In its
  trial week it had 15,200, beside the card tables' 65,000 and 75,000.
  Rounds in a UTC day, one after another, are floor((5,600 - hold) / use)
  + 1:

  | Who plays | Hold | Use, about | Rounds a UTC day |
  | --- | --- | --- | --- |
  | One person and bots | 630 | 218 | 23 |
  | Two people and bots | 1,230 | 435 | 11; 4 if both send at the cap |
  | Four people | 2,430 | 853 | 4 |

  Awake: 5,200,000 ms is 40 holds of 130 s, about 666 GB-s at 128 MB, so
  the requests bind first. D1 rows: its own line of 1,000
  (`ARENA_D1_ROWS_DAY`) holds 76 lone guest rounds of 13 rows on it, so
  the requests bind first there too. It opens 48 rounds a day and 48 a
  key. **These are the whole line's rounds:** one account's share, and
  one address's guests' share, of 10,000, do not bind before it. **A
  round whose seats all left before `ok` no longer keeps its hold**
  (PR 8c; the room reports it with an empty result): each such lone
  start now leaves 30 on the day when its result lands within 5 s of its
  `open`. What still keeps a hold to the day's end is under "Still open".

**The numbers at switch-on** (40,000 requests of the arena's 50,000;
21,875,000 ms awake; "The split at switch-on", below). Until PR 11,
production's two lines were 0: every `open` answered `daily_limit`.

| A round's hold and charge | 1 person | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| Held at `open`: n x 600 + 30 | 630 | 1,230 | 1,830 | 2,430 |
| Most `result` can put on the day's row: 2 x hold | 1,260 | 2,460 | 3,660 | 4,860 |
| Most on a share or an address | the hold | | | |
| Awake held, and charged | 130,000 ms held; min(130,000, open-to-result + 4,000) charged | | | |

| D1 rows a round (n people; g address keys with a guest; e people who earned) | Before | Now |
| --- | --- | --- |
| On which line | the card tables' | `open` and `result` on the arena's own (PR 11); the credit, 4e + 1, on the tables', as a run's |
| `open` | 4 + n | 4 + n + g |
| `result`, and 4e + 1 when e > 0 | 5 + n | 5 + n + g |
| A lone guest and a bot (it earns, or not) | 16 or 11 | 18 or 13 |
| Four guests at one address, three earn | 30 | 32 |
| Four guests at four addresses, three earn | 30 | 38 |
| Four linked accounts, three earn | 30 | 30 |

| Rounds of 7.5 s one after another (an example: 7.5 s is no constant) | Before | Now |
| --- | --- | --- |
| A lone host | 168 rounds in 21 min, then the arena is shut for everyone | 306 rounds in 38 min 15 s, 24.5% of the awake line. Then that account is refused and, if it is a guest, every guest at its address key |
| 4 guest accounts at one address | 168 together | 306 together, 24.5% |
| 4 linked accounts at one address | 168 together | 1,224 (4 x 306), 97.9% of the awake line: 3 opens are left |
| 50 guest accounts at one address | 168 together | 306 together, 24.5% |
| 5 lone guests at 5 addresses | 168 together | 1,243: the awake line is spent |

- 168 = floor(21,875,000 / 130,000). 306: an `open` passes while 17,500
  k + 130,000 <= 5,468,750, so for k = 0 to 305; 306 x 17,500 = 5,355,000,
  24.5% of the line. The "Now" column is from before PR 10, with the
  allowance of 10 s and the arena's line of 48,000; at 4 s a round of
  7.5 s is charged 11,500 ms, and the cap on opens (PR 8d, below) binds
  before the awake line in every row.
- **The bounds.** An honest room's shortest round is 5 s (its countdown
  and its wait for the end messages): charged 9,000 ms, that is 594
  opens an account (9,000 k + 130,000 <= 5,468,750) and 2,417 a day
  (356 and 1,450 with the 10 s before PR 10). The rounds of 7.5 s above,
  306 and 1,243, are an example. A room that reports at once is charged
  4,000 ms, and the request floor of 30 a round then binds first: 313
  opens an account (30 k + 630 <= 10,000) and 1,313 a day. The cap on
  opens binds before both: 48 a key and 240 a day (below).
- **A cap on the rounds opened in a UTC day** (PR 8d). A round that
  never began, or that nobody watched and ended at once, gives back
  nearly all of its requests and awake time, so those lines no longer
  bound such starts; each still writes its D1 rows and its room's
  storage writes. So each share's row also counts the rounds `open` held
  for it (`rate_limits.opens`, migration `0016`), and the day's row
  counts them all (`table_writes.arena_opens`): 240 a day
  (`arenaOpensDay`), and 48 for each account and for the guests at one
  address key (`arenaOpensPerKeyDay`), keyed as the other shares are
  (640 and 160 from PR 8d to PR 11). A
  round is counted in the statement that places its hold, so a refused
  `open` and a repeated one count nothing, and no row is written that
  `open` did not write before. No give-back takes a round off: an empty
  result and a result leave the counts where they are. A key at its cap
  is answered `daily_hands` with its seats, the day at its cap
  `daily_limit`: no answer is added. **Five keys can fill the day:** the
  arena is then closed for everyone until 00:00 UTC, and the card tables
  are not touched, since the arena's rows are a line of their own.
  - **The day's 240:** the arena's own row line, 10,000, at 38 rows a
    round at most (four guests at four addresses, three earning: 25 on
    the arena's line and 13 credit rows on the tables'), is 263, rounded
    down to five keys' shares of 48. It is lower than the row line alone
    needs on purpose: it also caps the credit rows `bank()` writes on the
    card tables' line, 3,120 a day at most, which no line of the arena's
    own can hold.
  - **A key's 48:** the awake share already stops an account at 42
    rounds of full length a day, and the request share a guest address
    at 43 lone rounds (10,000 - 630 over 218, and 1); 48 rounds of 30 s
    are 24 minutes of play. Before PR 11 a key had 160, so four keys
    filled the day.
  - **At the cap** the day's rounds write 9,120 rows at the very most
    (6,000 on the arena's line, 3,120 on the tables'), and 3,120 if every
    one is a lone start that never begins or ends at once (13 rows on the
    arena's line). Their rooms write 960 storage writes (a round costs its
    room 4: its result saved, that record's delete, two alarm sets),
    beside what the sittings write ("The split at switch-on", below).
  - **The PoC** sets 48 a day and 48 a key (`ARENA_OPENS_DAY`,
    `ARENA_OPENS_KEY_DAY`): one key closes its day, accepted for a
    deployment of two phones. A variable can only lower production's
    number; either set to no positive whole number opens no round.
- Rounds of full length: an account holds 42 a day (42 x 130,000 =
  5,460,000). Four linked accounts: 168, the whole line. That is real
  use.
- For rounds of four the requests still bind first: about 9 a day an
  account at the mean of 853.
- **What a count above the hold can put on the day's row.** One key (an
  account, or an address's guests) holds 15 lone rounds at once; each
  charged twice is 18,900, nearly half the line. The whole day: 16
  rounds of four hold 38,880 of the line's 40,000, and each charged twice
  is 77,760. With the card tables' 35,000 and the PoC's 10,000 the counts
  then sum to 122,760: **the charge above the hold records a flood; it
  does not bound one.** What bounds one is the limit on what reaches a
  room: 300 upgrades an address an hour, the day's count outside a round
  (PR 6b), each seat's cap of 600 messages and, since PR 11, the 8
  messages a socket the room closed may still send before the room
  resets itself ("The split at switch-on").
- **D1 rows: the arena's own line since PR 11.** Before, the arena's
  rounds counted on the 25,000 rows the card tables share, and with awake
  time given back could fill them: past it the card tables' joins and
  deals were refused, and so were the board's fresh rank counts. Now
  `open` counts its batch's rows on `table_writes.arena_rows` and needs
  room for them under `arenaD1RowsDay` (10,000), and `result` counts its
  give-back's there. Only a round's credit rows (4e + 1, 13 at most)
  still go on the tables' line, written by `bank()`, which the platform's
  rules leave untouched; the cap on opens bounds them to 3,120 a day.

### The day's count outside a round

A round's hold counts what a round costs. What a sitting costs outside
any round was counted nowhere. PR 6a counts it at the admit; PR 6b at the
socket too, and gives each address key half of it; PR 11 a fifth, and
moves most of a sitting's count from the admit to its socket.

**What one sitting can cost outside a round**, in Durable Object requests
as the room counts them (each fetch, incoming message, close and alarm is
one; how Cloudflare's daily limit counts them is open, "What settles the
count"):

| Step | Requests |
| --- | --- |
| The lobby's check | 1 |
| The room's admit | 1 |
| The room's socket | 1 |
| The seat report at the lobby, on sitting | 1 |
| Messages between rounds: ten are read, the eleventh closes the socket | 11 |
| Messages from a socket the room closed: eight are dropped, the ninth resets the room (PR 11) | 8 |
| The close | 1 |
| The seat report at the lobby, on leaving | 1 |
| The alarm at which the room closes a sitting that has played no round for 20 minutes | 1 |
| **Together** | **26** |

A join the room answers 404 costs the lobby a second request, the
release of its promise, and the room one: three.

- **Each admit counts 8** (`TABLE_LIMITS.arenaAdmitRequests`), whatever
  the room answers: its requests (the lobby's check, the room's admit and
  the release a 404 or a new room's `old_page` costs: 3), and enough more that the storage writes an
  admit may cost, 4 at most for a new room (the lobby's promise, the
  room's record, ticket and alarm), are half a write a unit of the line
  (5 for 9 with a refused socket's spent ticket).
  **Each socket counts 18** (`arenaSocketRequests`): the rest of the 26,
  counted before the room is asked; when the room
  does not take the socket (a bad ticket, a full room, a round in play),
  all but 1 go back (`uncountOutside`). Before PR 11 an admit counted the
  whole sitting (17, then 25) and a socket 1, so every admit, a
  well-formed wrong code's too, took a sitting's count. A test holds the
  26 to the room's own caps on messages (`WAITING_MESSAGES`,
  `AFTER_CLOSE_MOST`).
- **Where:** one row of `rate_limits`, `arena:outside`, its window the
  UTC day, and one row for each address key, `arena:outside:` and the
  key, which may take a fifth of the line. The fifth binds every account
  at that address, linked ones included, as the hourly limits do: it is a
  guard on the whole arena against one source, not a share of the
  owner's rule (which exempts linked accounts from the address's share).
  While both have room an admit adds its 8 to each, and a socket its 18.
  Past either, the admit and the socket answer 503 `daily_limit` before
  the lobby or a room is touched. They write only the address's hourly
  rows (one for a join, two for a new room, one for a socket) and, once a
  UTC day, the salt of the day's address key. A fifth, not a half: one
  key on two networks could close the line in about an hour with a half
  (the review of PR 11); now five keys are needed. A class of 30 on one
  Wi-Fi address has 61 sittings a day together (1,600 / 26), two each,
  and on the PoC the owner's two phones on one home Wi-Fi have 10
  (280 / 26).
- **No give-back but a refused socket's.** An admit stays counted
  whatever the room answers: its requests were spent, and its storage
  writes may have been. A sitting that cost less than 26 stays counted
  at 26.
- **The line** is 8,000 in production's numbers
  (`TABLE_LIMITS.arenaOutsideDay`; 20,000 before PR 11, when production
  bound no arena): 307 sittings a day. The line itself is reached: an
  admit that fills it exactly is taken, the next refused. The PoC's
  variable `ARENA_OUTSIDE_DAY` sets 1,400: 53 sittings a day. A variable
  can only lower production's number; 0, a typo or a number below 40
  admits nobody (an address's fifth is below an admit's 8), and 40 to
  129 admit but seat nobody (the fifth has no room for a socket's 18
  after the admit): the smallest line that seats anyone is 130.
  `scripts/deploy-api-poc.sh` refuses a config without it.
- **Where the lines come from:** the arena's share of the split holds
  them, above its rounds' line: production's 8,000 of the 10,000 above
  the 40,000, the PoC's 1,400 of the 1,400 above its 5,600. A test holds
  both ("The split at switch-on").

**Why a count of the day, and not only limits per address.** At 150
admits and 300 upgrades an hour one address could make 150 x 24 = 3,600
sittings a day, 26 each: 93,600 requests, nearly the account's 100,000. The PoC spends
the same quota as production, so this had to hold before the PoC bound
an arena.

**What it does not bound:**

- **Two sources can spend the whole line,** one half each: a part per
  address key bounds one address, not two. An address is an IPv4 address
  or an IPv6 /56, for the hourly limits too since PR 11 (they counted by
  the /64 before, so a /56 holder was not held to them). Wrong codes are
  still counted by the /64, as the card tables count them: a /56 holder
  may try 256 x 20 codes an hour, against 31^8 codes.
- **A room that plays a round every 20 minutes** stays seated, and its
  seat reports are counted by nothing; each round is held at `open`.
- **Made-up tickets at a card table's socket** are on no line and have
  no hourly limit: a table records them (`stray`) and counts nothing.
  Older than the arena, and left so by PR 11: the card tables' socket is
  theirs, and the 5,000 kept back is what holds such wakes.
- **A refused admit still costs** a Worker request and its hourly
  count's row, as every limited route of the platform does.

### The arena's room

`services/arena`: a Worker of its own with one Durable Object class,
`ArenaRoom`, and no D1, secret, address, route, cron or vars
(`services/arena/wrangler.toml`). It reaches the platform only through its
`PLATFORM` service binding (the platform's `ArenaCalls` entrypoint,
`server/src/services/entry.ts`): a POST to `https://platform/open`,
`/seats`, `/result` or `/revoked` with the call's JSON, answered with the
contract's JSON. The entrypoint takes nothing else: any other path or
method is a 404, and a body that is no JSON object, or is larger than the
API's bodies (2,048 bytes), is `bad_request`. The game is the
entrypoint's own, `bomb_factory`, whatever the body says, and `open` and
`result` get the platform's own clock: the awake charge is the difference
of the two. A call that fails inside the platform answers nothing, which
the room reads as no answer.

| | What the room does |
| --- | --- |
| Seats | By one-use ticket: the platform asks `/admit` (account, nickname, key hash, address hash or `null` for a linked account, the room's code, `create` for its host, and `v`, the page's wire as it came or `null`), and the page opens `/socket` with the ticket within 60 s. A page of another wire than the room's (`proto::ARENA_WIRE_VERSION`, or none) is refused `old_page` (409) before anything is stored, and the platform passes that on; for a new room it gives the lobby's promise back, as for a code no room has, and for a join it keeps it, since an earlier join of the same room may hold a ticket that promise counts. The page says to reload it. A ticket carries the wire it was given for, and a ticket with none (given before the room read wires) seats nobody (403), so the page asks again and the admit says why. An account holds one ticket, a room eight at most (429 past that). Before the socket opens the room asks `revoked`, and refuses it if the key is revoked (401) or the platform does not answer (503). Four seats. The host is worked out from the open sockets each time it is asked: the account that made the room while it sits, else the first seated, so a socket that vanished with no event leaves no room without a host. A ticket is a storage write. A room is not closed while a ticket still waits; one nobody entered is forgotten when its last ticket has run out, on an alarm |
| Asleep | No timer in the waiting room or on the results: the sockets hibernate, and a call to the platform is cut after 10 s (`open` after 4 s) and leaves no timer behind. A sitting may send 10 messages between two rounds, then its socket is closed (4008): only a start and the host's pick of map mean anything there, and the page leaves one of the ten for the start. Leaving and sitting again buys ten more at the price of a ticket, which the platform's admit limits: 150 an hour an address key, and the day's count ("The day's count outside a round") |
| Start | The host's `{"t":"start","bots":n}`: the seated people in seat order, then `n` bots, 2 to 4 seats, counted before the layout is built. The room sends `open` with that layout (a bot is `null`) and counts from there. `revoked` and `daily_hands` close the seats named (4003, 4005), the host among them; `daily_limit` and no answer are told to the room, which waits. **An `open` that got no answer** (it failed, or was cut at 4 s) is not sent again by the room: the seats are told `busy`, and the round key is saved. The host's next start with the same seats sends the same `open` again, so the platform holds that round once, whatever was lost. Other seats, another UTC day, or the day's last 130 s (where the platform's own guard must decide) get a new key. With two results unsent the room starts no round (`busy`) |
| The wait after `ok` | `open` is cut 4 s after the room sent it, the countdown is 60 ticks (3 s), a round 120 s at most: the last tick comes at most 127 s after the room sent the `open` that was answered. An `ok` that comes later than 4 s is never seen: the seats are told `busy`, and the next start sends the same `open` (Start, above). An eviction voids the round, so the wait has no longer path. The room stays awake a little longer than the last tick: 2 s for the end messages, then the `result` call |
| The clock | A timer in memory, a tick every 50 ms. Each tick: each seat's code, a random number, the packet to every socket, the log in memory (8 bytes a tick), and one step of the room's own arena (`ArenaRound`, the judge's steps) |
| Maps | The host picks the round's map in the waiting room (`{"t":"pick","map":n}`): one of `proto::ARENA_MAPS` (`arena::MAPS`, the Assembly Hall first) or `ARENA_RANDOM_MAP`. A pick from anyone else, or of a map there is not, does nothing. The room keeps the pick in its record (a storage write each pick that changes it, so at most ten a sitting between two rounds, the messages a sitting may send there), tells every seat (`room`), and keeps it for the rounds after, until the host picks again. When `open` answers `ok` the room draws a map for Random from `crypto.getRandomValues`, sends it in `count`, and steps its own arena on it (`ArenaRound(players, map, animals)`, the log's map byte), so every client and the judge play the same beach |
| Animals | Each seat plays one of `proto::ARENA_ANIMALS` animals (`arena::ANIMALS`: Crab, Whale, Turtle, Duck), a number. A sitting starts as its room seat's animal and may choose another in the waiting room (`{"t":"animal","id":n}`); two seats may have the same one. The room reads the number and nothing else: an animal there is not, or a key more (a speed, a range, a count), is not read and changes nothing. It keeps the choice on the socket (no storage write), tells every seat (`room`), and keeps it for the rounds after, and for a socket that replaces the account's open one (4001). It does not outlive the socket: an account that left, or whose connection dropped, and sits down again starts as its room seat's animal; the page, which keeps the choice on the device, sends it as its picker closes, and again once the room shows the seat with another animal (`Net::tell_animal`, at the soonest 1.5 s after the last send). The choice counts among the ten messages a sitting may send between two rounds, like a pick, so no cap and no budget moves; one sent in a round is a message of that round's cap and plays nothing. At the start the round's animals are the people's, in round-seat order, then for each bot the first animal nobody in the round has; the room sends them in `count` and steps its own arena with them (the log's animals byte). What an animal starts with, and every pickup after, is `crates/arena`'s alone, in the room's arena and each client's: no message carries a speed, a range or a count of balloons |
| Messages | Besides the tick, the room sends `room` (`{"t":"room","code","host","you","seats":[{"seat","name","animal"}],"playing","map"}`, to each seat after every seat report, after the host's pick, after a seat's choice of animal and after a round), `count` (`ms` until tick 0, `players`, to each seat its own `index`, the round's `map` and its `animals` by round seat), `step` (`k`, Out of step below), `over` (`n`, the ticks played), `end` (`ranks`, each round seat's place from round seat 0), `void` and `refused` (`reason`: `busy` or `open`'s answer), and reads the host's `start` (`bots`) and `pick` (`map`) and any seat's `animal` (`id`). Each is defined once in proto (`ArenaRoomMsg`, `ArenaStart`, `ArenaPick`, `ArenaAnimal`), carried in `server/test/fixtures/arena-wire.json`, and read by `services/arena/src/wire.ts` (`readRoomMsg`, `readStart`, `readPick`, `readAnimal`) only as its writer writes it: a key more or one less is not read. Two numberings: `you` and `seats` are room seats, taken at sitting and kept, so they can have gaps; `index`, `players`, `ranks` and a tick's codes are round seats, the people seated at the start in room-seat order, then the bots. A seat's place is `ranks[index]` |
| Inputs | Read by `services/arena/src/wire.ts`, exactly as proto's writer writes them, or not at all. A message's codes play one a tick from the next tick, and no sooner than one window after the previous message's began; the last code holds between messages, without its plant: a plant is played on its own tick only, and the sender remembers the same (`proto::ArenaSender`), so a plant held over a window is sent again |
| The cap | A seat's message past 600 closes its socket (4008); once the seat has sent 600, it plays code 0 after its last codes, never its last code. After the round's last tick one end message is let through and does not count: the hash report whose `k` is the round's last tick. Any other report after the end counts as a message and is dropped |
| A dropped seat | A bot takes it from the next tick (code 50 + its level), for the rest of the round: from tick 0 if the seat left in the countdown or while `open` was in flight. Only a seat no open socket holds is dropped: the late close of a socket its account replaced takes nothing. **A round nobody of its layout watches any more is played to its end at once** (PR 8d): once no person of the layout has an open socket, the room first gives every person's seat that no open socket holds to a bot, as it does a seat that left, then plays the remaining ticks 50 a turn with no clock between them (`UNWATCHED_TICKS`), skips what is left of the countdown and, if the round ends in that play, the wait for the end messages, and reports the result as any round's. The places are its own arena's on the whole log, so a person knocked out before leaving keeps that place, and a seat a bot took has `own` false and earns nothing; the platform charges the time from `open` to that `result`. A round nobody of its layout sits in when `ok` comes does not begin, and the room reports it with an empty result (`ranks` `[]`, the round's key, what the sitting cost), saved before it is sent and sent again as any result is, so the platform gives the hold back. A comeback during the round is refused: the person sits again for the next round. `own` is false if the bot played while the seat's robot stood (the judge's mask) |
| Out of step | A client that reports a hash the room's arena did not have at that tick is told (`{"t":"step","k":tick}`) and plays on. The room's arena decides the round, so a client's word cannot change it, and dropping the seat would hand an honest player's glitch to a bot |
| A lost arena | A trap throws the module away with every room's arena in the isolate. Each room steps a new one from its own log, at most 200 ticks an event (`ARENA_REPLAY_MOST`), while its clock goes on; the round is not voided. More than 64 rounds never freed in one module (rooms evicted mid-round) throw the module away the same way |
| The end | The room's arena ends the round: `{"t":"over","n":ticks}`, 40 ticks (2 s) for the end messages, then the places from that arena. The result is saved in storage under its round's key, with its alarm, then sent. `ok` deletes it; a permanent answer deletes it and is logged; any other is tried again on an alarm, 30 s after, twice as long after each failure, at most 6 hours apart, until 7 days after `open` was sent. When nobody sits at the end the room closes |
| `used` | Every request the room receives, counted before anything is refused: each message, each socket upgrade and close, each admit and each alarm. From the start on they are counted in memory. What a sitting cost while it waited (its admit, its upgrade and each message) is kept on its socket, which outlives the room's sleep, and is added at the next start for every seat then seated. Not counted: a sitting that left before the start, and the admits, alarms and closes that came while the room waited |
| Seat reports | On every seat taken or left, when the room empties (`closed`), and again 20 minutes after the last report while anyone sits, on an alarm, which first closes (4002) each sitting that has played no round for 20 minutes; one after the other, each with the seats as they then are. `host` is null when nobody sits. A report nobody answered is sent again 30 s later, then twice as long after each failure, 20 minutes at most. One refused for good (`bad_request`) is logged and not sent again: the next report is the next one due. A closing report nobody answered is not sent again, and the lobby forgets a room 30 minutes after its last report |
| A socket the page closes | The room answers the close at once, in `webSocketClose`, before it settles the seat: with the page's own code and reason when the code is one that may be sent (1000 to 4999 but 1004, 1005, 1006 and 1015), with no code otherwise or when that reply is refused. A hibernating socket's close is not answered by the runtime: without the answer the page waited about 10 s and saw 1006 (the PoC's QA, before PR 8a). A socket the room closed itself and marked gone (4002, 4003, 4005, 4008, 4009) is not answered again; one it replaced (4001) gets a second call, which the runtime ignores. Either way the room's code reaches the page unchanged |
| A socket the room closed | Settled at once, not when its close comes back: the host passes on, the seats are reported, and mid-round a bot takes the seat (not after the cap: a capped seat plays code 0). What the socket still sends is counted and dropped: the edge keeps delivering it while the peer never answers the Close ("The PoC measurement of 2026-12-26"), so at the ninth such message (`AFTER_CLOSE_MOST` and one) the room resets itself (`ctx.abort`), once for that socket: it first saves the round it holds, with its count (its real places once its last tick is played, else void: a round in play, or one whose `open` is in flight), syncs storage, and then resets even if that save failed, so the next alarm reports the round and its holds go back. The reset ends every socket the room holds and keeps its record and code (PR 11). The count is kept on the socket before the reset, so a socket that still sends after it resets nothing again |
| Alarms | One function says what the room must wake for: each unsent result at its time, the next seat report while anyone sits, and the closing of a room nobody sits in, at its last ticket's end. A room that plays or opens with nobody seated wakes for no ticket: its one alarm is set for 130 s after its `open`, when the round is over or lost, so a room evicted mid-round with nobody seated is still closed. No alarm is set sooner than 10 s from now, whatever is due, so an alarm that set itself again could not run away |
| Test-only state | The test clock, the hold on the two waits and the counter of arenas made again live in one object that exists only under the tests' `TEST_HOOKS` binding, as `/test` answers only under it; `TICK_MS` is read only with it; under it `/test?unwire` takes the wire off the tickets waiting, as a room before the beach maps stored them. The service's config can set neither: the config test refuses any vars, and the guardrail names both |

`server/test/arena-room.test.ts` runs the room in its own Worker beside
the platform's test Worker (two Workers in one suite), against a fake
platform that answers each call as a test asks. Each round's result there
is held to the judge's verdict on the log every client was sent. The fake
checks nothing, so one test sends everything a room's life sent it (seats
taken and left, the host passing on, a round one person stays in and one
drops out of, a round its people leave to the bots, the room closing)
through the platform's real `open`, `seats`, `revoked` and `result`
against the test database: each must answer `ok`, and the seat that
dropped banks nothing while the one that stayed is credited. Every message
a joined socket receives in that file other than a tick must be read by
`readRoomMsg`, or the test fails; no flow there reaches `void`, which only
the fixture holds to the reader.

### The page

`web/arcade_tables.js` takes a Bomb Factory room on any page with a
server (`arcadeNet.arena`, and bit 32 of `arcade_net_flags` for the
wasm): the live site since the switch-on (PR 11), the PoC page, or a
local page with `?api=`. Before PR 11 the live site took none.

- The wasm joins with `bomb_factory:` (open a room, kind 2) or
  `bomb_factory:<CODE>` (join it, kinds 3 and 4). The page posts
  `/v1/arena/rooms` with the key alone, or `/v1/arena/join` with the
  code (proto's `ARENA_ROOMS_PATH` and `ARENA_JOIN_PATH`), each with
  `v`, its wire (`ARENA_WIRE_VERSION`), and opens the
  answer's `socket` path with its `ticket`: it never builds that path, and
  refuses one that does not start with `/`. The table is
  `bomb_factory:<room>`. The share link is the answer's `link` when it has
  one, else the page's own address with `?room=<CODE>&g=bomb_factory`.
- A room is not stored: no comeback after a reload in the first build. A
  dropped socket comes back by joining the code again (the same back-off
  as a card table); a refusal (`playing`, `room_full`, `arena_off`, ...)
  is passed to the wasm as it comes, and a 404 to a comeback as
  `seat_lost`.
- No ping and no leave (`docs/online-tables.md`). The page keeps up to
  3,000 messages for the wasm: a whole round of 2,400 ticks and the few
  around it, so a hidden page loses none.
- **A room's 4003 is not a sign-out.** The platform answers `revoked` for
  a guest whose address record is from an earlier UTC day, and the room
  closes that seat with 4003: the page joins by the code again, once, and
  the key stays. Only the platform's own 401 `key_revoked` on that join
  forgets the key, as on any call (`web/arcade_net.js`). A second 4003 is
  final. A card table's 4003 is final, as before: the stored table is
  dropped, the key stays, and the wasm says the seat was given up.
- **Try again repeats the same join** (kind 5: the last join that was not
  a comeback): the code the player typed is kept in the page, and the code
  sheet opens again, filled with what was typed, only after `unknown_room`
  or `bad_code`.
- **A drop in one's own round** ends, at the page, on `playing`: the wasm
  shows "You dropped out: a bot finishes your round" and joins the code
  again by itself once the round must be over (the count's start, the
  round's 120 s and 5 s more, in wall-clock time, so a hidden tab does not
  stop it), then once more 10 s later: with the page's own comeback, three
  joins in all for one drop, each taking 25 from the day's count outside
  rounds, then the ordinary failed screen. A drop seen after the known
  round's end goes to the failed screen at once. Every other refusal has its own line and only the
  buttons that can help (`refusal` in `src/games/bomb_factory/online.rs`).

### Still open

- **The 20 to 1 count.** The owner chose not to ask Cloudflare; budgets
  count every message as one request.
- **The card tables count every message as one request,** in the
  owner's split of the account's 100,000 (`REQUEST_SPLIT` in
  `server/src/limits/budgets.ts`, "The split at switch-on"): the tables'
  line 30,000 and stop 35,000, the arena 50,000 (its line 40,000), the
  PoC 10,000, 5,000 kept back (`server/test/wrangler-config.test.ts`).
  Daily shares for each account and guest address keep one address of
  guests under the tables' line (`docs/online-tables.md`, "What one
  abuser can still do"). Before PR 11 two named splits stood side by
  side, and production ran the trial week's (65,000 and 75,000, the
  arena 0).
- **A room's storage writes** are not registered, so `open` holds none.
  As PR 4 built the room they are: for an admit, the ticket and the
  alarm (and the room's record when it is made); for a socket, the
  ticket spent; for every seat report, its time and the alarm (and the
  host when it passes on); for a round, its result saved, the alarm, the
  result deleted, and one write for each retry; and the room's records
  deleted when it closes. About ten for one person's first round, not
  few. A start that never begins cost none of a round's writes before
  PR 8c; it now costs its empty result saved, that record's delete and
  two alarm sets. Since the beach maps the host's pick of map costs one
  write each time it changes the map the room keeps (a pick of the same
  map writes nothing): at most ten a sitting between two rounds, the
  messages a sitting may send there, and ten more for each time the host
  leaves and sits again, at the price of a ticket. A later PR registers
  them.
- **What `seats` costs the lobby** is a request and a storage write a
  call. A sitting's two reports, on sitting and on leaving, are requests
  inside a sitting's 26 ("The day's count outside a round"). Nothing
  counts the reports every 20 minutes and their retries, the reports at
  a refused start, at a round nobody sits in and at a round's end, or
  any of the lobby's storage writes.
- **The lobby's promised seats are storage writes nothing counts**
  (PR 8b): one for each admit that passes the lobby's check, and one
  more when a code no room has, or a new room's page of an old wire
  (`old_page`), gives the promise back. None when a
  promise runs out and none at a seat report, which ends no promise.
- **The sum of the lobby's unmetered writes for the arena.** One admit
  costs the lobby at most three storage writes: the promise, and then
  either its release or the two `live` writes of the sitting's two
  reports. Two bounds stand in front of them: 150 admits an address an
  hour, and the 8 an admit takes of the day's count outside a round. At
  production's line of 8,000 that is up to 1,000 admits a day, and the
  arena's unmetered storage writes are at most about 5,400 of the about 7,000
  kept back ("The split at switch-on").
  Before PR 11, at a line of 20,000 and 640 opens, it was 6,090 without
  the sittings' own writes. One more
  `live` write comes with every report the 26 does not hold: every 20
  minutes of a sitting, at a refused start, at a round nobody sits in
  and at a round's end.
- **The lobby reads a third storage key,** `promised`, at its first
  request after an eviction, for the card tables' requests as well: one
  more read, no write and no changed answer.
- **Decided in PR 5, and not built: no sealed, signed log.** The room
  decides with its own arena; a client out of step is told and plays on;
  nothing sends a log out of the room, so nothing signs one and the room
  has no secret. A signature would be needed only for a log that comes
  back from outside the binding (a client that uploads its copy, a
  replay kept where others can write), never for one the room sends the
  platform over its binding (ADR 0011). **Done in PR 5:** the check, end
  to end, that a seat that dropped banks nothing while one that stayed
  is credited (`server/test/arena-room.test.ts`, through the platform's
  real `result`).
- **Done in PR 7a: the room's messages defined once in proto**
  (`ArenaRoomMsg`, `ArenaStart`, and since the beach maps `ArenaPick`;
  "The arena's room", Messages, above).
- **Decided in PR 7b: the client keeps no ticks and `step` stays
  `{t, k}`.** A client told it is out of step says so in one line and
  plays on; the room's places count. It does not step again, so the
  room's hash would tell it nothing.
- **For PR 7c, from the review of PR 7b:** the first offline round after
  a room link takes no run ticket (PR 11 opens links on the live site; not
  checked there, and it loses a run's points, never adds any); whole names in the seat slots (two rows of two); a rival on
  seat 0 drawn with seat 1's face; the out-of-step line at 300 px; the
  name sheet with "Connecting…" behind it (the page does not tell the
  wasm the sheet is open); coming back into one's own round after a
  drop, a ping from the page and the bot count on a guest's screen (all
  three need the room);
  a socket that dies silently in a round (about 2 s with no tick: drop
  and come back).
- **Done in PR 8a, in the room:** a peer's close is answered at once
  ("The arena's room", above); the code held between two messages is the
  last one without its plant, so a plant on a window's last tick is played
  once; and a seat's end message is only the hash report whose `k` is the
  round's last tick, so an earlier tick's report that arrives after the
  end no longer takes its place. A room still gives up its code at the
  report after its last seat leaves (a test holds it), unless a ticket
  waits, the 60 s keep runs or a round plays. The sender's half of the
  plant change is in the same PR (`crates/proto/src/arena.rs`): it
  remembers what the room holds, so a second identical plant window is
  sent again. The room is deployed before the page: the new sender
  against the old room would plant until the stick moves.
- **Return into a live round: not built.** A person whose socket closes
  mid-round is refused `playing` at the admit until the round ends, and a
  bot finishes the seat. The client can already read "the person takes
  the seat back" (tick code 52), but the room never sends it. Coming back
  needs the missed ticks sent again and costs requests; PR 10 measured
  what a round costs ("The PoC measurement of 2026-12-26") and the
  feature is still not built. Since PR 7c (#228, merged; PR 7d, #230, after
  it) the page waits and joins again by itself after the round, at most
  three joins for one drop.
- **A rule for every settle step: a seat a bot finished earns nothing.**
  A person who left or dropped is never credited with the bot's place
  (in the PoC's QA the leaver's seat came first three times out of
  three). Today `own` holds it for points: such a seat has `own` false
  and the platform's `result` banks nothing for it (`result`, above; the
  end-to-end test of PR 5). Whatever settles a round later, coins or a
  results card, keeps the rule.
- **The bot count is known only to the host's page** until the start, so
  a guest cannot see bots in the waiting room. Sending it would eat the
  ten messages a sitting has between rounds; left as it is.
- **Done in PR 10: a mostly idle round's CPU.** Rounds people played
  cost 4.2 to 5.2 ms of CPU a second, the largest event 25.9 ms, and no
  event was stopped; the rest of a round nobody watched ran in one event
  of 63.0 ms with two bots and 106.2 ms with four ("The PoC measurement
  of 2026-12-26"). Not measured: a round of four bots known to last its
  whole 2,400 ticks (the room tells nobody how many ticks it played);
  whether
  a timer's callback gets an allowance of its own (the play ran on the
  close's), what a lost arena's catch-up costs (no way to cause a trap
  on the PoC) and the first tick in a cold isolate apart from the round
  it starts.
- **Measured in PR 10: the edge keeps delivering from a socket the room
  closed.** 520 messages sent after the room's Close, by a client that
  never answered it, all arrived, for up to 8 minutes, and each was a
  Durable Object request. Closed in PR 11: past 8 the room resets itself,
  which ends the connection ("What the switch-on closed, and what it
  leaves").
- **Done in PR 6a:** the address key is made by the admit route, salted
  on the UTC day, and `open` reads the platform's own record of it; the
  entrypoint passes its own clock to `open` and `result`; the admit has
  its limits per address and the day's count outside a round. The admit
  passes the room's answer on only in its three known refusals
  (`room_full`, `playing`, `room_exists`) and a ticket of a ticket's
  shape; anything else is the platform's own 500.
- **Done in PR 6b:** the socket's route, with its checks, its hourly
  limit and its count; each address key's half of the day's count; a
  guest's address recorded only once the room has taken the admit; the
  room's two changes (it keeps its record 60 s after a `revoked`, and
  closes a sitting idle 20 minutes); no address key sent for a linked
  account; `/v1/arena` with a trailing slash answers `arena_off` too; the
  PoC's twin of the service, its binding, its round lines and its daily
  clean-up (`17 20 * * *`, one of the account's five crons, which also
  starts cleaning the card tables' salts and `ip:` rows there); and
  `scripts/deploy-arena.sh`, which passes `--config wrangler.toml`
  (its test).
- **After the trial: the ticket's address compared with the socket's.**
  The ticket keeps the address key it was asked from and the socket's is
  not compared with it. Whether a phone's POST and its socket leave by
  one address is what the PoC trial must show first. If they are
  compared, the client asks for a ticket again once on that refusal: a
  phone that changes network between the admit and the socket has a new
  address. Two facts for whoever builds it: a linked account's ticket
  holds no address key (`null`), so there is nothing to compare for it;
  and the key's salt turns at 00:00 UTC, so an admit before midnight and
  its socket after it give two keys for one address.
- **Done in PR 8b: the lobby's cap holds a seat from the admit.** The
  cap was checked at the admit only and the lobby counted seated rooms
  only, so an account could hold more seats by racing admits inside a
  ticket's 60 s. Built: the admit's check asks the lobby to hold the
  seat it passes, in the same request, and the lobby counts that promise
  as a table (and as a hosted room for the room's maker) for 90 s
  (`SEAT_PROMISE_MS`: the ticket's 60 s, the room's call to the platform
  before it accepts the socket and the seat report after it, 10 s each
  at most, and a margin). A promise ends by its time, or sooner when the
  room answers that it has no such code, and by nothing else. No seat
  report ends one: a report tells of a sitting that can be older than
  the promise, since the room gives a seated account a new ticket, and a
  room works out `closed` before its call to the platform and can admit
  someone before the answer. The cost: a seat left inside 90 s of its
  admit stays counted until the 90 s are over. The socket asks nothing:
  its request carries no account, and the two shapes that would have
  asked there (the room's call to the platform naming the account, or
  the account in the URL) each change the contract or the path the
  client is built against.
  Nothing changes in the room, the contract or the admit's count of 17.
  A card table's check holds nothing and writes nothing, as before. What
  is left:
  - **a seat report that fails** is sent again 30 s later at the
    soonest: if the promise has run out by then, the lobby counts the
    seat neither as promised nor as sat until the report arrives;
  - **a report that waits** in the room's queue behind earlier ones can
    arrive after the promise ran out, the same way;
  - **`seats` takes any account id and any room name** of its game
    ("Money", above): a faulty service can still hold an account's cap
    with seats it made up. It can end no promise.
- **Done in PR 7c: a 4003 from a room is not a revoked key.** A guest
  whose sitting crosses 00:00 UTC is closed with 4003 at the next `open`
  (`open`, above). The page never forgets its key on a close with 4003
  from a room: it joins by the code again, once, and only the platform's
  own 401 `key_revoked` makes it forget the key (`web/arcade_tables.js`;
  "A room's 4003 is not a sign-out", above). Without that rule a guest
  who sits across midnight would lose the account.
- **Done in PR 7c: a close with 4002 `idle`** says "Idle for 20 minutes:
  you left the room" with Try again; if the code then answers
  `unknown_room`, the page says the room has closed and offers a new one
  (Create room, Back), with no automatic retry.
- **With the keep-alive work: a socket that fails to open after an
  admitted rejoin** falls to the page's own back-off (1, 2, 4, 8, then
  10 s, up to 20 tries), whose joins the client does not count. As on
  main.
- **The owner's question: a room's own 404 for a well-formed code** is
  counted as a wrong code. Twenty tries of a dead code lock the address
  out of every code, the private card tables' included, until the clock
  hour turns. Recorded, not decided.
- **For PR 7: a guest refused by its address** is told
  `daily_hands`, not the card tables' hint to sign in; and its seat is
  closed with 4005 also when the address is full only by rounds still in
  play.
- **Done in PR 11, with the split: the admit's numbers,** sized for a
  class of 30 on one address: 150 admits, 300 sockets and 20 new rooms an
  address key an hour, and 8,000 a day outside rounds. Wrong codes stay
  at the card tables' 20 an hour, which a class meets only by typing;
  the share link needs no code.
- **Done in PR 11: the split set anew,** the owner's ("The split at
  switch-on"), which ends the trial week's numbers. The guest address
  share is 7,500, so that an address that makes 50 accounts in a day
  stays under the tables' stop (34,600 against 35,000; a test).
- **Done in PR 10: the wake a round leaves outside open-to-result**, a
  waiting message's included: 0.07 to 0.10 s for a round people played,
  2.6 to 2.9 s for one nobody watched (the countdown's timer), 2 ms a message
  between rounds. `arenaAwakeUnseenMs` is 4 s from it, which covers
  what was measured. It does not cover everything: the platform's own work
  after it stamps a `result` (the room's call waits for it, up to its
  10 s cut, `CALL_MS`), the results the room sends again on alarms, and a
  sitting's admits past the 1 s fall on the arena's 20% kept back (700
  GB-s, 5,468.75 s a day). The cap on opens bounds that: at 640 rounds a
  day the 20% was about 8.5 s a round, at PR 11's 240 it is 22.8 s.
- **Done in PR 8d, its numbers set again in PR 11 with the split: a cap
  on the arena's opens in a UTC day,** 640 and 160 an account or address
  key then, 240 and 48 since ("A cap on the rounds opened", above). It bounds three things that
  the give-back of awake time left open; the numbers below are from
  before it:
  - **D1 rows.** The arena has no row line of its own and can fill the
    25,000 it shares with the card tables' deals and joins and the
    board's rank counts ("The numbers at switch-on", above). Since
    PR 8c a start that never begins no longer stops at the request line
    (76 such starts, 456 rows): it writes a lone guest's 13 rows, 6 at
    `open` and 7 at `result`, and only admits bound it. The outside
    line's 1,111 sittings a day are 14,443 of the 25,000 at switch-on;
    the PoC's 55 are 715 of its 1,500;
  - **a room's storage writes,** which nothing registers: about 3 a
    round, so at least 4,350 a day at 1,450 rounds, against about 7,000
    kept back;
  - **the real awake time of a faulty room** that reports at once and
    plays on: charged 10 s, awake 130 s. Up to 1,580 opens a day is
    about 26,300 GB-s, against the plan's 13,000.
- **Left by PR 11: racing copies of one `result` over-count the tables'
  `d1_rows`.** Done in PR 8b for the give-back, whose rows are on the
  arena's own line since PR 11: they are
  tallied only when the statement that settles the round changed a row
  (25 copies had added 325 for 61 rows written). What is left: every
  racing copy still calls `bank()`, which tallies 1 and 4 for each seat
  that earned, written or not: 13 a copy at most, so about 1,900 copies
  still fill the line. `bank()` and its tally are not touched here.
- **Done, for PR 7:** the page sends at once when it has been quiet for a
  window, as a modified client could, and the messages a seat then sends
  are counted again against the cap of 600 ("The registered round").
- **A round opened and never played: what still keeps its whole hold**
  to the end of its UTC day, requests and 130 s, on the day, on each
  account and on each guest's address. Done in PR 8c: a round whose seats
  had all left by the `ok` is reported with an empty result and gives its
  hold back as any result does (19 lone ones had locked an account and a
  guest's address for the day; 76 the request line). What is left, each
  erring high:
  - **a kept key the room gives up:** an `open` that got no answer, when
    the host does not start again with the same seats that day (once the
    seats change, the kept key is not used again; `open`, above).
    Planned as PR 8e. **To land before any kept key is reported with an
    empty result:** `open` answers `ok` for a stored key whose room and
    seats match even when that round is settled, and places no hold then.
    Before PR 8c a round that never began was never settled; now it is,
    within seconds. An honest room never opens a settled key again; a
    faulty one could play a round with no hold. The fix is one line and
    a test: read `settled_at` in `open`'s select and refuse;
  - **a host who leaves after `ok`:** done in PR 8d. The round is played
    to its end at once and charged by use ("A dropped seat"). What is
    left is an eviction in the moment that takes;
  - **an eviction between `open` and `result`, and a broken arena:** no
    result is sent;
  - **a result refused for good, a real result's failed give-back, and
    late results;**
  - **starts that never begin, or end at once, are bound by the cap on
    opens** since PR 8d ("A cap on the rounds opened", above): 48 a key
    and 240 a day since PR 11, so at most 3,120 rows on the arena's own
    line of 10,000, and 624 of the PoC's 1,000 (48), and in the room a
    saved record, its delete and two alarm sets a start, which nothing
    meters.
- **Done in PR 8d: a round that no person watches any more ends at
  once.** A host who left right after `ok` left a round that played with
  bots to an empty room, up to 130 s awake a start, and a client could
  do it on purpose. Built: the room plays the rest of such a round
  without the clock and reports it ("A dropped seat"). **It is played
  out, not cut short,** because the room has no places before its arena
  says the round is over: playing the remaining ticks keeps the judge's
  verdict on the whole log the one source of places, as for every round.
  A person knocked out before leaving keeps that place and `own`; a seat
  a bot took has `own` false and earns nothing. **Its CPU is not spread
  over events.** A turn of 50 ticks bounds how long the room holds its
  thread, not its CPU allowance. Cloudflare's limits page for Durable
  Objects says each incoming HTTP request or WebSocket message resets
  the remaining CPU time, and says nothing of timers
  (https://developers.cloudflare.com/durable-objects/platform/limits/,
  read 2026-12-23). So the whole rest of the round, up to 2,400 ticks
  and about 50 ms of the arena's steps, may run on the allowance of the
  last close. That is no worse than before: the bots-only round used
  the same CPU, on timers, with no event between. If the allowance runs
  out the object is reset: the round is void, no result is sent and its
  hold stays, which errs high. PR 10 measured it: the rest of such a
  round ran in one event, 63.0 ms with two bots and 106.2 ms with four,
  and was not stopped. The countdown's timer, which stayed pending up to
  3 s after the result (2.6 to 2.9 s measured), is cancelled since PR 11
  once the round is played out; the 4 s the platform charges, set before
  that, now errs high.
- **An address's share bounds a key, not a person.** A key's guests
  hold a quarter of each line. Four linked accounts at one address can
  still take the whole awake line (four times 42 rounds of full length)
  and all 40,000 requests: the owner's rule exempts them.
- **A Durable Object's CPU limit on the Free plan**, above.
- **A client that predicts its own robot** hides the delay: ADR 0011's
  fallback, for after the phone trial.

### What the switch-on closed, and what it leaves

PR 11 switches the arena on in production. Each item that stood before
it, with what became of it:

- **the split:** set, the owner's of 2026-12-26 ("The split at
  switch-on", below). It ends the PoC's trial-week numbers;
- **the admit's hourly numbers and the day's count outside a round,**
  sized for a class of 30 on one address: 150 admits, 20 new rooms and
  300 upgrades an hour; 8,000 a day outside rounds, 1,600 an address key
  (a fifth), counted 8 at the admit and 18 at the socket;
- done in PR 10: the wake outside open-to-result measured and
  `arenaAwakeUnseenMs` set from it, 4 s;
- measured in PR 10: the whole rest of a round nobody watches ran on one
  event, 63.0 ms of CPU with two bots and 106.2 ms with four, and was not
  stopped. A round of four bots that is known to run its whole 2,400
  ticks was not seen: the room does not report the ticks of a round
  nobody watches. Locally the judge steps such a round in about 46 ms
  (64 ms in a cold module), so the edge's 106.2 ms is of that order;
- **the hourly limits and the day's shares by one key:** the arena's
  hourly limits count by the IPv6 /56 too (`limitIp` with `wide`), so a
  /56 holder is held to 150 admits an hour. Wrong codes stay counted by
  the /64, the card tables' count (above);
- **the cap on opens:** 240 a day and 48 a key, inside a D1 row line of
  the arena's own (10,000), so the arena can no longer fill the rows the
  card tables share. Five keys can still close the arena for its day;
- **`open` refusing a key whose round is settled** (planned as PR 8e):
  built, `bad_request`. Reporting a kept key the room gives up with an
  empty result is not built: such a key keeps its hold to the end of its
  UTC day, which errs high;
- **messages from a socket the room has closed:** PR 10 measured that the
  edge keeps delivering them, each a Durable Object request. Closed in
  the room: at the ninth (`AFTER_CLOSE_MOST` and one) it resets itself,
  once a socket, which ended the connection on `wrangler dev`; the 8 are
  in a sitting's count outside rounds (26). The round the room holds is
  saved first with its count, with its real places once its last tick is
  played (so a capped seat cannot void a decided round) and as void
  before that or while its `open` is in flight, so its holds go back at
  the next alarm instead of staying to the end of the day; the attacker
  had to sit in it. In a round, a seat's 600 messages and its 8 after the
  close are its whole share. That the edge ends the connection too is
  checked on the PoC before production ("Deploying the switch-on");
- **the countdown's timer after a round nobody watched:** cancelled once
  the round is played out (PR 10 measured it keeping the room awake 2.6
  to 2.9 s past the result). `arenaAwakeUnseenMs` stays 4 s, so it errs
  high by that;
- **the lobby's storage writes against what is kept back:** summed with
  the switch-on numbers ("The split at switch-on"): at most about 5,400 of the
  about 7,000. Registering a room's writes is not built.

Left, with what each risks:

- **a capped seat whose person has left** keeps `own` and stands still
  (so before PR 8d too). Only a client that sends all 600 messages gets
  there; a seat that stands still earns by its place, as any;
- **racing copies of one `result`** each call `bank()`, which tallies its
  credit rows on the tables' line, written or not: 13 a copy at most.
  Only a faulty room sends such copies, and `bank()` is not to be
  touched;
- **the ticket's address** is not compared with the socket's. The admit
  counted its own address; a socket from another address spends that
  other address's hourly upgrades and day's part;
- **no ping in a room:** a socket that dies silently between rounds is
  found only by the 20-minute report or the next start, and in a round by
  the page's own 2 s with no tick. A ping would cost a message each time,
  out of the sitting's ten between rounds; not built;
- **many IPv6 addresses:** a free /48 holds 256 /56s, so five /56s can
  close the arena's day (its opens or its count outside rounds) in about
  25 minutes. Not new, the arena only, and nothing is minted;
- **the 20 to 1 count** is still open ("What settles the count"): budgets
  count every message as one request, so they err high;
- **coming back into a live round:** not built; the page joins again
  after the round.

### The split at switch-on

The owner's decision of 2026-12-26 (item 76): Bomb Factory is played
online in production, and the account's 100,000 Durable Object requests a
day are split **card tables 35,000, the bomb arena 50,000, the PoC
10,000**. Each line keeps the pattern it had: the card tables stop at
their share and stop seating new players below it at the trial week's
ratio (65,000 of 75,000), rounded down to 30,000; the arena's
rounds hold at most 80% of its share, and the 20% above holds its count
outside rounds; the PoC's lines together fit its 10,000. What is left,
5,000, is kept back for what no line counts (`REQUEST_SPLIT` in
`server/src/limits/budgets.ts`; `server/test/wrangler-config.test.ts`
holds the sum).

| Durable Object requests a UTC day | Production | The PoC |
| --- | --- | --- |
| Card tables: line, stop | 30,000, 35,000 | 2,800, 3,000 |
| Bomb arena: rounds' line (of its share) | 40,000 (50,000) | 5,600 (7,000) |
| Bomb arena: outside rounds, in the share above the line | 8,000 | 1,400 |
| Together | 85,000 | 10,000 |
| Kept back | 5,000 | |

| Other lines and shares | Production | The PoC |
| --- | --- | --- |
| A guest address's share at the card tables (Vietnam day) | 7,500 (27,500 in the trial week) | 1,200 |
| The arena: each account's share, and a guest address key's | 10,000 requests, 5,468,750 ms awake | the same, under its 5,600 |
| The arena: awake line | 21,875,000 ms (2,800 GB-s) | 5,200,000 ms |
| The arena: D1 rows, a line of its own | 10,000 | 1,000 |
| The arena: rounds opened, a day and a key | 240 and 48 | 48 and 48 |
| The arena: an admit's count outside rounds, and a socket's | 8 and 18 (1 when the room refuses the socket); an address key a fifth of the line | the same, of 1,400 |
| The arena: an address's hourly admits, new rooms, upgrades, wrong codes | 150, 20, 300, 20 (by IPv4, or IPv6 /56; wrong codes by /64) | the same |

- **The account's other daily limits.** Awake: the tables' metered games on both
  deployments 4,800 GB-s, the card tables 2,000, the arena 2,800 and the
  PoC's 666: 10,266 of 13,000. D1 rows written: the card tables' line
  25,000, the arena's 10,000 and the PoC's 1,500 and 1,000, 37,500 of
  100,000, before runs and accounts. Storage writes: the card tables'
  stop 90,000 and the PoC's 3,000 leave about 7,000 for what nothing
  meters. Of those the arena may write, unmetered, at most about 5,400
  a day at its caps: 5 writes for each 9 units of its count outside
  rounds, 4,444, the most an admit and a socket the room refuses can
  write (the lobby's promise, the room's record, ticket and alarm, and
  the ticket spent; a seated sitting writes about 12 for its 26), and its
  rooms' rounds 960 (four a round, 240 rounds; a reset adds its round's
  record). Not in it: a seat report every 20 minutes of a long sitting,
  and the card lobbies' own.
- **What a class of 30 guests on one Wi-Fi address gets:** at the card
  tables about 8 hands each alone with bots or 13 at tables of four; in
  the arena 61 sittings, 4 rounds of four at once and about 9 a day
  together, 48 rounds opened. Signed in with Google, each player has an
  account's own shares of rounds instead, but still the address key's
  fifth of the count outside rounds and its hourly admits, which guard
  the whole arena against one source.
- **What one source can do:** spend an address key's fifth of the
  arena's line outside rounds (1,600), its share of rounds, and its 48
  opens; five keys close the arena's day, either by its opens or by its
  count outside rounds. None of it reaches the card tables' lines.

### Deploying the switch-on

The owner deploys; nothing here is run by an agent. In this order,
because the platform binds the arena's class by its Worker's name, and the
page opens rooms as soon as it is live:

1. **The PoC first**, so the account's sum holds before production's
   arena line goes up: `D1_DATABASE_ID_POC=<id> scripts/deploy-api-poc.sh`
   (migration `0017` on the PoC's database, then its Worker with lines of
   10,000 together), then `scripts/deploy-arena.sh --poc` (the room that
   resets at the ninth message after a close). Either order between the
   two.
   1b. **On the PoC:** `node tools/harness/arena-closed-socket.js` opens a
   room as a new guest, gets the room's 4008, never answers it, sends 9
   more messages and says whether the connection ended (exit 0) or stayed
   open (exit 1). Production goes on only on exit 0: otherwise the reset
   does not end the edge's delivery, and the closed-socket risk stands.
2. **Production's arena Worker,** from this PR's head, before it is
   merged: `scripts/deploy-arena.sh --production`. It creates the
   `ArenaRoom` class (migration tag `arena-v1`) under `neon-arcade-arena`,
   bound to the platform's `ArenaCalls`, which production exports since
   PR 6a. No route, address, D1 or secret.
3. **Production's platform,** from the same head:
   `D1_DATABASE_ID=<id> scripts/deploy-api.sh`. It applies migration
   `0017_arena_rows.sql` (one column, `table_writes.arena_rows`, default
   0) before the code, then deploys the Worker that binds `ARENA_ROOMS`
   and runs the new split. The card tables' line drops to 30,000 at once
   (the busiest counted day so far: 1,876).
4. **Merge.** Jenkins builds and deploys the site, whose page then opens
   Bomb Factory rooms on the live server, and, with `DEPLOY_API=true`,
   deploys the platform again from `main`, the same code.
5. **Check:** `/v1/health` answers `{"ok":true}`; `POST /v1/arena/rooms`
   with no key answers 401 `unauthorized`, not 503 `arena_off`.

A platform deployed with the binding before step 2 fails to deploy: its
class's Worker does not exist yet. A site deployed before step 3 shows
rooms that answer `arena_off`, which the page tells as such. **To switch
the arena off:** take the `ARENA_ROOMS` binding out of
`server/wrangler.toml` and set `arena` back to `Boolean(base) && base !==
API_BASE` in `web/arcade_net.js`, merge, and deploy the platform; every
arena path answers `arena_off`, the live page offers no rooms, and the
rooms' Worker can stay.

### What settles the count

**Not a day of the dashboard's Durable Object requests set against
`table_writes.requests`**, as this page said before the measurement.
Cloudflare's pricing page says the 20:1 ratio "does not affect Durable
Object metrics and analytics, which reflect actual usage", and the run
showed it: 2,003 messages and 6 closes read as 2,009 requests, not about
106. The analytics show every message whichever way the limit counts.

What does settle it:

- a number Cloudflare shows **against the daily limit** (the account's
  usage of the day), read before and after a known number of messages; or
- Cloudflare's answer in writing to: "Does the Workers Free plan's limit of
  100,000 Durable Object requests a day apply the 20:1 ratio to incoming
  WebSocket messages, as billing does?"

Never by running the account towards the limit: a spent day stops every
live table. The answer bears on the card tables too: their own count
counts each message as one request (`TABLE_LIMITS.messagesPerRequest` 1),
as the owner decided, so the answer could only show them counting high.

### Limits a room is written within

From Cloudflare's docs, read on 2026-12-20; not measured.

- **50 subrequests a request** on the free plan, and a call through a
  service binding is a subrequest
  ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/#subrequests)).
  The same table allows 1,000 to Cloudflare's own services and does not
  say which a binding call is: plan on 50.
- **32 Worker invocations a request:** "A single request has a maximum of
  32 Worker invocations, and each call to a Service binding counts towards
  this limit"
  ([service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/#limits)).
- **A pending call keeps a room awake**, and billed, until it returns or
  for 15 minutes: "Pending I/O and open outbound connections prevent a
  Durable Object from being evicted. Examples include service binding
  requests"
  ([lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)).
  So a room's call to the platform is short, and a retry waits on an
  alarm, never on a promise.
- **A Worker's entry module exports only handlers, functions and
  classes** (found in a local run, not in the docs). A plain constant
  stops the script when it starts; `wrangler deploy --dry-run` does not
  catch it, a local run does.

### The PoC measurement

2026-12-20, 08:43 to 09:43 UTC, on the PoC deployment. The kit is on the
branch `KaneNguyen03/first-game-service-setup`, which is not merged; its
runbook is `docs/arena-poc.md` there. It deployed a measurement Worker
with one Durable Object class, no D1, no secret and no address, and
routes on the PoC platform behind a switch and a key. Afterwards the PoC
platform was put back and that Worker deleted.

| Sent | Read from Cloudflare's analytics |
| --- | --- |
| One socket by each route, one message each | Each got the room's answer |
| A match: 4 sockets, 2,001 incoming messages (500 each and one to start the clock) in 120 s; the room sent each socket 2,400 ticks from a timer in memory | The room counted 2,001. The match's object: duration 15.363 GB-s, active time 120.02 s, CPU time 0.39 s, 9,612 outgoing messages (the call steps added 0.035 GB-s, 0.27 s and 0.04 s). In the whole run 2,009 requests of type `hibernation`, which fits one for each of 2,003 messages (the two checks' among them) and one for each of the six sockets closing, and 6 of type `http`: the upgrades |
| 200 calls from the platform to the Worker, service binding (10 requests of 20) | The platform: 10 requests and 200 subrequests. The Worker called: 200 invocations |
| 200 calls from the platform to the room, object binding | 200 Durable Object requests of type `http`; no row for the Worker |
| 200 calls from the room to the platform, service binding | 10 Durable Object requests; the platform: 210 requests |

- **Its whole cost, as read:** 2,225 Durable Object requests, 435 Worker
  invocations and 15.4 GB-s. In the object step the analytics showed 8 of
  the platform's 10 requests and 160 of its 200 subrequests, still short
  at the end, so at least 437 invocations were made.
- **Not read:** any number against a daily limit. So the run does not say
  how the limit counts socket messages, nor whether the 400 calls made
  through a service binding (200 each way) count toward the Workers'
  100,000.
- **Reading the analytics:** rows took up to 25 minutes to appear: the
  match's rows were missing at 14 minutes and present at 24; the call
  steps' rows were present at 10. The measurement Worker's rows (it had no
  address) carry `scriptName=__unknown__`. Incoming messages of sockets on
  the hibernation API are in `durableObjectsInvocationsAdaptiveGroups`,
  not in `durableObjectsPeriodicGroups`, whose incoming count stayed 0.

### The PoC measurement of 2026-12-26

PR 10, 16:47 to 17:42 UTC, against the PoC as the owner deployed it on
2026-12-23 (the platform and the arena's room of `main` after PR 8d) and
its page. Nothing was deployed or changed. Headless Chromium pages played
Bomb Factory on the PoC page as guests from one address (Playwright, on
the shared 2-core build machine; `?seed=` only, for the hub's tap
targets), and a WebSocket client written for the purpose took two steps
by itself (the socket the room closed, and the round of four bots). Read back:

- the PoC's own records, with `SELECT` only: the day's row of
  `table_writes` (`arena_requests`, `arena_ms`), `service_rounds`
  (`opened_at`, `settled_at`: the platform's clock) and `rate_limits`
  (`arena:outside`), before and after each step;
- Cloudflare's GraphQL analytics for the arena's namespace, by object and
  minute, with the deploy token, reading only:
  `durableObjectsPeriodicGroups` (`activeTime`, `duration`, `cpuTime`,
  `exceededCpuErrors`) and `durableObjectsInvocationsAdaptiveGroups`
  (`requests` by type, CPU quantiles a request). Rows appeared within a
  few minutes this time.

The pages were not people: each pressed a random arrow key every 0.1 to
0.4 s, and in the short rounds also planted, which ended them early. Each
row below is one round, played once, on a PoC nobody else used that UTC
day. Each step had a room of its own, and the pages sat idle for 70 s
before a start and 150 s after a result, so each part fell in minutes of
its own.

| Round | People | `open` to `result` | Room awake (analytics) | Awake outside it | Messages the pages sent in the round | The room's requests in the round (analytics) | Charged to the day | CPU in the round | Largest event's CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Short | 2 | 13.342 s | 13.408 s | 0.066 s | 20 | 20 | 34 (the floor) | 55.9 ms | 7.5 ms |
| Short | 4 | 14.795 s | 14.890 s | 0.095 s | 29 | 29 | 38 (the floor) | 63.8 ms | 11.1 ms |
| Long | 2 | 100.039 s | 100.129 s | 0.090 s | 264 | 264 | 268 | 483.7 ms | 12.3 ms |
| Long | 4 | 105.043 s | 105.144 s | 0.101 s | 133 | 133 | 140 | 543.3 ms | 25.9 ms |
| Nobody watched it, two bots | 2 | 0.437 s | 3.057 s | 2.620 s | 1 (the start) | 3 (the start, two closes) | 30 (the floor) | 67.8 ms | 63.0 ms |
| Nobody watched it, four bots | 1 | 0.160 s | 3.041 s | 2.881 s | 1 (the start) | 2 (the start, the close) | 30 (the floor) | 110.1 ms | 106.2 ms |

What it settles:

- **The wake outside `open` to `result`** (`arenaAwakeUnseenMs`): 0.07 to
  0.10 s for a round people played. A round nobody watched: 2.6 to 2.9
  s, the countdown's timer, which the room leaves pending up to 3 s after
  the start while the round is played out at once. After a result the room
  was awake for nothing more while its people sat on, to the next event:
  the pricing page says "Idle objects that qualify for hibernation are
  not charged for duration, even before the runtime has hibernated
  them". Outside rounds, an admit kept the room awake 0.03 to 0.33 s
  (with its socket and seat report), a message between rounds 2 ms, four
  people leaving 0.08 to 0.10 s. So `arenaAwakeUnseenMs` is 4 s: 3 s for
  the countdown and 1 s for a sitting's wakes. Every awake second was
  billed at 128 MB.
- **What a round's requests are:** one Durable Object request for each
  message a page sent, exactly. The room's count, charged to the day, is
  the round's messages and what each seat's wait cost (its admit, its
  upgrade, and the host's start): 268 = 263 + 3 + 2 for two people. For
  four it would be 141 = 132 + 3 + 3 x 2, and the day was charged 140:
  the room sends its count with the result, and a message that arrives
  after that, most likely the end message of a page that was short of
  CPU and answered after the room's 2 s wait, is not in it. The holds
  were 1,230 and 2,430: a long round used 22% and 6% of them.
- **The CPU limit:** above, "A Durable Object's CPU limit on the Free
  plan". `exceededCpuErrors` was 0 in every minute.
- **A round nobody watches lives on one event:** its rest, from its
  first tick to its end, ran in the close event that left it empty: 63.0
  ms of CPU with two bots, its result 0.437 s after its `open`, and
  106.2 ms with four (one person who started a round with three bots and
  dropped at the count; places 1, 1, 3, 4), its result after 0.160 s. How
  many ticks each played is not reported, so a four-bot round known to
  run its whole 2,400 ticks stays unmeasured.
- **The edge keeps delivering from a socket the room closed.** The client
  was admitted to a room of its own, sent 11 messages, was closed by the
  room at the 11th (4008), never answered the Close and went on sending:
  100 messages at ten a second, from 56 s after the close, then in a
  second room 420 at one a second for 7 minutes. Every one arrived and
  was a Durable Object request: 101 and 421 in the analytics (each with
  the client's own close). The connection stayed open until the client
  ended it, 86 s and 8 minutes after the room's Close. The room counts
  such messages and drops them; outside a round nobody adds them to any
  line. Each cost about 0.15 ms awake and 0.08 ms of CPU.
- **The room's count holds for the outside line too:** each sitting took
  18 from `arena:outside` (17 at the admit, 1 at the socket), 270 for the
  15 sittings.

Not measured, and why:

- **The 20 to 1 count**, as above: no number against the daily limit.
- **The service binding's calls against the Workers' daily count:** not
  read again; the budget counts them.
- **A lost arena's catch-up:** it needs a trap, and the deployed room has
  no way to cause one.
- **The first tick in a cold isolate:** ticks run on timers and the
  analytics give CPU a minute and a request; the day's first round, in a
  cold isolate, cost 4.2 ms a second, as the later ones did.
- **People on phones:** two pages sent 1.4 messages a second a seat in
  the long round; four, short of CPU on this machine, 0.3. The planning
  numbers stay the bots' ("The registered round").

## Open points before implementation

From the last review of this page. None changes a rule above; each is
settled before the first service is written.

- **Cost between rounds.** A room that stays awake while people sit
  between rounds is counted nowhere: `open` counts a round, not the wait.
- **The same key with other seats.** Settled in PR 2: an `open` whose key
  is already stored with another room or other seats answers
  `bad_request`.
- **A third check for the first service**, beside the two ADR 0013 names:
  a room test where a dropped seat's rank has `own` false (PR 4), and a
  platform test that `own` false banks nothing (PR 3,
  `server/test/service-results.test.ts`). PR 5 joins the two ends: a
  seat that dropped, through the room's own `result`, banks nothing at
  the real platform (`server/test/arena-room.test.ts`).
- **A heading under `result`.** Settled in PR 3: it says what is checked,
  the age from opened-at.
- **`revoked` in ADR 0013.** Its summary of the contract names three calls
  and leaves the fourth out.
- **`docs/architecture.md`, "Server domains".** "The code moved into them"
  now follows the game-service sentences, so "them" no longer points at
  the domain folders.

## Versions

The contract only grows. A field is added on the platform first and used by
a game service in a later change, so the two deploy on their own.

Amended 2026-12-22, still v2: no call, field or answer is added. `open`
also refuses, with `daily_hands`, a seat whose account has no awake time
left or whose guest's address has no room; `result` gives awake time back
and may raise the day's requests above the hold.

Amended 2026-12-23, still v2: no call, field or answer is added. `ranks`
in `result` may be an empty array, an empty result: the round was opened
and never began, nothing is banked and the hold gives back. The
platform's change and the room's use land in one change (PR 8c), and the
platform deploys first, with no round in play: until it has, an empty
result is refused `bad_request` and dropped, and the hold stays as before.

Amended 2026-12-23 (PR 8d), still v2: no call, field or answer is added.
`open` also refuses a seat whose account, or whose guest's address, has
opened its share of the day's rounds (`daily_hands`), and every round once
the day has opened its most (`daily_limit`). The room plays a round nobody
of its layout watches any more to its end at once and reports it as any
round. The platform's migration `0016` only adds two counters and is
applied before the platform's code; the room's change needs none of it,
and deploys after, with no round in play.

Amended 2026-12-26 (PR 11), still v2: no call, field or answer is added.
`open` answers `bad_request` for a key whose round is settled, where it
answered `ok`; an honest room never sends one. The room resets itself
past 8 messages from a socket it closed, which voids a round in play as an
eviction does. Production binds the arena. The platform's migration `0017`
only adds a counter and is applied before its code; the room deploys
first ("Deploying the switch-on").

Amended 2026-12-27 (beach maps), still v2: none of the room's calls to
the platform (`open`, `seats`, `result`, `revoked`) changes. The
platform's admit to the room does: it passes the page's wire (`v`), and
passes on the room's new refusal, `old_page`, giving the lobby's promise
back for a new room. The room refuses any wire but its own, keeps the host's pick of
map, draws Random, and logs the map. The messages grow: `room` and
`count` gain `"map":n` (8 bytes each), and the host's `pick` is a message
of 20 bytes, under the 200 the room reads; a pick counts against the ten
messages a sitting may send between rounds like any other, so the room's
budget and its meter are as they were.

Amended 2026-12-30 (animals), still v2 of the contract, wire 3: none of
the room's calls to the platform changes, and no handler of the platform
does. Each seat plays an animal, which sets what its robot
starts with (`arena::ANIMALS`); a speed is now whole units a tick, so an
animal can be a little faster or slower than another (`Animals`, in the
table above). `room` gains `"animal":n` a seat and `count` gains
`"animals":[...]`, at most 40 bytes more; a seat's choice is a message of
21 bytes that counts against the ten a sitting may send between rounds.
The log's head gains a byte (version 3) and `ar_new` an argument
(interface 18). **Deploy the arena room by hand, then merge**, which
deploys the page: the simulation changed, so a page and a room of
different wires would not play the same round, and the room refuses the
other wire (`old_page`). Between the two, every open page is told to
reload; a page deployed before the room would be refused by the old room
in the same words, so the room goes first. **The platform Worker is
deployed too**: its handlers do not change, but it is built from
`server/src/core.ts` and `server/src/gen/proto.ts`, which did (interface
18, wire 3), with the rules wasm of the same commit.

**The change of 2026-12-27 is the exception to the rule above**: it cannot deploy on
its own. The room refuses every admit without the wire, so the platform
must forward `v` first, and every page open across the room's deploy is
refused until it reloads. **Deploy in this order:** the platform first
(it forwards `v` and knows `old_page`; with the old room it changes
nothing), then the arena room, then merge, which deploys the page.
Between the room and the page every open page is refused `old_page`:
pages from before this change have no words for it and say "Something
went wrong" (the page shows only the code's own line, and no line of
theirs says to reload), and a reload once the site is live seats them.
A room deployed before the platform would refuse every admit, since the
old platform sends no `v`, and the old platform turns that 409 into a
500.
