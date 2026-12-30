use arena::bot::*;
use arena::*;
use rng::Rng;

const IDLE: [Input; SEATS] = [Input { dir: 0, plant: false }; SEATS];
const STEADY: Level = Level { pause: 0, ..NORMAL };

fn at(cell: Cell) -> usize {
    (cell.1 * COLS + cell.0) as usize
}

fn play(mut arena: Arena, levels: &[Option<Level>], seed: u64) -> (Arena, Vec<Event>) {
    let mut rng = Rng::new(seed);
    let mut bots: Vec<Option<Bot>> = levels.iter().map(|level| level.map(Bot::new)).collect();
    let mut events = Vec::new();
    while !arena.over {
        let (mut inputs, random) = (IDLE, rng.next_u64() as u32);
        for ((input, bot), seat) in inputs.iter_mut().zip(&mut bots).zip(0..) {
            if let Some(bot) = bot {
                *input = bot.input(&arena, seat, random);
            }
        }
        arena.step(&inputs, random, &mut events);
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
        let p = arena.seats[0];
        assert!(p.alive, "seed {seed}: out at tick {}", p.out);
        assert!(arena.tick == ROUND_TICKS && shutdown_tick((p.x / TILE, p.y / TILE)) == NEVER, "seed {seed}: it walks in before each ring of the shutdown goes, and stands on the middle tiles at time up");
        fewest = fewest.min(count(&events, |e| matches!(e, Event::CrateBroken { .. })));
    }
    assert!(fewest >= 30, "and it is not safe by doing nothing: {fewest} crates in its laziest round");

    for (animal, seed) in (0..ANIMALS.len() as u8).flat_map(|animal| (0..30).map(move |seed| (animal, seed))) {
        let (arena, _) = play(Arena::of(&ASSEMBLY_HALL, &[animal]), &[Some(NORMAL)], seed);
        let p = arena.seats[0];
        assert!(p.alive && shutdown_tick((p.x / TILE, p.y / TILE)) == NEVER, "animal {animal}, seed {seed}: out at tick {}", p.out);
    }

    for (stock, range, speed) in [(5, 6, 21), (5, 2, 12), (3, 4, 15), (2, 6, 18)] {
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
fn on_every_map_a_normal_bot_alone_ends_on_the_middle_tiles_and_a_round_of_four_ends() {
    let mut lost = Vec::new();
    for (m, map) in MAPS.iter().enumerate() {
        for seed in 0..20 {
            let (arena, _) = play(Arena::new(map, 1), &[Some(NORMAL)], seed);
            let p = arena.seats[0];
            if !p.alive || shutdown_tick((p.x / TILE, p.y / TILE)) != NEVER {
                lost.push((m, seed, p.out, (p.x / TILE, p.y / TILE)));
            }
            let (four, events) = play(Arena::new(map, 4), &[Some(NORMAL), Some(EASY), Some(NORMAL), Some(EASY)], seed);
            assert!(four.over && matches!(events.last(), Some(Event::End { .. })), "map {m} seed {seed}");
        }
    }
    assert!(lost.is_empty(), "out, or off the middle tiles at time up (map, seed, tick out, tile): {lost:?}");
}

#[test]
fn a_bot_reaches_and_knocks_out_a_seat_that_does_nothing() {
    for (name, level, floor) in [("Normal", NORMAL, 95), ("Easy", EASY, 35)] {
        let rounds = 100;
        let (mut wins, mut ticks) = (0, 0);
        for seed in 0..rounds {
            let (arena, events) = round(&[Some(level), None], seed);
            wins += u32::from(events.contains(&Event::Ko { seat: 1, by: 0 }));
            ticks += arena.tick;
        }
        println!("{name} against an idle seat: {wins} knockouts of it in {rounds}, {} ticks a round", ticks / rounds as u32);
        assert!(wins >= floor, "{name}: its own beam knocked the idle seat out in {wins} of {rounds}; the shutdown does not count");
    }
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
    assert_eq!((arena.tick, places(&events)), (ROUND_TICKS, [1, 1, 3, 3]), "the two Easy bots went out in one tick; the two Normal ones stand at time up, level on knockouts");
    assert_eq!(arena.hash(), 0x4861_ff76_75cd_8b34, "the golden round of four bots came out differently: if a rule or a bot changed on purpose, pin the new hash");
    assert_eq!((golden_round().hash(), GOLDEN_HASH), (arena.hash(), arena.hash()), "the round the client plays again in the browser is this one");
}

#[test]
fn a_robot_moves_where_the_floor_is_open_and_not_into_a_pillar_or_off_the_floor() {
    let arena = Arena::new(&ASSEMBLY_HALL, 1);
    assert_eq!([UP, DOWN, LEFT, RIGHT].map(|dir| arena.moves(0, dir)), [false, true, true, true], "seat 0 starts on the top edge at (6, 0)");
    assert!(!arena.moves(1, RIGHT), "an empty seat does not move");
}

#[test]
fn a_level_is_what_it_sees_and_how_often_it_plants() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    arena.canisters.push(Canister { at: (5, 0), owner: 1, range: 1, due: 50 });
    arena.canisters.push(Canister { at: (6, 0), owner: 0, range: 2, due: 90 });
    let with = |level: Level, whim: u32| Bot { whim, ..Bot::new(level) };
    let seen = |bot: Bot, arena: &Arena| {
        let danger = bot.danger(arena, 0);
        (danger[at((5, 1))], danger[at((8, 0))])
    };
    assert_eq!((with(NORMAL, 0).danger(&arena, 0), with(NORMAL, !0).danger(&arena, 0)), (arena.danger(), arena.danger()), "Normal sees what is there, whatever its whim");
    assert_eq!(seen(with(NORMAL, 0), &arena), (50, 50), "the rival's beam at (5, 1), and its own at (8, 0) 40 ticks early: the rival's sets it off");
    let (blind, slow) = (1 << 16, EASY.late << 8);
    assert_eq!(seen(with(EASY, blind), &arena), (NEVER, 90), "Easy sees its own canister and not yet the rival's");
    assert_eq!(seen(with(EASY, 0), &arena), (90, 90), "under a whim that sees chains it knows its own will set the rival's off");
    arena.tick = 50 - EASY.notice;
    assert_eq!(seen(with(EASY, 0), &arena), (50, 50), "at its promptest it heeds the rival's 24 ticks before");
    assert_eq!(seen(with(EASY, blind), &arena), (50, 90), "every other whim misses the chain");
    assert_eq!(seen(with(EASY, blind | slow), &arena), (NEVER, 90), "and a whim can make it 12 ticks later");
    arena.tick += EASY.late;
    assert_eq!(seen(with(EASY, blind | slow), &arena), (50, 90));
    assert_eq!(seen(with(Level { chains: 0, ..EASY }, 0), &arena), (50, 90), "a level can be blind to chains altogether");

    let gaps = |level: Level| {
        let mut arena = Arena::new(&ASSEMBLY_HALL, 1);
        let (mut bot, mut planted, mut rng) = (Bot::new(level), Vec::new(), Rng::new(3));
        while !arena.over {
            let (mut inputs, random) = (IDLE, rng.next_u64() as u32);
            inputs[0] = bot.input(&arena, 0, random);
            if inputs[0].plant {
                planted.push(arena.tick);
            }
            arena.step(&inputs, random, &mut Vec::new());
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
        let mut bot = Bot::new(STEADY);
        let mut events = Vec::new();
        for _ in 0..12 {
            let mut inputs = IDLE;
            inputs[0] = bot.input(&arena, 0, 0);
            arena.step(&inputs, 0, &mut events);
        }
        (arena, events)
    };
    assert_eq!(events.first(), Some(&Event::Pickup { seat: 0, at: (4, 0), kind: Tile::Range }), "two tiles away: it goes there before it plants");
    assert_eq!(Bot::new(STEADY).input(&arena, 3, 0), Input::default(), "nobody sits in seat 4");

    const NOOK: Map = ["1+###########", "#############", "#############", "#############", "#############", "#############", "#############", "#############", "############2"];
    let mut nook = Arena::new(&NOOK, 2);
    let mut bot = Bot::new(STEADY);
    for _ in 0..40 {
        assert_eq!(bot.input(&nook, 0, 0), Input::default(), "a crate beside it, and nowhere to go from the blast");
        nook.step(&IDLE, 0, &mut Vec::new());
    }
}

const HALL: Map = ["#############", "#...........#", "#...........#", "#...........#", "#...........#", "#...........#", "#...........#", "#...........#", "#############"];

fn robot(arena: &mut Arena, seat: usize, cell: Cell) {
    arena.seats[seat] = Seat { x: cell.0 * TILE + TILE / 2, y: cell.1 * TILE + TILE / 2, facing: DOWN, alive: true, stock: CRAB.stock, range: CRAB.range, speed: CRAB.speed, kos: 0, out: 0 };
}

#[test]
fn a_bot_does_not_count_on_a_way_out_past_a_rival() {
    const CORRIDOR: Map = ["#############", "#1.2........#", "#############", "#############", "#############", "#############", "#############", "#############", "#############"];
    let arena = Arena::new(&CORRIDOR, 2);
    let (mut inner, mut outer) = (Bot::new(STEADY), Bot::new(STEADY));
    assert!(!inner.input(&arena, 0, 0).plant, "its only way out is past the rival, who can plant there too");
    assert!(outer.input(&arena, 1, 0).plant, "the rival's way out is the open end");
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
    assert_eq!(Bot::new(STEADY).input(&arena, 0, 0), Input::default(), "a beam is coming to the pickup, so it does not fetch it, and a beam passes over a pickup, so it does not plant for it");
    arena.tiles[at((3, 1))] = Tile::Crate;
    assert_eq!(Bot::new(STEADY).input(&arena, 0, 0), Input::default(), "nor for a crate the rival's canister will break anyway");
    arena.tiles[at((2, 1))] = Tile::Crate;
    assert!(Bot::new(STEADY).input(&arena, 0, 0).plant, "a crate nothing else will break is worth one");
}

#[test]
fn a_bot_flees_the_way_it_can_leave_its_tile_in_time() {
    let mut arena = Arena::new(&HALL, 2);
    robot(&mut arena, 0, (2, 2));
    robot(&mut arena, 1, (11, 7));
    (arena.seats[0].x, arena.seats[0].speed) = (2 * TILE + 51, 21);
    arena.canisters.push(Canister { at: (2, 2), owner: 1, range: 0, due: 1 });
    let mut bot = Bot::new(STEADY);
    assert_eq!(bot.input(&arena, 0, 0).dir, RIGHT, "9 units from the tile to its right; up is 21 units back to the lane, whichever way its whim looks first");
    let (arena, events) = play(arena, &[Some(NORMAL), None], 0);
    assert!(arena.seats[0].alive || !events.contains(&Event::Ko { seat: 0, by: 1 }), "{events:?}");

    let mut arena = Arena::new(&HALL, 2);
    robot(&mut arena, 0, (1, 1));
    robot(&mut arena, 1, (11, 7));
    arena.seats[0].speed = 15;
    arena.canisters.push(Canister { at: (1, 1), owner: 1, range: 0, due: 1 });
    let (arena, events) = play(arena, &[Some(NORMAL), None], 0);
    assert!(arena.seats[0].alive || !events.contains(&Event::Ko { seat: 0, by: 1 }), "at speed 15 two ticks take it down or right off its tile, 30 units: {events:?}");

    const BEND: Map = ["#############", "#############", "##....#######", "##.1.########", "#############", "#############", "#############", "###########2#", "#############"];
    let mut arena = Arena::new(&BEND, 2);
    arena.tick = 1;
    arena.seats[0].x += 24;
    arena.canisters.push(Canister { at: (2, 2), owner: 1, range: 2, due: 13 });
    arena.canisters.push(Canister { at: (2, 3), owner: 1, range: 2, due: 13 });
    let mut bot = Bot { whim: 5 | 8, ..Bot::new(STEADY) };
    assert_eq!(bot.input(&arena, 0, 0).dir, RIGHT, "right then up is 36 units to the first tile, up then right is 84: only the first reaches (5, 2) in time, though this whim looks up first");
    for _ in 0..20 {
        let mut inputs = IDLE;
        inputs[0] = bot.input(&arena, 0, 0);
        arena.step(&inputs, 0, &mut Vec::new());
    }
    assert!(arena.seats[0].alive);

    let mut arena = Arena::new(&HALL, 2);
    robot(&mut arena, 0, (2, 1));
    robot(&mut arena, 1, (11, 7));
    (arena.seats[0].x, arena.seats[0].facing) = (2 * TILE, LEFT);
    arena.canisters.push(Canister { at: (1, 3), owner: 1, range: 1, due: 30 });
    arena.canisters.push(Canister { at: (5, 1), owner: 1, range: 4, due: 30 });
    assert_eq!(Bot::new(STEADY).input(&arena, 0, 0).dir, RIGHT, "halfway between two lanes and facing left, down would slide it to the other lane, off its way: it centres first");
}

#[test]
fn a_bot_holds_nothing_down_for_a_seat_that_cannot_play() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 3);
    for seat in 3..=9 {
        assert_eq!(Bot::new(STEADY).input(&arena, seat, 0), Input::default(), "seat {seat} is empty or is no seat");
    }
    assert_ne!(Bot::new(STEADY).input(&arena, 2, 0), Input::default());
    arena.seats[2].alive = false;
    assert_eq!(Bot::new(STEADY).input(&arena, 2, 0), Input::default(), "knocked out");
    arena.over = true;
    assert_eq!(Bot::new(STEADY).input(&arena, 0, 0), Input::default(), "the round is over");
}

