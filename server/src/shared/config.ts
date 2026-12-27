import { BOARD_RANK_CAP, DAILY_POINTS } from "../gen/proto";

/** Every limit in one place; docs/backend.md says why each value. */
export const LIMITS = {
  /** Points one account can bank per day (Vietnam clock), from runs and online hands together. */
  dailyPoints: DAILY_POINTS,
  /** A run ticket must be spent within this time. */
  ticketTtlMs: 2 * 3600 * 1000,
  /** Run tickets an account may take per hour. */
  ticketsPerAccountHour: 90,
  /** Unspent, unexpired tickets an account may hold at once. */
  openTickets: 3,
  /** Nickname changes per account per day. */
  nicknameChangesPerDay: 10,
  /** Device keys per account; the oldest is dropped beyond this. */
  deviceKeys: 5,
  /** Per IP address and hour. */
  accountsPerIpHour: 20,
  /** New guest accounts per address and day (a classroom, and some slack):
   *  with the hands cap per account, what bounds one address at the tables. */
  accountsPerIpDay: 50,
  recoveriesPerIpHour: 10,
  writesPerIpHour: 1_200,
  /** Per IP address and minute, for reads; kept per Worker instance only. */
  readsPerIpMinute: 120,
  /** Rows on the leaderboard. */
  boardSize: 50,
  /** How long one isolate keeps the board's top rows, in ms. */
  boardCacheMs: 60_000,
  /** Counts of the players ahead of a position kept at once, per isolate. */
  rankCountsKept: 10_000,
  /** How long one isolate keeps the counts of the players ahead of a position, in ms. */
  rankCountMs: 300_000,
  /** Metered fresh rank counts an account may make an hour; past it, its last rank this week, not fresh. */
  rankCountsPerAccountHour: 30,
  /** Metered fresh rank counts an address may make an hour: forty accounts behind it at their own hourly budget. */
  rankCountsPerIpHour: 1_200,
  /** D1 rows fresh rank counts may read in a UTC day, at all isolates. */
  rankRowsDay: 1_500_000,
  /** A fresh rank count that reads at least this many rows is metered against the account and the address. */
  rankMeterRows: 200,
  /** The rows reserved for one fresh rank count before it runs: its worst case and the fetch of the week's 1,000th row. */
  rankReserveRows: 2 * (BOARD_RANK_CAP + 50),
  /** D1 rows the budget writes at most for one fresh count (reserving the day, the account and the address; settling the day, the player's row and the address), counted with the tables' D1 rows. */
  rankBudgetWrites: 6,
  /** The share of the tables' D1 tally the budget's own writes may take in a UTC day (10,000 of 25,000; 600 of the PoC's 1,500); past it, fresh counts answer not fresh and the tables keep the rest. */
  rankWritesShare: 0.4,
  /** How long a board view waits on a fill or count another view started before it starts its own, in ms. */
  boardWaitMs: 10_000,
  /** Largest request body, in bytes. */
  maxBody: 2_048,
  /** Table joins (quick join, private rooms, a room code) per address and hour. */
  tableJoinsPerIpHour: 300,
  /** Comebacks to a seat already held (resume) per address and hour, counted
   *  apart from joins: a class on one address never loses its reconnects to
   *  its own joins. */
  tableResumesPerIpHour: 300,
  /** Private rooms opened per address and hour (an account also hosts at most two at once). */
  roomsPerIpHour: 10,
  /** Wrong private room codes per address and hour (code guessing). */
  codeGuessesPerIpHour: 20,
  /** Bomb arena admits (a new room, or a room by its code) per address (an IPv4 address or an IPv6 /56) and hour: each counts `TABLE_LIMITS.arenaAdmitRequests` outside rounds, and its socket `arenaSocketRequests`. Sized for a class of 30 on one Wi-Fi address: five each; the address's part of the day's count outside rounds stops it at 61 sittings a day. */
  arenaAdmitsPerIpHour: 150,
  /** Bomb arena rooms opened per address (IPv4, or IPv6 /56) and hour: a class of 30 plays in eight rooms of four at once and opens them again. */
  arenaRoomsPerIpHour: 20,
  /** Bomb arena socket upgrades passed on to a room per address (IPv4, or IPv6 /56) and hour: each wakes a room whether or not its ticket is good. Two for each admit. */
  arenaSocketsPerIpHour: 300,
};

export const HOUR_MS = 3600 * 1000;
