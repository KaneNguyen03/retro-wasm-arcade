use arena::*;

const YARD: Map = ["1...........3", ".............", ".............", ".............", ".............", ".............", ".............", ".............", "4...........2"];
const IDLE: [Input; SEATS] = [Input { dir: 0, plant: false }; SEATS];

fn at(cell: Cell) -> usize {
    (cell.1 * COLS + cell.0) as usize
}

fn centre(cell: Cell) -> (i32, i32) {
    (cell.0 * TILE + TILE / 2, cell.1 * TILE + TILE / 2)
}

fn stand(arena: &mut Arena, seat: usize, cell: Cell) {
    (arena.seats[seat].x, arena.seats[seat].y) = centre(cell);
}

fn spot(arena: &Arena, seat: usize) -> (i32, i32) {
    (arena.seats[seat].x, arena.seats[seat].y)
}

fn seat(seat: usize, dir: u8, plant: bool) -> [Input; SEATS] {
    let mut inputs = IDLE;
    inputs[seat] = Input { dir, plant };
    inputs
}

fn run(arena: &mut Arena, ticks: u32, inputs: [Input; SEATS]) -> Vec<Event> {
    let mut events = Vec::new();
    for _ in 0..ticks {
        arena.step(&inputs, 0, &mut events);
    }
    events
}

fn canister(arena: &mut Arena, cell: Cell, owner: u8, due: u32) {
    arena.canisters.push(Canister { at: cell, owner, range: 2, due });
}

#[test]
fn a_robot_walks_four_tiles_a_second_and_stops_at_a_pillar() {
    let mut arena = Arena::new(&YARD, 2);
    arena.tiles[at((5, 0))] = Tile::Pillar;
    run(&mut arena, 5, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), centre((1, 0)));
    run(&mut arena, 15, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), centre((4, 0)), "four tiles in a second");
    run(&mut arena, 10, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), centre((4, 0)), "the pillar at (5, 0) holds it");
    run(&mut arena, 3, seat(0, UP, false));
    run(&mut arena, 3, seat(0, 9, false));
    assert_eq!(spot(&arena, 0), centre((4, 0)), "the wall and a direction that is none");
}

#[test]
fn a_turn_between_two_lanes_slides_to_the_open_one_and_keeps_the_rest_of_the_step() {
    let mut arena = Arena::new(&YARD, 2);
    arena.tiles[at((0, 1))] = Tile::Pillar;
    arena.seats[0].speed = 21;
    run(&mut arena, 1, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), (51, 30));
    run(&mut arena, 1, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (72, 30), "column 0 is shut below, so it slides on to column 1");
    run(&mut arena, 1, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (90, 33), "18 units to the lane, the other 3 down it");

    let mut arena = Arena::new(&YARD, 2);
    run(&mut arena, 1, seat(0, RIGHT, false));
    run(&mut arena, 2, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (30, 42), "with both open it takes the nearer lane");

    arena.tiles[at((0, 2))] = Tile::Crate;
    arena.tiles[at((1, 2))] = Tile::Crate;
    run(&mut arena, 4, seat(0, DOWN, false));
    run(&mut arena, 2, seat(0, RIGHT, false));
    run(&mut arena, 3, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (54, 90), "with both shut it stays");
}

#[test]
fn a_canister_blocks_every_robot_but_lets_the_one_on_it_walk_off() {
    let mut arena = Arena::new(&YARD, 2);
    let events = run(&mut arena, 1, seat(0, 0, true));
    assert_eq!(events, [Event::Planted { seat: 0, at: (0, 0) }]);
    run(&mut arena, 10, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), centre((2, 0)));
    run(&mut arena, 12, seat(0, LEFT, false));
    assert_eq!(spot(&arena, 0), centre((1, 0)), "its own canister is in the way back");

    arena.tiles[at((2, 1))] = Tile::Pillar;
    canister(&mut arena, (1, 0), 1, 99);
    run(&mut arena, 3, seat(0, RIGHT, false));
    run(&mut arena, 3, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (126, 30), "the only open lane is over a canister it is not on");
}

#[test]
fn stock_is_how_many_canisters_a_robot_has_out_at_once() {
    let mut arena = Arena::new(&YARD, 2);
    run(&mut arena, 15, seat(0, RIGHT, true));
    assert_eq!(arena.canisters.len(), 1);
    arena.seats[0].stock = 2;
    run(&mut arena, 15, seat(0, RIGHT, true));
    assert_eq!(arena.canisters.iter().map(|c| c.at).collect::<Vec<_>>(), [(0, 0), (3, 0)]);
    let events = run(&mut arena, FUSE_TICKS - 30 + 1, seat(0, RIGHT, true));
    assert_eq!(events, [Event::Beam { seat: 0, at: (0, 0), arms: [0, 2, 0, 2] }]);
    let events = run(&mut arena, 1, seat(0, RIGHT, true));
    assert_eq!(events, [Event::Planted { seat: 0, at: (10, 0) }], "the first went off, so there is one to plant again");
}

