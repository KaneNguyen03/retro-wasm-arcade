//! Hidden tests: a charge caught in another charge's blast.
use super::*;

/// Pillars only, the sapper and one wisp parked in the bottom corners.
fn arena() -> BombMaze {
    let mut game = BombMaze::new();
    for t in &mut game.tiles {
        if *t == Tile::Crate {
            *t = Tile::Floor;
        }
    }
    game.player = Walker::at((12, 10));
    game.monsters.clear();
    game.monsters.push(Monster {
        walker: Walker::at((0, 10)),
        color: pal::GREEN,
    });
    game
}

fn burning(game: &BombMaze, cell: Cell) -> bool {
    game.flames.iter().any(|f| f.0 == cell)
}

#[test]
fn a_charge_caught_in_a_blast_goes_off_at_once() {
    let mut game = arena();
    game.bombs.push(Bomb { cell: (2, 2), fuse: 0.0 });
    game.bombs.push(Bomb { cell: (4, 2), fuse: 2.0 });
    game.update(0.0, &Input::default());
    assert!(game.bombs.is_empty(), "the second charge must not keep fusing");
    assert!(burning(&game, (6, 2)), "the second blast reaches two tiles past its own cell");
    assert!(burning(&game, (4, 4)));
    assert_eq!(game.status(), Status::Running);
}

#[test]
fn a_chain_runs_through_three_charges_but_spares_one_out_of_reach() {
    let mut game = arena();
    game.bombs.push(Bomb { cell: (2, 2), fuse: 0.0 });
    game.bombs.push(Bomb { cell: (4, 2), fuse: FUSE });
    game.bombs.push(Bomb { cell: (6, 2), fuse: FUSE });
    game.bombs.push(Bomb { cell: (10, 6), fuse: FUSE });
    game.update(0.0, &Input::default());
    assert_eq!(game.bombs.len(), 1);
    assert_eq!(game.bombs[0].cell, (10, 6));
    assert_eq!(game.bombs[0].fuse, FUSE);
    assert!(burning(&game, (8, 2)));
    assert!(!burning(&game, (10, 6)));
}

#[test]
fn a_chain_also_runs_down_a_column() {
    let mut game = arena();
    game.bombs.push(Bomb { cell: (2, 4), fuse: 1.5 });
    game.bombs.push(Bomb { cell: (2, 2), fuse: 0.0 });
    game.update(0.0, &Input::default());
    assert!(game.bombs.is_empty());
    assert!(burning(&game, (2, 6)));
}

#[test]
fn guard_a_pillar_or_distance_shields_a_charge() {
    // (0, 1) has the pillar (1, 1) to its right, so (2, 1) is sheltered.
    let mut game = arena();
    game.bombs.push(Bomb { cell: (0, 1), fuse: 0.0 });
    game.bombs.push(Bomb { cell: (2, 1), fuse: FUSE });
    game.update(0.0, &Input::default());
    assert_eq!(game.bombs.len(), 1);
    assert_eq!(game.bombs[0].cell, (2, 1));

    // Three tiles away along an open row is one tile too far.
    let mut game = arena();
    game.bombs.push(Bomb { cell: (2, 2), fuse: 0.0 });
    game.bombs.push(Bomb { cell: (5, 2), fuse: FUSE });
    game.update(0.0, &Input::default());
    assert_eq!(game.bombs.len(), 1);
    assert_eq!(game.bombs[0].cell, (5, 2));
}
