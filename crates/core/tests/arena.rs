use arcade_core::arena::{bots_log, judge, replay, Refused, Verdict};
use arcade_core::hand_points;
use arena::bot::{Level, EASY, NORMAL};
use arena::{Arena, Input, ASSEMBLY_HALL, ROUND_TICKS, SEATS, TICKS_PER_SECOND};
use proto::*;

const FOUR: [Level; 4] = [NORMAL, EASY, NORMAL, EASY];
const MIXES: [&[Level]; 6] = [&[NORMAL; 4], &FOUR, &[EASY; 4], &[NORMAL, EASY, NORMAL, NORMAL], &[NORMAL; 3], &[NORMAL; 2]];

fn spread(seed: &mut u32) -> usize {
    *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
    (*seed >> 8) as usize
}

#[test]
fn a_replay_is_the_simulation_step_by_step() {
    for (levels, seed) in [(&FOUR[..], 7), (&FOUR[..3], 8), (&FOUR[..2], 9)] {
        let mut states = Vec::new();
        let log = bots_log(levels, seed, |arena, _| states.push(arena.hash()));
        let read = ArenaLog::parse(&log).unwrap();
        let (mut arena, mut events) = (Arena::new(&ASSEMBLY_HALL, read.players), Vec::new());
        for (tick, state) in read.ticks().zip(&states) {
            assert_eq!((arena.tick, arena.hash()), (tick.tick, *state), "before tick {}", tick.tick);
            arena.step(&tick.codes.map(arena_input).map(|(dir, plant)| Input { dir, plant }), tick.random, &mut events);
        }
        let ranks = events.iter().find_map(|e| if let arena::Event::End { ranks } = e { Some(*ranks) } else { None });
        let verdict = Verdict { ranks: ranks.expect("the round ended"), ticks: states.len() as u32, hash: arena.hash() };
        assert_eq!((judge(&log), replay(&log), read.hash), (Ok(verdict), Ok(verdict), verdict.hash));
        assert!(verdict.ranks[..levels.len()].iter().all(|r| (1..=4).contains(r)) && verdict.ranks[levels.len()..].iter().all(|r| *r == 0));
    }
}