#[test]
fn a_beam_stops_at_a_pillar_and_at_the_first_crate_which_it_breaks() {
    let mut arena = Arena::new(&YARD, 4);
    arena.tiles[at((4, 3))] = Tile::Pillar;
    for crate_at in [(4, 6), (4, 7), (5, 4)] {
        arena.tiles[at(crate_at)] = Tile::Crate;
    }
    arena.canisters.push(Canister { at: (4, 4), owner: 0, range: 3, due: 0 });
    let events = run(&mut arena, 1, IDLE);
    let broken = [Event::CrateBroken { at: (4, 6), drop: arena.tile((4, 6)) }, Event::CrateBroken { at: (5, 4), drop: arena.tile((5, 4)) }];
    assert_eq!(events, [broken[0], broken[1], Event::Beam { seat: 0, at: (4, 4), arms: [0, 1, 3, 0] }]);
    assert_eq!(arena.tile((4, 7)), Tile::Crate, "the crate behind the first one stands");
    let hot: Vec<Cell> = (0..CELLS as i32).map(|i| (i % COLS, i / COLS)).filter(|&c| arena.is_hot(c)).collect();
    assert_eq!(hot, [(1, 4), (2, 4), (3, 4), (4, 4), (4, 5)]);
}

#[test]
fn a_beam_burns_for_half_a_second() {
    let mut arena = Arena::new(&YARD, 4);
    canister(&mut arena, (6, 4), 0, 0);
    run(&mut arena, BEAM_TICKS - 1, IDLE);
    stand(&mut arena, 1, (7, 4));
    arena.tiles[at((7, 4))] = Tile::Speed;
    let events = run(&mut arena, 1, seat(1, 0, true));
    assert_eq!(events, [Event::Ko { seat: 1, by: 0 }], "its tenth and last tick: no pickup and no canister from a robot in it");
    assert_eq!((arena.seats[1].alive, arena.seats[1].out, arena.seats[0].kos), (false, BEAM_TICKS - 1, 1));
    stand(&mut arena, 2, (7, 4));
    let taken = [Event::Pickup { seat: 2, at: (7, 4), kind: Tile::Speed }];
    assert_eq!(run(&mut arena, 5, IDLE), taken, "the beam is gone and the pickup it passed over is still there");
}

#[test]
fn a_chain_goes_off_in_plant_order_and_the_first_beam_on_a_tile_takes_the_knockout() {
    let mut arena = Arena::new(&YARD, 4);
    canister(&mut arena, (5, 4), 0, 0);
    canister(&mut arena, (7, 4), 1, 99);
    canister(&mut arena, (3, 4), 2, 99);
    stand(&mut arena, 3, (4, 4));
    stand(&mut arena, 0, (5, 2));
    let events = run(&mut arena, 1, IDLE);
    let beams: Vec<u8> = events.iter().filter_map(|e| if let Event::Beam { seat, .. } = e { Some(*seat) } else { None }).collect();
    assert_eq!(beams, [0, 1, 2], "the beam reaches seat 2's canister first, but seat 1 planted first");
    assert_eq!(events[3..], [Event::Ko { seat: 0, by: 0 }, Event::Ko { seat: 3, by: 0 }]);
    assert_eq!(arena.seats[0].kos, 1, "its own knockout does not count");
    assert!(arena.canisters.is_empty());
}

#[test]
fn a_chained_blast_reaches_past_the_crate_the_one_before_it_broke() {
    let mut arena = Arena::new(&YARD, 4);
    arena.tiles[at((3, 2))] = Tile::Crate;
    arena.tiles[at((4, 2))] = Tile::Crate;
    canister(&mut arena, (1, 2), 0, 0);
    canister(&mut arena, (2, 2), 1, 99);
    let events = run(&mut arena, 1, IDLE);
    let broken: Vec<Cell> = events.iter().filter_map(|e| if let Event::CrateBroken { at, .. } = e { Some(*at) } else { None }).collect();
    assert_eq!(broken, [(3, 2), (4, 2)]);
}

#[test]
fn a_crate_leaves_a_pickup_one_time_in_four_and_the_ticks_number_decides_which() {
    let mut counts = [0; 6];
    for random in 0..6000 {
        let mut arena = Arena::new(&YARD, 2);
        arena.tiles[at((5, 4))] = Tile::Crate;
        canister(&mut arena, (4, 4), 0, 0);
        arena.step(&IDLE, random, &mut Vec::new());
        counts[arena.tile((5, 4)) as usize] += 1;
    }
    let [floor, _, crates, stock, range, speed] = counts;
    assert_eq!((crates, floor + stock + range + speed), (0, 6000));
    assert!([stock, range, speed].iter().all(|n| (430..570).contains(n)), "{counts:?}");
}

