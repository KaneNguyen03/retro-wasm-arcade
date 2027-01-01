/**
 * How the Cloudflare account's 100,000 Durable Object requests a day are
 * split, as the owner set it on 2026-12-26 (`docs/game-services.md`, "The
 * split at switch-on"): the card tables, the lobby and Lantern Quays
 * 35,000 (their stop; their line 30,000), the bomb arena 50,000 (its rounds
 * hold at most 80% of it, 40,000; the rest holds its count outside rounds,
 * `TABLE_LIMITS.arenaOutsideDay`), the PoC 10,000 for all of its lines, and
 * 5,000 kept back for what no line counts. They sum to 100,000
 * (`wrangler-config.test.ts`). One address of guests of 20 accounts, and of
 * 50, drawing on two Vietnam days' shares, each overrun and past its
 * comeback margin, stays under the tables' line and stop.
 */
export const REQUEST_SPLIT = { tablesLine: 30_000, tablesStop: 35_000, addressShare: 7_500, arenaRequests: 40_000, arenaAwakeMs: 21_875_000, pocAll: 10_000, keptBack: 5_000 } as const;

/**
 * Per table: actions other than moves (play again, start, remove, leave) per
 * minute, from all its sockets together. Each may cost a storage write; this
 * caps them at 30 a minute whatever the clients do (moves are paced by the
 * turns, and by `SOCKET_LIMITS.hardPer10s`).
 */
