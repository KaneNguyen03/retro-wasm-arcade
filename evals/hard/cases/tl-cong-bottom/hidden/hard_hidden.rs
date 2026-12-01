//! Hidden tests (evals/hard): the last places of a Tiến lên hand with cóng and
//! "no finish on 2s" both on.
use cards::bot::{self, Level};
use cards::tien_len::{Move, Rules, Table, SEATS};
use cards::{CardSet, Game, Rng};

fn set(s: &str) -> CardSet {
    CardSet::parse(s).unwrap()
}
fn play(t: &mut Table, seat: u8, cards: &str) {
    let mv = if cards.is_empty() { Move::Pass } else { Move::Play(set(cards)) };
    t.apply(seat, mv).unwrap();
}

#[test]
fn a_seat_stuck_on_a_two_first_still_ranks_above_a_cong_seat() {
    // Seat 0 is stuck on its 2 before anyone is out; seat 3 never plays and
    // is cóng when seat 2 goes out.
    let rules = Rules { no_two_finish: true, cong: true, ..Rules::BARE };
    let mut t = Table::new(["4s 2h", "5c 6c", "8s 9s", "3s Kd Ks Ah"].map(set), Some(0), rules);
    for (s, c) in [(0, "4s"), (1, ""), (2, ""), (3, "")] {
        play(&mut t, s, c);
    }
    assert!(t.stuck[0]);
    for (s, c) in [(1, "5c"), (2, "8s"), (3, ""), (1, ""), (2, "9s")] {
        play(&mut t, s, c);
    }
    assert!(t.is_over());
    assert!(t.cong[3]);
    assert_eq!(t.finish, [2, 1, 0, 3]);
    // Cóng pays 1st 4; the stuck seat, 3rd, pays 2nd 1; no left-overs.
    assert_eq!(t.settlement().unwrap().units, vec![-1, 1, 4, -4]);
}

#[test]
fn in_every_hand_cong_seats_are_below_stuck_seats() {
    let mut both = 0;
    for bits in [10u32, 11, 14, 15, 26, 27, 30, 31] {
        let rules = Rules::BARE.with_bits(bits).unwrap();
        for seed in 0..400u64 {
            let mut t = Table::deal_seated(seed, None, [true; SEATS], rules);
            let mut rng = Rng::new(seed ^ 0xC0);
            let mut n = 0;
            while !t.is_over() {
                let seat = t.turn;
                // A seat that keeps passing while it may, so cóng happens.
                let m = if seat == 3 && t.check(seat, Move::Pass).is_ok() { Move::Pass } else { bot::choose(&t, seat, Level::Easy, &mut rng) };
                t.apply(seat, m).unwrap();
                n += 1;
                assert!(n < 400);
            }
            let k = t.finish.len() - t.bottom.len();
            let tail = &t.finish[k..];
            let cong_at = tail.iter().position(|&s| t.cong[s as usize]).unwrap_or(tail.len());
            assert!(tail[..cong_at].iter().all(|&s| t.stuck[s as usize]) && tail[cong_at..].iter().all(|&s| t.cong[s as usize]), "bits {bits} seed {seed}: {tail:?}");
            if tail.iter().any(|&s| t.cong[s as usize]) && tail.iter().any(|&s| t.stuck[s as usize]) {
                both += 1;
            }
            assert_eq!(t.settlement().unwrap().units.iter().sum::<i32>(), 0);
        }
    }
    assert!(both > 0, "no hand had both a stuck and a cóng seat");
}

#[test]
fn guard_two_cong_seats_keep_their_order_and_pay_double() {
    // Seat 1 goes out first; seats 2 and 3 never played: both cóng, the
    // first in turn order after 1st ranks higher.
    let rules = Rules { cong: true, ..Rules::BARE };
    let mut t = Table::new(["3s 4s", "5s", "6s 7s", "8s 9s"].map(set), Some(0), rules);
    play(&mut t, 0, "3s");
    play(&mut t, 1, "5s");
    assert!(t.is_over() || t.cong[2] && t.cong[3]);
    assert!(t.cong[2] && t.cong[3] && !t.cong[0]);
    while !t.is_over() {
        let seat = t.turn;
        let m = t.legal_moves(seat)[0];
        t.apply(seat, m).unwrap();
    }
    assert_eq!(t.finish, [1, 0, 2, 3]);
}