#[test]
fn a_bot_shut_from_every_tile_it_tried_walks_to_its_rival() {
    const CORRIDOR: Map = ["#############", "#1....2.....#", "#############", "#############", "#############", "#############", "#############", "#############", "#############"];
    let mut arena = Arena::new(&CORRIDOR, 2);
    arena.seats[0].range = 4;
    assert_ne!(Bot::new(STEADY).input(&arena, 0, 0), Input::default(), "every tile it tries is shut by the rival: it goes to the rival's side, it does not stand");
    let (arena, events) = play(arena, &[Some(NORMAL), None], 0);
    assert_eq!((places(&events), arena.tick < 200), ([1, 2, 0, 0], true), "and wins from there, at tick {}", arena.tick);
}

#[test]
fn a_bot_with_no_way_out_stays_on_the_tile_whose_beam_comes_last() {
    const DEAD_END: Map = ["#############", "#.2......1.+#", "#############", "#############", "#############", "#############", "#############", "#############", "#############"];
    let mut arena = Arena::new(&DEAD_END, 2);
    let mut bots = [Bot::new(Level { pause: 0, ..EASY }), Bot::new(STEADY)];
    let (mut events, mut turns, mut was) = (Vec::new(), 0, 0);
    for _ in 0..100 {
        let mut inputs = IDLE;
        for ((input, bot), seat) in inputs.iter_mut().zip(&mut bots).zip(0..) {
            *input = bot.input(&arena, seat, 0);
        }
        turns += u32::from(matches!((was, inputs[0].dir), (LEFT, RIGHT) | (RIGHT, LEFT)));
        was = inputs[0].dir;
        arena.step(&inputs, 0, &mut events);
    }
    assert_eq!(turns, 0, "between its own beam and the rival's it waits; it does not step back and forth");
    assert!(arena.seats[0].alive, "and steps out when its own beam is gone: {events:?}");
}