export const TABLE_LIMITS = {
  actionsPerMinute: 30,
  /** Hands one account may be dealt in a day (Vietnam clock): about ten
   *  hours of play, and a bound on what one scripted player costs. */
  handsPerAccountDay: 150,
  /** Hands dealt to players at one address (its salted hash; IPv6 by /56)
   *  in a day: a whole school on one Wi-Fi address, or many players behind
   *  one mobile carrier address (CGNAT, common in Vietnam), have room. */
  handsPerAddressDay: 1_000,
  /** Storage writes at all tables together in a UTC day (Cloudflare's day:
   *  the free plan's limits reset at 00:00 UTC, 07:00 in Vietnam): every
   *  write a table makes, in every phase, counted on the UTC day it was
   *  made (`TableState.unbilled`, `table_writes`). A deal needs room under
   *  it for its own hand and for every hand in play (`writesPerHand` each,
   *  `table_holds`), and a join is refused when a deal would be: "the
   *  tables are full" until 07:00 in Vietnam. Past it, a table bills at
   *  every event what the event before it wrote (`TableState.near`). */
  writesAllTablesDay: 80_000,
  /** The hard stop: once a table's bill finds this many writes billed at
   *  all tables in the UTC day, the table aborts any hand in play (nothing
   *  settles, stakes go back), closes every socket with 4006 and seats
   *  nobody, and the Worker refuses comebacks, until 00:00 UTC
   *  (`TableState.stop`). The 10,000 rows left below the free plan's
   *  100,000, less the PoC's stop (3,000) on the same account, are for
   *  both lobbies (not metered yet) and for writes tables have not billed
   *  (fewer than `writesBilledEvery` each; past `writesAllTablesDay` at
   *  most an event's). */
  writesStopDay: 90_000,
  /** D1 rows the tables write in a UTC day, of D1's 100,000 for everything:
   *  each deal counts the rows of its own batch (`dealRows`), each bill
   *  the rows of its own (the bill, released holds, charges), and each bank
   *  of a Tiến lên hand's weekly points its own (`CREDIT_ROWS` per person
   *  who earned, and 1: ./points.ts), and each bomb arena round the rows
   *  of its `open` (`openRows`: 8 for four people, and one for each
   *  address key with a guest) and of its `result`. A deal needs
   *  room for its rows under this, and a join for a deal of one player.
   *  A hand of one player costs about 7 rows (12 with its weekly points),
   *  six people at six addresses about 17. Deals stop here; the hands
   *  still in play and the bills still come: a few rows a hand (typically
   *  about 3,000; more when many hands over `writesPerHand` are in play, a
   *  charge row per key each), a bill every `writesBilledEvery` writes up
   *  to `writesAllTablesDay` (about 2,000), past it one a table event (at
   *  most 10,000), and the weekly points of the Tiến lên hands in play. So
   *  at worst about 40,000, and those points. With the PoC's tables at their worst (about
   *  2,500, TABLE_D1_ROWS_DAY 1,500), that leaves about 57,000 of D1's
   *  100,000 for
   *  runs (about 12 each, their rate counters included), new accounts
   *  (5 each) and the one rate-limit row of each table join. Stake holds
   *  and settlements (TABLE_STAKES, off) are not in it. */
  d1RowsAllTablesDay: 25_000,
  /** The storage writes one counted hand stands for: a hand that costs more
   *  is charged as ceil(writes / this) hands on its players' and addresses'
   *  daily counters (every game). Also the room a deal needs under
   *  `writesAllTablesDay`. */
  writesPerHand: 80,
  /** The board game: the writes a deal needs room for, a write a step and
   *  its alarms. Bots took 131 steps with two and 211 with three (medians). */
  boardWritesHold: 240,
  /** A game for two: the writes a deal needs room for. A full board is 225
   *  moves, each a write, its alarms at most 40 in the 20 minutes a game may
   *  take; the rest is for the deal, the end and comebacks. */
  duelWritesHold: 300,
  /** The board game: a game that has made about this many writes (looked at
   *  between steps) ends for whoever is worth most: ten times `writesPerHand`,
   *  past the longest game measured (539 steps with three). Each step is a
   *  write, a person's at least `CLOCK.boardStep` and a bot's `CLOCK.bot`
   *  after the last, so this takes 12 minutes or more. */
  boardWritesMost: 800,
  /** A table adds its storage writes to `table_writes` at every deal, at
   *  the end of every hand, when it closes, and whenever this many are
   *  waiting (one, once the count passed `writesAllTablesDay`), so the
   *  count at all tables is never far behind. */
  writesBilledEvery: 40,
  /** A hand in play holds `writesPerHand` at all tables (`table_holds`)
   *  from its deal until it ends; a hold whose table never ended its hand
   *  (gone for good) stops counting after this, a little past `CLOCK.handMax`. */
  holdLastsMs: 21 * 60_000,
  /** Seat changes a private room's host may make (add, remove or change a
   *  bot) between one deal and the next: each is a storage write, and a
   *  room whose host only shuffles bots deals no hand to count, so this is
   *  what bounds them (40 writes per hand at most). */
  seatChangesPerHand: 40,
  /** Durable Object requests at all tables and the lobby in a UTC day, as
   *  the tables count and bill them (`TableState.requestUnits`, then
   *  `table_writes.requests`): every request a table serves or alarm it
   *  runs, every call to the lobby made for it or by it, each socket that
   *  opens or closes, and every message of an open socket at a table that
   *  holds state. What no line counts is recorded beside it: a socket call
   *  whose ticket fails (`table_writes.stray`), and messages from a socket
   *  that is not open or at a table that holds nothing
   *  (`table_writes.stray_messages`). Past it the Worker seats nobody new
   *  (`tables_full`); comebacks to a seat still held go on, and tables
   *  already playing deal on. From `REQUEST_SPLIT`. The busiest day of the
   *  first nine counted 1,876. */
  requestsAllTablesDay: REQUEST_SPLIT.tablesLine,
  /** The hard stop for requests: a table whose bill finds this many acts
   *  as at `writesStopDay`, and the Worker refuses comebacks. What is above
   *  the line and kept back is for what no table counts and for what tables
   *  have not billed or have lost. */
  requestsStopDay: REQUEST_SPLIT.tablesStop,
  /** A table bills the requests it counted on their own once this many
   *  wait, and saves (only a table whose requests come without writes gets
   *  there: at most a D1 row and a storage write per this many). */
  requestsBilledEvery: 50,
  /** Incoming WebSocket messages counted as one request: each one. Billing
   *  takes 20 as one
   *  (https://developers.cloudflare.com/durable-objects/platform/pricing/),
   *  but no page says the free plan's daily limit does, so the owner
   *  decided to count every message. */
  messagesPerRequest: 1,
  /** Each guest account's share of the requests the tables count, in a
   *  Vietnam day (`table_hands.requests`, beside its hands): taken
   *  `requestsTakenEvery` at a time for its sockets' messages,
   *  `requestsPerHand` at each deal it is dealt into, and what each of its
   *  joins and comebacks costs (`requestsPerJoin` for one that seats it).
   *  An evening of 40 hands of Tiến lên with bots is about 1,400 (about 21
   *  messages and 10 others a hand). Once it is spent the Worker refuses
   *  its joins (and comebacks, but to a hand it is in) and the next deal
   *  does not deal it in; a hand in play plays out, its messages after the
   *  share recorded, not counted. The PoC's is smaller (`tableBudgets`). */
  requestsPerGuestDay: 2_000,
  /** The same for an account linked to Google, which needs a real Google
   *  account: room for the 150 hands a day (`handsPerAccountDay`), and no
   *  share of its address. */
  requestsPerSignedInDay: 5_000,
  /** The share of each address key (IPv4, or an IPv6 /56) for its guest
   *  accounts together, from the split: 7,500 since the arena's switch-on
   *  (27,500 before it), so 30 guests on one school address have about 8
   *  hands each alone with bots (about 31 a hand) or 13 at tables of four
   *  (about 74 a table's hand); accounts linked to Google take nothing from
   *  it. Two Vietnam days touch a UTC day, so one address of guests counts
   *  at most twice this, each day's overrun and its comeback margin: under
   *  the tables' line for 20 accounts and under their stop for 50
   *  (`docs/online-tables.md`, "What one abuser can still do"). */
  requestsPerAddressDay: REQUEST_SPLIT.addressShare,
  /** What a join or comeback takes from the shares, at least, when the table
   *  counted anything for it: about what an unused quick join costs (the
   *  lobby, the admit, the socket's open and close, reports, the table's
   *  alarms until it closes). A wrong room code at a table that holds
   *  nothing takes nothing. The table writes it with its next bill
   *  (`TableState.owed`), not a D1 batch for each. */
  requestsPerJoin: 7,
  /** How far past its account's own spent share the Worker still lets a
   *  comeback (a resume or a room code) through to the table, which takes
   *  back only a player in the hand in play: ten comebacks, so a phone that
   *  slept does not lose its hand. */
  requestsComebackMargin: 70,
  /** The same past a guest address's spent share, which its guests share:
   *  the other tables' refused deals add 10 each to it and their comebacks
   *  7, so a class keeps its hands in play. It counts in the bound
   *  (`wrangler-config.test.ts`). */
  requestsAddressComebackMargin: 500,
  /** What a deal takes for each person it deals in, and once for each
   *  address with a guest among them: the hand's alarms (at most 8 with
   *  bots, 9 for four people, `write-budget-clock.test.ts`) and its lobby
   *  reports, which no socket carries. */
  requestsPerHand: 10,
  /** A socket's messages are taken from the shares this many at a time: at
   *  its open, then each time they run out. Each take is one D1 batch of a
   *  row for the account and one for a guest's address; what a socket
   *  leaves untaken when it closes stays taken. */
  requestsTakenEvery: 20,
  /** The bomb arena: the Durable Object requests its rounds may hold and
   *  use in a UTC day, from the split: 80% of its 50,000. `open` holds a round's most (`roundHold`) and
   *  refuses a round that would pass it; `result` gives back what the round
   *  did not use, or adds what it used above its hold
   *  (`arenaChargeMost`), so the count may end above this line. */
  arenaRequestsDay: REQUEST_SPLIT.arenaRequests,
  /** The bomb arena: each account's share of the requests held in a UTC
   *  day, the round's whole hold for each person's seat: a quarter of the
   *  arena's line, so four rounds of four at once. Not a quarter of a
   *  deployment's own line: with the PoC's two rounds it would open none. */
  arenaRequestsPerAccountDay: 10_000,
  /** The bomb arena: the guests at one address key share one account's
   *  share of the requests, whichever of them plays. Accounts linked to
   *  Google count only against their own (the owner's rule, item 76). An
   *  address with a guest in a round holds the round's whole hold once. */
  arenaRequestsPerAddressDay: 10_000,
  /** The bomb arena: the most `result` charges a round on the day's row,
   *  in holds. The room's count above the hold is its word, so the day
   *  shows a flood and no share pays for one. */
  arenaChargeMost: 2,
  /** The bomb arena: the milliseconds its rounds may keep rooms awake in a
   *  UTC day, held and given back like its requests, from the split: 80% of
   *  its 3,500 GB-s of the free plan's 13,000, at 128 MB an object awake. */
  arenaAwakeMsDay: REQUEST_SPLIT.arenaAwakeMs,
  /** The bomb arena: each account's share of the awake time held and
   *  counted in a UTC day: a quarter of the arena's line, as its share of
   *  the requests is. */
  arenaAwakeMsPerAccountDay: 5_468_750,
  /** The bomb arena: the awake time the guests at one address key share:
   *  one account's. */
  arenaAwakeMsPerAddressDay: 5_468_750,
  /** The bomb arena: the awake time a round is charged over the time from
   *  its `open` to its `result` by the platform's own clock, for what that
   *  clock does not see: the wake before `open` and after `result`, and
   *  a sitting's wakes outside its rounds. Measured on the PoC
   *  (docs/game-services.md, "The PoC measurement of 2026-12-26"): 0.07 to
   *  0.10 s for a round people played, 2.6 to 2.9 s for one nobody watched (its
   *  countdown's timer, at most 3 s), an admit 0.03 to 0.33 s and a
   *  message between rounds 2 ms. So 3 s for the countdown and 1 s for a
   *  sitting's wakes; the room cancels that timer since the switch-on, so
   *  this errs high. */
  arenaAwakeUnseenMs: 4_000,
  /** The bomb arena: what an admit is counted outside a round before any
   *  object is touched, whatever the room then answers: its requests (the
   *  lobby's check, the room's admit, and the lobby's release when the
   *  room has no such code or refuses a new room's page as old_page: 3) and enough more that the storage writes an
   *  admit may cost (at most 4 for a new room: the lobby's promise, the
   *  room's record, ticket and alarm) are half a write for each unit of
   *  the day's line; with a refused socket's ticket spent, 5 for 9 units,
   *  which keeps them inside what is kept back. */
  arenaAdmitRequests: 8,
  /** The bomb arena: what a socket is counted outside a round, before the
   *  room is asked: the rest of a sitting's 26 Durable Object requests (the
   *  upgrade, the seat report when it sits, the eleven messages a room
   *  takes between two rounds, ten read and the eleventh closing the
   *  socket, the eight a socket the room closed may still send before the
   *  room resets itself, `AFTER_CLOSE_MOST` in `services/arena/src/room.ts`,
   *  the close, the seat report when it leaves and the alarm at which the
   *  room closes a sitting idle 20 minutes). All but 1 go back when the
   *  room does not take the socket. */
  arenaSocketRequests: 18,
  /** The bomb arena: the Durable Object requests it may cost outside its
   *  rounds in a UTC day (`rate_limits`, `arena:outside`), where no round's
   *  hold counts them, and one address key may take a fifth of it. Past
   *  either the admit routes refuse (`daily_limit`) before any object is
   *  touched, and so does the socket's route. 8,000 of the 10,000 the
   *  arena's share holds above its rounds' line (`REQUEST_SPLIT`): 307
   *  sittings a day, 61 at one address key. The PoC's variable sets
   *  1,400. */
  arenaOutsideDay: 8_000,
  /** The bomb arena: the D1 rows its rounds write in a UTC day, a line of
   *  its own (`table_writes.arena_rows`), so a round can never fill the
   *  rows the card tables share (`d1RowsAllTablesDay`): each `open` counts
   *  the rows of its own batch (`openRows`) and needs room for them under
   *  this, and each `result` counts its give-back's. The points a round
   *  banks are written and counted by `bank()` on the tables' line, as a
   *  run's are. 10,000 of D1's 100,000 a day; the PoC's variable sets
   *  1,000. */
  arenaD1RowsDay: 10_000,
  /** The bomb arena: the rounds `open` may hold in a UTC day, whatever
   *  became of them. A round that never began, or that nobody watched and
   *  ended at once, costs few requests and little awake time, so those
   *  lines no longer bound such starts; each still writes its D1 rows and
   *  its room's storage writes. The arena's row line at 38 rows a round at
   *  most (four guests at four addresses, three earning: 263), rounded down
   *  to five keys' shares of 48, on purpose: it also caps the credit rows
   *  `bank()` writes on the card tables' line (3,120 a day at most). Its
   *  rooms' storage writes are then 960 at 4 a round, beside the 4,444 its
   *  admits and sockets may write
   *  (`docs/game-services.md`, "The split at switch-on"). No give-back
   *  takes one off. The PoC's variable sets 48. */
  arenaOpensDay: 240,
  /** The bomb arena: each account's share of those opens, and the share of
   *  the guests at one address key: 48, since the awake share already
   *  stops an account at 42 rounds of full length and the request share a
   *  guest address at 46 lone rounds. Five keys fill the day; the tables'
   *  rows are not touched. */
  arenaOpensPerKeyDay: 48,
  /** Metered games (the board game; the names are Lantern Quays', the
   *  first one): the milliseconds they may keep table objects awake
   *  in a UTC day, as the tables estimate them: a game counts from its deal
   *  to its end, and a game in play as the longest a game may last. A deal
   *  that would pass it is refused like a deal past the write budget. An
   *  object awake is billed for 128 MB
   *  (https://developers.cloudflare.com/durable-objects/platform/pricing/),
   *  and the free plan gives the account's objects 13,000 GB-s a day
   *  together: metered games have 3,000 of them, card tables 2,000 (not
   *  metered), and the rest is kept back. Deals stop at 80% of the 3,000:
   *  2,400 GB-s, which is 18,750 s awake. The PoC's database counts a line
   *  of its own as large, so both deployments together may reach 4,800. */
  quaysAwakeMsDay: 18_750_000,
  /** Metered games: each account's share of `quaysAwakeMsDay` in the same
   *  UTC day, a quarter. A game holds 20 minutes of it on each of its
   *  players from the deal and gives back what it did not use when it
   *  ends. Accounts are free to make, so this stops one careless player,
   *  not a determined one. Addresses get no share: classmates play on one
   *  school address (`handsPerAddressDay`). */
  quaysAwakeMsPerAccountDay: 4_687_500,
};

