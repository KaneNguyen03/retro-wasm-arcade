//! The card table both card games stand on (Bàn Êm): a felt with rounded
//! corners, a quiet bumper round its edge and a soft shadow under it, the
//! cloth lit from a little above its middle. Built as one mesh per size and
//! colour, kept, and drawn in one call. Also where everything sits on a
//! table that fills the window (`layout`), in dp (CSS px).

use crate::art::{self, mix};
use crate::common::clampf;
use crate::theme::{self, Palette};
use crate::ui::Insets;
use macroquad::prelude::*;
use std::cell::RefCell;

/// A card's height over its width, as `cards_art` draws it.
pub const CARD_RATIO: f32 = 92.0 / 64.0;
/// How far a picked card of the hand rises, as a share of its height.
pub const LIFT: f32 = 0.16;
const ARC: f32 = 0.12;
const ARC_TURN: f32 = 0.6;
const MIN_STEP: f32 = 20.0;
const HIT_UP: f32 = 18.0;
const HIT_DOWN: f32 = 12.0;
const FULL_HAND: usize = 13;
const CHIP: Vec2 = Vec2::new(100.0, 22.0);
const BET: Vec2 = Vec2::new(60.0, 26.0);
const TAG: f32 = 29.0;
const TOOLS: f32 = 96.0;
pub const SIDE_TAG: f32 = 80.0;
/// Poker: the pot's line over the board, and half the width its words may take.
pub const POT_ROW: f32 = 28.0;
pub const POT_HALF: f32 = 64.0;

/// How a table fills a window: upright when it is at least 1.15 times as
/// tall as wide (compact under 720 tall, small under 340 wide), else wide
/// (a phone on its side under 480 tall).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Regular,
    Compact,
    Small,
    Phone,
    Desk,
}

impl Mode {
    pub fn of(size: Vec2) -> Mode {
        match (size.y >= 1.15 * size.x, size.x < 340.0, size.y < 720.0, size.y < 480.0) {
            (true, true, ..) => Mode::Small,
            (true, _, true, _) => Mode::Compact,
            (true, ..) => Mode::Regular,
            (false, .., true) => Mode::Phone,
            _ => Mode::Desk,
        }
    }

    pub fn upright(self) -> bool {
        matches!(self, Mode::Regular | Mode::Compact | Mode::Small)
    }
}

/// The height of a card table's app bar under the safe area.
pub fn bar(size: Vec2) -> f32 {
    match Mode::of(size) {
        Mode::Phone => 40.0,
        Mode::Compact => 44.0,
        Mode::Small if size.y < 720.0 => 44.0,
        _ => 52.0,
    }
}

/// The game a table is laid out for.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// Online, the prompt row also holds the chat and sticker buttons.
    TienLen { players: usize, online: bool },
    /// Hold'em: the board and pot in the middle (`pile`), the player's two
    /// cards (`hand`), line (`hero`) and hand's name over its odds (`combo`),
    /// the buttons under the felt or, on a wide window, beside it.
    Poker { players: usize, online: bool },
}

/// An opponent's seat: a porthole, the name plate under it, the status
/// chip over it and the count badge on its side towards the table's middle.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Pod {
    pub at: Vec2,
    /// The porthole's outer radius.
    pub r: f32,
    pub plate: Rect,
    /// The plate has a second line under the name.
    pub tag: bool,
    pub chip: Vec2,
    pub badge: Vec2,
    /// Poker: where the seat's two cards lie face up at a showdown.
    pub cards: Rect,
    /// Poker: the seat's odds in a runout, under the plate or where the
    /// status chip goes (no chip shows in a runout).
    pub odds: Rect,
    /// Poker: where the seat's bet goes, its chips on the left (the chips'
    /// middle 21 in) and its amount on the right.
    pub bet: Rect,
}

impl Pod {
    fn new(at: Vec2, s: f32, felt: Rect, (w, h): (f32, f32)) -> Pod {
        let r = 24.0 * s;
        let side = if at.x > felt.center().x + 1.0 { -1.0 } else { 1.0 };
        let tag = h > 30.0;
        let edge = BUMPER + 2.0;
        let x = (at.x - w / 2.0).min(felt.right() - edge - w).max(felt.x + edge);
        let chip_x = at.x.min(felt.right() - edge - CHIP.x / 2.0).max(felt.x + edge + CHIP.x / 2.0);
        Pod {
            at,
            r,
            plate: Rect::new(x, at.y + r + 4.0, w, h),
            tag,
            chip: vec2(chip_x, (at.y - r - 15.0).max(felt.y + CHIP.y / 2.0)),
            badge: at + vec2(side * (r + 12.0), -0.35 * r),
            cards: Rect::default(),
            odds: Rect::default(),
            bet: Rect::default(),
        }
    }

    /// What the seat may cover: the chip, the porthole with its turn ring,
    /// the plate and the badge.
    pub fn rects(&self) -> [Rect; 4] {
        let ring = self.r + 6.5;
        [
            Rect::new(self.chip.x - CHIP.x / 2.0, self.chip.y - CHIP.y / 2.0, CHIP.x, CHIP.y),
            Rect::new(self.at.x - ring, self.at.y - ring, 2.0 * ring, 2.0 * ring),
            self.plate,
            Rect::new(self.badge.x - 14.0, self.badge.y - 14.0, 28.0, 29.5),
        ]
    }
}

/// Where everything sits on a table that fills a window (Bàn Êm 3.1), in
/// dp from the window's top left.
#[derive(Clone, PartialEq, Debug)]
pub struct TableLayout {
    pub size: Vec2,
    pub mode: Mode,
    pub app_bar: Rect,
    pub felt: Rect,
    /// Whose turn and what to do; on compact screens it holds the combo too
    /// (`combo` is then the same rect).
    pub prompt: Rect,
    pub combo: Rect,
    /// A full hand's cards at rest: no lift, no arc.
    pub hand: Rect,
    pub actions: Rect,
    pub pile: Rect,
    /// The chat and sticker buttons, side by side (online only; else empty).
    pub tools: Rect,
    /// The stake line over the pile (online only; else empty).
    pub stake: Rect,
    /// Poker: the player's own line, their name and stack (else empty).
    pub hero: Rect,
    /// The opponents, counter-clockwise from the player's right.
    pub seats: Vec<Pod>,
    /// Card widths in the hand and on the pile.
    pub cw: f32,
    pub pile_cw: f32,
    /// The newest play's centre on the pile, and how far each older play
    /// under it rises.
    pub pile_at: Vec2,
    pub pile_up: f32,
    /// The name under the newest play goes beside it: the zone is too
    /// short for a 44 dp card over it.
    pub tag_beside: bool,
    step: f32,
}

fn clear_of(seats: &[Pod], r: Rect) -> f32 {
    seats.iter().flat_map(|p| p.rects()).filter(|&s| clash(s, r)).map(|s| s.bottom() + 4.0).fold(r.y, f32::max)
}

fn clash(a: Rect, b: Rect) -> bool {
    a.x < b.right() && b.x < a.right() && a.y < b.bottom() && b.y < a.bottom()
}

fn slots(mode: Mode, players: usize) -> &'static [(f32, f32)] {
    match (mode, players.clamp(2, 4)) {
        (Mode::Regular, 2) => &[(0.50, 0.085)],
        (Mode::Regular, 3) => &[(0.73, 0.10), (0.27, 0.10)],
        (Mode::Regular, _) => &[(0.87, 0.25), (0.50, 0.085), (0.13, 0.25)],
        (Mode::Compact | Mode::Small, 2) => &[(0.50, 0.09)],
        (Mode::Compact | Mode::Small, 3) => &[(0.73, 0.11), (0.27, 0.11)],
        (Mode::Compact | Mode::Small, _) => &[(0.88, 0.24), (0.50, 0.09), (0.12, 0.24)],
        (_, 2) => &[(0.50, 0.14)],
        (_, 3) => &[(0.70, 0.15), (0.30, 0.15)],
        _ => &[(0.93, 0.40), (0.50, 0.13), (0.07, 0.40)],
    }
}