fn lives_fleeing(mut arena: Arena) -> bool {
    let mut bot = Bot::new(STEADY);
    for _ in 0..40 {
        let mut inputs = IDLE;
        inputs[0].dir = bot.input(&arena, 0, 0).dir;
        arena.step(&inputs, 0, &mut Vec::new());
    }
    arena.seats[0].alive
}

fn lives_walking(arena: &Arena) -> bool {
    let walks = (0..=4).flat_map(|first| (0..15).flat_map(move |ticks| (0..=4).map(move |then| (first, ticks, then))));
    walks.into_iter().any(|(first, ticks, then)| {
        let mut arena = arena.clone();
        for tick in 0..40 {
            let mut inputs = IDLE;
            inputs[0].dir = if tick < ticks { first } else { then };
            arena.step(&inputs, 0, &mut Vec::new());
        }
        arena.seats[0].alive
    })
}

#[test]
fn a_bot_gets_out_wherever_a_walk_of_two_legs_does() {
    let (mut boards, mut out, mut guards) = (0, 0, Vec::new());
    for seed in 0..30_000 {
        let mut rng = Rng::new(seed);
        let mut arena = Arena::new(&ASSEMBLY_HALL, 1);
        for tile in arena.tiles.iter_mut().filter(|t| **t == Tile::Crate) {
            if rng.below(3) > 0 {
                *tile = Tile::Floor;
            }
        }
        let mut pick = || (rng.below(COLS as usize) as i32, rng.below(ROWS as usize) as i32);
        let cell = pick();
        let (speed, off, side) = (pick().0 as u8, pick().0 * 4 - 24, pick().1 % 2 == 0);
        let speed = if seed < 20_000 { SPEED_STEP * (4 + speed % 4) } else { 9 + speed };
        let beside = if side { (cell.0 + off.signum(), cell.1) } else { (cell.0, cell.1 + off.signum()) };
        let free = arena.tile(cell) == Tile::Floor && arena.tile(beside) == Tile::Floor;
        robot(&mut arena, 0, cell);
        arena.seats[0].speed = speed;
        if side {
            arena.seats[0].x += off;
        } else {
            arena.seats[0].y += off;
        }
        for _ in 0..4 {
            let (at, range, due) = (pick(), pick().1 as u8 % 5, 1 + pick().0 as u32 * 2);
            if arena.tile(at) == Tile::Floor && arena.canisters.iter().all(|c| c.at != at) {
                arena.canisters.push(Canister { at, owner: 1, range, due });
            }
        }
        let here = (arena.seats[0].x.div_euclid(TILE), arena.seats[0].y.div_euclid(TILE));
        if !free || arena.danger()[at(here)] == NEVER {
            continue;
        }
        boards += 1;
        if [9438, 15107].contains(&seed) {
            guards.push(arena.hash());
        }
        if !lives_fleeing(arena.clone()) && lives_walking(&arena) {
            out += 1;
            println!("seed {seed}: {:?} with {:?}", arena.seats[0], arena.canisters);
        }
    }
    println!("{boards} boards with a beam coming to the bot's tile; out where a walk of two legs lives: {out}");
    assert!(boards > 800 && out == 0, "{out} of {boards}");
    assert_eq!(guards, [0xaf94_b58b_46e0_378b, 0x4f73_9244_664b_e3a3], "seeds 9438 and 15107 are the boards a bot that times its exit a tick long loses; they are not the same boards now, so find the ones that guard the timing again");
}