#[test]
fn pickups_raise_a_robot_to_their_caps_and_no_further() {
    let mut arena = Arena::new(&YARD, 2);
    assert_eq!((arena.seats[0].stock, arena.seats[0].range, arena.seats[0].speed), (1, 2, 12));
    for kind in [Tile::Stock, Tile::Range, Tile::Speed] {
        for _ in 0..8 {
            arena.tiles[at((0, 0))] = kind;
            assert_eq!(run(&mut arena, 1, IDLE), [Event::Pickup { seat: 0, at: (0, 0), kind }]);
        }
    }
    assert_eq!((arena.seats[0].stock, arena.seats[0].range, arena.seats[0].speed), (MAX_STOCK, MAX_RANGE, MAX_SPEED));
    assert_eq!(arena.tile((0, 0)), Tile::Floor, "a pickup past the cap is still taken");
    run(&mut arena, 1, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), (51, 30), "seven tiles a second");
}

#[test]
fn overtime_shortens_the_fuse_and_adds_a_tile_of_range() {
    let mut arena = Arena::new(&YARD, 2);
    arena.tick = OVERTIME_TICK - 1;
    assert_eq!(run(&mut arena, 1, seat(0, 0, true)), [Event::Planted { seat: 0, at: (0, 0) }]);
    assert_eq!(run(&mut arena, 1, seat(1, 0, true)), [Event::Overtime, Event::Planted { seat: 1, at: (12, 8) }]);
    assert_eq!(run(&mut arena, 1, IDLE), [], "overtime is announced once");
    let before = Canister { at: (0, 0), owner: 0, range: 2, due: OVERTIME_TICK - 1 + FUSE_TICKS };
    let after = Canister { at: (12, 8), owner: 1, range: 3, due: OVERTIME_TICK + OVERTIME_FUSE_TICKS };
    assert_eq!(arena.canisters, [before, after]);
}

#[test]
fn the_round_ends_with_one_robot_standing_and_then_stays_as_it_is() {
    let mut arena = Arena::new(&YARD, 2);
    canister(&mut arena, (12, 8), 0, 0);
    let events = run(&mut arena, 1, IDLE);
    assert_eq!(events[1..], [Event::Ko { seat: 1, by: 0 }, Event::End { ranks: [1, 2, 0, 0] }]);
    let (hash, tick) = (arena.hash(), arena.tick);
    assert_eq!(run(&mut arena, 30, seat(0, RIGHT, true)), []);
    assert_eq!((arena.over, arena.hash(), arena.tick), (true, hash, tick));
}

#[test]
fn time_up_is_a_draw_ranked_by_knockouts() {
    let end = |third_out: bool| {
        let mut arena = Arena::new(&YARD, 4);
        arena.tick = ROUND_TICKS - 1;
        for (p, kos) in arena.seats.iter_mut().zip([1, 1, 2, 3]) {
            p.kos = kos;
        }
        (arena.seats[3].alive, arena.seats[3].out) = (false, 100);
        (arena.seats[2].alive, arena.seats[2].out) = (!third_out, 300);
        run(&mut arena, 1, IDLE)
    };
    assert_eq!(end(false), [Event::End { ranks: [2, 2, 1, 4] }], "standing: more knockouts first, the same share a place");
    assert_eq!(end(true), [Event::End { ranks: [1, 1, 3, 4] }], "knocked out: the later one first, whatever it scored");
}

fn walk(arena: &Arena, from: Cell, through: impl Fn(Tile) -> bool) -> Vec<Cell> {
    let (mut open, mut next) = (vec![from], 0);
    while let Some(&(col, row)) = open.get(next) {
        let around = [(col, row - 1), (col, row + 1), (col - 1, row), (col + 1, row)];
        open.extend(around.into_iter().filter(|to| through(arena.tile(*to)) && !open.contains(to)).collect::<Vec<_>>());
        next += 1;
    }
    open
}

