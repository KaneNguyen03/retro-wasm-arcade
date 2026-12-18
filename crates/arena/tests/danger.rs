use arena::*;
use rng::Rng;

const IDLE: [Input; SEATS] = [Input { dir: 0, plant: false }; SEATS];

fn at(cell: Cell) -> usize {
    (cell.1 * COLS + cell.0) as usize
}

#[test]
fn the_danger_map_is_when_the_sim_first_covers_each_tile() {
    for seed in 0..400 {
        let mut rng = Rng::new(seed);
        let mut arena = Arena::new(&ASSEMBLY_HALL, 0);
        arena.tick = [0, OVERTIME_TICK, SHUTDOWN_TICK - 70, SHUTDOWN_TICK - 25, SHUTDOWN_TICK + SHUTDOWN_EVERY - 40][rng.below(5)];
        for (tile, i) in arena.tiles.iter_mut().zip(0..) {
            if *tile != Tile::Pillar && shutdown_tick((i % COLS, i / COLS)) < arena.tick {
                *tile = Tile::Shut;
            }
        }
        for _ in 0..1 + rng.below(9) {
            let cell = (rng.below(COLS as usize) as i32, rng.below(ROWS as usize) as i32);
            if arena.tile(cell) == Tile::Floor && arena.canisters.iter().all(|c| c.at != cell) {
                let due = arena.tick + 1 + rng.below(60) as u32;
                arena.canisters.push(Canister { at: cell, owner: 0, range: 1 + rng.below(7) as u8, due });
            }
        }
        let (start, said) = (arena.tick, arena.danger());
        let mut seen = [NEVER; CELLS];
        for _ in 0..90 {
            let tick = arena.tick;
            arena.step(&IDLE, rng.next_u64() as u32, &mut Vec::new());
            for (i, first) in seen.iter_mut().enumerate() {
                let cell = (i as i32 % COLS, i as i32 / COLS);
                let off_as_warned = arena.tile(cell) == Tile::Shut && tick <= start + SHUTDOWN_WARNING;
                if *first == NEVER && (arena.is_hot(cell) || off_as_warned) {
                    *first = tick;
                }
            }
        }
        assert_eq!(said, seen, "seed {seed}, from tick {start}: {:?}", arena.canisters);
    }
}

#[test]
fn the_danger_map_counts_chains_pillars_crates_and_beams_burning_now() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 0);
    arena.canisters.push(Canister { at: (6, 4), owner: 0, range: 2, due: 30 });
    arena.canisters.push(Canister { at: (7, 4), owner: 1, range: 3, due: 12 });
    arena.hot[at((0, 0))] = Hot { until: 4, by: 0 };
    let danger = arena.danger();
    assert_eq!(danger[at((0, 0))], 0, "a beam burns there now");
    assert_eq!(danger[at((6, 4))], 12, "the second canister's beam reaches the first one's tile");
    assert_eq!(danger[at((5, 4))], 12, "so the first goes off with it, not at 30: a chain");
    assert_eq!(danger[at((7, 3))], NEVER, "a pillar stops a beam");
    assert_eq!((danger[at((4, 4))], danger[at((8, 4))]), (12, 12), "the chained blast passes the two crates the other one has just broken");
    assert_eq!((danger[at((3, 4))], danger[at((9, 4))]), (NEVER, NEVER), "and reaches neither crate behind them");
    assert_eq!(arena.tile((8, 4)), Tile::Crate, "asking changes nothing");
}

#[test]
fn the_danger_map_has_overtimes_short_fuse_and_longer_reach() {
    let plant = [Input { dir: 0, plant: true }, IDLE[1], IDLE[2], IDLE[3]];
    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    arena.step(&plant, 0, &mut Vec::new());
    let before = arena.danger();
    assert_eq!((before[at((4, 0))], before[at((3, 0))]), (FUSE_TICKS, NEVER), "range 2 along the top row: the crate at (3, 0) is out of reach");

    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    arena.tick = OVERTIME_TICK;
    arena.step(&plant, 0, &mut Vec::new());
    let after = arena.danger();
    assert_eq!(after[at((4, 0))], OVERTIME_TICK + OVERTIME_FUSE_TICKS);
    arena.tiles[at((3, 0))] = Tile::Floor;
    assert_eq!(arena.danger()[at((3, 0))], OVERTIME_TICK + OVERTIME_FUSE_TICKS, "and one tile further");
}

#[test]
fn the_danger_map_shows_a_ring_from_three_seconds_before_it_is_switched_off() {
    let ring = |tick: u32| (0..CELLS as i32).map(|i| (i % COLS, i / COLS)).filter(move |cell| shutdown_tick(*cell) == tick);
    let mut arena = Arena::new(&ASSEMBLY_HALL, 0);
    arena.tick = SHUTDOWN_TICK - SHUTDOWN_WARNING - 1;
    assert!(arena.danger().iter().all(|when| *when == NEVER), "a tick before the warning, nothing is coming");
    arena.tick += 1;
    let danger = arena.danger();
    for cell in ring(SHUTDOWN_TICK) {
        let said = if arena.tile(cell) == Tile::Pillar { NEVER } else { SHUTDOWN_TICK };
        assert_eq!(danger[at(cell)], said, "{cell:?}: the outer ring, at the tick it goes; its pillars stay");
    }
    assert_eq!(danger.iter().filter(|when| **when != NEVER).count(), 32, "and only it: 40 tiles on the edge, 8 of them pillars");

    arena.canisters.push(Canister { at: (5, 0), owner: 0, range: 3, due: SHUTDOWN_TICK });
    let danger = arena.danger();
    assert_eq!((danger[at((5, 0))], danger[at((5, 1))]), (SHUTDOWN_TICK, NEVER), "a canister due the tick its ring goes is taken away and never goes off: nothing comes to the tile below it");
    arena.canisters[0].due -= 1;
    let danger = arena.danger();
    assert_eq!((danger[at((5, 0))], danger[at((5, 1))]), (SHUTDOWN_TICK - 1, SHUTDOWN_TICK - 1), "one due a tick earlier does");

    arena.canisters.clear();
    for _ in 0..=SHUTDOWN_WARNING {
        arena.step(&IDLE, 0, &mut Vec::new());
    }
    let (now, danger) = (arena.tick, arena.danger());
    assert_eq!(now, SHUTDOWN_TICK + 1);
    assert!(ring(SHUTDOWN_TICK).all(|cell| danger[at(cell)] == if arena.tile(cell) == Tile::Pillar { NEVER } else { now }), "floor that is off is danger now, for as long as the round lasts");
    assert!(ring(SHUTDOWN_TICK + SHUTDOWN_EVERY).all(|cell| danger[at(cell)] == NEVER), "the next ring is not warned yet");
}