#[test]
fn a_whim_comes_from_the_tick_its_number_and_the_seat_and_lasts() {
    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    let (mut first, mut second) = (Bot::new(NORMAL), Bot::new(NORMAL));
    first.input(&arena, 0, 7);
    second.input(&arena, 1, 7);
    let whim = first.whim;
    assert!(whim != 0 && whim != second.whim, "taken at its first tick, and not the same for two seats");
    arena.tick = WHIM_TICKS - 1;
    first.input(&arena, 0, 8);
    assert_eq!(first.whim, whim, "it holds for {WHIM_TICKS} ticks");
    arena.tick = WHIM_TICKS;
    first.input(&arena, 0, 8);
    assert_ne!(first.whim, whim);

    let mut late = Bot::new(NORMAL);
    arena.tick = 100;
    late.input(&arena, 0, 9);
    let taken = late.whim;
    assert_eq!(taken, 0x1a24_2fef, "a bot that takes a seat over at tick 100, off the grid, takes its whim at once: this one on every machine, from tick 100, seat 0 and the number 9");
    arena.tick = 2 * WHIM_TICKS - 1;
    late.input(&arena, 0, 10);
    assert_eq!(late.whim, taken, "it holds it only to the next multiple of {WHIM_TICKS}");
    arena.tick = 2 * WHIM_TICKS;
    late.input(&arena, 0, 10);
    assert_ne!(late.whim, taken);
    let mut orders = [false; 8];
    for n in 0..64 {
        let mut bot = Bot::new(NORMAL);
        bot.input(&arena, 0, n);
        orders[(bot.whim & 7) as usize] = true;
    }
    assert_eq!(orders, [true; 8], "the numbers give whims of all eight orders");

    let mut hall = Arena::new(&HALL, 2);
    robot(&mut hall, 0, (6, 4));
    robot(&mut hall, 1, (11, 7));
    hall.tick = 1;
    hall.canisters.push(Canister { at: (6, 4), owner: 1, range: 0, due: 30 });
    let looks = |whim: u32| Bot { whim, ..Bot::new(NORMAL) }.input(&hall, 0, 0).dir;
    let ways: Vec<u8> = (0..8).map(|order| looks(order | 8)).collect();
    assert_eq!(ways, [UP, DOWN, LEFT, RIGHT, RIGHT, UP, DOWN, LEFT], "four tiles as near and as safe: the whim's eight orders pick, each way as often, so two bots need not pick the same");

    let arena = Arena::new(&ASSEMBLY_HALL, 2);
    let waits = |pause: u8| (0..400).filter(|n| Bot::new(Level { pause, ..NORMAL }).input(&arena, 0, *n) == Input::default()).count();
    assert_eq!((waits(0), waits(1)), (0, 400), "a level that never waits, and one that always does");
    assert!((30..70).contains(&waits(NORMAL.pause)), "Normal waits one tick in eight: {} of 400", waits(NORMAL.pause));
}

