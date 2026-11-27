//! Hidden tests: layout of the game cards on the menu.
use super::*;

const MAX_CARD_HEIGHT: f32 = 300.0;

fn rows_of(rects: &[Rect]) -> usize {
    let mut tops: Vec<i32> = rects.iter().map(|r| r.y.round() as i32).collect();
    tops.sort_unstable();
    tops.dedup();
    tops.len()
}

/// Card height when `rows` rows share the space under the header.
fn expected_height(h: f32, rows: usize) -> f32 {
    ((h - MENU_HEADER - GAP * rows as f32) / rows as f32).min(MAX_CARD_HEIGHT)
}

#[test]
fn a_portrait_menu_gives_five_cards_five_rows_of_the_full_height() {
    let (w, h) = (540.0, 960.0);
    let rects = card_rects(5, w, h);
    assert_eq!(rows_of(&rects), 5);
    for r in &rects {
        assert!((r.h - expected_height(h, 5)).abs() < 0.01, "card height {}", r.h);
    }
    let bottom = rects[4].y + rects[4].h;
    assert!((bottom - (h - GAP)).abs() < 0.5, "last card ends at {bottom}, screen is {h} high");
}

#[test]
fn a_full_last_row_does_not_leave_room_for_another_row() {
    // Six cards in three columns.
    let (w, h) = (1280.0, 720.0);
    let rects = card_rects(6, w, h);
    assert_eq!(rows_of(&rects), 2);
    assert!((rects[0].h - expected_height(h, 2)).abs() < 0.01, "card height {}", rects[0].h);
    assert!((rects[3].x - rects[0].x).abs() < 0.01);

    // Four cards in two columns.
    let (w, h) = (700.0, 600.0);
    let rects = card_rects(4, w, h);
    assert_eq!(rows_of(&rects), 2);
    assert!((rects[0].h - expected_height(h, 2)).abs() < 0.01, "card height {}", rects[0].h);
    let bottom = rects[3].y + rects[3].h;
    assert!((bottom - (h - GAP)).abs() < 0.5, "last card ends at {bottom}");
}

#[test]
fn a_single_column_of_one_two_or_three_cards_is_centred_at_full_size() {
    let (w, h) = (500.0, 1400.0);
    for count in 1..=3usize {
        let rects = card_rects(count, w, h);
        assert_eq!(rects.len(), count);
        assert!((rects[0].h - expected_height(h, count)).abs() < 0.01);
        let (top, bottom) = (rects[0].y, rects[count - 1].y + rects[count - 1].h);
        let (above, below) = (top - MENU_HEADER, h - GAP - bottom);
        assert!((above - below).abs() < 0.5, "{count} cards: {above} above, {below} below");
    }
}

#[test]
fn guard_five_cards_in_three_columns_centre_the_short_last_row() {
    let (w, h) = (1280.0, 720.0);
    let rects = card_rects(5, w, h);
    assert_eq!(rows_of(&rects), 2);
    let mid = (rects[3].x + rects[4].x + rects[4].w) / 2.0;
    assert!((mid - w / 2.0).abs() < 0.01);
    for (i, a) in rects.iter().enumerate() {
        assert!(a.x >= 0.0 && a.x + a.w <= w && a.y >= MENU_HEADER && a.y + a.h <= h);
        for b in &rects[i + 1..] {
            assert!(a.intersect(*b).is_none(), "cards overlap");
        }
    }
}
