use arena::bot::*;
use arena::*;
use rng::Rng;

const IDLE: [Input; SEATS] = [Input { dir: 0, plant: false }; SEATS];

fn at(cell: Cell) -> usize {
    (cell.1 * COLS + cell.0) as usize
}

fn play(mut arena: Arena, levels: &[Option<Level>], seed: u64) -> (Arena, Vec<Event>) {
    let mut rng = Rng::new(seed);
    let mut bots: Vec<Option<Bot>> = levels.iter().map(|level| level.map(Bot::new)).collect();
    let mut events = Vec::new();
    while !arena.over {
        let mut inputs = IDLE;
        for ((input, bot), seat) in inputs.iter_mut().zip(&mut bots).zip(0..) {
            if let Some(bot) = bot {
                *input = bot.input(&arena, seat);
            }
        }
        arena.step(&inputs, rng.next_u64() as u32, &mut events);
    }
    assert!(arena.tick <= ROUND_TICKS);
    (arena, events)
}

fn round(levels: &[Option<Level>], seed: u64) -> (Arena, Vec<Event>) {
    play(Arena::new(&ASSEMBLY_HALL, levels.len() as u8), levels, seed)
}

fn places(events: &[Event]) -> [u8; SEATS] {
    match events.last() {
        Some(Event::End { ranks }) => *ranks,
        other => panic!("the round did not end: {other:?}"),
    }
}

fn count(events: &[Event], kind: fn(&Event) -> bool) -> usize {
    events.iter().filter(|e| kind(e)).count()
}

#[test]
fn a_normal_bot_alone_is_never_caught_by_its_own_canisters() {
    let mut fewest = usize::MAX;
    for seed in (0..60).chain([431]) {
        let (arena, events) = round(&[Some(NORMAL)], seed);
        assert!(arena.seats[0].alive, "seed {seed}: out at tick {}", arena.seats[0].out);
        fewest = fewest.min(count(&events, |e| matches!(e, Event::CrateBroken { .. })));
    }
    assert!(fewest >= 30, "and it is not safe by doing nothing: {fewest} crates in its laziest round");

    for (stock, range, speed) in [(5, 6, 7), (5, 2, 4), (3, 4, 5), (2, 6, 6)] {
        for seed in 0..20 {
            let mut arena = Arena::new(&ASSEMBLY_HALL, 1);
            arena.tick = OVERTIME_TICK - 400;
            (arena.seats[0].stock, arena.seats[0].range, arena.seats[0].speed) = (stock, range, speed);
            let (arena, _) = play(arena, &[Some(NORMAL)], seed);
            assert!(arena.seats[0].alive, "stock {stock}, range {range}, speed {speed}, seed {seed}: out at tick {}", arena.seats[0].out);
        }
    }
}

#[test]
fn a_normal_bot_reaches_and_knocks_out_a_seat_that_does_nothing() {
    let rounds = 100;
    let (mut wins, mut ticks) = (0, 0);
    for seed in 0..rounds {
        let (arena, events) = round(&[Some(NORMAL), None], seed);
        wins += u32::from(places(&events)[..2] == [1, 2]);
        ticks += arena.tick;
    }
    println!("Normal against an idle seat: {wins} wins in {rounds}, {} ticks a round", ticks / rounds as u32);
    assert!(wins >= 95, "{wins} wins in {rounds}");
}

#[test]
fn easy_loses_to_normal_far_more_often_than_it_wins() {
    let rounds = 200;
    let (mut normal, mut easy) = (0, 0);
    for seed in 0..rounds {
        let swapped = seed % 2 == 1;
        let levels = if swapped { [Some(EASY), Some(NORMAL)] } else { [Some(NORMAL), Some(EASY)] };
        let ranks = places(&round(&levels, seed).1);
        let (n, e) = if swapped { (ranks[1], ranks[0]) } else { (ranks[0], ranks[1]) };
        normal += u32::from(n < e);
        easy += u32::from(e < n);
    }
    println!("Normal against Easy: {normal} to {easy}, {} draws in {rounds}", rounds as u32 - normal - easy);
    assert!(normal >= 110 && easy <= 55 && normal >= 2 * easy, "Normal {normal}, Easy {easy} in {rounds}");
}