#[test]
fn the_same_number_on_every_tick_stops_no_seat_planting() {
    for number in [0, 1, 7, u32::MAX] {
        let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
        let (mut bots, mut planted) = ([Bot::new(NORMAL); 2], [0; 2]);
        while !arena.over {
            let mut inputs = IDLE;
            for seat in 0..2 {
                inputs[seat] = bots[seat].input(&arena, seat as u8, number);
                planted[seat] += u32::from(inputs[seat].plant);
            }
            arena.step(&inputs, number, &mut Vec::new());
        }
        assert!(planted.iter().all(|n| *n > 0), "{number} for every tick's number, as a test may feed, and canisters planted by seat: {planted:?}");
    }

    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    for number in 0..16 {
        for seat in 0..2 {
            let mut waits = 0;
            for tick in 0..400 {
                arena.tick = tick;
                waits += u32::from(Bot::new(NORMAL).input(&arena, seat, number) == Input::default());
            }
            assert!((20..90).contains(&waits), "the number {number} on every tick, seat {seat}: it waits on {waits} of 400 ticks, not on none and not on all, for the tick is in its chance too");
        }
    }
}

#[test]
fn the_ticks_numbers_change_a_round_and_favour_no_seat() {
    let opening = |seed: u64| {
        let mut rng = Rng::new(seed);
        let mut arena = Arena::new(&ASSEMBLY_HALL, 4);
        let mut bots = [Bot::new(NORMAL); SEATS];
        for _ in 0..40 {
            let (mut inputs, random) = (IDLE, rng.next_u64() as u32);
            for ((input, bot), seat) in inputs.iter_mut().zip(&mut bots).zip(0..) {
                *input = bot.input(&arena, seat, random);
            }
            arena.step(&inputs, random, &mut Vec::new());
        }
        arena.hash()
    };
    assert_ne!(opening(1), opening(2), "two streams part before any crate has broken: it is the bots that differ");
    assert_eq!(opening(1), opening(1));

    let rounds = 1000;
    let (mut first, mut second) = (0, 0);
    for seed in 0..rounds {
        let ranks = places(&round(&[Some(NORMAL), Some(NORMAL)], seed).1);
        first += u32::from(ranks[0] < ranks[1]);
        second += u32::from(ranks[1] < ranks[0]);
    }
    println!("Normal against Normal: the first seat wins {first}, the second {second}, {} draws in {rounds}", rounds as u32 - first - second);
    assert!(first + second >= 500 && first * 100 >= (first + second) * 45 && first * 100 <= (first + second) * 55, "first {first}, second {second}");

    let mut wins = [0; SEATS];
    for seed in 0..rounds {
        let ranks = places(&round(&[Some(NORMAL); SEATS], seed).1);
        if let [winner] = (0..SEATS).filter(|seat| ranks[*seat] == 1).collect::<Vec<_>>()[..] {
            wins[winner] += 1;
        }
    }
    let all: u32 = wins.iter().sum();
    println!("Four Normal bots: outright wins by seat {wins:?} of {all}, in {rounds}");
    assert!(all >= 500 && wins.iter().all(|w| w * 100 >= all * 20 && w * 100 <= all * 30), "outright wins by seat {wins:?} of {all}");
}