#[test]
fn every_map_is_whole_mirrors_both_ways_and_starts_every_seat_alike() {
    for (m, map) in MAPS.iter().enumerate() {
        let plain = |row: &str| row.replace(|c: char| c.is_ascii_digit(), "S");
        let flipped = |row: &str| plain(row).chars().rev().collect::<String>();
        for (i, row) in map.iter().enumerate() {
            assert_eq!(row.len(), COLS as usize, "map {m} row {i}");
            assert!(row.bytes().all(|b| b".#~+cbsp1234".contains(&b)), "map {m} row {i}: a tile no map uses");
            assert_eq!(plain(row), flipped(row), "map {m} row {i} left to right");
            assert_eq!(plain(row), plain(map[map.len() - 1 - i]), "map {m} row {i} top to bottom");
        }
        let arena = Arena::new(map, 4);
        assert!(arena.seats.iter().all(|p| p.alive), "map {m}: a start tile for every seat");
        let cells = |seat: usize| (arena.seats[seat].x / TILE, arena.seats[seat].y / TILE);
        assert_eq!([cells(0), cells(1), cells(2), cells(3)], [(6, 0), (6, 8), (0, 4), (12, 4)], "map {m}: the seats start where the Assembly Hall's do");
        let rooms = [0, 1, 2, 3].map(|seat| walk(&arena, cells(seat), |t| t == Tile::Floor).len());
        assert!(rooms.iter().all(|r| *r == rooms[0] && *r >= 5), "map {m}: open tiles each seat can walk before a crate breaks, {rooms:?}");
        let open = arena.tiles.iter().filter(|t| **t != Tile::Pillar).count();
        assert_eq!(walk(&arena, cells(0), |t| t != Tile::Pillar).len(), open, "map {m}: every tile but a pillar can be reached once the crates break");
        let cells: Vec<Cell> = (0..COLS).flat_map(|col| (0..ROWS).map(move |row| (col, row))).collect();
        let mut inward: Vec<Cell> = cells.iter().copied().filter(|at| shutdown_tick(*at) == NEVER).collect();
        assert!(inward.len() == 5 && inward.iter().all(|at| arena.tile(*at) != Tile::Pillar), "map {m}: no pillar on the tiles the shutdown leaves");
        while let Some(at) = cells.iter().copied().find(|at| !inward.contains(at) && arena.tile(*at) != Tile::Pillar && [(0, -1), (0, 1), (-1, 0), (1, 0)].iter().any(|d| inward.iter().any(|w| *w == (at.0 + d.0, at.1 + d.1) && shutdown_tick(*w) >= shutdown_tick(*at)))) {
            inward.push(at);
        }
        assert_eq!(inward.len(), open, "map {m}: from every tile but a pillar a way to the tiles the shutdown leaves that never steps onto a ring that goes sooner, so the tide traps nobody who keeps ahead of it");
        let crates = arena.tiles.iter().filter(|t| **t == Tile::Crate).count();
        assert!((28..=42).contains(&crates), "map {m}: {crates} crates, a pickup in four of them, as many as the Assembly Hall's 34 give, give or take a quarter");
    }
    let arena = Arena::new(&ASSEMBLY_HALL, 4);
    let crates = arena.tiles.iter().filter(|t| **t == Tile::Crate).count();
    let pillars = arena.tiles.iter().filter(|t| **t == Tile::Pillar).count();
    assert_eq!((pillars, crates), (28, 34), "the draft's pillars, and crates on 38% of the 89 open tiles");
    assert_eq!(walk(&arena, (6, 0), |t| t == Tile::Floor).len(), 8, "eight open tiles to each seat");
    assert_eq!(MAPS[0], ASSEMBLY_HALL, "the first map is the Assembly Hall");
}

fn reach(arena: &Arena, at: Cell, range: i32) -> (Vec<Cell>, Vec<Cell>) {
    let (mut hot, mut crates) = (vec![at], Vec::new());
    for (dx, dy) in [(0, -1), (0, 1), (-1, 0), (1, 0)] {
        for n in 1..=range {
            let cell = (at.0 + dx * n, at.1 + dy * n);
            match arena.tile(cell) {
                Tile::Pillar => break,
                Tile::Crate => {
                    crates.push(cell);
                    break;
                }
                _ => hot.push(cell),
            }
        }
    }
    (hot, crates)
}

#[test]
fn every_map_but_the_first_gives_every_seat_as_many_crates_in_reach_and_safe_tiles_at_every_starting_range() {
    for ((m, map), range) in MAPS.iter().enumerate().flat_map(|map| ANIMALS.map(|animal| (map, i32::from(animal.range)))) {
        let arena = Arena::new(map, 4);
        let seats: Vec<(usize, usize, usize)> = (0..SEATS)
            .map(|seat| {
                let start = (arena.seats[seat].x / TILE, arena.seats[seat].y / TILE);
                let pocket = walk(&arena, start, |t| t == Tile::Floor);
                let mut hit: Vec<Cell> = pocket.iter().flat_map(|at| reach(&arena, *at, range).1).collect();
                hit.sort_unstable();
                hit.dedup();
                let one = pocket.iter().map(|at| reach(&arena, *at, range).1.len()).max().unwrap_or(0);
                let blast = reach(&arena, start, range).0;
                (hit.len(), one, pocket.iter().filter(|at| !blast.contains(at)).count())
            })
            .collect();
        if m > 0 {
            assert!(seats.iter().all(|s| *s == seats[0]), "map {m} at range {range}, a range some animal starts with, by seat: crates a canister in the pocket can break, the most one canister there breaks, the pocket's tiles out of a first canister's blast on the start tile: {seats:?}");
        } else if range == i32::from(CRAB.range) {
            assert_eq!(seats, [(4, 2, 2), (4, 2, 2), (6, 2, 6), (6, 2, 6)], "the Assembly Hall's side seats reach two crates more and have four safe tiles more: kept as it was, for its golden rounds");
        }
    }
}