#[test]
fn every_round_of_bots_ends_and_the_same_seed_plays_the_same_round() {
    for (seed, levels) in [[Some(NORMAL), Some(EASY), Some(NORMAL), Some(EASY)], [Some(EASY); 4], [Some(NORMAL); 4]].into_iter().cycle().take(30).enumerate() {
        for seats in 2..=4 {
            let (arena, events) = round(&levels[..seats], seed as u64);
            let again = round(&levels[..seats], seed as u64);
            assert!(arena.over && matches!(events.last(), Some(Event::End { .. })));
            assert_eq!((arena.hash(), &events), (again.0.hash(), &again.1), "seed {seed}, {seats} seats");
        }
    }
    let (arena, events) = round(&[Some(NORMAL), Some(EASY), Some(NORMAL), Some(EASY)], 7);
    assert_eq!((arena.tick, places(&events)), (ROUND_TICKS, [2, 3, 1, 4]), "two Normal bots standing at time up, the third seat with more knockouts");
    assert_eq!(arena.hash(), 0x451d_aaa0_e654_5790, "the golden round of four bots came out differently: if a rule or a bot changed on purpose, pin the new hash");
}

#[test]
fn a_level_is_what_it_sees_and_how_often_it_plants() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    arena.canisters.push(Canister { at: (5, 0), owner: 1, range: 1, due: 50 });
    arena.canisters.push(Canister { at: (6, 0), owner: 0, range: 2, due: 90 });
    let (easy, normal) = (Bot::new(EASY), Bot::new(NORMAL));
    let seen = |bot: &Bot, arena: &Arena| {
        let danger = bot.danger(arena, 0);
        (danger[at((5, 1))], danger[at((8, 0))])
    };
    assert_eq!(normal.danger(&arena, 0), arena.danger(), "Normal sees what is there");
    assert_eq!(seen(&normal, &arena), (50, 50), "the rival's beam at (5, 1), and its own at (8, 0) 40 ticks early: the rival's sets it off");
    assert_eq!(seen(&easy, &arena), (NEVER, 90), "Easy sees its own canister, and neither the rival's yet nor the chain");
    arena.tick = 50 - EASY.notice;
    assert_eq!(seen(&easy, &arena), (50, 90), "a second before, it sees the rival's; still no chain");
    assert_eq!(seen(&Bot::new(Level { chains: true, ..EASY }), &arena), (50, 50), "seeing chains alone gives it that");

    let gaps = |level: Level| {
        let mut arena = Arena::new(&ASSEMBLY_HALL, 1);
        let (mut bot, mut planted) = (Bot::new(level), Vec::new());
        while !arena.over {
            let mut inputs = IDLE;
            inputs[0] = bot.input(&arena, 0);
            if inputs[0].plant {
                planted.push(arena.tick);
            }
            arena.step(&inputs, 0, &mut Vec::new());
        }
        let shortest = planted.windows(2).map(|w| w[1] - w[0]).min();
        (planted.len(), shortest)
    };
    let ((easy_plants, easy_gap), (normal_plants, normal_gap)) = (gaps(EASY), gaps(NORMAL));
    assert!(easy_gap >= Some(EASY.rest), "Easy rests {} ticks after a canister: {easy_gap:?}", EASY.rest);
    assert!(normal_gap < Some(EASY.rest) && normal_plants > easy_plants, "Normal does not: {normal_plants} canisters to {easy_plants}, {normal_gap:?} ticks apart at the least");
}

#[test]
fn a_bot_takes_a_near_pickup_never_plants_into_a_dead_end_and_leaves_an_empty_seat_alone() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    arena.tiles[at((4, 0))] = Tile::Range;
    let (arena, events) = {
        let mut bot = Bot::new(NORMAL);
        let mut events = Vec::new();
        for _ in 0..12 {
            let mut inputs = IDLE;
            inputs[0] = bot.input(&arena, 0);
            arena.step(&inputs, 0, &mut events);
        }
        (arena, events)
    };
    assert_eq!(events.first(), Some(&Event::Pickup { seat: 0, at: (4, 0), kind: Tile::Range }), "two tiles away: it goes there before it plants");
    assert_eq!(Bot::new(NORMAL).input(&arena, 3), Input::default(), "nobody sits in seat 4");

    const NOOK: Map = ["1+###########", "#############", "#############", "#############", "#############", "#############", "#############", "#############", "############2"];
    let mut nook = Arena::new(&NOOK, 2);
    let mut bot = Bot::new(NORMAL);
    for _ in 0..40 {
        assert_eq!(bot.input(&nook, 0), Input::default(), "a crate beside it, and nowhere to go from the blast");
        nook.step(&IDLE, 0, &mut Vec::new());
    }
}