#[test]
fn equal_bots_do_not_swap_lanes_for_ever_stop_planting_or_ride_on_one_spot() {
    for (seats, rounds, most) in [(2, 40, 10), (4, 200, 25)] {
        let (mut turning, mut idle, mut glued, mut ticks) = (0, 0, 0, 0);
        for seed in 0..rounds {
            let mut rng = Rng::new(seed);
            let mut arena = Arena::new(&ASSEMBLY_HALL, seats);
            let mut bots = [Bot::new(NORMAL); SEATS];
            let (mut run, mut was, mut quiet) = ([0; SEATS], [0; SEATS], 0);
            while !arena.over {
                let (mut inputs, random) = (IDLE, rng.next_u64() as u32);
                for seat in 0..SEATS {
                    inputs[seat] = bots[seat].input(&arena, seat as u8, random);
                    let back = matches!((was[seat], inputs[seat].dir), (UP, DOWN) | (DOWN, UP) | (LEFT, RIGHT) | (RIGHT, LEFT));
                    run[seat] = if back { run[seat] + 1 } else { 0 };
                    turning = turning.max(run[seat]);
                    was[seat] = inputs[seat].dir;
                }
                arena.step(&inputs, random, &mut Vec::new());
                let standing: Vec<(i32, i32)> = arena.seats.iter().filter(|p| p.alive).map(|p| (p.x, p.y)).collect();
                if standing.len() > 1 {
                    quiet = if inputs.iter().any(|input| input.plant) || arena.tick > SHUTDOWN_TICK { 0 } else { quiet + 1 };
                    idle = idle.max(quiet);
                    ticks += 1;
                    glued += u32::from((1..standing.len()).any(|i| standing[..i].contains(&standing[i])));
                }
            }
        }
        println!("{seats} Normal bots, {rounds} rounds: {turning} turns back in a row at the most, {idle} ticks with nobody planting at the most, two on one spot in {glued} of {ticks} ticks");
        assert!(turning <= 40 && idle <= 200 && glued * 100 <= ticks * most, "{seats} bots: {turning} turns back in a row, {idle} ticks idle, {glued} of {ticks} ticks on one spot, {most}% allowed");
    }
}

