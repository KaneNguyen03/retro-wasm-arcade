use arcade_core::arena::{bots_log, judge, replay, two_keys_log, Refused, Round, Verdict};
use arcade_core::hand_points;
use arena::bot::{play_round, Level, EASY, NORMAL};
use arena::{Arena, Input, ASSEMBLY_HALL, MAPS, ROUND_TICKS, SEATS, TICKS_PER_SECOND};
use proto::*;
use rng::Rng;

const FOUR: [Level; 4] = [NORMAL, EASY, NORMAL, EASY];
const MIXES: [&[Level]; 6] = [&[NORMAL; 4], &FOUR, &[EASY; 4], &[NORMAL, EASY, NORMAL, NORMAL], &[NORMAL; 3], &[NORMAL; 2]];
const TAKES: u8 = ARENA_BOT_TAKES + 1;

fn early(levels: &[Level], swaps: &[(u32, u8, u8)]) -> Vec<u8> {
    (1..=64).map(|seed| bots_log(0, &[], levels, seed, swaps, |_, _| {})).find(|log| log.len() < ARENA_LOG_MAX).expect("a round that ends before the clock")
}

#[test]
fn a_replay_is_the_simulation_step_by_step() {
    let cases: [(u8, &[u8], &[Level], u64); 7] = [(0, &[], &FOUR, 7), (0, &[], &FOUR[..3], 8), (0, &[], &FOUR[..2], 9), (1, &[], &FOUR, 7), (5, &[], &FOUR[..3], 8), (0, &[0, 1, 2, 3], &FOUR, 7), (4, &[3, 3, 1], &FOUR[..3], 8)];
    for (map, animals, levels, seed) in cases {
        let mut states = Vec::new();
        let log = bots_log(map, animals, levels, seed, &[], |arena, _| states.push(arena.hash()));
        let read = ArenaLog::parse(&log).unwrap();
        assert!(read.animals.iter().zip(animals.iter().chain(&[0; 4])).all(|(read, played)| read == played), "the log names its animals");
        let (mut arena, mut events) = (Arena::of(&MAPS[usize::from(read.map)], &read.animals[..levels.len()]), Vec::new());
        for (tick, state) in read.ticks().zip(&states) {
            assert_eq!((arena.tick, arena.hash()), (tick.tick, *state), "before tick {}", tick.tick);
            let inputs = tick.codes.map(arena_input).map(|(dir, _, plant)| Input { dir, plant });
            arena.step(&inputs, tick.random, &mut events);
        }
        let ranks = events.iter().find_map(|e| if let arena::Event::End { ranks } = e { Some(*ranks) } else { None });
        let verdict = Verdict { ranks: ranks.expect("the round ended"), ticks: states.len() as u32, hash: arena.hash(), bots: 0 };
        assert_eq!((judge(&log), replay(&log), read.hash), (Ok(verdict), Ok(verdict), verdict.hash));
        assert!(verdict.ranks[..levels.len()].iter().all(|r| (1..=4).contains(r)) && verdict.ranks[levels.len()..].iter().all(|r| *r == 0));
    }
}

fn to_the_clock() -> Vec<u8> {
    (1..=64).map(|seed| bots_log(0, &[], &FOUR, seed, &[], |_, _| {})).find(|log| log.len() == ARENA_LOG_MAX).expect("a round to the clock")
}

fn set_code(log: &mut [u8], tick: usize, seat: u32, code: u8) {
    let at = 12 + 7 * tick;
    let bits = u32::from_le_bytes([log[at], log[at + 1], log[at + 2], 0]) & !(63 << (6 * seat)) | u32::from(code) << (6 * seat);
    log[at..at + 3].copy_from_slice(&bits.to_le_bytes()[..3]);
}

