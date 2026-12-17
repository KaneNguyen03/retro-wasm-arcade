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
    arena.seats[0].speed = 7;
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
    assert_eq!((arena.seats[1].alive, arena.seats[0].kos), (false, 1));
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
    assert_eq!((arena.seats[0].stock, arena.seats[0].range, arena.seats[0].speed), (1, 2, 4));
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
fn halfway_between_two_lanes_a_turn_keeps_the_way_the_robot_was_going() {
    let mut arena = Arena::new(&YARD, 2);
    arena.seats[0].speed = 5;
    run(&mut arena, 2, seat(0, RIGHT, false));
    assert_eq!(spot(&arena, 0), (60, 30), "halfway between columns 0 and 1");
    run(&mut arena, 1, seat(0, DOWN, false));
    assert_eq!(spot(&arena, 0), (75, 30), "it was going right, so it takes column 1");

    let mut arena = Arena::new(&YARD, 2);
    arena.seats[0].speed = 5;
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
