export const MAX_FROM_SCORE = 50;
export const WIN_BONUS = 15;
export const BEST_BONUS = 5;
export const GAME_IDS = ["hook_miner", "tank_siege", "link_tiles", "star_flock", "bomb_maze", "tien_len", "poker"];
export const NICKNAME_MAX = 16;
export const NAME_LETTERS = "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿĂăĐđĨĩŨũƠơƯưẠạẢảẤấẦầẨẩẪẫẬậẮắẰằẲẳẴẵẶặẸẹẺẻẼẽẾếỀềỂểỄễỆệỈỉỊịỌọỎỏỐốỒồỔổỖỗỘộỚớỜờỞởỠỡỢợỤụỦủỨứỪừỬửỮữỰựỲỳỴỵỶỷỸỹ";
export const CHAT_MARKS = "·•…–";
export const CHAT_EMOJI = "🙂😊☺😀😃😄😁😆😂🤣😉😛😜😝😮😲😢😭🙁☹😞😡😠😐😎❤♥💕💖😍👍👎👏🎉🔥♠♣♦♤♡♢♧";
export const CHAT_MAX_CHARS = 250;
export const REACTIONS = 8;
export const STICKERS = 14;
export const THROWABLES = 7;
export const PRACTICE_POINTS = [1, 2, 5, 10, 20, 50, 100];
export const PRACTICE_DEFAULT_POINTS = 10;
export const PRACTICE_CHIPS = [500, 1000, 2000, 5000, 10000];
export const PRACTICE_BLINDS = [10, 20, 50, 100, 200];
export const POKER_FOLD = -1;
export const POKER_CHECK = -2;
export const POKER_CALL = -3;
export const POKER_MAX_CHIPS = 60000;
export const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const ROOM_CODE_LENGTH = 8;
export const CLOSE_NO_TABLE = 4000;
export const CLOSE_REPLACED = 4001;
export const CLOSE_TABLE_CLOSED = 4002;
export const CLOSE_SIGNED_OUT = 4003;
export const CLOSE_REMOVED = 4004;
export const CLOSE_DAILY_HANDS = 4005;
export const CLOSE_TABLES_FULL = 4006;
export const CLOSE_TOO_MANY = 4008;
export const CLOSE_TOO_LARGE = 4009;
export const VN_OFFSET_MS = 25200000;
export const DAY_MS = 86400000;

/** Points for a run: `points_for` in crates/proto, which test/proto.test.ts holds this to. */
export function pointsFor(score: number, won: boolean, newBest: boolean): number {
  if (score <= 0) {
    return 0;
  }
  const fromScore = Math.min(MAX_FROM_SCORE, Math.max(1, Math.floor(Math.sqrt(score) / 2)));
  return fromScore + (won ? WIN_BONUS : 0) + (newBest ? BEST_BONUS : 0);
}

/** Day number since 1970 on the Vietnam clock: `day_of` in crates/proto, which test/proto.test.ts holds this to. */
export function dayOf(nowMs: number): number {
  return Math.floor((nowMs + VN_OFFSET_MS) / DAY_MS);
}

/** Monday-based week number on the Vietnam clock: `week_of` in crates/proto, which test/proto.test.ts holds this to. */
export function weekOf(nowMs: number): number {
  return Math.floor((dayOf(nowMs) + 3) / 7);
}

/** When week `week` starts (Monday 00:00 in Vietnam), in ms since 1970 UTC: `week_start` in crates/proto, which test/proto.test.ts holds this to. */
export function weekStart(week: number): number {
  return (week * 7 - 3) * DAY_MS - VN_OFFSET_MS;
}