fn frame(mode: Mode, size: Vec2, inset: Insets, deep: bool) -> (Rect, Rect) {
    let (left, right, bottom) = (inset.left, size.x - inset.right, size.y - inset.bottom);
    let top = inset.top + bar(size);
    match mode {
        Mode::Phone => {
            let actions = if deep { Rect::new(right - 166.0, top + 4.0, 150.0, bottom - 16.0 - top) } else { Rect::new(right - 156.0, bottom - 168.0, 140.0, 156.0) };
            (Rect::new(left + 8.0, top + 4.0, actions.x - 16.0 - left, bottom - 12.0 - top), actions)
        }
        Mode::Desk => {
            let h = if deep { 300.0 } else { 160.0 };
            let actions = Rect::new(right - 200.0, bottom - 32.0 - h, 168.0, h);
            (Rect::new(left + 16.0, top + 8.0, actions.x - 32.0 - left, bottom - 24.0 - top), actions)
        }
        _ => {
            let h = if mode == Mode::Regular { 52.0 } else { 48.0 } + if deep { 52.0 } else { 0.0 };
            let actions = Rect::new(left + 16.0, bottom - 12.0 - h, right - left - 32.0, h);
            (Rect::new(left + 8.0, top + 4.0, right - left - 16.0, actions.y - 12.0 - top), actions)
        }
    }
}

/// Lays a table out in a window of `size` with the safe area's `inset`:
/// the app bar, the felt, the prompt and combo rows, the hand on the felt's
/// near edge, the action row (or column), the pile and the seats.
pub fn layout(kind: Kind, size: Vec2, inset: Insets) -> TableLayout {
    let (players, online) = match kind {
        Kind::TienLen { players, online } => (players, online),
        Kind::Poker { players, online } => return poker(players, online, size, inset),
    };
    let mode = Mode::of(size);
    let (left, right) = (inset.left, size.x - inset.right);
    let top = inset.top + bar(size);
    let (felt, actions) = frame(mode, size, inset, false);
    let (cw, step) = match mode {
        Mode::Phone => (clampf(0.14 * size.y, 48.0, 60.0), 0.62),
        Mode::Desk => (clampf(0.13 * size.y, 64.0, 96.0), 0.55),
        _ => (clampf(0.17 * (right - left), 48.0, 72.0), 0.62),
    };
    let ch = cw * CARD_RATIO;
    let mut out = TableLayout {
        size,
        mode,
        app_bar: Rect::new(0.0, 0.0, size.x, top),
        felt,
        prompt: Rect::default(),
        combo: Rect::default(),
        hand: Rect::default(),
        actions,
        pile: Rect::default(),
        tools: Rect::default(),
        stake: Rect::default(),
        hero: Rect::default(),
        seats: Vec::new(),
        cw,
        pile_cw: 0.0,
        pile_at: Vec2::ZERO,
        pile_up: 0.0,
        tag_beside: false,
        step,
    };
    let pad = match mode {
        Mode::Regular => 20.0,
        Mode::Small => 13.0,
        _ => 16.0,
    };
    let cloth = radii(felt, mode.upright()).1 - BUMPER;
    let dip = cloth + BUMPER - pad + ARC * ((FULL_HAND - 1) as f32 / 2.0).powi(2);
    let side = (cloth + BUMPER - (cloth * cloth - dip * dip).max(0.0).sqrt()).max(12.0);
    out.hand = Rect::new(felt.x + side, 0.0, felt.w - 2.0 * side, 0.0);
    let rows = out.rows(FULL_HAND).0 as f32;
    let hand_h = ch * (1.0 + 0.55 * (rows - 1.0));
    out.hand = Rect::new(felt.x + side, felt.bottom() - pad - hand_h, felt.w - 2.0 * side, hand_h);
    let above = out.lift().max(16.0);
    let tools = if online { TOOLS + 8.0 } else { 0.0 };
    let column = (actions.y - 100.0 - tools * 0.5).max(felt.y) + tools * 0.5 <= actions.y - 70.0;
    (out.prompt, out.combo) = match mode {
        Mode::Phone => {
            let lift = if column { tools * 0.5 } else { 0.0 };
            let y = (actions.y - 100.0 - lift).max(felt.y) + lift;
            let rows = Rect::new(actions.x, y, actions.w, actions.y - 16.0 - y);
            (rows, rows)
        }
        Mode::Regular | Mode::Desk => {
            let side = if mode == Mode::Desk { 24.0 } else { 12.0 };
            let combo = Rect::new(felt.x + side, out.hand.y - above - 24.0, felt.w - 2.0 * side, 24.0);
            let h = if online { 44.0 } else { 32.0 };
            (Rect::new(combo.x, combo.y - 4.0 - h, combo.w - tools, h), combo)
        }
        _ => {
            let (h, gap) = match online {
                true if felt.h >= 400.0 => (44.0, (HIT_UP + 8.0 + out.lift() - above).max(0.0)),
                true => (44.0, 0.0),
                false => (28.0, 0.0),
            };
            let row = Rect::new(felt.x + 12.0, out.hand.y - above - gap - h, felt.w - 24.0 - tools, h);
            (row, row)
        }
    };
    if online {
        let p = out.prompt;
        let r = radii(felt, false).1;
        let d = r - 8.0 - BUMPER;
        out.tools = match mode {
            Mode::Phone if column => Rect::new(p.x, p.y - tools * 0.5, p.w, 44.0),
            Mode::Phone => Rect::new(felt.right() - r + (r * r - d * d).max(0.0).sqrt() - BUMPER - 4.0 - TOOLS, felt.y + 8.0, TOOLS, 44.0),
            _ => Rect::new(p.right() + 8.0, p.y, TOOLS, 44.0),
        };
    }
    let (fy, fw, fh) = match mode {
        Mode::Regular => (0.50, 0.70, 0.21),
        Mode::Compact => (0.45, 0.70, 0.20),
        Mode::Small => (0.41, 0.55, 0.21),
        Mode::Phone => (0.45, 0.45, 0.28),
        Mode::Desk => (0.40, 0.48, 0.24),
    };
    let (w, h) = (fw * felt.w, fh * felt.h);
    out.pile = Rect::new(felt.center().x - w / 2.0, felt.y + fy * felt.h - h / 2.0, w, h);
    let under = out.zones().into_iter().filter(|&(name, z)| name != "pile" && z.x < out.pile.right() && out.pile.x < z.right() && z.y > out.pile.center().y).map(|(_, z)| z.y - 4.0);
    out.pile.h = under.fold(out.pile.bottom(), f32::min) - out.pile.y;
    let s = clampf(felt.h / 716.0, 0.72, 1.0);
    let zones = out.zones();
    for &(fx, fy) in slots(mode, players) {
        let at = vec2(felt.x + fx * felt.w, felt.y + fy * felt.h);
        let crowded = |p: &Pod| p.rects().iter().any(|&a| zones.iter().any(|&(_, z)| clash(a, z)) || out.seats.iter().any(|o: &Pod| o.rects().iter().any(|&b| clash(a, b))));
        let mut pod = Pod::new(at, s, felt, (88.0, 34.0));
        if crowded(&pod) {
            pod = Pod::new(at, s, felt, (88.0, 24.0));
        }
        if crowded(&pod) {
            pod = Pod::new(at, s, felt, (60.0, 24.0));
        }
        out.seats.push(pod);
    }
    let below = clear_of(&out.seats, out.pile);
    out.pile = Rect::new(out.pile.x, below, out.pile.w, out.pile.bottom() - below);
    if mode == Mode::Phone && online && !column {
        for _ in 0..4 {
            out.tools.y = clear_of(&out.seats, out.tools);
        }
        if clash(out.tools, out.pile) {
            out.pile.w = out.tools.x - 4.0 - out.pile.x;
        }
    }
    let spare = out.pile.h - 2.0 - 44.0 * CARD_RATIO;
    let line = if out.pile.w < 200.0 { 26.0 } else { 22.0 };
    let line = if spare >= line { line } else { 16.0 };
    let p = out.prompt;
    if online && spare >= line {
        out.stake = Rect::new(out.pile.x, out.pile.y, out.pile.w, line);
        out.pile = Rect::new(out.pile.x, out.pile.y + line + 2.0, out.pile.w, out.pile.h - line - 2.0);
    } else if online {
        let column = mode == Mode::Phone && p.h >= 70.0;
        let (h, band) = if column { (26.0, 10.0) } else { (16.0, 4.0) };
        out.stake = Rect::new(p.x, p.bottom() - h, p.w, h);
        out.prompt.h -= h + band;
        if out.combo == p {
            out.combo = out.prompt;
        }
    }
    out.tag_beside = out.pile.h - TAG < 44.0 * CARD_RATIO;
    let (room, aside) = if out.tag_beside { (out.pile.h, SIDE_TAG / 2.0) } else { (out.pile.h - TAG, 0.0) };
    out.pile_cw = clampf(0.14 * (right - left), 44.0, 64.0).min(room / CARD_RATIO);
    let pile_ch = out.pile_cw * CARD_RATIO;
    out.pile_up = clampf((room - pile_ch) / 2.0, 0.0, 16.0);
    out.pile_at = vec2(out.pile.center().x - aside, out.pile.y + 2.0 * out.pile_up + pile_ch / 2.0);
    out
}

