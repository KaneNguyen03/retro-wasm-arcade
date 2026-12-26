use cards::Rng;
use proto::{QUAYS_MAX_PLIES, QUAYS_SEATS};
use quays::{Action, Game, Roll, Square, Win, BEACHES, FESTIVAL, MAX_LEVEL, ROLLS};
use std::fmt::Write;

const GAMES: u64 = 25_000;

fn main() {
    let runs: Vec<_> = (2..=QUAYS_SEATS).map(|count| std::thread::spawn(move || report(count))).collect();
    for run in runs {
        print!("{}", run.join().unwrap());
    }
}

fn report(count: usize) -> String {
    let mut out = String::new();
    let mut shares = [0.0; QUAYS_SEATS];
    let mut wins = [0u32; 2];
    let mut built = [0u32; MAX_LEVEL as usize + 1];
    let (mut ties, mut limits) = (0u32, 0u32);
    let (mut rents, mut paid, mut takeovers, mut beaches) = (0u32, 0u64, 0u32, 0u32);
    let (mut sales, mut broke, mut stays, mut crews) = (0u32, 0u32, 0u32, 0u32);
    let (mut flights, mut traded, mut raids) = (0u32, 0u32, 0u32);
    let mut rounds = Vec::new();
    for seed in 1..=GAMES {
        let mut rng = Rng::new(seed);
        let mut roll = || Roll::new(rng.below(ROLLS)).unwrap();
        let mut game = Game::room((1 << count) - 1).unwrap();
        while !game.over() {
            let next = game.roll().unwrap_or_else(&mut roll);
            let seat = game.turn();
            let r = game.apply(seat, game.bot(), next).unwrap();
            sales += u32::from(r.sold);
            match r.action {
                Action::Rent(_) => {
                    rents += 1;
                    paid += u64::from(r.amount);
                    broke += u32::from(game.players()[seat].cash == 0);
                }
                Action::Takeover(_) => {
                    takeovers += 1;
                    beaches += u32::from(BEACHES.contains(&r.at));
                }
                Action::Buy | Action::Develop | Action::Upgrade => {
                    crews += u32::from(r.from == FESTIVAL);
                    if quays::square(r.at) == Square::Beach {
                        built[0] += 1;
                    } else {
                        built[usize::from(game.plots()[r.at].level)] += 1;
                    }
                }
                Action::Fly => {
                    flights += 1;
                    raids += u32::from(game.plots()[r.at].owner.is_some_and(|o| o != seat));
                }
                Action::Flight => traded += u32::from(quays::square(r.from) == Square::Chance),
                Action::Move if r.from == r.at => stays += 1,
                _ => {}
            }
        }
        rounds.push(game.round());
        match game.victory() {
            Some((_, Win::Beaches)) => wins[0] += 1,
            Some((_, Win::Line)) => wins[1] += 1,
            None => {
                assert_eq!(game.plies(), QUAYS_MAX_PLIES);
                limits += 1;
            }
        }
        let winners = game.winners();
        ties += u32::from(winners.count_ones() > 1);
        for seat in game.seats().filter(|i| winners & (1 << i) != 0) {
            shares[seat] += 1.0 / f64::from(winners.count_ones());
        }
    }
    rounds.sort_unstable();
    let per = |x: u32| f64::from(x) / GAMES as f64;
    let at = |p: usize| rounds[(rounds.len() - 1) * p / 100];
    writeln!(out, "{count} seats, {GAMES} games").unwrap();
    write!(out, "  wins by seat").unwrap();
    for share in &shares[..count] {
        write!(out, " {:.2}%", 100.0 * share / GAMES as f64).unwrap();
    }
    writeln!(out, ", tied {:.2}%", 100.0 * per(ties)).unwrap();
    writeln!(
        out,
        "  beaches {:.2}%, line {:.2}%, safety limit {:.2}%",
        100.0 * per(wins[0]),
        100.0 * per(wins[1]),
        100.0 * per(limits)
    ).unwrap();
    writeln!(out, "  rounds p10 {}, median {}, p90 {}, p99 {}, longest {}", at(10), at(50), at(90), at(99), at(100)).unwrap();
    writeln!(
        out,
        "  built per game: beach {:.2}, land {:.2}, house 1 {:.2}, house 2 {:.2}, house 3 {:.2}, hotel {:.2}",
        per(built[0]),
        per(built[1]),
        per(built[2]),
        per(built[3]),
        per(built[4]),
        per(built[5])
    ).unwrap();
    writeln!(
        out,
        "  per game: takeovers {:.2} (beaches {:.2}), rents {:.2} averaging {:.0}, left with nothing {:.2}, forced sales {:.2}, flights {:.2} (booked instead of a fortune {:.2}, onto a rival {:.2}), crew boats {:.2}, isle waits {:.2}",
        per(takeovers),
        per(beaches),
        per(rents),
        paid as f64 / f64::from(rents.max(1)),
        per(broke),
        per(sales),
        per(flights),
        per(traded),
        per(raids),
        per(crews),
        per(stays)
    ).unwrap();
    out
}
