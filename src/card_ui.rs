//! Pieces every card table draws alike (Tiến lên offline and online, and the
//! card games after it): a seat's turn timer bar, a marker over a seat
//! (passed, cóng, ...), an options sheet (rows a host taps to change and
//! everyone else reads), and a settlement sheet (a row per player: place,
//! the parts of the result in columns, the total, a running session total).
//!
//! Plain data in, drawing out: no rules here. The game decides every value
//! and every word; these only lay them out the same way everywhere.

use crate::art::{self, mix, tint};
use crate::common::*;
use macroquad::prelude::*;

const INK: Color = pal::INK;
const FACE_TOP: Color = Color::new(0.114, 0.145, 0.329, 1.0);
const GOLD: Color = Color::new(1.0, 0.824, 0.247, 1.0);
/// Seconds after a hand's results arrive during which a tap on LEAVE does
/// nothing, and after a tap on START, NEXT HAND or SIT DOWN during which
/// Poker's moves are greyed: a quick second tap must not leave or bet.
pub const LEAVE_GUARD: f32 = 0.5;

/// Fits `s` in `room` pixels: `size`, smaller if needed, never under 12.
fn fit(s: &str, size: f32, room: f32) -> f32 {
    size.min(size * room / text_width(s, size).max(1.0)).max(12.0)
}

/// Where a table's status line sits, for the browser check: a band across
/// a field `size` wide with its text's baseline at `y`.
pub fn status_band(size: Vec2, y: f32) -> Rect {
    Rect::new(16.0, (y - 26.0).max(0.0), size.x - 32.0, 36.0)
}

/// A panel: a shadow, an edge of `edge` and a dark glass face.
pub fn panel(r: Rect, edge: Color, k: f32) {
    art::rrect(Rect::new(r.x, r.y + 5.0, r.w, r.h), 16.0, alpha(INK, 0.6 * k));
    art::rrect(r, 16.0, alpha(edge, k));
    art::rrect_v(Rect::new(r.x + 2.5, r.y + 2.5, r.w - 5.0, r.h - 5.0), 14.0, alpha(mix(FACE_TOP, edge, 0.1), 0.98 * k), alpha(INK, 0.98 * k));
}

/// A seat's turn timer: a bar `width` wide centred on `center` that empties
/// as `k` goes from 1 to 0, red in its last quarter.
pub fn turn_bar(center: Vec2, width: f32, k: f32, color: Color) {
    let k = clampf(k, 0.0, 1.0);
    let r = Rect::new(center.x - width / 2.0, center.y - 3.0, width, 6.0);
    art::rrect(Rect::new(r.x - 1.5, r.y - 1.5, r.w + 3.0, r.h + 3.0), 4.5, alpha(INK, 0.8));
    art::rrect(Rect::new(r.x, r.y, (r.w * k).max(r.h), r.h), 3.0, if k < 0.25 { pal::RED } else { color });
}

/// A word in a pill centred on `p` (a seat's "PASS", "CÓNG", ...).
pub fn marker(p: Vec2, word: &str, fill: Color, ink: Color) {
    let size = 13.0;
    let w = text_width(word, size) + 16.0;
    let r = Rect::new(p.x - w / 2.0, p.y - 11.0, w, 22.0);
    art::rrect(Rect::new(r.x, r.y + 2.0, r.w, r.h), 11.0, alpha(INK, 0.7));
    art::rrect(r, 11.0, fill);
    text_center(word, p.x, p.y + 4.5, size, ink);
}

/// One row of an options sheet: what it is, its value in words, and
/// whether it is on (drawn lit).
pub struct OptionRow<'a> {
    pub label: &'a str,
    pub value: &'a str,
    pub on: bool,
}

/// Where the rows of an options sheet of `n` rows sit inside `panel` (each
/// tall enough to tap: at least 44).
pub fn option_rects(panel: Rect, n: usize) -> Vec<Rect> {
    let top = panel.y + 52.0;
    let room = panel.bottom() - 34.0 - top;
    let cols = if room < 44.0 * n as f32 && n > 1 { 2 } else { 1 };
    let per = n.div_ceil(cols).max(1);
    let h = clampf(room / per as f32, 44.0, 70.0);
    let w = (panel.w - 24.0 - 8.0 * (cols - 1) as f32) / cols as f32;
    (0..n).map(|i| Rect::new(panel.x + 12.0 + (i / per) as f32 * (w + 8.0), top + (i % per) as f32 * h, w, h - 4.0)).collect()
}

/// Where a row's value chip sits, its value `value_w` wide at 14: never
/// over half the row, so the label keeps room.
pub fn option_chip(row: Rect, value_w: f32) -> Rect {
    let w = (value_w + 22.0).max(56.0).min(row.w / 2.0);
    Rect::new(row.right() - w - 8.0, row.center().y - 14.0, w, 28.0)
}