const RING: [(f32, f32); 5] = [(0.12, 0.55), (0.17, 0.17), (0.50, 0.10), (0.83, 0.17), (0.88, 0.55)];
const PICK: [&[usize]; 5] = [&[2], &[1, 3], &[1, 2, 3], &[0, 1, 3, 4], &[0, 1, 2, 3, 4]];

fn poker(players: usize, online: bool, size: Vec2, inset: Insets) -> TableLayout {
    let mode = Mode::of(size);
    let (felt, mut actions) = frame(mode, size, inset, true);
    let (top, wide, beside) = (inset.top + bar(size), !mode.upright(), mode != Mode::Regular);
    let mut tools = Rect::default();
    let column = online && mode == Mode::Phone && actions.h >= 296.0;
    if column {
        tools = Rect::new(actions.x, actions.y, actions.w, 44.0);
        actions = Rect::new(actions.x, actions.y + 52.0, actions.w, actions.h - 52.0);
    }
    let cw = clampf((0.165 * felt.w).min(if wide { 0.15 } else { 0.11 } * felt.h), 44.0, 72.0);
    let ch = cw * CARD_RATIO;
    let (hand_w, line) = (2.0 * cw + 8.0, if beside { 0.0 } else { 24.0 });
    let hand = Rect::new(felt.center().x - hand_w / 2.0, felt.bottom() - if mode == Mode::Small { 8.0 } else { 12.0 } - line - ch, hand_w, ch);
    let row_w = if wide { 0.5 * felt.w } else { felt.w - 24.0 };
    let row_x = felt.center().x - row_w / 2.0;
    let side = if wide { (0.2 * felt.w).min(150.0) } else { (felt.w - hand_w) / 2.0 - 16.0 };
    let d = if wide { 0.0 } else { (100.0 - side).min(side - 76.0).max(0.0) };
    let hand = Rect::new(hand.x - d, hand.y, hand.w, hand.h);
    let (hero, combo) = if beside {
        (Rect::new(hand.x - 8.0 - side + d, hand.center().y - 12.0, side - d, 24.0), Rect::new(hand.right() + 8.0, hand.center().y - 12.0, side + d, 40.0))
    } else {
        (Rect::new(row_x, hand.bottom() + 2.0, row_w, 22.0), Rect::new(row_x, hand.y - 44.0, row_w, 40.0))
    };
    let ph = if online && !column { 44.0 } else if matches!(mode, Mode::Regular | Mode::Desk) { 32.0 } else { 28.0 };
    let mut prompt = Rect::new(row_x, if beside { hand.y } else { combo.y } - 4.0 - ph, row_w, ph);
    if online && !column {
        tools = Rect::new(prompt.right() - TOOLS, prompt.y, TOOLS, 44.0);
        prompt.w -= TOOLS + 8.0;
    }
    let s = clampf(felt.h / 716.0, 0.72, 1.0);
    let bw = (0.85 * cw).min((if wide { 0.5 } else { 0.9 } * felt.w - 24.0) / 5.0);
    let x0 = felt.center().x - (5.0 * bw + 24.0) / 2.0;
    let mid = felt.y + if wide { 0.46 } else { 0.40 } * felt.h;
    let mut zones = [prompt, hand, actions, tools, combo, hero, Rect::default()];
    let n = players.clamp(2, 6);
    let mut seats = vec![Pod::new(vec2(0.0, 1e4), s, felt, (0.0, 0.0)); n - 1];
    for pass in 0..2 {
        for k in 1..n {
            let (fx, fy) = if wide {
                let a = (90.0 + k as f32 * 360.0 / n as f32).to_radians();
                (0.5 + 0.42 * a.cos(), 0.5 + 0.40 * a.sin())
            } else {
                let i = PICK[n - 2][k - 1];
                (RING[i].0, if i % 2 == 1 && mode == Mode::Compact { 0.14 } else { RING[i].1 })
            };
            if (fy > 0.5) != (pass == 0) {
                continue;
            }
            let (low, y) = (!wide && fy > 0.5, felt.y + fy * felt.h);
            let lift = if wide { hero.y - 48.0 - 24.0 * s } else { prompt.y - 32.0 - 24.0 * s };
            let short = wide && y > lift || low && beside;
            let mut at = vec2(felt.x + fx * felt.w, if short { lift } else if low { y.min(lift) } else { y });
            let crowded = |p: &Pod| p.rects().iter().any(|&a| zones.iter().any(|&z| clash(a, z)) || seats.iter().any(|o: &Pod| o.rects().iter().any(|&b| clash(a, b))));
            let mut pod = Pod::new(at, s, felt, (88.0, 34.0));
            for step in 0..9 {
                if short || crowded(&pod) {
                    pod = Pod::new(at, s, felt, (88.0, 24.0));
                }
                if crowded(&pod) {
                    pod = Pod::new(at, s, felt, (60.0, 24.0));
                }
                if !wide || step == 8 || !crowded(&pod) {
                    break;
                }
                at.y -= 6.0;
                pod = Pod::new(at, s, felt, (88.0, 34.0));
            }
            seats[k - 1] = pod;
        }
    }
    zones[6] = Rect::new(x0, mid - 36.0, 5.0 * bw + 24.0, 72.0);
    let inner = Rect::new(felt.x + 8.0, felt.y + 8.0, felt.w - 16.0, felt.h - 16.0);
    let shown = if wide { 36.0 } else { 28.0 };
    for i in 0..seats.len() {
        let p = seats[i];
        let side = if p.at.x > felt.center().x + 1.0 { -1.0 } else { 1.0 };
        let top = if wide { (p.at.x - felt.center().x).abs() > 0.3 * felt.w && p.at.y > mid } else { p.at.y < felt.y + 0.3 * felt.h };
        let x = match (top, side > 0.0) {
            (true, true) => p.plate.x,
            (true, false) => p.plate.right() - BET.x,
            (false, true) => p.at.x + p.r + 28.0,
            (false, false) => p.at.x - p.r - 28.0 - BET.x,
        };
        let y = if top { p.plate.bottom() + 1.0 } else { (p.at.y + 0.8 * p.r - 19.0).min(prompt.y - 4.0 - BET.y) };
        seats[i].bet = Rect::new(x, y, BET.x, BET.y);
        let w = (p.plate.w - 8.0).min(70.0);
        let under = Rect::new(p.plate.center().x - w / 2.0, p.plate.bottom() + 2.0, w, 14.0);
        let aside = Rect::new(p.chip.x - w / 2.0, p.chip.y - 7.0, w, 14.0);
        seats[i].odds = if free(under, inner, &zones[..6], &seats, i) || !free(aside, inner, &zones[..6], &seats, i) { under } else { aside };
    }
    for i in 0..seats.len() {
        let p = seats[i];
        let side = if p.at.x > felt.center().x + 1.0 { -1.0 } else { 1.0 };
        let (w, h) = (1.728 * shown + 7.0, 1.216 * shown);
        let mut box_ = Rect::new(p.at.x - w / 2.0, p.at.y.min(p.plate.y - 2.0 - h / 2.0) - h / 2.0, w, h);
        'fit: for cw in [shown, 0.8 * shown] {
            let (w, h) = (2.16 * cw + 7.0, 1.52 * cw);
            let beside = p.at.y.min(p.plate.y - 2.0 - h / 2.0);
            for c in [vec2(p.at.x + side * (p.r + 8.0 + w / 2.0), beside), vec2(p.at.x, p.at.y - p.r - 4.0 - h / 2.0), vec2(if side > 0.0 { p.plate.right() + 4.0 + w / 2.0 } else { p.plate.x - 4.0 - w / 2.0 }, p.plate.bottom().min(inner.y + h).max(beside + h) - h / 2.0)] {
                let x = c.x.min(inner.right() - w / 2.0).max(inner.x + w / 2.0);
                let r = Rect::new(x - w / 2.0, c.y - h / 2.0, w, h);
                if free(r, inner, &zones, &seats, i) {
                    box_ = r;
                    break 'fit;
                }
            }
        }
        box_.x = box_.x.min(inner.right() - box_.w).max(inner.x);
        seats[i].cards = box_;
    }
    let mut bw = bw;
    let (from, to) = loop {
        let (x0, mut from, mut to) = (felt.center().x - (5.0 * bw + 24.0) / 2.0, felt.y + 4.0, prompt.y - 8.0);
        for p in &seats {
            let [chip, ring, plate, badge] = p.rects();
            for r in [chip, ring, plate, badge, p.odds, p.cards, p.bet] {
                if r.x < 2.0 * felt.center().x - x0 && x0 < r.right() {
                    if r.center().y < mid {
                        let aside = r.right() < felt.center().x - POT_HALF || r.x > felt.center().x + POT_HALF;
                        from = from.max(r.bottom() + 4.0 - if aside { POT_ROW } else { 0.0 });
                    } else {
                        to = to.min(r.y - 4.0);
                    }
                }
            }
        }
        if bw <= 16.0 || to - from - POT_ROW >= bw * CARD_RATIO {
            break (from, to);
        }
        bw = (bw - 2.0).max(16.0);
    };
    let bw = bw.min((to - from - POT_ROW) / CARD_RATIO).max(16.0);
    let (h, w) = (POT_ROW + bw * CARD_RATIO, 5.0 * bw + 24.0);
    let y = (mid - h / 2.0).min(to - h).max(from);
    TableLayout {
        size,
        mode,
        app_bar: Rect::new(0.0, 0.0, size.x, top),
        felt,
        prompt,
        combo,
        hand,
        actions,
        pile: Rect::new(felt.center().x - w / 2.0, y, w, h),
        tools,
        stake: Rect::default(),
        hero,
        seats,
        cw,
        pile_cw: bw,
        pile_at: vec2(felt.center().x, y + POT_ROW + bw * CARD_RATIO / 2.0),
        pile_up: 0.0,
        tag_beside: false,
        step: 0.0,
    }
}