#[test]
fn every_start_tile_on_every_map_has_a_way_out_of_its_first_blast() {
    for (m, map) in MAPS.iter().enumerate() {
        for who in 0..SEATS {
            let plant = seat(who, 0, true);
            let mut blast = Arena::new(map, 4);
            run(&mut blast, FUSE_TICKS + 1, plant);
            let start = (blast.seats[who].x / TILE, blast.seats[who].y / TILE);
            assert!(blast.is_hot(start) && !blast.seats[who].alive, "map {m} seat {who}: staying put must not be safe");

            let fresh = Arena::new(map, 4);
            let mut from = [None; CELLS];
            let (mut queue, mut next) = (vec![start], 0);
            while blast.is_hot(queue[next]) {
                let (col, row) = queue[next];
                for (dir, to) in [(UP, (col, row - 1)), (DOWN, (col, row + 1)), (LEFT, (col - 1, row)), (RIGHT, (col + 1, row))] {
                    if fresh.tile(to) == Tile::Floor && to != start && from[at(to)].is_none() {
                        from[at(to)] = Some((dir, (col, row)));
                        queue.push(to);
                    }
                }
                next += 1;
                assert!(next < queue.len(), "map {m} seat {who}: no floor tile outside the blast can be walked to");
            }
            let mut way = Vec::new();
            let mut cell = queue[next];
            while let Some((dir, back)) = from[at(cell)] {
                way.push(dir);
                cell = back;
            }

            let mut arena = Arena::new(map, 4);
            run(&mut arena, 1, plant);
            for dir in way.into_iter().rev() {
                run(&mut arena, 5, seat(who, dir, false));
            }
            let events = run(&mut arena, FUSE_TICKS + BEAM_TICKS, IDLE);
            assert!(events.iter().any(|e| matches!(e, Event::Beam { .. })) && arena.seats[who].alive, "map {m} seat {who}: {events:?}");
        }
    }
}

#[test]
fn a_later_beam_takes_over_a_tile_and_its_knockout() {
    let mut arena = Arena::new(&YARD, 4);
    canister(&mut arena, (6, 4), 0, 0);
    canister(&mut arena, (7, 6), 1, BEAM_TICKS - 1);
    let events = run(&mut arena, BEAM_TICKS + 2, IDLE);
    assert_eq!(events.len(), 2, "two blasts, nine ticks apart, both over (7, 4): {events:?}");
    stand(&mut arena, 0, (7, 4));
    let events = run(&mut arena, 1, IDLE);
    assert_eq!(events, [Event::Ko { seat: 0, by: 1 }], "seat 0's own beam ended two ticks ago; seat 1's still burns");
    assert_eq!((arena.seats[0].kos, arena.seats[1].kos), (0, 1));
}

#[test]
fn a_seat_that_is_empty_or_knocked_out_does_nothing() {
    let mut arena = Arena::new(&YARD, 3);
    canister(&mut arena, (12, 0), 0, 0);
    let events = run(&mut arena, 1, IDLE);
    assert_eq!(events[1..], [Event::Ko { seat: 2, by: 0 }]);
    let before = arena.seats;
    let mut inputs = IDLE;
    inputs[2] = Input { dir: LEFT, plant: true };
    inputs[3] = Input { dir: DOWN, plant: true };
    assert_eq!(run(&mut arena, 2 * BEAM_TICKS, inputs), []);
    assert_eq!(arena.seats, before, "seat 3 is knocked out and seat 4 was never seated");
    assert!(arena.canisters.is_empty());
}

#[test]
fn a_turn_never_slides_a_robot_onto_floor_that_is_switched_off() {
    for (row_0, slides) in [(Tile::Floor, true), (Tile::Shut, false)] {
        let mut arena = Arena::new(&YARD, 2);
        for col in 1..COLS - 1 {
            arena.tiles[at((col, 0))] = row_0;
        }
        arena.tiles[at((4, 1))] = Tile::Pillar;
        stand(&mut arena, 0, (3, 1));
        arena.seats[0].y -= 10;
        run(&mut arena, 3, seat(0, RIGHT, false));
        let (p, events) = (arena.seats[0], run(&mut arena, 1, IDLE));
        assert_eq!((p.y < TILE, p.alive, events.is_empty()), (slides, true, true), "row 0 is {row_0:?}, a pillar to the right: {p:?}");
        if !slides {
            assert_eq!(spot(&arena, 0), (210, 80), "it stands: the only way round is over the dark floor");
        }
    }
}

#[test]
fn halfway_between_two_lanes_a_turn_keeps_the_way_the_robot_was_going() {
    let mut arena = Arena::new(&YARD, 2);
    arena.seats[0].speed = 15;
    run(&mut arena, 2, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), (60, 30), "halfway between columns 0 and 1");
    run(&mut arena, 1, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (75, 30), "it was going right, so it takes column 1");

    let mut arena = Arena::new(&YARD, 2);
    arena.seats[0].speed = 15;
    stand(&mut arena, 0, (1, 0));
    run(&mut arena, 2, seat(0, LEFT, false));
    assert_eq!(spot(&arena, 0), (60, 30));
    run(&mut arena, 1, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (45, 30), "it was going left, so it takes column 0");
}

