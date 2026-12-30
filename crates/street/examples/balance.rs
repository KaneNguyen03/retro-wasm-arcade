use street::rules::*;

fn main() {
    let mut x = 0x9E37_79B9_7F4A_7C15u64;
    let mut rnd = move |n: usize| {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        ((x >> 11) % n as u64) as usize
    };
    for seats in 2..=SEATS {
        let (mut turns, mut wins, mut hotels, mut contests, mut takeovers, mut flights) = (vec![], [0; 4], 0, 0, 0, 0);
        let mut order = [0; SEATS];
        for _ in 0..3000 {
            let first = rnd(seats);
            let mut g = Game::new(seats, first).expect("seats");
            while !g.over() && g.plies() < 4000 {
                let roll = Roll::new(rnd(ROLLS)).expect("in range");
                if g.depart(None).is_some() {
                    flights += 1;
                } else {
                    g.start(roll);
                }
                while g.roll().is_some() && !g.over() {
                    match g.decide(g.bot(), Aim::default(), 0).expect("a bot's choice is open").action {
                        Action::Rent(_) => contests += 1,
                        Action::Takeover(_) => takeovers += 1,
                        _ => {}
                    }
                }
            }
            hotels += g.plots().iter().filter(|p| p.level == HOTEL).count();
            turns.push(g.plies() / 2);
            if let Some((p, w)) = g.victory() {
                order[(p + seats - first) % seats] += 1;
                wins[w as usize] += 1;
            }
        }
        turns.sort_unstable();
        println!(
            "{seats} players: median {} turns, p90 {}, longest {} | wins: beaches {} side {} three groups {} last one {} | per game: hotels at the end {:.1}, rents {:.0}, takeovers {:.1}, flights {:.1} | wins by turn order {:?}",
            turns[1500], turns[2700], turns[2999], wins[0], wins[1], wins[3], wins[2], hotels as f64 / 3e3, contests as f64 / 3e3, takeovers as f64 / 3e3, flights as f64 / 3e3, &order[..seats]
        );
    }
}
