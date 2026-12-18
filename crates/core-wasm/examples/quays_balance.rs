use cards::Rng;
use proto::QUAYS_SEATS;
use quays::{Action, Game, Roll, Win, ROLLS};

const GAMES: u64 = 25_000;

fn main() {
    for count in 2..=QUAYS_SEATS {
        let mut shares = [0.0; QUAYS_SEATS];
        let mut ties = 0;
        let mut rents = 0;
        let mut takeovers = 0;
        let mut stays = 0;
        let mut flights = 0;
        let mut lines = 0;
        let mut triples = 0;
        let mut plies = 0u64;
        for seed in 1..=GAMES {
            let mut rng = Rng::new(seed);
            let mut roll = || Roll::new(rng.below(ROLLS)).unwrap();
            let mut game = Game::new((1 << count) - 1).unwrap();
            while !game.over() {
                let next = game.roll().unwrap_or_else(&mut roll);
                let r = game.apply(game.turn(), game.bot(), next).unwrap();
                match r.action {
                    Action::Rent(_) => rents += 1,
                    Action::Takeover(_) => takeovers += 1,
                    Action::Fly => flights += 1,
                    Action::Move if r.from == r.at => stays += 1,
                    _ => {}
                }
            }
            plies += u64::from(game.plies());
            match game.victory() {
                Some((_, Win::Line)) => lines += 1,
                Some((_, Win::Triple)) => triples += 1,
                None => {}
            }
            let winners = game.winners();
            let n = winners.count_ones();
            if n > 1 {
                ties += 1;
            }
            for seat in game.seats().filter(|i| winners & (1 << i) != 0) {
                shares[seat] += 1.0 / f64::from(n);
            }
        }
        let fraction = |x: f64| x / GAMES as f64;
        print!("{count} seats, {GAMES} games");
        for (i, &share) in shares.iter().take(count).enumerate() {
            print!(", #{} {:.2}%", i + 1, 100.0 * fraction(share));
        }
        println!(
            ", tied {:.2}%, rent visits per game {:.2}, takeovers {:.2}, flights {:.2}, isle waits {:.2}, line wins {:.2}%, triple wins {:.2}%, plies {:.1}",
            100.0 * fraction(f64::from(ties)),
            fraction(f64::from(rents)),
            fraction(f64::from(takeovers)),
            fraction(f64::from(flights)),
            fraction(f64::from(stays)),
            100.0 * fraction(f64::from(lines)),
            100.0 * fraction(f64::from(triples)),
            plies as f64 / GAMES as f64
        );
    }
}