#[test]
fn a_bot_out_by_its_own_beam_would_have_lived_had_its_rivals_stood_still() {
    let (mut own, mut lost, mut time_up, mut nobody_out) = (0, Vec::new(), 0, 0);
    for seed in 0..200 {
        for seats in 2..=SEATS {
            let mut rng = Rng::new(seed);
            let mut arena = Arena::new(&ASSEMBLY_HALL, seats as u8);
            let mut bots = [Bot::new(NORMAL); SEATS];
            let mut planted: Vec<Option<(Arena, Bot, Rng)>> = vec![None; SEATS];
            while !arena.over {
                let (mut inputs, numbers) = (IDLE, rng.clone());
                let random = rng.next_u64() as u32;
                for seat in 0..seats {
                    let before = bots[seat];
                    inputs[seat] = bots[seat].input(&arena, seat as u8, random);
                    if inputs[seat].plant {
                        planted[seat] = Some((arena.clone(), before, numbers.clone()));
                    }
                }
                let mut events = Vec::new();
                arena.step(&inputs, random, &mut events);
                for seat in (0..seats).filter(|seat| events.contains(&Event::Ko { seat: *seat as u8, by: *seat as u8 })) {
                    own += 1;
                    let lives = planted[seat].clone().is_some_and(|(mut then, mut bot, mut numbers)| {
                        while then.tick < arena.tick + 20 && !then.over {
                            let (mut inputs, random) = (IDLE, numbers.next_u64() as u32);
                            inputs[seat] = bot.input(&then, seat as u8, random);
                            then.step(&inputs, random, &mut Vec::new());
                        }
                        then.seats[seat].alive
                    });
                    if !lives {
                        lost.push((seed, seats, seat, arena.tick));
                    }
                }
            }
            time_up += u32::from(arena.tick == ROUND_TICKS);
            nobody_out += u32::from(arena.tick == ROUND_TICKS && arena.seats[..seats].iter().all(|p| p.alive));
        }
    }
    println!("600 rounds of 2 to 4 Normal bots: {own} knocked out by their own beam; out too with rivals standing still from the tick they last planted: {}", lost.len());
    assert!(own >= 100 && lost.is_empty(), "{own} by their own beam; (stream, seats, seat, tick) of those no rival was needed for: {lost:?}");
    println!("the same 600 rounds: {time_up} reach time up, {nobody_out} of them with nobody out");
    assert!(nobody_out <= 120, "{nobody_out} of 600 rounds ran to time up with nobody out: the bots wait the shutdown out on the middle tiles, but not in more than a fifth of the rounds");
}

