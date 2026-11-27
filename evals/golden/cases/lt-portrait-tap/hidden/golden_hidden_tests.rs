//! Hidden tests: which tile a tap lands on, in both screen orientations.
use super::*;

#[test]
fn a_portrait_tap_picks_the_tile_under_the_finger() {
    let mut game = LinkTiles::new();
    game.layout(true);
    // In portrait the board is transposed: x runs along rows, y along columns.
    assert_eq!(game.tile_under(vec2(1.5, 5.5) * CELL), Some((1, 5)));
    assert_eq!(game.tile_under(vec2(8.5, 12.5) * CELL), Some((8, 12)));
    assert_eq!(game.tile_under(vec2(2.5, 1.5) * CELL), Some((2, 1)));
}

#[test]
fn every_portrait_tile_is_found_at_the_spot_where_it_is_drawn() {
    let mut game = LinkTiles::new();
    let field = game.layout(true);
    assert!(field.y > field.x, "portrait field is taller than wide");
    for r in 1..=ROWS {
        for c in 1..=COLS {
            assert_eq!(game.tile_under(game.center((r, c))), Some((r, c)));
        }
    }
    // Past the short side of the portrait board there is nothing to tap.
    assert_eq!(game.tile_under(vec2(9.5, 2.5) * CELL), None);
    assert_eq!(game.tile_under(vec2(0.5, 5.5) * CELL), None);
}

#[test]
fn a_portrait_tap_selects_that_tile_in_the_running_game() {
    let mut game = LinkTiles::new();
    game.layout(true);
    let tap = Input {
        pointer: game.center((3, 7)),
        pointer_pressed: true,
        ..Default::default()
    };
    game.update(0.016, &tap);
    assert_eq!(game.selected, Some((3, 7)));
}

#[test]
fn guard_landscape_taps_are_unchanged() {
    let mut game = LinkTiles::new();
    game.layout(false);
    assert_eq!(game.tile_under(vec2(5.5, 1.5) * CELL), Some((1, 5)));
    for r in 1..=ROWS {
        for c in 1..=COLS {
            assert_eq!(game.tile_under(game.center((r, c))), Some((r, c)));
        }
    }
    assert_eq!(game.tile_under(vec2(0.5, 0.5) * CELL), None);
    assert_eq!(game.tile_under(vec2(13.5, 4.5) * CELL), None);
    assert_eq!(game.tile_under(vec2(-3.0, 60.0)), None);
}