#[test]
fn a_canister_planted_ahead_stops_a_robot_between_two_tiles() {
    let mut arena = Arena::new(&YARD, 2);
    stand(&mut arena, 1, (1, 0));
    let mut inputs = seat(0, RIGHT, false);
    inputs[1].plant = true;
    let events = run(&mut arena, 1, inputs);
    assert_eq!(events, [Event::Planted { seat: 1, at: (1, 0) }]);
    run(&mut arena, 3, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), (42, 30), "past its own tile's centre, with a canister now on the tile ahead");
    run(&mut arena, 1, seat(0, LEFT, false));
    assert_eq!(spot(&arena, 0), centre((0, 0)), "the way back is open");
}

#[test]
fn robots_that_go_out_in_the_same_tick_share_a_place_and_keep_their_knockouts() {
    let mut trade = Arena::new(&YARD, 4);
    stand(&mut trade, 0, (2, 2));
    stand(&mut trade, 1, (9, 6));
    canister(&mut trade, (2, 2), 1, 0);
    canister(&mut trade, (9, 6), 0, 0);
    let events = run(&mut trade, 1, IDLE);
    assert_eq!(events[2..], [Event::Ko { seat: 0, by: 1 }, Event::Ko { seat: 1, by: 0 }], "two still stand: the round goes on");
    trade.seats[0].kos = 5;
    trade.tick = ROUND_TICKS - 1;
    assert_eq!(run(&mut trade, 1, IDLE), [Event::End { ranks: [3, 3, 1, 1] }], "a trade: one place, whatever each scored");
    assert_eq!((trade.seats[0].kos, trade.seats[1].kos), (5, 1));

    let mut last_two = Arena::new(&YARD, 2);
    stand(&mut last_two, 1, (1, 0));
    canister(&mut last_two, (0, 0), 0, 0);
    let events = run(&mut last_two, 1, IDLE);
    let both = [Event::Ko { seat: 0, by: 0 }, Event::Ko { seat: 1, by: 0 }];
    assert_eq!(events[1..], [both[0], both[1], Event::End { ranks: [1, 1, 0, 0] }], "a draw: nobody is first alone");
    assert_eq!(last_two.seats[0].kos, 1, "the rival counts for the owner, its own knockout does not");

    let mut three = Arena::new(&YARD, 4);
    (three.seats[3].alive, three.seats[3].out) = (false, 5);
    for (seat, col) in [(0, 4), (1, 5), (2, 6)] {
        stand(&mut three, seat, (col, 4));
    }
    canister(&mut three, (5, 4), 1, 9);
    three.tick = 9;
    assert_eq!(run(&mut three, 1, IDLE).last(), Some(&Event::End { ranks: [1, 1, 1, 4] }));
    assert_eq!(three.seats[1].kos, 2);
}

#[test]
fn the_seats_take_their_turns_in_an_order_that_changes_with_the_tick_and_comes_round_every_four() {
    const TURNS: [[u8; SEATS]; 4] = [[0, 1, 2, 3], [1, 0, 3, 2], [2, 3, 0, 1], [3, 2, 1, 0]];
    let all_plant = [Input { dir: 0, plant: true }; SEATS];
    for (tick, turns) in (0..8).zip(TURNS.iter().cycle()) {
        let mut apart = Arena::new(&YARD, 4);
        apart.tick = tick;
        run(&mut apart, 1, all_plant);
        let planted: Vec<u8> = apart.canisters.iter().map(|c| c.owner).collect();
        assert_eq!(planted, turns, "tick {tick}: four robots on four tiles, all planting");

        let mut together = Arena::new(&YARD, 4);
        for seat in 1..SEATS {
            stand(&mut together, seat, (0, 0));
        }
        together.tiles[at((0, 0))] = Tile::Range;
        together.tick = tick;
        let first = turns[0];
        assert_eq!(run(&mut together, 1, all_plant), [Event::Pickup { seat: first, at: (0, 0), kind: Tile::Range }, Event::Planted { seat: first, at: (0, 0) }], "tick {tick}: four robots on one pickup, all planting");
    }
    for (a, b) in [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)] {
        let before = TURNS.iter().filter(|turns| turns.iter().position(|s| *s == a) < turns.iter().position(|s| *s == b)).count();
        assert_eq!(before, 2, "seat {a} goes before seat {b} two ticks in four");
    }
}

#[test]
fn a_round_seats_one_to_four_and_ends_when_fewer_than_two_stand() {
    for players in 0..=9 {
        let arena = Arena::new(&ASSEMBLY_HALL, players);
        let seated = arena.seats.iter().take_while(|p| p.alive).count();
        assert_eq!((seated, arena.players), (usize::from(players.min(4)), players.min(4)), "{players} players");
        assert_eq!(arena.seats.iter().filter(|p| p.alive).count(), seated, "seats fill in order");
    }
    let mut alone = Arena::new(&ASSEMBLY_HALL, 1);
    let events = run(&mut alone, ROUND_TICKS, IDLE);
    assert_eq!(events[3..], [Event::Ko { seat: 0, by: NOBODY }, Event::End { ranks: [1, 0, 0, 0] }], "one robot plays on alone, here until the floor under its start tile is switched off");
    assert_eq!(alone.tick, SHUTDOWN_TICK + 1);

    let mut three = Arena::new(&YARD, 3);
    canister(&mut three, (12, 0), 0, 0);
    assert_eq!(run(&mut three, 1, IDLE).last(), Some(&Event::Ko { seat: 2, by: 0 }), "two still stand: no end");
    canister(&mut three, (12, 8), 0, 1);
    assert_eq!(run(&mut three, 1, IDLE).last(), Some(&Event::End { ranks: [1, 2, 3, 0] }));
}