#[test]
fn every_map_is_a_round_of_its_own_and_the_wire_counts_them_as_the_simulation_does() {
    assert_eq!((usize::from(ARENA_MAPS), ARENA_RANDOM_MAP), (MAPS.len(), ARENA_MAPS));
    let hashes: Vec<u64> = (0..ARENA_MAPS).map(|map| judge(&bots_log(map, &[], &FOUR, 7, &[], |_, _| {})).unwrap().hash).collect();
    for (map, hash) in hashes.iter().enumerate() {
        assert!(!hashes[..map].contains(hash), "map {map} plays as an earlier one");
    }
    let canal = bots_log(5, &[], &FOUR, 7, &[], |_, _| {});
    assert_eq!(ArenaLog::parse(&canal).map(|l| l.map), Ok(5), "the log names its map");
    let mut moved = canal.clone();
    moved[2] = 0;
    assert!(matches!(judge(&moved), Err(Refused::NotReproducible | Refused::Unfinished)), "the same ticks on another map end elsewhere");
}

#[test]
fn every_animal_is_a_round_of_its_own_and_the_wire_counts_them_as_the_simulation_does() {
    assert_eq!(usize::from(ARENA_ANIMALS), arena::ANIMALS.len());
    let zoo = bots_log(0, &[0, 1, 2, 3], &FOUR, 7, &[], |_, _| {});
    assert_eq!(ArenaLog::parse(&zoo).map(|l| l.animals), Ok([0, 1, 2, 3]), "the log names its animals");
    assert_ne!(judge(&zoo).map(|v| v.hash), judge(&bots_log(0, &[], &FOUR, 7, &[], |_, _| {})).map(|v| v.hash), "four animals play otherwise than four Crabs");
    for seat in 0..4 {
        let mut other = zoo.clone();
        other[3] ^= 1 << (2 * seat);
        assert!(matches!(judge(&other), Err(Refused::NotReproducible | Refused::Unfinished)), "the same ticks with another animal on seat {seat} end elsewhere");
    }
    let unknown = [Round::new(0, &[0, ARENA_ANIMALS]), Round::new(0, &[255, 0]), Round::new(0, &[0]), Round::new(0, &[0; 5]), Round::new(0, &[])];
    assert!(unknown.iter().all(Option::is_none), "an animal there is not, one seat, five, none");
    assert!(arena::ANIMALS.iter().all(|a| arena::ANIMALS.iter().any(|b| a.speed < b.speed || a.stock < b.stock || a.range < b.range)), "no animal is best at everything");
    assert!(arena::ANIMALS.iter().all(|a| a.speed <= arena::MAX_SPEED && a.stock <= arena::MAX_STOCK && a.range <= arena::MAX_RANGE && a.speed > 0 && a.stock > 0 && a.range > 0));
}

#[test]
fn a_bot_takes_a_seat_and_gives_it_back_as_the_log_says() {
    let swaps = [(300, 1, TAKES), (700, 1, ARENA_PERSON_TAKES), (500, 2, ARENA_BOT_TAKES), (900, 1, TAKES)];
    let mut alive = [true; SEATS];
    let log = bots_log(0, &[], &FOUR, 11, &swaps, |arena, _| alive = arena.seats.map(|p| p.alive));
    let verdict = judge(&log).unwrap();
    assert_eq!(verdict.bots, 0b110, "seats 1 and 2 had a bot");
    assert_ne!(verdict.hash, judge(&bots_log(0, &[], &FOUR, 11, &[], |_, _| {})).unwrap().hash, "the bots played otherwise than the people");
    let read = ArenaLog::parse(&log).unwrap();
    let marks: Vec<(u32, usize, u8)> = read.ticks().flat_map(|t| t.codes.into_iter().enumerate().filter(|c| c.1 >= ARENA_BOT_TAKES).map(move |(s, c)| (t.tick, s, c))).collect();
    assert_eq!(marks.len(), 4, "{marks:?}");
    assert!(read.ticks().all(|t| t.tick <= 300 || (700..900).contains(&t.tick) || t.codes[1] == 0 || t.codes[1] >= ARENA_BOT_TAKES), "a seat a bot plays has code 0");

    let mut by_hand = to_the_clock();
    set_code(&mut by_hand, 10, 1, ARENA_PERSON_TAKES);
    assert_eq!(replay(&by_hand), Err(Refused::Malformed), "a person takes back a seat no bot plays");
    set_code(&mut by_hand, 10, 1, TAKES);
    set_code(&mut by_hand, 20, 1, TAKES);
    assert_eq!(replay(&by_hand), Err(Refused::Malformed), "a bot takes a seat a bot plays");
    set_code(&mut by_hand, 20, 1, 4);
    assert_eq!(replay(&by_hand), Err(Refused::Malformed), "an input for a seat a bot plays");
    (11..20).for_each(|tick| set_code(&mut by_hand, tick, 1, 0));
    set_code(&mut by_hand, 20, 1, ARENA_PERSON_TAKES);
    assert_eq!(replay(&by_hand).map(|v| v.bots), Ok(0b10), "a bot for ten ticks, then the person again");
}

