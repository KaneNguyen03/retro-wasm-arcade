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
        arena.tick = [0, OVERTIME_TICK][rng.below(2)];
        for _ in 0..1 + rng.below(9) {
            let cell = (rng.below(COLS as usize) as i32, rng.below(ROWS as usize) as i32);
            if arena.tile(cell) == Tile::Floor && arena.canisters.iter().all(|c| c.at != cell) {
                let due = arena.tick + 1 + rng.below(60) as u32;
                arena.canisters.push(Canister { at: cell, owner: 0, range: 1 + rng.below(7) as u8, due });
            }
        }
        let (start, said) = (arena.tick, arena.danger());
        let mut seen = [NEVER; CELLS];
        for _ in 0..80 {
            let tick = arena.tick;
            arena.step(&IDLE, rng.next_u64() as u32, &mut Vec::new());
            for (i, first) in seen.iter_mut().enumerate() {
                if *first == NEVER && arena.is_hot((i as i32 % COLS, i as i32 / COLS)) {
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