fn free(r: Rect, inner: Rect, zones: &[Rect], seats: &[Pod], me: usize) -> bool {
    if r.x < inner.x || r.y < inner.y || r.right() > inner.right() || r.bottom() > inner.bottom() {
        return false;
    }
    for &z in zones {
        if clash(r, z) {
            return false;
        }
    }
    for (j, o) in seats.iter().enumerate() {
        let [_, ring, plate, badge] = o.rects();
        let own = if j == me { Rect::default() } else { ring.combine_with(badge) };
        for q in [plate, o.odds, o.cards, own] {
            if clash(r, q) {
                return false;
            }
        }
    }
    true
}

impl TableLayout {
    /// Where the player's turn timer bar is centred: in the band under the
    /// prompt where there is one, in the gap over the prompt where the chat
    /// and sticker buttons sit above it and a stake line under it, else at
    /// the prompt's foot.
    pub fn timer_y(&self) -> f32 {
        let p = self.prompt;
        if self.stake.y - p.bottom() >= 10.0 {
            p.bottom() + 5.0
        } else if self.stake.x == p.x && self.tools.x == p.x && self.tools.bottom() <= p.y {
            p.y - 4.0
        } else {
            p.bottom() - 3.0
        }
    }

    /// How far a picked card rises.
    pub fn lift(&self) -> f32 {
        LIFT * self.cw * CARD_RATIO
    }

    fn rows(&self, n: usize) -> (usize, f32) {
        let room = self.hand.w - self.cw;
        let step = |k: usize| if k > 1 { (self.step * self.cw).min(room / (k - 1) as f32) } else { 0.0 };
        if n > 1 && step(n) < MIN_STEP {
            (2, step(n.div_ceil(2)))
        } else {
            (1, step(n))
        }
    }

    /// Where the `n` cards of the hand rest, left to right (the top row
    /// first): their centres along a slight arc, and their turn in radians.
    pub fn cards(&self, n: usize) -> Vec<(Vec2, f32)> {
        let (rows, step) = self.rows(n);
        let first = n.div_ceil(rows);
        let ch = self.cw * CARD_RATIO;
        (0..n)
            .map(|i| {
                let (row, k, len) = if i < first { (rows - 1, i, first) } else { (0, i - first, n - first) };
                let d = k as f32 - (len as f32 - 1.0) / 2.0;
                let y = self.hand.bottom() - ch / 2.0 - row as f32 * 0.55 * ch + ARC * d * d;
                (vec2(self.hand.center().x + d * step, y), (ARC_TURN * d).to_radians())
            })
            .collect()
    }

    /// The card of `n`, each risen by `lift(i)`, that a tap at `p` picks: a
    /// picked card's raised part, which no card covers, before the strips of
    /// `hits` scanned from the last drawn (whose 18 more above would take it);
    /// none on the chat and sticker buttons.
    pub fn card_at(&self, n: usize, lift: impl Fn(usize) -> f32, p: Vec2) -> Option<usize> {
        if self.tools.contains(p) {
            return None;
        }
        let (cards, first) = (self.cards(n), n.div_ceil(self.rows(n).0));
        let ch = self.cw * CARD_RATIO;
        let raised = (0..n).rev().find(|&i| {
            let (c, up) = (cards[i].0, lift(i));
            let above = if i < first { HIT_UP } else { 0.0 };
            up > 0.0 && Rect::new(c.x - self.cw / 2.0, c.y - ch / 2.0 - up - above, self.cw, up + above).contains(p)
        });
        let hits = self.hits(n, &lift);
        raised.or_else(|| (0..n).rev().find(|&i| hits[i].contains(p)))
    }

    /// Where a tap picks each of the `n` cards, each risen by `lift(i)`: its
    /// visible strip (all of a row's last card), 12 more below and, but for
    /// a lower row's, 18 more above.
    pub fn hits(&self, n: usize, lift: impl Fn(usize) -> f32) -> Vec<Rect> {
        let cards = self.cards(n);
        let first = n.div_ceil(self.rows(n).0);
        let ch = self.cw * CARD_RATIO;
        (0..n)
            .map(|i| {
                let (c, _) = cards[i];
                let last = i + 1 == first || i + 1 == n;
                let w = if last { self.cw } else { cards[i + 1].0.x - c.x };
                let up = if i < first { HIT_UP } else { 0.0 } + lift(i);
                Rect::new(c.x - self.cw / 2.0, c.y - ch / 2.0 - up, w, ch + up + HIT_DOWN)
            })
            .collect()
    }

    /// The zones nothing else may cover: the pile, the prompt and combo
    /// rows, the hand with room for a picked card and 12 under its arc, and
    /// the actions.
    pub fn zones(&self) -> Vec<(&'static str, Rect)> {
        let (lift, arc) = (self.lift(), ARC * ((FULL_HAND - 1) as f32 / 2.0).powi(2));
        let hand = Rect::new(self.hand.x, self.hand.y - lift, self.hand.w, self.hand.h + lift + arc + HIT_DOWN);
        let all = [("pile", self.pile), ("prompt", self.prompt), ("combo", self.combo), ("hand", hand), ("actions", self.actions), ("tools", self.tools), ("stake", self.stake)];
        all.into_iter().filter(|z| z.1.w > 0.0).collect()
    }

    /// The window under the app bar: the browser check's field.
    pub fn field(&self) -> Rect {
        let top = self.app_bar.bottom();
        Rect::new(0.0, top, self.size.x, self.size.y - top)
    }
}

const RIM: usize = 96;
const BUMPER: f32 = 6.0;
const LIGHT: f32 = 0.18;
const RINGS: [f32; 2] = [0.45, 0.80];
const SHADOW: [(f32, f32, f32); 3] = [(6.0, 2.0, 0.25), (10.0, 6.0, 0.15), (16.0, 10.0, 0.08)];
const KEPT: usize = 4;

type Key = ([f32; 4], bool, [u8; 8]);
type Mesh = (Key, Vec<Vertex>, Vec<u16>);

thread_local! {
    static MESHES: RefCell<Vec<Mesh>> = const { RefCell::new(Vec::new()) };
}

/// The felt's corner radii (top, bottom) for a table `r`: in portrait the
/// far corners round and the near ones tight; otherwise all alike.
pub fn radii(r: Rect, portrait: bool) -> (f32, f32) {
    let cap = r.w.min(r.h) / 2.0;
    if portrait {
        (96.0f32.min(cap), 28.0f32.min(cap))
    } else {
        let c = (0.30 * r.h).min(160.0).min(cap);
        (c, c)
    }
}