#[test]
fn a_person_knocked_out_who_then_leaves_keeps_the_place() {
    let (seed, out) = (1..=64)
        .find_map(|seed| {
            let mut out = None;
            let log = bots_log(0, &[], &FOUR, seed, &[], |arena, _| out = out.or((!arena.seats[1].alive).then_some(arena.tick)));
            out.filter(|tick| tick + 20 < judge(&log).unwrap().ticks).map(|tick| (seed, tick))
        })
        .expect("a round in which seat 1 is out early");
    let stayed = judge(&bots_log(0, &[], &FOUR, seed, &[], |_, _| {})).unwrap();
    let left = judge(&bots_log(0, &[], &FOUR, seed, &[(out + 5, 1, TAKES)], |_, _| {})).unwrap();
    assert_eq!((left, stayed.bots), (stayed, 0), "a bot in a seat whose robot is out plays nothing and takes nothing");
    let alive = judge(&bots_log(0, &[], &FOUR, seed, &[(out - 5, 1, TAKES)], |_, _| {})).unwrap();
    assert_eq!(alive.bots, 0b10, "a bot in a seat whose robot still stands");
}

#[test]
fn the_judge_steers_a_person_holding_two_keys_as_the_simulation_does() {
    let log = two_keys_log(9);
    let read = ArenaLog::parse(&log).unwrap();
    let play = |resolve: &dyn Fn(&Arena, u8, u8) -> u8| {
        let (mut arena, mut events, mut turned) = (Arena::new(&ASSEMBLY_HALL, 2), Vec::new(), 0);
        for tick in read.ticks() {
            let inputs = tick.codes.map(arena_input).map(|(newest, also, plant)| (newest, Input { dir: resolve(&arena, newest, also), plant }));
            turned += u32::from(inputs[0].0 != inputs[0].1.dir);
            arena.step(&inputs.map(|i| i.1), tick.random, &mut events);
        }
        (arena.hash(), turned)
    };
    let (steered, turned) = play(&|arena, newest, also| arena.heading(0, newest, also));
    let (pressed, _) = play(&|_, newest, _| newest);
    assert!(turned > 100, "the key held steered on {turned} ticks");
    assert_ne!(steered, pressed, "the key held changes the round");
    assert_eq!((judge(&log).map(|v| v.hash), read.hash), (Ok(steered), steered));
    assert!(read.ticks().all(|t| arena_is_input(t.codes[0])));
}