/// An options sheet: a title, rows (label left, value right in a chip),
/// and a hint at the bottom. Rows look tappable only when `editable`.
pub fn draw_options(r: Rect, title: &str, rows: &[OptionRow], hint: &str, editable: bool, accent: Color) {
    panel(r, mix(INK, accent, 0.7), 1.0);
    text_center(title, r.center().x, r.y + 34.0, fit(title, 20.0, r.w - 30.0), tint(accent, 0.4));
    for (row, b) in rows.iter().zip(option_rects(r, rows.len())) {
        if editable {
            art::rrect(b, 10.0, alpha(mix(INK, accent, 0.25), 0.9));
        } else {
            art::rect(b.x + 6.0, b.bottom() - 1.0, b.w - 12.0, 1.0, alpha(pal::DIM, 0.4));
        }
        let chip = option_chip(b, text_width(row.value, 14.0));
        let lit = if row.on { accent } else { pal::DIM };
        art::rrect(chip, 14.0, alpha(lit, if row.on { 0.9 } else { 0.45 }));
        crate::kit::label(row.value, chip.center().x, chip.center().y + 5.0, 14.0, chip.w - 12.0, crate::ui::size::LABEL, if row.on { INK } else { pal::WHITE }, 0.5);
        let room = chip.x - b.x - 18.0;
        crate::kit::label(row.label, b.x + 10.0, b.center().y + 5.5, 15.0, room, crate::ui::size::LABEL, alpha(pal::WHITE, 0.95), 0.0);
    }
    text_center(hint, r.center().x, r.bottom() - 13.0, fit(hint, 13.0, r.w - 24.0), alpha(pal::DIM, 0.95));
}

/// One player's line on a settlement sheet.
pub struct SheetRow {
    pub name: String,
    pub color: Color,
    /// 1 for 1st...; 0 for no place.
    pub place: u8,
    /// The parts of the result, one per column.
    pub parts: Vec<i32>,
    pub total: i32,
    /// A word after the name (cóng, stuck...).
    pub tag: Option<&'static str>,
    /// The running total over the table's hands.
    pub session: Option<i32>,
}

const NAME_LEAST: f32 = 40.0;

fn number_columns(width: f32, heads: &[&str], rows: &[SheetRow], measure: impl Fn(&str, f32) -> f32) -> Vec<f32> {
    let even = ((width - 24.0) * 0.55 / heads.len().max(1) as f32).max(48.0);
    let amount = |v: i32| crate::kit::figures_width(&crate::kit::num(v.into(), true), 13.0, &measure);
    let need: Vec<f32> = (0..heads.len())
        .map(|i| rows.iter().filter_map(|x| x.parts.iter().copied().chain([x.total]).chain(x.session).nth(i)).map(amount).fold(measure(heads[i], 12.0), f32::max) + 4.0)
        .collect();
    let tag = rows.iter().filter_map(|x| x.tag).map(|t| measure(t, 12.0) + 14.0).fold(0.0, f32::max);
    let (sum, most) = (need.iter().sum::<f32>(), width - 24.0 - 28.0 - 6.0 - NAME_LEAST - tag);
    if sum > most {
        return need.into_iter().map(|c| c * most / sum).collect();
    }
    let grow: f32 = need.iter().map(|&c| (even - c).max(0.0)).sum();
    let k = if grow > 0.0 { ((most - sum) / grow).min(1.0) } else { 0.0 };
    need.into_iter().map(|c| c + (even - c).max(0.0) * k).collect()
}