/// Draws the table `r` (the felt with its bumper, in the current
/// coordinates) in the colours of `p`.
pub fn felt(r: Rect, portrait: bool, p: &Palette) {
    let key: Key = ([r.x, r.y, r.w, r.h], portrait, colour_key(p.felt_c, p.felt_e));
    MESHES.with(|m| {
        let mut m = m.borrow_mut();
        let i = match m.iter().position(|e| e.0 == key) {
            Some(i) => i,
            None => {
                if m.len() == KEPT {
                    m.remove(0);
                }
                let (vs, is) = build(r, portrait, p);
                m.push((key, vs, is));
                m.len() - 1
            }
        };
        art::mesh(&m[i].1, &m[i].2);
    });
}

fn colour_key(a: Color, b: Color) -> [u8; 8] {
    let (a, b) = (<[u8; 4]>::from(a), <[u8; 4]>::from(b));
    [a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]]
}

fn inset(r: Rect, by: f32) -> Rect {
    Rect::new(r.x + by, r.y + by, r.w - 2.0 * by, r.h - 2.0 * by)
}

fn vert(p: Vec2, c: Color) -> Vertex {
    Vertex::new(p.x, p.y, 0.0, 0.0, 0.0, c)
}

fn outline(r: Rect, top: f32, bottom: f32) -> [Vec2; RIM] {
    let arc = |rad: f32| if rad < 0.5 { 1 } else { ((rad * std::f32::consts::FRAC_PI_2 / 6.0).round() as usize + 1).clamp(3, 16) };
    let corners = [
        (vec2(r.right() - top, r.y + top), top, -90.0f32),
        (vec2(r.right() - bottom, r.bottom() - bottom), bottom, 0.0),
        (vec2(r.x + bottom, r.bottom() - bottom), bottom, 90.0),
        (vec2(r.x + top, r.y + top), top, 180.0),
    ];
    let edges = [r.w - 2.0 * top, r.h - top - bottom, r.w - 2.0 * bottom, r.h - top - bottom].map(|l| l.max(0.0));
    let fixed: usize = corners.iter().map(|c| arc(c.1)).sum();
    let spare = RIM - fixed;
    let total: f32 = edges.iter().sum::<f32>().max(1.0);
    let mut per = edges.map(|l| (spare as f32 * l / total).floor() as usize);
    let mut left = spare - per.iter().sum::<usize>();
    while left > 0 {
        let i = (0..4).max_by(|&a, &b| (edges[a] / (per[a] + 1) as f32).total_cmp(&(edges[b] / (per[b] + 1) as f32))).unwrap_or(0);
        per[i] += 1;
        left -= 1;
    }
    let mut out = [Vec2::ZERO; RIM];
    let mut n = 0;
    let mut from = vec2(r.x + top, r.y);
    for (i, &(c, rad, a0)) in corners.iter().enumerate() {
        let m = arc(rad);
        let start = c + Vec2::from_angle(a0.to_radians()) * rad;
        for k in 1..=per[i] {
            out[n] = from.lerp(start, k as f32 / (per[i] + 1) as f32);
            n += 1;
        }
        for k in 0..m {
            let a = (a0 + 90.0 * if m > 1 { k as f32 / (m - 1) as f32 } else { 0.5 }).to_radians();
            out[n] = c + Vec2::from_angle(a) * rad;
            n += 1;
        }
        from = out[n - 1];
    }
    debug_assert_eq!(n, RIM);
    out
}

fn fill(vs: &mut Vec<Vertex>, is: &mut Vec<u16>, centre: Vec2, pts: &[Vec2; RIM], c: Color) {
    let base = vs.len() as u16;
    vs.push(vert(centre, c));
    vs.extend(pts.iter().map(|&p| vert(p, c)));
    for i in 0..RIM as u16 {
        is.extend([base, base + 1 + i, base + 1 + (i + 1) % RIM as u16]);
    }
}

fn band(is: &mut Vec<u16>, a: u16, b: u16) {
    for i in 0..RIM as u16 {
        let j = (i + 1) % RIM as u16;
        is.extend([a + i, b + i, b + j, a + i, b + j, a + j]);
    }
}

