use alloc::string::String;

/// A message to a card table's socket: one variant per shape the server
/// reads. [`ClientMsg::write_json`] writes it as JSON with no spaces, `"t"`
/// first and the other keys in the order of the fields.
#[derive(Clone)]
pub enum ClientMsg<'a> {
    /// Keep-alive. The page writes it itself.
    Ping,
    /// The host of a private room starts the first hand.
    Start,
    /// The host of a private room, on the results: back to the waiting room.
    Setup,
    /// After a hand: play again.
    Again,
    /// Leave for good. The page writes it itself.
    Leave,
    /// Tiến lên: play `cards` (the 52-bit mask of a `cards::CardSet`) at
    /// move count `ply`.
    Play { cards: u64, ply: u32 },
    /// Tiến lên: pass at move count `ply`.
    Pass { ply: u32 },
    /// Poker, written with the key `move`: [`crate::POKER_FOLD`],
    /// [`crate::POKER_CHECK`], [`crate::POKER_CALL`] or a "raise to" total,
    /// at move count `ply`.
    Act { mv: i32, ply: u32 },
    Quays { hand: u32, ply: u32, choice: u8 },
    /// The host of a private room sets up a seat: a bot of level `bot` (0
    /// easy, 1 normal, 2 hard), or none (`None`, written -1: the seat is
    /// left empty).
    Seat { seat: u8, bot: Option<u8> },
    /// Tiến lên, written as `practice`: the host's practice points per unit.
    PracticePoints { points: u32 },
    /// Poker, written as `practice`: the host's practice chips and big blind.
    PracticeChips { chips: u32, blind: u32 },
    /// The host's Tiến lên rule options (`Rules::bits`).
    Rules { rules: u32 },
    /// The host of a private room removes the player at `seat`.
    Kick { seat: u8 },
    /// Tiến lên: auto-finish on or off for this connection.
    Auto { on: bool },
    /// The host of a private room turns stickers and throwables on or off.
    FunCfg { on: bool },
    /// The host of a private room turns chat on or off.
    ChatCfg { on: bool },
    /// A preset reaction, below [`crate::REACTIONS`].
    React { id: u8 },
    /// A sticker, below [`crate::STICKERS`].
    Sticker { id: u8 },
    /// A throwable, below [`crate::THROWABLES`], thrown at seat `to`.
    Throw { item: u8, to: u8 },
    /// A line of chat.
    Chat { text: &'a str },
}

impl ClientMsg<'_> {
    /// Appends the message as JSON to `out`, with the values it holds as
    /// they are.
    #[inline]
    pub fn write_json(&self, out: &mut String) {
        use ClientMsg::*;
        out.push_str("{\"t\":\"");
        out.push_str(match self {
            Ping => "ping",
            Start => "start",
            Setup => "setup",
            Again => "again",
            Leave => "leave",
            Play { .. } => "play",
            Pass { .. } => "pass",
            Act { .. } => "act",
            Quays { .. } => "quays",
            Seat { .. } => "seat",
            PracticePoints { .. } | PracticeChips { .. } => "practice",
            Rules { .. } => "rules",
            Kick { .. } => "kick",
            Auto { .. } => "auto",
            FunCfg { .. } => "funcfg",
            ChatCfg { .. } => "chatcfg",
            React { .. } => "react",
            Sticker { .. } => "sticker",
            Throw { .. } => "throw",
            Chat { .. } => "chat",
        });
        out.push('"');
        match *self {
            Ping | Start | Setup | Again | Leave => {}
            Play { cards, ply } => {
                number(out, "cards", cards);
                number(out, "ply", ply.into());
            }
            Pass { ply } => number(out, "ply", ply.into()),
            Quays { hand, ply, choice } => {
                number(out, "v", crate::QUAYS_VERSION.into());
                number(out, "hand", hand.into());
                number(out, "ply", ply.into());
                number(out, "choice", choice.into());
            }
            Act { mv, ply } => {
                signed(out, "move", mv);
                number(out, "ply", ply.into());
            }
            Seat { seat, bot } => {
                number(out, "seat", seat.into());
                signed(out, "bot", bot.map_or(-1, i32::from));
            }
            PracticePoints { points } => number(out, "points", points.into()),
            PracticeChips { chips, blind } => {
                number(out, "chips", chips.into());
                number(out, "blind", blind.into());
            }
            Rules { rules } => number(out, "rules", rules.into()),
            Kick { seat } => number(out, "seat", seat.into()),
            Auto { on } | FunCfg { on } | ChatCfg { on } => {
                key(out, "on");
                out.push_str(if on { "true" } else { "false" });
            }
            React { id } | Sticker { id } => number(out, "id", id.into()),
            Throw { item, to } => {
                number(out, "item", item.into());
                number(out, "to", to.into());
            }
            Chat { text } => {
                key(out, "text");
                out.push_str(&json_string(text));
            }
        }
        out.push('}');
    }

    /// The message as JSON.
    #[inline]
    pub fn to_json(&self) -> String {
        let mut out = String::new();
        self.write_json(&mut out);
        out
    }
}

#[inline]
pub(crate) fn key(out: &mut String, name: &str) {
    out.push_str(",\"");
    out.push_str(name);
    out.push_str("\":");
}

#[inline]
pub(crate) fn number(out: &mut String, name: &str, n: u64) {
    key(out, name);
    digits(out, n);
}

#[inline]
fn signed(out: &mut String, name: &str, n: i32) {
    key(out, name);
    if n < 0 {
        out.push('-');
    }
    digits(out, n.unsigned_abs().into());
}

#[inline]
pub(crate) fn digits(out: &mut String, mut n: u64) {
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    for &d in &buf[i..] {
        out.push(char::from(d));
    }
}

/// A JSON string literal: `"` and `\` escaped, a character below U+0020 as
/// `\u00xx` in lower-case hex, every other character as it is.
#[inline]
pub fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => {
                out.push_str("\\u00");
                out.push(char::from(b"0123456789abcdef"[c as usize >> 4]));
                out.push(char::from(b"0123456789abcdef"[c as usize & 15]));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}