#[test]
fn a_room_steps_the_judges_round_and_a_refused_tick_changes_nothing() {
    let log = early(&FOUR, &[(300, 1, TAKES), (700, 1, ARENA_PERSON_TAKES)]);
    let read = ArenaLog::parse(&log).unwrap();
    let mut round = Round::new(read.map, &read.animals[..usize::from(read.players)]).unwrap();
    assert_eq!([Round::new(0, &[0]).is_none(), Round::new(0, &[0; 5]).is_none(), Round::new(ARENA_MAPS, &[0; 2]).is_none(), round.over()], [true, true, true, false]);
    for tick in read.ticks() {
        let before = (round.tick(), round.hash(), round.bots());
        let bot_plays = (301..=700).contains(&tick.tick);
        let mut refused = vec![
            ("a code that is none of a tick's", [ARENA_TICK_CODES, 0, 0, 0]),
            ("a same-axis pair", [6, 0, 0, 0]),
            ("a person taking back a seat no bot plays", [0, 0, ARENA_PERSON_TAKES, 0]),
            ("one bad code among good ones", [TAKES, 0, ARENA_PERSON_TAKES, 0]),
        ];
        if bot_plays {
            refused.extend([("an input for a seat a bot plays", [0, 1, 0, 0]), ("a bot for a seat a bot plays", [0, TAKES, 0, 0])]);
        } else {
            refused.push(("a person taking back seat 1 while no bot plays it", [0, ARENA_PERSON_TAKES, 0, 0]));
        }
        for (why, codes) in refused {
            assert_eq!(round.step(codes, tick.random), Err(Refused::Malformed), "tick {}: {why}", tick.tick);
        }
        assert_eq!((round.tick(), round.hash(), round.bots()), before, "a refused tick changes nothing");
        assert_eq!([round.verdict().is_none(), !round.over()], [true, true]);
        assert_eq!(round.step(tick.codes, tick.random), Ok(()));
    }
    let verdict = round.verdict().unwrap();
    assert_eq!(Ok(verdict), judge(&log), "the room's own arena ends where the judge's does");
    assert_eq!(verdict.bots, 0b10, "the seat a bot played, as the judge counts it");
    assert_eq!((round.step([1, 1, 1, 1], 7), round.verdict()), (Ok(()), Some(verdict)), "a round that is over stays as it is");
    let mut two = Round::new(0, &[0; 2]).unwrap();
    assert_eq!([two.step([1, 1, 1, 0], 0), two.step([1, 1, 0, 0], 0)], [Err(Refused::Malformed), Ok(())], "no code for a seat that does not play");
}

#[test]
fn a_tampered_log_is_refused_and_a_replay_goes_on_past_the_end() {
    let log = early(&FOUR, &[]);
    let verdict = judge(&log).unwrap();
    let tampered = |change: &dyn Fn(&mut Vec<u8>)| {
        let mut bytes = log.clone();
        change(&mut bytes);
        (judge(&bytes), replay(&bytes))
    };
    assert_eq!(tampered(&|b| b[4] ^= 1), (Err(Refused::NotReproducible), Ok(verdict)), "another hash: the replay names the state itself");
    assert!(matches!(tampered(&|b| b[3] ^= 1).0, Err(Refused::NotReproducible | Refused::Unfinished)), "another animal: another round");
    assert!(matches!(tampered(&|b| b[2] = 1).0, Err(Refused::NotReproducible | Refused::Unfinished)), "another map: another round");
    assert_eq!(tampered(&|b| b[2] = ARENA_MAPS), (Err(Refused::Malformed), Err(Refused::Malformed)), "a map there is not");
    assert_eq!(tampered(&|b| b.truncate(b.len() - 7)), (Err(Refused::Unfinished), Err(Refused::Unfinished)), "the last tick cut off");
    assert_eq!(tampered(&|b| b.extend([4, 0, 0, 1, 2, 3, 4].repeat(30))), (Err(Refused::NotReproducible), Ok(verdict)), "ticks after the end");
    assert_eq!(tampered(&|b| b.truncate(b.len() - 1)).0, Err(Refused::Malformed));
    assert_eq!(tampered(&|b| b[1] = 3).0, Err(Refused::Malformed), "a seat taken away that has codes");
    assert_eq!(tampered(&|b| b.resize(ARENA_LOG_MAX + 7, 0)).0, Err(Refused::TooLong));

    let (mut refused, mut same) = (0, 0);
    for byte in 12..log.len().min(12 + 7 * 400) {
        let bit = if byte % 7 < 3 { 1 << (byte % 6) } else { 1 };
        match tampered(&|b| b[byte] ^= bit).0 {
            Err(_) => refused += 1,
            other => {
                assert_eq!(other, Ok(verdict), "byte {byte}: a changed log passes only when it plays the very same round");
                same += 1;
            }
        }
    }
    assert!(refused > 400 && same > 0, "{refused} refused, {same} with no effect on the round");
}

