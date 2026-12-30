use arena::*;
use rng::Rng;

const SEED: u64 = 149;
const GOLDEN: u64 = 0x7c2d_779f_90a5_fa4e;

fn sound(arena: &Arena) {
    assert!(arena.tick <= ROUND_TICKS);
    for (seat, p) in arena.seats.iter().enumerate().filter(|(_, p)| p.alive) {
        assert!(p.x % TILE == TILE / 2 || p.y % TILE == TILE / 2, "seat {seat} is off the lanes: {p:?}");
        assert_eq!(arena.tile((p.x / TILE, p.y / TILE)), Tile::Floor, "seat {seat} is in a wall or on a pickup: {p:?}");
        assert!(p.stock <= MAX_STOCK && p.range <= MAX_RANGE && p.speed <= MAX_SPEED, "seat {seat}: {p:?}");
        let out = arena.canisters.iter().filter(|c| usize::from(c.owner) == seat).count();
        assert!(out <= usize::from(p.stock), "seat {seat} has {out} canisters out: {p:?}");
    }
    for (i, c) in arena.canisters.iter().enumerate() {
        assert!(arena.tile(c.at) == Tile::Floor && arena.canisters[..i].iter().all(|d| d.at != c.at), "{c:?}");
    }
}

fn round_of_careful_robots(seed: u64) -> (Arena, Vec<Event>) {
    let mut rng = Rng::new(seed);
    let mut arena = Arena::new(&ASSEMBLY_HALL, 4);
    let mut events = Vec::new();
    let mut walks: [Vec<u8>; SEATS] = Default::default();
    while !arena.over {
        let mut inputs = [Input::default(); SEATS];
        for seat in 0..SEATS {
            if walks[seat].is_empty() {
                let walk: Vec<u8> = (0..12).flat_map(|_| [rng.below(5) as u8; 5]).collect();
                let lives_through = |plant: bool| {
                    let mut trial = arena.clone();
                    for (i, &dir) in walk.iter().rev().enumerate() {
                        let mut alone = [Input::default(); SEATS];
                        alone[seat] = Input { dir, plant: plant && i == 0 };
                        trial.step(&alone, 0, &mut Vec::new());
                    }
                    trial.seats[seat].alive
                };
                inputs[seat].plant = lives_through(true);
                if inputs[seat].plant || lives_through(false) {
                    walks[seat] = walk;
                }
            }
            inputs[seat].dir = walks[seat].pop().unwrap_or(0);
        }
        arena.step(&inputs, rng.next_u64() as u32, &mut events);
        sound(&arena);
    }
    (arena, events)
}

#[test]
fn the_golden_replay_ends_in_the_same_state_on_every_machine() {
    let (arena, events) = round_of_careful_robots(SEED);
    let count = |kind: fn(&Event) -> bool| events.iter().filter(|e| kind(e)).count();
    let seen = [
        count(|e| matches!(e, Event::Planted { .. })),
        count(|e| matches!(e, Event::Beam { .. })),
        count(|e| matches!(e, Event::CrateBroken { .. })),
        count(|e| matches!(e, Event::Pickup { .. })),
        count(|e| matches!(e, Event::Ko { .. })),
        count(|e| matches!(e, Event::Overtime)),
        count(|e| matches!(e, Event::ShutdownWarning { .. })),
        count(|e| matches!(e, Event::Shutdown { .. })),
        count(|e| matches!(e, Event::End { .. })),
    ];
    assert!(arena.tick > SHUTDOWN_TICK, "the replay must last into the shutdown: it ended at tick {}", arena.tick);
    assert!(seen.iter().all(|&n| n > 0), "the replay must show every event: {seen:?}");
    assert_eq!(arena.hash(), GOLDEN, "the round came out differently: if a rule changed on purpose, pin the new hash");
    assert_ne!(round_of_careful_robots(SEED + 1).0.hash(), GOLDEN);
}

#[test]
fn wild_inputs_never_put_a_robot_off_the_lanes_or_in_a_wall() {
    let (mut late, mut early) = (0, 0);
    for seed in 0..300 {
        let mut rng = Rng::new(seed);
        let mut arena = Arena::new(&ASSEMBLY_HALL, 2 + rng.below(3) as u8);
        for p in &mut arena.seats {
            (p.stock, p.range, p.speed) = (1 + rng.below(5) as u8, 2 + rng.below(5) as u8, 9 + rng.below(13) as u8);
        }
        let plants_one_in = [30, 300, 3000][rng.below(3)];
        let mut inputs = [Input::default(); SEATS];
        while !arena.over {
            for input in &mut inputs {
                if rng.below(4) == 0 {
                    let dir = if rng.below(2) == 0 { rng.below(5) } else { rng.below(256) };
                    *input = Input { dir: dir as u8, plant: rng.below(plants_one_in) == 0 };
                }
            }
            arena.step(&inputs, rng.next_u64() as u32, &mut Vec::new());
            sound(&arena);
        }
        if arena.tick > OVERTIME_TICK {
            late += 1;
        } else {
            early += 1;
        }
    }
    assert!(late >= 60 && early >= 60, "{late} rounds reached overtime and {early} ended before it");
}

#[test]
fn the_hash_covers_every_part_of_the_state() {
    let mut base = Arena::new(&ASSEMBLY_HALL, 4);
    base.canisters.push(Canister { at: (5, 0), owner: 0, range: 2, due: 9 });
    let changes: [fn(&mut Arena); 21] = [
        |a| a.tick += 1,
        |a| a.over = true,
        |a| a.players = 3,
        |a| a.tiles[40] = Tile::Speed,
        |a| a.hot[40].until = 9,
        |a| a.hot[40].by = 1,
        |a| a.seats[1].x += 1,
        |a| a.seats[1].y += 1,
        |a| a.seats[1].facing = UP,
        |a| a.seats[1].alive = false,
        |a| a.seats[1].stock = 2,
        |a| a.seats[1].range = 3,
        |a| a.seats[1].speed = 15,
        |a| a.seats[1].kos = 1,
        |a| a.seats[1].out = 7,
        |a| a.canisters[0].at.0 = 4,
        |a| a.canisters[0].at.1 = 1,
        |a| a.canisters[0].owner = 1,
        |a| a.canisters[0].range = 3,
        |a| a.canisters[0].due = 8,
        |a| a.canisters.clear(),
    ];
    for (i, change) in changes.iter().enumerate() {
        let mut changed = base.clone();
        change(&mut changed);
        assert_ne!(changed.hash(), base.hash(), "change {i} does not show in the hash");
    }
}