/** The D1 rows a deal's batch writes for a hand counted under `keys` accounts and addresses: their counters, the count at all tables and the hand's hold. */
export function dealRows(keys: number): number {
  return keys + 2;
}

/**
 * One deployment's budgets at all tables, from its TABLE_WRITES_DAY,
 * TABLE_WRITES_STOP_DAY, TABLE_D1_ROWS_DAY, TABLE_REQUESTS_DAY,
 * TABLE_REQUESTS_STOP_DAY, ARENA_OUTSIDE_DAY, ARENA_D1_ROWS_DAY,
 * ARENA_OPENS_DAY, ARENA_OPENS_KEY_DAY and the other vars below (the PoC
 * sets them small: its quota is the account's). A var left out gives
 * production's limit; one set to anything but a positive whole number gives
 * 0, so a typo stops the tables rather than lift their budget; none goes
 * above production's limit; and a line never sits above its stop.
 */
export function tableBudgets(vars: {
  TABLE_WRITES_DAY?: string;
  TABLE_WRITES_STOP_DAY?: string;
  TABLE_D1_ROWS_DAY?: string;
  TABLE_REQUESTS_DAY?: string;
  TABLE_REQUESTS_STOP_DAY?: string;
  TABLE_REQUESTS_GUEST_DAY?: string;
  TABLE_REQUESTS_SIGNED_IN_DAY?: string;
  TABLE_REQUESTS_ADDRESS_DAY?: string;
  ARENA_REQUESTS_DAY?: string;
  ARENA_AWAKE_MS_DAY?: string;
  ARENA_OUTSIDE_DAY?: string;
  ARENA_D1_ROWS_DAY?: string;
  ARENA_OPENS_DAY?: string;
  ARENA_OPENS_KEY_DAY?: string;
}): {
  writes: number;
  stop: number;
  d1Rows: number;
  requests: number;
  requestsStop: number;
  guestShare: number;
  signedInShare: number;
  addressShare: number;
  arenaRequests: number;
  arenaAwakeMs: number;
  arenaOutside: number;
  arenaD1Rows: number;
  arenaOpens: number;
  arenaOpensKey: number;
} {
  const stop = budget(vars.TABLE_WRITES_STOP_DAY, TABLE_LIMITS.writesStopDay);
  const requestsStop = budget(vars.TABLE_REQUESTS_STOP_DAY, REQUEST_SPLIT.tablesStop);
  return {
    writes: Math.min(budget(vars.TABLE_WRITES_DAY, TABLE_LIMITS.writesAllTablesDay), stop),
    stop,
    d1Rows: budget(vars.TABLE_D1_ROWS_DAY, TABLE_LIMITS.d1RowsAllTablesDay),
    requests: Math.min(budget(vars.TABLE_REQUESTS_DAY, REQUEST_SPLIT.tablesLine), requestsStop),
    requestsStop,
    guestShare: budget(vars.TABLE_REQUESTS_GUEST_DAY, TABLE_LIMITS.requestsPerGuestDay),
    signedInShare: budget(vars.TABLE_REQUESTS_SIGNED_IN_DAY, TABLE_LIMITS.requestsPerSignedInDay),
    addressShare: budget(vars.TABLE_REQUESTS_ADDRESS_DAY, REQUEST_SPLIT.addressShare),
    arenaRequests: budget(vars.ARENA_REQUESTS_DAY, REQUEST_SPLIT.arenaRequests),
    arenaAwakeMs: budget(vars.ARENA_AWAKE_MS_DAY, REQUEST_SPLIT.arenaAwakeMs),
    arenaOutside: budget(vars.ARENA_OUTSIDE_DAY, TABLE_LIMITS.arenaOutsideDay),
    arenaD1Rows: budget(vars.ARENA_D1_ROWS_DAY, TABLE_LIMITS.arenaD1RowsDay),
    arenaOpens: budget(vars.ARENA_OPENS_DAY, TABLE_LIMITS.arenaOpensDay),
    arenaOpensKey: budget(vars.ARENA_OPENS_KEY_DAY, TABLE_LIMITS.arenaOpensPerKeyDay),
  };
}

function budget(value: string | undefined, production: number): number {
  if (value === undefined) return production;
  return /^[1-9][0-9]*$/.test(value) ? Math.min(Number(value), production) : 0;
}
