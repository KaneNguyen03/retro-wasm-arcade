// Nicknames: the same rule as the game (`clean_nickname` in src/common.rs and
// `clean` in web/arcade_device.js), applied again here because the server
// trusts no client. A test keeps NAME_LETTERS equal to the Rust copy.

export const NICKNAME_MAX = 16;

// Letters beyond ASCII a name may use: the ones the game's fonts draw.
export const NAME_LETTERS =
  "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿĂăĐđĨĩŨũƠơƯưẠạẢảẤấẦầẨẩẪẫẬậẮắẰằẲẳẴẵẶặẸẹẺẻẼẽẾếỀềỂểỄễỆệỈỉỊịỌọỎỏỐốỒồỔổỖỗỘộỚớỜờỞởỠỡỢợỤụỦủỨứỪừỬửỮữỰựỲỳỴỵỶỷỸỹ";

/**
 * NFC, ASCII letters and digits, NAME_LETTERS, space, dot, dash, underscore;
 * runs of spaces squeezed, trimmed, at most NICKNAME_MAX characters.
 */
export function cleanNickname(raw: string): string {
  let out = "";
  let count = 0;
  for (let ch of String(raw).normalize("NFC")) {
    if (/\s/.test(ch)) {
      ch = " ";
    }
    const ok = /^[A-Za-z0-9 ._-]$/.test(ch) || NAME_LETTERS.includes(ch);
    if (!ok || (ch === " " && (out === "" || out.endsWith(" ")))) {
      continue;
    }
    out += ch;
    count += 1;
    if (count >= NICKNAME_MAX) {
      break;
    }
  }
  return out.replace(/ +$/, "");
}

// A small abuse filter, in English and Vietnamese (written without tones).
// It is deliberately short: it stops the obvious, not the determined.
// Matched against the name folded to lowercase ASCII with separators removed.
const BLOCKED_PARTS = [
  "fuck", "shit", "cunt", "bitch", "nigg", "fagg", "whore", "rapist", "hitler", "nazi",
  "ditme", "ditmay", "dume", "dcm", "dmm", "vcl", "vkl", "clgt", "cailon", "concac", "occho",
];
// Whole words only, as they are parts of harmless words too. Words that
// fold to an ordinary Vietnamese word (các, lớn, buổi) are left out.
const BLOCKED_WORDS = ["dit", "dm", "dick", "cock", "admin", "moderator", "mod"];

function fold(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s");
}

/** Whether a cleaned nickname trips the abuse filter. */
export function blockedNickname(name: string): boolean {
  const folded = fold(name);
  const joined = folded.replace(/[^a-z]/g, "");
  if (BLOCKED_PARTS.some((part) => joined.includes(part))) {
    return true;
  }
  const words = folded.split(/[^a-z]+/).filter(Boolean);
  return words.some((w) => BLOCKED_WORDS.includes(w));
}