fn build(r: Rect, portrait: bool, p: &Palette) -> (Vec<Vertex>, Vec<u16>) {
    let (top, bottom) = radii(r, portrait);
    let mut vs = Vec::with_capacity(1100);
    let mut is = Vec::with_capacity(3800);
    let mid = r.center();
    for (drop, grow, a) in SHADOW {
        let s = Rect::new(r.x - grow, r.y - grow + drop, r.w + 2.0 * grow, r.h + 2.0 * grow);
        fill(&mut vs, &mut is, s.center(), &outline(s, top + grow, bottom + grow), Color::new(0.0, 0.0, 0.0, a));
    }
    let at = |by: f32| outline(inset(r, by), (top - by).max(0.0), (bottom - by).max(0.0));
    fill(&mut vs, &mut is, mid, &at(0.0), theme::BUMPER_EDGE);
    fill(&mut vs, &mut is, mid, &at(1.0), p.bumper);
    fill(&mut vs, &mut is, mid, &at(BUMPER - 1.5), p.bumper_hi);

    let cloth = inset(r, BUMPER);
    let light = vec2(cloth.center().x, cloth.center().y - LIGHT * cloth.h);
    let half = vec2(cloth.w, cloth.h) / 2.0;
    let shade = |q: Vec2| vert(q, mix(p.felt_c, p.felt_e, ((q - light) / half).length()));
    let edge = at(BUMPER);
    let base = vs.len() as u16;
    vs.push(shade(light));
    for t in RINGS.into_iter().chain([1.0]) {
        vs.extend(edge.iter().map(|&q| shade(light.lerp(q, t))));
    }
    for i in 0..RIM as u16 {
        is.extend([base, base + 1 + i, base + 1 + (i + 1) % RIM as u16]);
    }
    let ring = |k: u16| base + 1 + k * RIM as u16;
    band(&mut is, ring(0), ring(1));
    band(&mut is, ring(1), ring(2));

    let line = Color::new(1.0, 1.0, 1.0, 0.04);
    let a = vs.len() as u16;
    vs.extend(at(12.0).iter().map(|&q| vert(q, line)));
    let b = vs.len() as u16;
    vs.extend(at(13.0).iter().map(|&q| vert(q, line)));
    band(&mut is, a, b);
    (vs, is)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) const SIZES: [(f32, f32); 7] = [(320.0, 568.0), (360.0, 640.0), (390.0, 844.0), (412.0, 915.0), (844.0, 390.0), (1100.0, 700.0), (1440.0, 900.0)];

    pub(crate) fn windows() -> Vec<(Vec2, Insets)> {
        let notch = |w: f32, h: f32| if h > w { Insets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 } } else { Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 } };
        SIZES.iter().flat_map(|&(w, h)| [(vec2(w, h), Insets::default()), (vec2(w, h), notch(w, h))]).collect()
    }

    fn inside(a: Rect, b: Rect) -> bool {
        a.x >= b.x - 0.01 && a.y >= b.y - 0.01 && a.right() <= b.right() + 0.01 && a.bottom() <= b.bottom() + 0.01
    }

    fn assert_apart(l: &TableLayout, at: &str) {
        let zones = l.zones();
        assert!(zones.iter().all(|z| z.0 != "tools") || (l.tools.w - 8.0) / 2.0 >= 44.0 && l.tools.h >= 44.0, "{at}: the chat and sticker buttons under 44: {:?}", l.tools);
        assert!(l.tools.w == 0.0 || l.stake.h >= 16.0, "{at}: online, the stake line has its zone: {:?}", l.stake);
        let uncarved = l.pile.h + l.stake.h + 2.0;
        let floor = (if uncarved - TAG < 44.0 * CARD_RATIO { uncarved } else { uncarved - TAG } / CARD_RATIO).min(44.0);
        assert!(l.tools.w == 0.0 || l.stake.x != l.pile.x || l.pile_cw >= floor - 0.01, "{at}: the stake line over the pile leaves its card {} wide, under {floor}", l.pile_cw);
        assert!(l.stake.x != l.prompt.x || l.stake.h < 26.0 || l.stake.y - l.prompt.bottom() >= 10.0, "{at}: the stake line under the prompt leaves the timer bar no room: {:?} {:?}", l.prompt, l.stake);
        let bar = Rect::new(l.prompt.x, l.timer_y() - 3.0, l.prompt.w, 6.0);
        let clear = !bar.overlaps(&l.prompt) || l.prompt.h >= 2.0 * 13.6 * 1.3 + 8.0;
        assert!(l.tools.w == 0.0 || l.mode != Mode::Phone || clear && !bar.overlaps(&l.stake) && !bar.overlaps(&l.tools), "{at}: the timer bar {bar:?} meets the prompt's text, the stake line or the buttons: {:?} {:?}", l.prompt, l.tools);
        assert!(l.tools.w == 0.0 || l.mode != Mode::Phone || l.prompt.h >= 34.0, "{at}: a phone on its side keeps 34 of prompt: {:?}", l.prompt);
        for (i, &(a, ra)) in zones.iter().enumerate() {
            assert!(inside(ra, l.field()), "{at}: {a} {ra:?} leaves the window under the bar");
            for &(b, rb) in &zones[i + 1..] {
                assert!(ra == rb || !clash(ra, rb), "{at}: {a} {ra:?} overlaps {b} {rb:?}");
            }
            let above = ra.x < l.actions.right() && l.actions.x < ra.right() && ra.bottom() <= l.actions.y;
            assert!(a == "hand" || !above || l.actions.y - ra.bottom() >= 16.0, "{at}: {a} {ra:?} ends under 16 over the actions");
        }
        let ch = l.pile_cw * CARD_RATIO;
        let (below, aside) = if l.tag_beside { (0.0, SIDE_TAG) } else { (TAG, 0.0) };
        let drawn = Rect::new(l.pile_at.x - l.pile_cw / 2.0, l.pile_at.y - ch / 2.0 - 2.0 * l.pile_up, l.pile_cw + aside, ch + 2.0 * l.pile_up + below);
        assert!(inside(drawn, l.pile), "{at}: the pile draws {drawn:?} outside its zone {:?}", l.pile);
        for (i, p) in l.seats.iter().enumerate() {
            assert!(p.badge.distance(p.at) >= p.r / 1.15 + 13.0, "{at}: seat {i}'s count covers the face");
            for r in p.rects() {
                let room = Rect::new(l.felt.x - 4.0, l.felt.y - 4.0, l.felt.w + 8.0, l.felt.h + 8.0);
                assert!(inside(r, room) && r.y >= l.app_bar.bottom(), "{at}: seat {i} {r:?} leaves the felt");
                for &(z, rz) in &zones {
                    assert!(!clash(r, rz), "{at}: seat {i} {r:?} overlaps {z} {rz:?}");
                }
                for q in &l.seats[i + 1..] {
                    assert!(q.rects().iter().all(|&o| !clash(r, o)), "{at}: seats {i} and the next overlap");
                }
            }
        }
    }

    #[test]
    fn a_tap_on_the_chat_and_sticker_buttons_never_picks_a_card_even_a_raised_one() {
        for (size, inset) in windows().into_iter().chain([(vec2(740.0, 300.0), Insets::default()), (vec2(812.0, 330.0), Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 })]) {
            let l = layout(Kind::TienLen { players: 4, online: true }, size, inset);
            let t = l.tools;
            for (i, j) in (0..=8).flat_map(|i| (0..=4).map(move |j| (i, j))) {
                let p = vec2(t.x + t.w * i as f32 / 8.0, t.y + t.h * j as f32 / 4.0);
                assert_eq!(l.card_at(FULL_HAND, |_| l.lift(), p), None, "{size} {inset:?}: {p} on the buttons {t:?} picks a card");
            }
        }
    }

    #[test]
    fn pods_pile_prompt_combo_hand_and_actions_never_overlap_at_seven_sizes() {
        for (size, inset) in windows() {
            for (players, online) in (2..=4).flat_map(|p| [(p, false), (p, true)]) {
                let l = layout(Kind::TienLen { players, online }, size, inset);
                let at = format!("{size} {inset:?} {players} players, online {online} ({:?})", l.mode);
                assert!(l.felt.h >= 300.0, "{at}: felt {:?}", l.felt);
                assert!(l.felt.y >= l.app_bar.bottom() && inside(l.felt, Rect::new(inset.left, 0.0, size.x - inset.left - inset.right, size.y - inset.bottom)), "{at}: felt {:?}", l.felt);
                assert_apart(&l, &at);
            }
        }
    }

    #[test]
    fn a_poker_table_keeps_its_seats_board_cards_rows_and_buttons_apart_at_every_size() {
        let notch = |w: f32, h: f32| if h > w { Insets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 } } else { Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 } };
        let more = [(667.0, 375.0, false), (375.0, 812.0, true), (812.0, 375.0, true)].map(|(w, h, n)| (vec2(w, h), if n { notch(w, h) } else { Insets::default() }));
        let mut bad = Vec::new();
        let real = |size: Vec2, inset: Insets| size.x >= 340.0 || inset.top == 0.0;
        for (size, inset) in windows().into_iter().chain(more).filter(|&(s, i)| real(s, i)) {
            for (players, online) in (2..=6).flat_map(|p| [(p, false), (p, true)]) {
                let l = layout(Kind::Poker { players, online }, size, inset);
                let at = format!("{size} {inset:?} {players} players, online {online} ({:?})", l.mode);
                let board = Rect::new(l.pile.x, l.pile.y + POT_ROW, l.pile.w, l.pile.h - POT_ROW);
                let pot = Rect::new(l.pile.center().x - POT_HALF, l.pile.y, 2.0 * POT_HALF, POT_ROW);
                let zones = [("board", board), ("pot", pot), ("prompt", l.prompt), ("combo", l.combo), ("hand", l.hand), ("hero", l.hero), ("actions", l.actions), ("tools", l.tools)];
                let zones: Vec<_> = zones.into_iter().filter(|z| z.1.w > 0.0).collect();
                let check = || {
                    assert_eq!(l.seats.len(), players - 1, "{at}");
                    let least = match l.mode {
                        Mode::Regular => 34.0,
                        Mode::Small => 18.0,
                        Mode::Compact if online => 18.0,
                        Mode::Compact => 22.0,
                        _ => 30.0,
                    };
                    assert!(l.cw >= 44.0 && l.pile_cw >= least, "{at}: cards {} and {} wide", l.cw, l.pile_cw);
                    assert!(l.actions.h >= if l.mode.upright() { 96.0 } else { 236.0 } && (l.tools.w == 0.0 || l.tools.h >= 44.0), "{at}: {:?} {:?}", l.actions, l.tools);
                    for (i, &(a, ra)) in zones.iter().enumerate() {
                        assert!(inside(ra, l.field()), "{at}: {a} {ra:?} leaves the window under the bar");
                        assert!(["actions", "tools"].contains(&a) || inside(ra, l.felt), "{at}: {a} {ra:?} leaves the felt");
                        for &(b, rb) in &zones[i + 1..] {
                            assert!(ra == rb || !clash(ra, rb), "{at}: {a} {ra:?} overlaps {b} {rb:?}");
                        }
                    }
                    let room = |s: &str| crate::common::tests::font_width(s, 12.0);
                    assert!(l.hero.w >= room("Bạn  12.000").max(room("You  12,000")), "{at}: the player's line {:?} is too narrow", l.hero);
                    assert!(l.combo.w >= room("Thùng phá sảnh").max(room("Straight flush")) && l.combo.h >= 38.0, "{at}: the hand's name and odds {:?} are too small", l.combo);
                    assert!(l.prompt.w >= room("Đang kết nối lại…").max(room("Bạn & ECHO +1.080")), "{at}: the prompt {:?} is too narrow", l.prompt);
                    for (i, p) in l.seats.iter().enumerate() {
                        let [_, ring, plate, badge] = p.rects();
                        assert!(p.odds.w >= 50.0 && p.cards.w >= 2.16 * 22.0, "{at}: seat {i}'s odds {:?} or cards {:?} are too small", p.odds, p.cards);
                        for (what, r) in [("cards", p.cards), ("odds", p.odds), ("bet", p.bet)] {
                            assert!(inside(r, l.felt) && r.y >= l.app_bar.bottom(), "{at}: seat {i}'s {what} {r:?} leave the felt");
                            for &(z, rz) in &zones {
                                assert!(!clash(r, rz), "{at}: seat {i}'s {what} {r:?} overlap {z} {rz:?}");
                            }
                            let own = match what {
                                "cards" => [plate, p.odds, Rect::default()],
                                "odds" => [ring, plate, Rect::default()],
                                _ => [ring, plate, badge],
                            };
                            assert!(own.iter().all(|&o| !clash(r, o)), "{at}: seat {i}'s {what} {r:?} cover its own seat");
                            for (j, q) in l.seats.iter().enumerate().filter(|&(j, _)| j != i) {
                                let [chip, ring, plate, badge] = q.rects();
                                let them = if what == "bet" { [chip, ring, plate, badge, q.bet] } else { [ring, plate, badge, q.odds, q.cards] };
                                assert!(them.iter().all(|&o| !clash(r, o)), "{at}: seat {i}'s {what} {r:?} overlap seat {j}");
                            }
                        }
                        for r in p.rects() {
                            let room = Rect::new(l.felt.x - 4.0, l.felt.y - 4.0, l.felt.w + 8.0, l.felt.h + 8.0);
                            assert!(inside(r, room), "{at}: seat {i} {r:?} leaves the felt");
                            for &(z, rz) in &zones {
                                assert!(!clash(r, rz), "{at}: seat {i} {r:?} overlaps {z} {rz:?}");
                            }
                            for q in &l.seats[i + 1..] {
                                assert!(q.rects().iter().all(|&o| !clash(r, o)), "{at}: seats {i} and the next overlap");
                            }
                        }
                    }
                };
                if let Err(e) = std::panic::catch_unwind(check) {
                    bad.push(e.downcast_ref::<String>().cloned().unwrap_or_default());
                }
            }
        }
        assert!(bad.is_empty(), "{} failed:\n{}", bad.len(), bad.join("\n"));
    }

    #[test]
    fn nothing_overlaps_on_short_and_narrow_windows_either() {
        let mut bad = Vec::new();
        let notch = |w: f32, h: f32| if h > w { Insets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 } } else { Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 } };
        let plain = [(740.0, 300.0), (844.0, 340.0), (568.0, 320.0), (375.0, 548.0), (320.0, 460.0), (667.0, 375.0), (768.0, 1024.0)].map(|(w, h)| (w, h, Insets::default()));
        let notched = [(812.0, 375.0), (375.0, 812.0), (932.0, 430.0), (430.0, 932.0)].map(|(w, h)| (w, h, notch(w, h)));
        for (w, h, inset) in plain.into_iter().chain(notched) {
            for (players, online) in (2..=4).flat_map(|p| [(p, false), (p, true)]) {
                let l = layout(Kind::TienLen { players, online }, vec2(w, h), inset);
                let at = format!("{w}x{h} {inset:?} {players} players, online {online} ({:?})", l.mode);
                if std::panic::catch_unwind(|| assert_apart(&l, &at)).is_err() { bad.push(at); }
            }
        }
        assert!(bad.is_empty(), "{bad:#?}");
    }

    #[test]
    fn every_hand_from_one_card_to_thirteen_stays_in_its_zone_and_16_clear_of_the_actions() {
        for (size, inset) in windows() {
            let l = layout(Kind::TienLen { players: 4, online: false }, size, inset);
            let zone = l.zones()[3].1;
            let ch = l.cw * CARD_RATIO;
            for n in 1..=FULL_HAND {
                let cards = l.cards(n);
                for (i, &(c, turn)) in cards.iter().enumerate() {
                    let card = Rect::new(c.x - l.cw / 2.0, c.y - ch / 2.0, l.cw, ch);
                    let room = Rect::new(card.x, card.y - l.lift(), card.w, card.h + l.lift() + HIT_DOWN);
                    assert!(inside(room, zone) && inside(card, l.felt), "{size} {inset:?}: card {i} of {n} {card:?} outside {zone:?}");
                    let r = radii(l.felt, l.mode.upright()).1 - BUMPER;
                    for corner in [vec2(card.x, card.bottom()), vec2(card.right(), card.bottom())] {
                        let centre = vec2(corner.x.max(l.felt.x + BUMPER + r).min(l.felt.right() - BUMPER - r), l.felt.bottom() - BUMPER - r);
                        assert!(corner.y <= centre.y || corner.distance(centre) <= r + 0.01, "{size} {inset:?}: card {i} of {n} leaves the felt's corner");
                    }
                    assert!(turn.abs() <= 3.7f32.to_radians(), "{size}: card {i} of {n} turned {turn}");
                    if l.mode.upright() {
                        assert!(l.actions.y - card.bottom() >= 16.0, "{size} {inset:?}: card {i} of {n} ends {} over the actions", l.actions.y - card.bottom());
                    }
                }
                let one_row = (l.hand.w - l.cw) / (n.max(2) - 1) as f32;
                assert_eq!(l.rows(n).0 == 2, n > 1 && one_row.min(l.step * l.cw) < MIN_STEP, "{size}: two rows for {n} only when one row's step falls under 20");
                let hits = l.hits(n, |_| 0.0);
                for i in 0..n {
                    let probe = vec2(hits[i].center().x, cards[i].0.y - ch * 0.25);
                    assert_eq!((0..n).rev().find(|&j| hits[j].contains(probe)), Some(i), "{size}: card {i} of {n} cannot be tapped");
                }
            }
        }
    }

    #[test]
    fn the_rects_match_the_specs_table_at_its_five_sizes() {
        let near = |a: f32, b: f32, by: f32| (a - b).abs() <= by;
        let table = [
            ((390.0, 844.0), 52.0, [8.0, 56.0, 374.0, 716.0], [16.0, 780.0, 358.0, 52.0], Some([20.0, 584.0, 350.0, 32.0]), Some(620.0), (660.0, 752.0), 66.0, [195.0, 414.0, 262.0, 150.0]),
            ((360.0, 640.0), 44.0, [8.0, 48.0, 344.0, 524.0], [16.0, 580.0, 328.0, 48.0], Some([20.0, 426.0, 320.0, 28.0]), None, (470.0, 555.0), 61.0, [180.0, 284.0, 241.0, 104.0]),
            ((844.0, 390.0), 40.0, [8.0, 44.0, 672.0, 338.0], [688.0, 222.0, 140.0, 156.0], None, None, (290.0, 366.0), 54.6, [344.0, 196.0, 300.0, 96.0]),
            ((1100.0, 700.0), 52.0, [16.0, 60.0, 868.0, 624.0], [900.0, 508.0, 168.0, 160.0], Some([40.0, 455.0, 820.0, 32.0]), Some(491.0), (541.0, 668.0), 91.0, [450.0, 310.0, 420.0, 150.0]),
        ];
        for (size, bar, felt, actions, prompt, combo, (top, bottom), cw, pile) in table {
            let l = layout(Kind::TienLen { players: 4, online: false }, size.into(), Insets::default());
            let rect = |r: Rect| [r.x, r.y, r.w, r.h];
            assert_eq!(rect(l.app_bar), [0.0, 0.0, size.0, bar], "{size:?}");
            assert_eq!(rect(l.felt), felt, "{size:?}");
            assert_eq!(rect(l.actions), actions, "{size:?}");
            match prompt {
                Some(p) => assert!(rect(l.prompt).iter().zip(p).all(|(&a, b)| near(a, b, 4.0)), "{size:?}: prompt {:?}", l.prompt),
                None => assert!(inside(l.prompt, Rect::new(actions[0], 0.0, actions[2], actions[1])) && inside(l.combo, l.prompt.combine_with(Rect::new(actions[0], 0.0, actions[2], actions[1]))), "{size:?}: prompt and combo in the action column"),
            }
            match combo {
                Some(y) => assert!(near(l.combo.y, y, 4.0) && l.combo.h == 24.0, "{size:?}: combo {:?}", l.combo),
                None => assert!(prompt.is_none() || l.combo == l.prompt, "{size:?}: the combo shares the prompt's row"),
            }
            assert!(near(l.hand.y, top, 4.0) && near(l.hand.bottom(), bottom, 1.0) && near(l.cw, cw, 0.7), "{size:?}: hand {:?} cw {}", l.hand, l.cw);
            let c = l.pile.center();
            assert!(near(c.x, pile[0], 1.0) && near(c.y, pile[1], 1.0) && near(l.pile.w, pile[2], 4.0) && near(l.pile.h, pile[3], 2.0), "{size:?}: pile {:?}", l.pile);
        }
    }

    #[test]
    fn the_smallest_phone_folds_the_hand_in_two_and_lifts_the_rows_above_it_clear_of_a_picked_card() {
        let l = layout(Kind::TienLen { players: 4, online: false }, vec2(320.0, 568.0), Insets::default());
        assert_eq!((l.mode, l.app_bar.h, [l.felt.x, l.felt.y, l.felt.w, l.felt.h]), (Mode::Small, 44.0, [8.0, 48.0, 304.0, 452.0]));
        assert_eq!([l.actions.x, l.actions.y, l.actions.w, l.actions.h], [16.0, 508.0, 288.0, 48.0]);
        assert_eq!(l.rows(13).0, 2, "13 cards in two rows");
        assert_eq!(l.rows(11).0, 1, "back to one row once it fits");
        assert!((l.cw - 54.4).abs() < 0.1 && (l.hand.bottom() - 487.0).abs() < 1.0, "the table's hand ends at 492 with its arc: {:?}", l.hand);
        assert!(l.prompt == l.combo && l.prompt.h == 28.0, "one merged row");
        assert!(l.prompt.bottom() <= l.hand.y - l.lift(), "the table's row at y 340 would meet a picked card of the top row: {:?} {}", l.prompt, l.hand.y - l.lift());
        assert!(l.prompt.y >= 340.0 - 20.0 && l.hand.y >= 376.0 - 12.0, "the row and the hand move up no more than that needs: {:?} {:?}", l.prompt, l.hand);
        let c = l.pile.center();
        assert!((c.x - 160.0).abs() < 1.0 && (c.y - 232.0).abs() < 2.0 && (l.pile.h - 96.0).abs() < 2.0, "{:?}", l.pile);
        assert!(l.pile.w < 182.0 && l.pile.w >= 182.0 - 16.0, "the pile zone narrows from 182 to clear the side seats' name plates: {:?}", l.pile);
        assert!(l.seats[0].tag == l.seats[2].tag && !l.seats[0].tag && l.seats[1].tag, "W and E fall back to name-only plates: {:?}", l.seats);
    }

    #[test]
    fn the_seats_sit_in_their_slots() {
        let l = layout(Kind::TienLen { players: 4, online: false }, vec2(390.0, 844.0), Insets::default());
        let at: Vec<Vec2> = l.seats.iter().map(|p| p.at).collect();
        assert!(at.iter().zip([vec2(333.0, 235.0), vec2(195.0, 117.0), vec2(57.0, 235.0)]).all(|(a, b)| a.distance(b) < 1.0), "E, N, W at 390x844: {at:?}");
        for (size, slots) in [((844.0, 390.0), [(0.93, 0.40), (0.50, 0.13), (0.07, 0.40)]), ((1100.0, 700.0), [(0.93, 0.40), (0.50, 0.13), (0.07, 0.40)]), ((360.0, 640.0), [(0.88, 0.24), (0.50, 0.09), (0.12, 0.24)])] {
            let l = layout(Kind::TienLen { players: 4, online: false }, size.into(), Insets::default());
            for (p, (fx, fy)) in l.seats.iter().zip(slots) {
                assert!(p.at.distance(vec2(l.felt.x + fx * l.felt.w, l.felt.y + fy * l.felt.h)) < 0.01, "{size:?}: {:?}", p.at);
            }
        }
        for (size, inset) in windows() {
            let l = layout(Kind::TienLen { players: 3, online: false }, size, inset);
            assert!(l.seats[0].at.x > l.felt.center().x && l.seats[1].at.x < l.felt.center().x && (l.seats[0].at.y - l.seats[1].at.y).abs() < 0.01, "{size}: NE then NW");
            let l = layout(Kind::TienLen { players: 2, online: false }, size, inset);
            assert!((l.seats[0].at.x - l.felt.center().x).abs() < 0.01, "{size}: N");
            let s = clampf(l.felt.h / 716.0, 0.72, 1.0);
            assert!((l.seats[0].r - 24.0 * s).abs() < 0.01, "{size}: seat scale {s}");
        }
    }

    #[test]
    fn any_window_is_laid_out_without_a_panic() {
        for w in (200..=1800).step_by(37) {
            for h in (200..=1400).step_by(41) {
                for players in 2..=4 {
                    let l = layout(Kind::TienLen { players, online: players == 3 }, vec2(w as f32, h as f32), Insets::default());
                    assert!(l.cards(13).iter().all(|c| c.0.is_finite()) && l.seats.len() == players - 1, "{w}x{h}");
                }
            }
        }
    }

    #[test]
    fn a_tap_on_a_picked_card_s_raised_part_picks_that_card() {
        for (size, inset) in windows() {
            let l = layout(Kind::TienLen { players: 4, online: false }, size, inset);
            let ch = l.cw * CARD_RATIO;
            for n in [5, 13] {
                let cards = l.cards(n);
                for k in 0..n {
                    let lift = |i: usize| if i == k { l.lift() } else { 0.0 };
                    let c = cards[k].0;
                    let raised = vec2(c.x + l.cw / 2.0 - 3.0, c.y - ch / 2.0 - l.lift() + 3.0);
                    assert_eq!(l.card_at(n, lift, raised), Some(k), "{size}: the raised right corner of card {k} of {n}");
                    if k < n.div_ceil(l.rows(n).0) {
                        assert_eq!(l.card_at(n, lift, raised - vec2(0.0, 10.0)), Some(k), "{size}: just above card {k} of {n}");
                    }
                }
                let first = n.div_ceil(l.rows(n).0);
                for i in (1..first).filter(|i| first + i - 1 < n) {
                    let k = first + i - 1;
                    let lift = |j: usize| if j == k { l.lift() } else { 0.0 };
                    let p = cards[i].0 - vec2(l.cw * 0.3, ch / 2.0 - 20.0);
                    assert_eq!(l.card_at(n, lift, p), Some(i), "{size}: picked lower card {k} of {n} takes the tap on top card {i}");
                }
            }
        }
    }

    #[test]
    fn the_app_bar_follows_the_mode() {
        for ((w, h), bar_h, mode) in [((390.0, 844.0), 52.0, Mode::Regular), ((360.0, 640.0), 44.0, Mode::Compact), ((320.0, 568.0), 44.0, Mode::Small), ((844.0, 390.0), 40.0, Mode::Phone), ((1100.0, 700.0), 52.0, Mode::Desk), ((768.0, 1024.0), 52.0, Mode::Regular)] {
            assert_eq!((bar(vec2(w, h)), Mode::of(vec2(w, h))), (bar_h, mode), "{w}x{h}");
        }
    }

    #[test]
    fn the_outline_goes_round_the_rectangle() {
        for (r, portrait) in [(Rect::new(8.0, 24.0, 404.0, 532.0), true), (Rect::new(70.0, 8.0, 860.0, 428.0), false), (Rect::new(10.0, 15.0, 300.0, 150.0), false)] {
            let (top, bottom) = radii(r, portrait);
            let pts = outline(r, top, bottom);
            let mut turn = 0.0;
            for i in 0..RIM {
                let (a, b, c) = (pts[i], pts[(i + 1) % RIM], pts[(i + 2) % RIM]);
                assert!(a.x >= r.x - 0.01 && a.x <= r.right() + 0.01 && a.y >= r.y - 0.01 && a.y <= r.bottom() + 0.01, "{a} outside {r:?}");
                assert!(a.distance(b) > 0.01, "points {i} and {} meet", i + 1);
                let cross = (b - a).perp_dot(c - b);
                assert!(cross >= -0.01, "the outline turns back at {i}: it must stay convex for a fan");
                turn += cross.atan2((b - a).dot(c - b));
            }
            assert!((turn - std::f32::consts::TAU).abs() < 0.01, "one turn round, not {turn}");
            assert!(pts.iter().any(|p| (p.y - r.y).abs() < 0.01) && pts.iter().any(|p| (p.y - r.bottom()).abs() < 0.01));
            assert!(pts.iter().any(|p| (p.x - r.x).abs() < 0.01) && pts.iter().any(|p| (p.x - r.right()).abs() < 0.01));
        }
    }

    #[test]
    fn the_cloth_is_lit_above_its_middle_and_darkest_at_the_corners() {
        let p = theme::pal(false, false);
        let r = Rect::new(8.0, 24.0, 404.0, 532.0);
        let (vs, is) = build(r, true, p);
        assert!(vs.len() < u16::MAX as usize && is.iter().all(|&i| (i as usize) < vs.len()));
        assert_eq!(is.len() % 3, 0);
        let lit = vs.iter().find(|v| v.color == <[u8; 4]>::from(p.felt_c)).expect("the light's vertex");
        assert!(lit.position.y < r.center().y, "the light sits above the middle");
        let edge = <[u8; 4]>::from(p.felt_e);
        let corner = vs.iter().filter(|v| v.position.y > r.bottom() - 40.0 && v.position.x < r.x + 30.0 && v.color[3] == 255).any(|v| v.color == edge);
        assert!(corner);
    }
}