#[test]
fn no_bytes_make_the_judge_panic() {
    let log = bots_log(0, &[], &FOUR[..2], 3, &[(200, 1, TAKES)], |_, _| {});
    let mut rng = Rng::new(1);
    let (mut ok, mut by) = (0, [0; 5]);
    for n in 0..3_000 {
        let mut bytes: Vec<u8> = if n % 3 == 0 { (0..rng.below(ARENA_LOG_MAX + 40)).map(|_| rng.next_u64() as u8).collect() } else { log.clone() };
        if n % 3 == 1 {
            bytes.truncate(rng.below(log.len() + 1));
        }
        for _ in 0..(n % 4) {
            let at = rng.below(bytes.len().max(1));
            if let Some(b) = bytes.get_mut(at) {
                *b = rng.next_u64() as u8;
            }
        }
        for verdict in [judge(&bytes), replay(&bytes)] {
            match verdict {
                Ok(v) => {
                    ok += 1;
                    assert!(v.ticks <= ROUND_TICKS && v.ranks.iter().all(|r| *r <= 4));
                }
                Err(refused) => by[refused as usize] += 1,
            }
        }
    }
    assert!(ok > 0 && by[1..].iter().all(|n| *n > 0), "{ok} judged, refused {by:?}");
}

#[test]
fn different_rounds_end_in_different_states() {
    let hashes: Vec<u64> = (1..=12).map(|seed| judge(&bots_log(0, &[], &FOUR, seed, &[], |_, _| {})).unwrap().hash).collect();
    for (i, hash) in hashes.iter().enumerate() {
        assert!(!hashes[..i].contains(hash), "seed {}", i + 1);
    }
}

#[test]
fn the_points_from_places_are_bounded() {
    let first = points_for(ARENA_BEAT_SCORE[3], true, false);
    assert_eq!(hand_points::arena(&[1, 2, 3, 4], &[true; 4]), [first, 6, 3, 0]);
    assert_eq!(hand_points::arena(&[2, 1, 0, 0], &[true; 4]), [0, points_for(60, true, false), 0, 0], "a round of two");
    assert_eq!(hand_points::arena(&[1, 1, 3, 3], &[true; 4]), [6, 6, 0, 0], "a first place shared has no win bonus");
    assert_eq!(hand_points::arena(&[1, 1, 1, 1], &[true; 4]), [0; 4], "a round all drew");
    assert_eq!(hand_points::arena(&[1, 2, 3, 4], &[false, true, false, true]), [0, 6, 0, 0]);
    let most: u32 = hand_points::arena(&[1, 2, 3, 4], &[true; 4]).iter().sum();
    for n in 0..5usize.pow(4) * 16 {
        let ranks = [n % 5, n / 5 % 5, n / 25 % 5, n / 125 % 5].map(|r| r as u8);
        let own = [625, 1250, 2500, 5000].map(|bit| n / bit % 2 == 1);
        let points = hand_points::arena(&ranks, &own);
        assert!(points.iter().sum::<u32>() <= most && points.iter().all(|p| *p <= first), "{ranks:?} {own:?} {points:?}");
        assert!(points.iter().zip(ranks).zip(own).all(|((p, rank), own)| *p == 0 || (own && rank > 0)), "{ranks:?} {own:?} {points:?}");
    }
}