#[test]
fn the_shutdown_switches_the_floor_off_ring_by_ring_from_the_outer_edge() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 0);
    let (mut went, mut heard) = ([NEVER; CELLS], Vec::new());
    while !arena.over {
        let (tick, mut events) = (arena.tick, Vec::new());
        arena.step(&IDLE, 0, &mut events);
        heard.extend(events.into_iter().filter(|e| matches!(e, Event::ShutdownWarning { .. } | Event::Shutdown { .. })).map(|e| (tick, e)));
        for (first, tile) in went.iter_mut().zip(&arena.tiles) {
            if *first == NEVER && *tile == Tile::Shut {
                *first = tick;
            }
        }
    }
    let ring = |cell: Cell| match (arena.tile(cell), went[at(cell)]) {
        (Tile::Pillar, _) => '#',
        (_, NEVER) => '.',
        (_, tick) => char::from(b'0' + ((tick - SHUTDOWN_TICK) / SHUTDOWN_EVERY) as u8),
    };
    let rings: Vec<String> = (0..ROWS).map(|row| (0..COLS).map(|col| ring((col, row))).collect()).collect();
    let on_the_map = ["00#0000000#00", "0#11#111#11#0", "012#22#22#210", "#1233#3#3321#", "01#3.....3#10", "#1233#3#3321#", "012#22#22#210", "0#11#111#11#0", "00#0000000#00"];
    assert_eq!(rings, on_the_map, "the ring each tile went with, the outer edge first; pillars stay, and five tiles of the middle row are left on");
    assert!((0..CELLS as i32).all(|i| arena.tiles[i as usize] == Tile::Pillar || went[i as usize] == shutdown_tick((i % COLS, i / COLS))), "each at its ring's tick");

    let told = |ring: u8, tick: u32| [(tick - SHUTDOWN_WARNING, Event::ShutdownWarning { ring }), (tick, Event::Shutdown { ring })];
    let (first, every) = (SHUTDOWN_TICK, SHUTDOWN_EVERY);
    assert_eq!(heard, [told(0, first), told(1, first + every), told(2, first + 2 * every), told(3, first + 3 * every)].concat());
    assert_eq!((first, first + 3 * every, ROUND_TICKS), (1900, 2200, 2400), "five seconds into overtime, a ring every five seconds, the last one ten seconds before time up");
}

#[test]
fn floor_that_is_switched_off_knocks_out_whoever_is_on_it_and_nobody_scores() {
    let mut arena = Arena::new(&YARD, 4);
    stand(&mut arena, 1, (6, 4));
    stand(&mut arena, 2, (1, 1));
    arena.tick = SHUTDOWN_TICK;
    let events = run(&mut arena, 1, IDLE);
    assert_eq!(events, [Event::Shutdown { ring: 0 }, Event::Ko { seat: 0, by: NOBODY }, Event::Ko { seat: 3, by: NOBODY }], "the two in the corners; the round goes on");
    assert_eq!(arena.seats.map(|p| p.kos), [0; SEATS]);

    arena.seats[2].stock = 2;
    assert_eq!(run(&mut arena, 2, seat(2, LEFT, false)), []);
    let events = run(&mut arena, 1, seat(2, LEFT, true));
    assert_eq!(events, [Event::Ko { seat: 2, by: NOBODY }, Event::End { ranks: [3, 1, 2, 3] }], "it walks onto the dark floor later: out, and it plants nothing there");
    assert!(arena.canisters.is_empty());

    let mut last_two = Arena::new(&YARD, 2);
    last_two.tick = SHUTDOWN_TICK;
    let both = [Event::Ko { seat: 0, by: NOBODY }, Event::Ko { seat: 1, by: NOBODY }];
    assert_eq!(run(&mut last_two, 1, IDLE), [Event::Shutdown { ring: 0 }, both[0], both[1], Event::End { ranks: [1, 1, 0, 0] }], "the last two go with one ring: they share the place");
}

#[test]
fn the_shutdown_takes_crates_pickups_and_canisters_with_it_and_stops_beams() {
    let mut arena = Arena::new(&YARD, 0);
    arena.tiles[at((0, 3))] = Tile::Crate;
    arena.tiles[at((0, 5))] = Tile::Speed;
    canister(&mut arena, (0, 4), 0, SHUTDOWN_TICK);
    canister(&mut arena, (2, 1), 1, SHUTDOWN_TICK + 1);
    arena.tick = SHUTDOWN_TICK;
    let events = run(&mut arena, 2, IDLE);
    assert_eq!(events, [Event::Shutdown { ring: 0 }, Event::Beam { seat: 1, at: (2, 1), arms: [0, 2, 1, 2] }], "the canister on the ring is gone without going off, though it was due that tick; the other one's beam stops at the dark floor above and to the left");
    assert_eq!([(0, 3), (0, 4), (0, 5)].map(|cell| arena.tile(cell)), [Tile::Shut; 3], "the crate and the pickup went with the floor");
    assert!(!arena.is_hot((0, 1)) && arena.is_hot((1, 1)));
}