const HALL: Map = ["#############", "#...........#", "#...........#", "#...........#", "#...........#", "#...........#", "#...........#", "#...........#", "#############"];

fn robot(arena: &mut Arena, seat: usize, cell: Cell) {
    arena.seats[seat] = Seat { x: cell.0 * TILE + TILE / 2, y: cell.1 * TILE + TILE / 2, facing: DOWN, alive: true, stock: 1, range: 2, speed: 4, kos: 0, out: 0 };
}

#[test]
fn a_bot_does_not_count_on_a_way_out_past_a_rival() {
    const CORRIDOR: Map = ["#############", "#1.2........#", "#############", "#############", "#############", "#############", "#############", "#############", "#############"];
    let arena = Arena::new(&CORRIDOR, 2);
    let (mut inner, mut outer) = (Bot::new(NORMAL), Bot::new(NORMAL));
    assert!(!inner.input(&arena, 0).plant, "its only way out is past the rival, who can plant there too");
    assert!(outer.input(&arena, 1).plant, "the rival's way out is the open end");
    let (_, events) = play(arena, &[Some(NORMAL), Some(NORMAL)], 0);
    let knockouts: Vec<&Event> = events.iter().filter(|e| matches!(e, Event::Ko { .. })).collect();
    assert_eq!(knockouts, [&Event::Ko { seat: 0, by: 1 }], "shut in by the rival's canister, not by its own");
}

#[test]
fn a_pickup_in_reach_is_not_worth_a_canister() {
    let mut arena = Arena::new(&HALL, 2);
    robot(&mut arena, 0, (1, 1));
    robot(&mut arena, 1, (11, 7));
    arena.tiles[at((3, 1))] = Tile::Range;
    arena.canisters.push(Canister { at: (3, 3), owner: 1, range: 2, due: 40 });
    assert_eq!(Bot::new(NORMAL).input(&arena, 0), Input::default(), "a beam is coming to the pickup, so it does not fetch it, and a beam passes over a pickup, so it does not plant for it");
    arena.tiles[at((3, 1))] = Tile::Crate;
    assert_eq!(Bot::new(NORMAL).input(&arena, 0), Input::default(), "nor for a crate the rival's canister will break anyway");
    arena.tiles[at((2, 1))] = Tile::Crate;
    assert!(Bot::new(NORMAL).input(&arena, 0).plant, "a crate nothing else will break is worth one");
}

#[test]
fn a_bot_flees_the_way_it_can_leave_its_tile_in_time() {
    let mut arena = Arena::new(&HALL, 2);
    robot(&mut arena, 0, (2, 2));
    robot(&mut arena, 1, (11, 7));
    (arena.seats[0].x, arena.seats[0].speed) = (2 * TILE + 51, 7);
    arena.canisters.push(Canister { at: (2, 2), owner: 1, range: 0, due: 1 });
    let mut bot = Bot::new(NORMAL);
    assert_eq!(bot.input(&arena, 0).dir, RIGHT, "9 units from the tile to its right; up comes first in the search but is 21 units back to the lane");
    let (arena, events) = play(arena, &[Some(NORMAL), None], 0);
    assert!(arena.seats[0].alive || !events.contains(&Event::Ko { seat: 0, by: 1 }), "{events:?}");

    let mut arena = Arena::new(&HALL, 2);
    robot(&mut arena, 0, (2, 1));
    robot(&mut arena, 1, (11, 7));
    (arena.seats[0].x, arena.seats[0].facing) = (2 * TILE, LEFT);
    arena.canisters.push(Canister { at: (1, 3), owner: 1, range: 1, due: 30 });
    arena.canisters.push(Canister { at: (5, 1), owner: 1, range: 4, due: 30 });
    assert_eq!(Bot::new(NORMAL).input(&arena, 0).dir, RIGHT, "halfway between two lanes and facing left, down would slide it to the other lane, off its way: it centres first");
}

#[test]
fn a_bot_holds_nothing_down_for_a_seat_that_cannot_play() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 3);
    for seat in 3..=9 {
        assert_eq!(Bot::new(NORMAL).input(&arena, seat), Input::default(), "seat {seat} is empty or is no seat");
    }
    assert_ne!(Bot::new(NORMAL).input(&arena, 2), Input::default());
    arena.seats[2].alive = false;
    assert_eq!(Bot::new(NORMAL).input(&arena, 2), Input::default(), "knocked out");
    arena.over = true;
    assert_eq!(Bot::new(NORMAL).input(&arena, 0), Input::default(), "the round is over");
}