#[test]
fn a_tampered_log_is_refused() {
    let log = (1..).map(|seed| bots_log(&FOUR, seed, |_, _| {})).find(|log| log.len() < ARENA_LOG_MAX).expect("a round that ends before the clock");
    let verdict = judge(&log).unwrap();
    let tampered = |change: &dyn Fn(&mut Vec<u8>)| {
        let mut bytes = log.clone();
        change(&mut bytes);
        judge(&bytes)
    };
    assert_eq!(tampered(&|b| b[2] ^= 1), Err(Refused::NotReproducible), "another hash");
    assert_eq!(tampered(&|b| b.truncate(b.len() - 6)), Err(Refused::Unfinished), "the last tick cut off");
    assert_eq!(tampered(&|b| b.extend([0; 6])), Err(Refused::NotReproducible), "a tick after the end");
    assert_eq!(tampered(&|b| b.truncate(b.len() - 1)), Err(Refused::Malformed));
    assert_eq!(tampered(&|b| b[1] = 3), Err(Refused::Malformed), "a seat taken away that has inputs");
    assert_eq!(tampered(&|b| b.resize(ARENA_LOG_MAX + 6, 0)), Err(Refused::TooLong));
    let mut renamed = log.clone();
    renamed[2] ^= 1;
    assert_eq!(replay(&renamed), Ok(verdict), "a replay names the state itself");

    let (mut refused, mut same) = (0, 0);
    for byte in 10..log.len().min(10 + 6 * 400) {
        let bit = if byte % 6 < 2 { 0x10 } else { 0x01 };
        match tampered(&|b| b[byte] ^= bit) {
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
    let log = bots_log(&FOUR[..2], 3, |_, _| {});
    let mut seed = 1;
    let (mut ok, mut by) = (0, [0; 5]);
    for n in 0..3_000 {
        let mut bytes: Vec<u8> = if n % 3 == 0 { (0..spread(&mut seed) % (ARENA_LOG_MAX + 40)).map(|_| spread(&mut seed) as u8).collect() } else { log.clone() };
        if n % 3 == 1 {
            bytes.truncate(spread(&mut seed) % (log.len() + 1));
        }
        for _ in 0..(n % 4) {
            let at = spread(&mut seed) % bytes.len().max(1);
            if let Some(b) = bytes.get_mut(at) {
                *b = spread(&mut seed) as u8;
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
fn different_rounds_end_in_different_states_and_a_round_plays_the_same_again() {
    let hashes: Vec<u64> = (1..=12).map(|seed| judge(&bots_log(&FOUR, seed, |_, _| {})).unwrap().hash).collect();
    for (i, hash) in hashes.iter().enumerate() {
        assert!(!hashes[..i].contains(hash), "seed {}", i + 1);
    }
    assert_eq!(bots_log(&FOUR, 5, |_, _| {}), bots_log(&FOUR, 5, |_, _| {}));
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
fn the_registered_round_is_what_the_simulation_and_the_caps_allow() {
    assert_eq!((ARENA_SEATS, ARENA_ROUND_TICKS, ARENA_TICK_MS * TICKS_PER_SECOND), (SEATS, ROUND_TICKS, 1_000));
    assert_eq!(ARENA_ROUND_REQUESTS, 4 * ARENA_SEAT_MESSAGES + ARENA_ROUND_OTHER_REQUESTS);
    assert_eq!((ARENA_SEAT_MESSAGES, ARENA_ROUND_OTHER_REQUESTS, ARENA_ROUND_REQUESTS), (290, 30, 1_190));
    assert_eq!((ARENA_ROUND_TICKS / ARENA_SEND_WINDOW as u32).checked_sub(ARENA_SEAT_MESSAGES), Some(10), "a seat's cap is within the 300 its window lets it send");
    assert_eq!(48_000 / ARENA_ROUND_REQUESTS, 40, "forty rounds fit the arena's share of a day at its stop");
    assert_eq!((ARENA_ROUND_AWAKE_MS, ARENA_LOG_MAX), (ROUND_TICKS * ARENA_TICK_MS + 10_000, 10 + 6 * ROUND_TICKS as usize));
}

/// What the bots send at the send window, over `seeds` rounds of each mix:
/// (a seat's mean, a seat's most, the most of a seat still standing in the
/// last tick of a round that ran to the clock, a round's mean, a round's
/// most).
fn count(seeds: u64) -> (u32, u32, u32, u32, u32) {
    let (mut seats, mut sum, mut seat_most, mut whole_most, mut round_most) = (0, 0, 0, 0, 0);
    for levels in MIXES {
        for seed in 1..=seeds {
            let (mut senders, mut sent, mut standing) = ([(); SEATS].map(|_| ArenaSender::default()), [0u32; SEATS], [false; SEATS]);
            let log = bots_log(levels, seed, |arena, inputs| {
                for (seat, sender) in senders.iter_mut().enumerate().take(levels.len()) {
                    standing[seat] = arena.seats[seat].alive;
                    if arena.tick > 0 && arena.tick % ARENA_HASH_EVERY == 0 {
                        sender.report(arena.tick, 0);
                    }
                    let code = if standing[seat] { arena_code(inputs[seat].dir, inputs[seat].plant) } else { 0 };
                    sent[seat] += u32::from(sender.tick(code).is_some());
                }
            });
            let to_the_clock = judge(&log).unwrap().ticks == ROUND_TICKS;
            for seat in 0..levels.len() {
                (seats, sum, seat_most) = (seats + 1, sum + sent[seat], seat_most.max(sent[seat]));
                whole_most = whole_most.max(if to_the_clock && standing[seat] { sent[seat] } else { 0 });
            }
            round_most = round_most.max(sent.iter().sum());
        }
    }
    (sum / seats, seat_most, whole_most, sum / (MIXES.len() as u32 * seeds as u32), round_most)
}

#[test]
fn a_seat_at_the_bots_rate_stays_under_its_cap() {
    let (mean, most, whole, round, round_most) = count(12);
    assert!(most <= ARENA_SEAT_MESSAGES && round_most + ARENA_ROUND_OTHER_REQUESTS <= ARENA_ROUND_REQUESTS);
    assert_eq!((mean, most, whole, round, round_most), (131, 238, 238, 460, 697));
}

#[test]
#[ignore = "3,000 rounds, minutes: the table of the pull request that set the cap"]
fn a_seat_at_the_bots_rate_stays_under_its_cap_in_3000_rounds() {
    assert_eq!(count(500), (130, 260, 260, 457, 926));
}