#[test]
fn the_heading_takes_the_key_held_across_where_the_key_pressed_last_is_blocked() {
    let arena = Arena::new(&ASSEMBLY_HALL, 2);
    assert_eq!(arena.seats[0].y / TILE, 0, "seat 0 starts on the top edge: up is blocked");
    assert_eq!([arena.heading(0, UP, RIGHT), arena.heading(0, UP, LEFT), arena.heading(0, UP, 0)], [RIGHT, LEFT, UP]);
    assert_eq!(arena.heading(0, UP, DOWN), UP, "a key held on the same axis is ignored");
    assert_eq!(arena.heading(0, RIGHT, UP), RIGHT, "the key pressed last wins where it moves");
}

#[test]
fn each_animal_starts_with_its_own_numbers_and_pickups_stop_every_one_at_the_same_caps() {
    let start = |arena: &Arena, seat: usize| Profile { speed: arena.seats[seat].speed, stock: arena.seats[seat].stock, range: arena.seats[seat].range };
    let zoo = Arena::of(&YARD, &[3, 2, 1, 0]);
    assert_eq!([0, 1, 2, 3].map(|seat| start(&zoo, seat)), [DUCK, TURTLE, WHALE, CRAB], "the animal goes with the seat it is named for");
    assert_eq!((zoo.players, Arena::of(&YARD, &[1; 9]).players, Arena::of(&YARD, &[]).players), (4, 4, 0));
    assert_eq!(start(&Arena::of(&YARD, &[200, 4]), 0), CRAB, "an animal there is not is the Crab");
    assert_eq!(Arena::new(&YARD, 3).hash(), Arena::of(&YARD, &[0; 3]).hash(), "a round of no animals named is a round of Crabs");
    assert_ne!(Arena::of(&YARD, &[0, 1]).hash(), Arena::of(&YARD, &[1, 0]).hash());

    for (animal, profile) in ANIMALS.into_iter().enumerate() {
        let mut arena = Arena::of(&YARD, &[animal as u8, 0]);
        run(&mut arena, 1, seat(0, RIGHT, false));
        assert_eq!(spot(&arena, 0), (30 + i32::from(profile.speed), 30), "animal {animal}: its speed is whole units a tick");
        let mut speeds = vec![profile.speed];
        for kind in [Tile::Stock, Tile::Range, Tile::Speed] {
            for _ in 0..8 {
                let here = (arena.seats[0].x / TILE, arena.seats[0].y / TILE);
                arena.tiles[at(here)] = kind;
                assert_eq!(run(&mut arena, 1, IDLE), [Event::Pickup { seat: 0, at: here, kind }]);
                if kind == Tile::Speed {
                    speeds.push(arena.seats[0].speed);
                }
            }
        }
        assert_eq!(start(&arena, 0), Profile { speed: MAX_SPEED, stock: MAX_STOCK, range: MAX_RANGE }, "animal {animal} stops at the caps every animal has");
        assert!(speeds.windows(2).all(|w| w[1] == (w[0] + SPEED_STEP).min(MAX_SPEED)), "animal {animal}: a tile a second more each, up to the cap: {speeds:?}");
    }
}

#[test]
fn at_every_speed_an_animal_has_or_may_reach_a_turn_slides_to_a_lane_and_ends_on_it() {
    for speed in ANIMALS.map(|animal| animal.speed).into_iter().min().unwrap_or(1)..=MAX_SPEED {
        for off in 1..TILE {
            let mut arena = Arena::new(&YARD, 2);
            (arena.seats[0].x, arena.seats[0].y, arena.seats[0].speed) = (2 * TILE + TILE / 2 + off, 4 * TILE + TILE / 2, speed);
            let lane = if off < TILE / 2 { 2 } else { 3 };
            let mut walked = 0;
            for tick in 0..8 {
                let before = spot(&arena, 0);
                run(&mut arena, 1, seat(0, DOWN, false));
                let now = spot(&arena, 0);
                walked += (now.0 - before.0).abs() + (now.1 - before.1).abs();
                assert_eq!(walked, i32::from(speed) * (tick + 1), "speed {speed}, {off} units off the lane: a tick's walk is the speed, the slide counted");
                assert!(now.0 == lane * TILE + TILE / 2 || now.1 == 4 * TILE + TILE / 2, "speed {speed}, {off} off: always on a lane, at {now:?}");
            }
            assert_eq!(spot(&arena, 0).0, lane * TILE + TILE / 2, "speed {speed}, {off} off: on the nearer lane, the one it was going to when halfway");
        }
    }
}
