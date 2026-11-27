//! Hidden tests: how many charges may be out at the same time.
use super::*;

fn arena() -> BombMaze {
    let mut game = BombMaze::new();
    for t in &mut game.tiles {
        if *t == Tile::Crate {
            *t = Tile::Floor;
        }
    }
    game.monsters.clear();
    game.monsters.push(Monster {
        walker: Walker::at((0, 10)),
        color: pal::GREEN,
    });
    game
}

/// Stands the sapper on `cell` and presses the bomb key once.
fn plant(game: &mut BombMaze, cell: Cell) {
    game.player = Walker::at(cell);
    let press = Input {
        action_pressed: true,
        ..Default::default()
    };
    game.update(0.0, &press);
}

#[test]
fn only_two_charges_can_be_out_at_once() {
    let mut game = arena();
    for cell in [(4, 4), (6, 4), (8, 4), (10, 4)] {
        plant(&mut game, cell);
    }
    let cells: Vec<Cell> = game.bombs.iter().map(|b| b.cell).collect();
    assert_eq!(cells, vec![(4, 4), (6, 4)]);
    assert!(game.hud_line().contains("CHARGES 0"), "hud: {}", game.hud_line());
}

#[test]
fn a_charge_comes_back_after_its_blast_and_no_more_than_that() {
    let mut game = arena();
    plant(&mut game, (4, 4));
    plant(&mut game, (8, 4));
    game.bombs[0].fuse = 0.0;
    game.player = Walker::at((10, 8));
    game.update(0.0, &Input::default());
    assert_eq!(game.bombs.len(), 1);
    assert!(game.hud_line().contains("CHARGES 1"), "hud: {}", game.hud_line());

    plant(&mut game, (10, 8));
    assert_eq!(game.bombs.len(), 2);
    plant(&mut game, (12, 8));
    assert_eq!(game.bombs.len(), 2);
    assert!(game.bombs.iter().all(|b| b.cell != (12, 8)));
    assert_eq!(game.status(), Status::Running);
}

#[test]
fn guard_one_cell_holds_one_charge() {
    let mut game = arena();
    plant(&mut game, (4, 4));
    plant(&mut game, (4, 4));
    assert_eq!(game.bombs.len(), 1);
}