#[test]
fn over_many_rounds_of_the_bots_no_animal_wins_far_more_than_another() {
    {
        let (players, fair) = (4, 25);
        let mut wins = [0u32; 4];
        let rounds = (0..MAPS.len()).flat_map(|map| (0..4).flat_map(move |turn| (1..=12u64).map(move |seed| (map, turn, seed))));
        for (map, turn, seed) in rounds {
            let animals: Vec<u8> = (0..players).map(|seat| ((seat + turn) % 4) as u8).collect();
            let (_, events) = play(Arena::of(&MAPS[map], &animals), &vec![Some(NORMAL); players], seed * 31 + map as u64);
            let ranks = places(&events);
            let first = ranks.iter().take(players).filter(|rank| **rank == 1).count() as u32;
            for (animal, _) in animals.iter().zip(ranks).filter(|(_, rank)| *rank == 1) {
                wins[usize::from(*animal)] += 12 / first;
            }
        }
        let shares = wins.map(|won| won * 100 / wins.iter().sum::<u32>());
        let (least, most) = (shares.into_iter().min().unwrap(), shares.into_iter().max().unwrap());
        assert!(least >= fair - 9 && most <= fair + 9 && most < 2 * least, "{players} seats, each animal as often on each: Crab, Whale, Turtle and Duck win {shares:?} in 100");
    }
}

#[test]
fn in_a_round_of_two_bots_every_pair_of_animals_is_played_and_neither_wins_far_more() {
    use std::io::Write;
    let names = ["Crab", "Whale", "Turtle", "Duck"];
    for (a, b) in (0..4u8).flat_map(|a| (a + 1..4).map(move |b| (a, b))) {
        let mut wins = [0u32; 2];
        let rounds = (0..MAPS.len()).flat_map(|map| [false, true].into_iter().flat_map(move |swapped| (1..=12u64).map(move |seed| (map, swapped, seed))));
        for (map, swapped, seed) in rounds {
            let animals = if swapped { [b, a] } else { [a, b] };
            let (_, events) = play(Arena::of(&MAPS[map], &animals), &[Some(NORMAL); 2], seed * 31 + map as u64);
            let ranks = places(&events);
            let first = ranks.iter().take(2).filter(|rank| **rank == 1).count() as u32;
            for (seat, _) in ranks.iter().take(2).enumerate().filter(|(_, rank)| **rank == 1) {
                wins[usize::from(seat == 1) ^ usize::from(swapped)] += 2 / first;
            }
        }
        let share = wins[0] * 100 / (wins[0] + wins[1]);
        let line = format!("pair of two bots over 144 rounds: {} {share} in 100, {} {} in 100\n", names[usize::from(a)], names[usize::from(b)], 100 - share);
        let _ = std::io::stderr().write_all(line.as_bytes());
        assert!((30..=70).contains(&share), "{line}");
    }
}