#[test]
fn the_registered_round_is_the_simulations() {
    assert_eq!((ARENA_SEATS, ARENA_ROUND_TICKS, ARENA_TICK_MS * TICKS_PER_SECOND), (SEATS, ROUND_TICKS, 1_000));
    assert_eq!(judge(&to_the_clock()).map(|v| v.ticks), Ok(ROUND_TICKS), "the longest log is a round to the clock");
    let mut sender = ArenaSender::default();
    let sent = (0..ROUND_TICKS).filter(|tick| sender.tick(if tick % 2 == 0 { 1 } else { 2 }).is_some()).count();
    assert_eq!(sent as u32, ARENA_SEAT_MESSAGES, "a client that changes its input every tick of a round is never stopped by its cap");
    assert!(sender.end(ROUND_TICKS, 1).is_some(), "and the hash of the round's end is sent after it");
}

#[test]
fn the_log_of_the_golden_round_is_judged_to_its_end() {
    let mut steps = 0;
    let end = play_round(&ASSEMBLY_HALL, &FOUR, 7, |_, _, _| steps += 1);
    assert_eq!((end.hash(), steps), (arena::bot::GOLDEN_HASH, end.tick), "the shared helper plays the golden round, a tick at a time");
    assert_eq!(judge(&bots_log(0, &[], &FOUR, 7, &[], |_, _| {})).map(|v| (v.hash, v.ticks)), Ok((arena::bot::GOLDEN_HASH, end.tick)));
}

struct Count {
    seat_mean: u32,
    seat_most: u32,
    standing_most: u32,
    round_mean: u32,
    round_most: u32,
    four_mean: u32,
}

fn count(seeds: u64) -> Count {
    let (mut seats, mut sum, mut seat_most, mut standing_most, mut round_most, mut four, mut fours) = (0, 0, 0, 0, 0, 0, 0);
    for levels in MIXES {
        for seed in 1..=seeds {
            let (mut senders, mut sent, mut standing) = ([(); SEATS].map(|_| ArenaSender::with_cap(u32::MAX)), [0u32; SEATS], [false; SEATS]);
            let log = bots_log(0, &[], levels, seed, &[], |arena, inputs| {
                for (seat, sender) in senders.iter_mut().enumerate().take(levels.len()) {
                    standing[seat] = arena.seats[seat].alive;
                    if arena.tick > 0 && arena.tick % ARENA_HASH_EVERY == 0 {
                        sender.report(arena.tick, 0);
                    }
                    let code = if standing[seat] { arena_code(inputs[seat].dir, 0, inputs[seat].plant) } else { 0 };
                    sent[seat] += u32::from(sender.tick(code).is_some());
                }
            });
            let to_the_clock = judge(&log).unwrap().ticks == ROUND_TICKS;
            for seat in 0..levels.len() {
                (seats, sum, seat_most) = (seats + 1, sum + sent[seat], seat_most.max(sent[seat]));
                standing_most = standing_most.max(if to_the_clock && standing[seat] { sent[seat] } else { 0 });
            }
            let round: u32 = sent.iter().sum();
            round_most = round_most.max(round);
            if levels.len() == 4 {
                (four, fours) = (four + round, fours + 1);
            }
        }
    }
    Count { seat_mean: sum / seats, seat_most, standing_most, round_mean: sum / (MIXES.len() as u32 * seeds as u32), round_most, four_mean: four / fours }
}

fn summary(c: &Count) -> [u32; 6] {
    [c.seat_mean, c.seat_most, c.standing_most, c.round_mean, c.round_most, c.four_mean]
}

#[test]
fn what_the_bots_send_in_72_rounds() {
    assert_eq!(summary(&count(12)), [216, 432, 386, 757, 1360, 842]);
}

#[test]
#[ignore = "3,000 rounds, a minute or two: scripts/check.sh runs it in its test step"]
fn a_seat_at_the_bots_rate_stays_under_its_cap_in_3000_rounds() {
    let c = count(500);
    assert_eq!(summary(&c), [213, 459, 459, 748, 1498, 823]);
    assert!(c.seat_most <= ARENA_SEAT_MESSAGES, "no seat at the bots' rate is refused an input");
}