/// A settlement sheet in `r`: a title, column heads (the parts, then the
/// total, then the session total when any row has one), a row per player,
/// and a footnote. `k` fades and slides it in (0 to 1).
pub fn draw_sheet(r: Rect, title: &str, title_color: Color, columns: &[&str], total: &str, session: &str, rows: &[SheetRow], foot: Option<&str>, k: f32) {
    let r = Rect::new(r.x, r.y + (1.0 - k) * 24.0, r.w, r.h);
    panel(r, mix(INK, title_color, 0.55), k);
    text_center(title, r.center().x, r.y + 30.0, fit(title, 21.0, r.w - 30.0), alpha(title_color, k));
    let with_session = rows.iter().any(|x| x.session.is_some());
    let heads: Vec<&str> = columns.iter().copied().chain([total]).chain(with_session.then_some(session)).collect();
    let cols = number_columns(r.w, &heads, rows, text_width);
    let name_room = r.w - 24.0 - cols.iter().sum::<f32>();
    let x0 = r.x + 12.0 + name_room;
    let centre = |i: usize| x0 + cols[..i].iter().sum::<f32>() + cols[i] / 2.0;
    let head_y = r.y + 54.0;
    for (i, h) in heads.into_iter().enumerate() {
        let cx = centre(i);
        let (h, size) = crate::ui::fitted(h, 12.0, cols[i] - 4.0);
        text_center(&h, cx, head_y, size, alpha(pal::DIM, k));
    }
    let line_h = ((r.bottom() - head_y - if foot.is_some() { 30.0 } else { 12.0 }) / rows.len().max(1) as f32).min(34.0);
    for (j, row) in rows.iter().enumerate() {
        let y = head_y + 8.0 + line_h * (j as f32 + 0.62);
        if row.place > 0 {
            let medal = vec2(r.x + 24.0, y - 5.0);
            let c = match row.place {
                1 => GOLD,
                2 => Color::new(0.78, 0.82, 0.92, 1.0),
                3 => Color::new(0.86, 0.55, 0.32, 1.0),
                _ => pal::DIM,
            };
            art::disc(medal, 10.0, alpha(c, k));
            label(format_args!("{}", row.place), |s| text_center(s, medal.x, medal.y + 4.5, 13.0, alpha(INK, k)));
        }
        let name_x = r.x + 40.0;
        let tag_w = row.tag.map_or(0.0, |t| text_width(t, 12.0) + 14.0);
        let room = (x0 - name_x - 6.0 - tag_w).max(30.0);
        let w = crate::kit::label(&row.name, name_x, y, 15.0, room, 12.0, alpha(row.color, k), 0.0);
        if let Some(t) = row.tag {
            let tx = name_x + w + 6.0;
            art::rrect(Rect::new(tx, y - 13.0, tag_w - 4.0, 17.0), 8.5, alpha(pal::RED, 0.85 * k));
            text(t, tx + 5.0, y, 12.0, alpha(pal::WHITE, k));
        }
        let cells = row.parts.iter().copied().chain([row.total]).chain(row.session.filter(|_| with_session));
        for (i, v) in cells.enumerate() {
            let cx = centre(i);
            let is_total = i == row.parts.len();
            let c = if v > 0 { GOLD } else if v < 0 { tint(pal::RED, 0.3) } else { pal::DIM };
            let s = crate::kit::num(v.into(), true);
            let size: f32 = if is_total { 16.0 } else { 14.0 };
            let size = size.min(size * (cols[i] - 4.0) / crate::kit::figures_width(&s, size, text_width).max(1.0));
            crate::kit::figures(&s, cx, y, size, alpha(c, k));
        }
    }
    if let Some(f) = foot {
        text_center(f, r.center().x, r.bottom() - 12.0, fit(f, 13.0, r.w - 24.0), alpha(GOLD, k));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEADS: [&str; 5] = ["Places", "Chops", "Left", "Total", "Table"];

    #[test]
    fn the_heads_fit_their_columns_on_an_upright_phone_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, tr, Lang, S};
        let row = |name: &str, tag: Option<&'static str>| SheetRow { name: name.into(), color: GOLD, place: 1, parts: vec![12, 0, 0], total: 12, tag, session: Some(-12) };
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let heads = [S::TlPlaces, S::TlChopsCol, S::TlLeftovers, S::TlTotal, S::TlSession].map(tr);
            let rows = [row("You", None), row("ECHO", Some(tr(S::TlCongTag))), row("VOLT", Some(tr(S::TlCongTag)))];
            for width in [366.0, 380.0, 400.0] {
                let cols = number_columns(width, &heads, &rows, font_width);
                for (h, c) in heads.iter().zip(&cols) {
                    assert!(font_width(h, 12.0) <= c - 4.0 + 0.01, "{lang:?} {width}: {h:?} is cut in {c}");
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn each_settlement_column_holds_its_own_widest_amount_at_13_px_and_names_keep_room() {
        use crate::common::tests::font_width;
        let row = |name: &str, place: i32, total: i32, session: i32| SheetRow { name: name.into(), color: GOLD, place: 1, parts: vec![place, 0, 0], total, tag: None, session: Some(session) };
        let small = [row("ECHO", 4, 4, 12), row("BIT", -4, -4, -12)];
        assert_eq!(number_columns(396.0, &HEADS, &small, font_width), vec![48.0; 5], "small amounts leave the names their room");
        for big in [10_200, -123_456] {
            let rows = [row("Nguyễn Thị Ánh", 600, big, big), row("ECHO", -200, -40, -40)];
            let cols = number_columns(396.0, &HEADS, &rows, font_width);
            for (i, col) in cols.iter().enumerate() {
                let widest = rows.iter().map(|r| r.parts.iter().copied().chain([r.total]).chain(r.session).nth(i).unwrap()).map(|v| crate::kit::figures_width(&crate::kit::num(v.into(), true), 13.0, font_width)).fold(0.0, f32::max);
                assert!(widest <= col - 4.0, "{big}: column {i} holds {widest} in {col}");
            }
            assert!(cols[0] == 48.0 && cols[1] == 48.0, "{big}: only the columns that need it widen: {cols:?}");
        }
        for big in [10_200, -123_456, 9_999_999] {
            for tag in [None, Some("Stuck on a 2"), Some("Mắc heo")] {
                let rows = [row("Nguyễn Thị Ánh", 600, big, big), SheetRow { tag, ..row("Nguyễn Thị Ánh", -600, -big, -big) }, row("ECHO", -200, -40, -40)];
                let cols = number_columns(396.0, &HEADS, &rows, font_width);
                for r in &rows {
                    let tag = r.tag.map_or(0.0, |t| font_width(t, 12.0) + 14.0);
                    let names = 396.0 - 24.0 - cols.iter().sum::<f32>() - 28.0 - 6.0 - tag;
                    assert!(names >= NAME_LEAST - 0.01, "{big}: {names} left for a name beside {:?}", r.tag);
                }
            }
        }
    }
}
