use std::vec::Vec;
use super::*;

fn pair(a: u8, b: u8) -> Roll {
    Roll::new(usize::from((a - 1) * 6 + b - 1)).unwrap()
}

fn roll(g: &mut Game, r: Roll) -> Receipt {
    g.apply(g.turn(), 0, r).unwrap()
}

fn choose(g: &mut Game, choice: u8) -> Receipt {
    g.apply(g.turn(), choice, pair(1, 1)).unwrap()
}

#[test]
fn rolls_use_two_fair_dice_including_doubles_and_six_possible_events() {
    let mut totals = [0; 13];
    for i in 0..ROLLS {
        let r = Roll::new(i).unwrap();
        let [a, b] = r.dice();
        assert!((1..=6).contains(&a) && (1..=6).contains(&b));
        totals[r.steps()] += 1;
        assert_eq!(r.event(), i / 36);
    }
    assert_eq!(totals, [0, 0, 6, 12, 18, 24, 30, 36, 30, 24, 18, 12, 6]);
    assert!(Roll::new(ROLLS).is_none());
    assert!(Roll::new(usize::MAX).is_none());
}

#[test]
fn everyone_leads_the_same_number_of_rounds_and_the_game_outlasts_round_twelve() {
    for mask in [0, 1, 2, 4, 8, 17, 255] {
        assert!(Game::new(mask).is_none())
    }
    for mask in 3u8..16 {
        if mask.count_ones() < 2 {
            continue;
        }
        let mut g = Game::new(mask).unwrap();
        let mut order = [0; QUAYS_SEATS];
        let mut first = [0usize; QUAYS_SEATS];
        for (i, s) in g.seats().enumerate() {
            order[i] = s;
            assert_eq!((g.players[s].at, g.players[s].cash), (0, 2_000_000));
        }
        let order = &mut order[..mask.count_ones() as usize];
        for round in 1..=24 {
            first[g.turn()] += 1;
            for &s in order.iter() {
                assert!(!g.over());
                assert_eq!((g.round(), g.turn()), (round, s));
                let start = g.players[s].at;
                roll(&mut g, pair(1, 2));
                assert_eq!(g.turn(), s);
                assert_eq!(g.players[s].at, (start + 3) % STOPS);
                let pass = if g.offer(2).is_some() { 2 } else { 1 };
                choose(&mut g, pass);
            }
            order.rotate_left(1);
        }
        assert!(!g.over());
        for s in g.seats() {
            assert_eq!(first[s], 24 / order.len())
        }
        let plies = g.plies();
        g.close();
        assert!(g.over());
        assert_eq!((g.plies(), g.round()), (plies, 24));
        assert_eq!(g.winners(), mask);
        let end = g.clone();
        assert_eq!(g.apply(g.turn(), 0, pair(1, 1)), Err(Error::Over));
        assert_eq!(end, g);
        assert_eq!(g.score(g.turn()), QUAYS_WIN_SCORE);
    }
}

#[test]
fn reject_repeated_rolls_illegal_choices_and_wrong_seats_without_changes() {
    let mut g = Game::new(0b1010).unwrap();
    for (seat, choice, why) in [
        (1, 4, Error::Invalid),
        (1, 1, Error::Invalid),
        (3, 0, Error::Turn),
        (usize::MAX, 0, Error::Turn),
    ] {
        let before = g.clone();
        assert_eq!(g.apply(seat, choice, pair(2, 3)), Err(why));
        assert_eq!(before, g);
    }
    g.players[1].cash = 0;
    roll(&mut g, pair(2, 3));
    assert_eq!(g.offer(1).unwrap().action, Action::Skip);
    for choice in [0, 2, 3, HOUSE2, HOUSE3, KEEP, 8, 255] {
        let before = g.clone();
        assert_eq!(g.apply(1, choice, pair(2, 3)), Err(Error::Invalid));
        assert_eq!(before, g);
    }
    choose(&mut g, 1);
    assert_eq!(g.plots[5], Plot::default());
}

#[test]
fn completing_a_district_doubles_rent_and_sales_cover_debts_before_payment() {
    let mut g = Game::new(15).unwrap();
    for plot in &mut g.plots[1..=3] {
        *plot = Plot {
            owner: Some(1),
            level: 1,
        };
    }
    let full = g.rent(2);
    g.plots[1] = Plot::default();
    assert_eq!(full, 2 * g.rent(2));
    g.plots[1] = Plot {
        owner: Some(1),
        level: 1,
    };
    g.players[0].cash = 1;
    g.plots[6] = Plot {
        owner: Some(0),
        level: 1,
    };
    own(&mut g, 0, 31, 1);
    roll(&mut g, pair(1, 1));
    assert_eq!(g.offer(1).unwrap().action, Action::Rent(1));
    assert!(g.offer(2).is_none());
    let paid = choose(&mut g, 1);
    assert_eq!(paid.sold, 1);
    assert_eq!(paid.amount, full);
    assert_eq!(g.plots[6], Plot::default());
    assert_eq!(g.players[0].cash, 1 + price(6) * 3 / 4 - full);
    assert_eq!(g.players[1].cash, START_CASH + full);
    assert_eq!(g.score(1), QUAYS_RENT_SCORE);
    roll(&mut g, pair(3, 5));
    choose(&mut g, 1);
    g.players[2].cash = 3;
    roll(&mut g, pair(1, 1));
    assert_eq!(choose(&mut g, 1).amount, 3);
    assert_eq!(g.players[2].cash, 0);
}

#[test]
fn the_corner_rewards_salary_chance_and_tax_are_applied_once() {
    for target in [0, AIRPORT, 8, 10, ISLE, 16, FESTIVAL, 24, 28, 30] {
        let mut g = Game::new(3).unwrap();
        g.players[0].at = (STOPS + target - 2) % STOPS;
        let receipt = roll(&mut g, pair(1, 1));
        assert_eq!(receipt.at, target);
        let salary = if target == 0 { SALARY } else { 0 };
        assert_eq!(g.players[0].cash, START_CASH + salary);
        let r = choose(&mut g, 1);
        assert!(g.plots[target].owner.is_none());
        assert_eq!(
            g.players[0].cash,
            if matches!(target, 10 | 30) {
                START_CASH - r.amount
            } else {
                START_CASH + salary + r.amount
            }
        );
    }
    let mut g = Game::new(3).unwrap();
    g.players[0].at = 31;
    roll(&mut g, pair(1, 1));
    assert_eq!(
        (g.players[0].at, g.players[0].cash),
        (1, START_CASH + SALARY)
    );
}

#[test]
fn replay_is_exact_at_roll_and_decision_boundaries() {
    for n in 0..60 {
        let mask = [3, 7, 15, 9, 11, 14][n % 6];
        let mut g = Game::room(mask).unwrap();
        let mut rolls = [0; 360];
        let mut choices = [0; 720];
        while !g.over() {
            let r = Roll::new((n * 7 + g.plies() as usize * 31 + g.plies() as usize / 6) % ROLLS).unwrap();
            let choice = g.bot();
            if choice == 0 {
                rolls[g.plies() as usize / 2] = r.index();
            }
            choices[g.plies() as usize] = choice;
            let last = g.apply(g.turn(), choice, r).unwrap();
            let p = g.plies() as usize;
            let rebuilt = Game::replay(mask, &rolls[..p.div_ceil(2)], &choices[..p]).unwrap();
            assert_eq!(rebuilt, (g.clone(), Some(last)));
            for s in g.seats() {
                assert!(g.players[s].at < STOPS);
                assert!(g.score(s) <= proto::QUAYS_MAX_SCORE);
            }
        }
        assert!(
            g.victory().is_some()
                || g.plies() == QUAYS_MAX_PLIES
        );
    }
    for (rolls, choices) in [
        (&[][..], &[0][..]),
        (&[1, 2], &[0]),
        (&[255], &[0]),
        (&[0], &[0, 0]),
        (&[1], &[1]),
    ] {
        assert!(Game::replay(3, rolls, choices).is_none());
    }
}

fn others(g: &mut Game) {
    while g.turn() != 0 {
        roll(g, pair(1, 2));
        let pass = g.offer(2).is_some_and(|r| r.action == Action::Skip);
        choose(g, if pass { 2 } else { 1 });
    }
}

fn own(g: &mut Game, seat: usize, at: usize, level: u8) {
    g.plots[at] = Plot {
        owner: Some(seat),
        level,
    };
}

#[test]
fn landing_on_the_isle_holds_a_player_until_doubles_the_ferry_or_two_misses() {
    let mut g = Game::new(3).unwrap();
    g.players[0].at = ISLE - 3;
    let r = roll(&mut g, pair(1, 2));
    assert_eq!((r.at, g.players[0].stuck), (ISLE, ISLE_TRIES));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, 2]);
    choose(&mut g, 1);
    others(&mut g);
    let r = roll(&mut g, pair(1, 2));
    assert_eq!((r.from, r.at, r.amount), (ISLE, ISLE, 0));
    assert_eq!(g.players[0].stuck, 1);
    choose(&mut g, 1);
    others(&mut g);
    roll(&mut g, pair(2, 3));
    assert_eq!((g.players[0].at, g.players[0].stuck), (ISLE, 0));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1]);
    choose(&mut g, 1);
    others(&mut g);
    roll(&mut g, pair(1, 2));
    assert_eq!(g.players[0].at, ISLE + 3);

    let mut g = Game::new(3).unwrap();
    g.players[0].at = ISLE - 4;
    roll(&mut g, pair(2, 2));
    assert_eq!(g.players[0].stuck, ISLE_TRIES);
    choose(&mut g, 1);
    others(&mut g);
    roll(&mut g, pair(3, 3));
    assert_eq!((g.players[0].at, g.players[0].stuck), (ISLE + 6, 0));

    let mut g = Game::new(3).unwrap();
    g.players[0].at = ISLE - 3;
    roll(&mut g, pair(1, 2));
    let r = choose(&mut g, 2);
    assert_eq!((r.action, r.amount), (Action::Ferry, FERRY_FARE));
    assert_eq!((g.players[0].cash, g.players[0].stuck), (START_CASH - FERRY_FARE, 0));
    others(&mut g);
    roll(&mut g, pair(1, 2));
    assert_eq!(g.players[0].at, ISLE + 3);

    let mut g = Game::new(3).unwrap();
    g.players[0].at = ISLE - 3;
    g.players[0].cash = FERRY_FARE - 1;
    roll(&mut g, pair(1, 2));
    assert!(g.offer(2).is_none());
}

#[test]
fn the_festival_multiplies_one_lot_and_grows_when_hosted_there_again() {
    let mut g = Game::new(3).unwrap();
    g.players[0].at = FESTIVAL - 2;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1]);
    assert_eq!(choose(&mut g, 1).amount, 100_000);

    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 6, 2);
    own(&mut g, 1, 7, 2);
    let base = g.rent(6);
    g.players[0].at = FESTIVAL - 2;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, HOST + 6]);
    assert!(g.offer(HOST + 7).is_none());
    let r = choose(&mut g, HOST + 6);
    assert_eq!((r.action, r.from, r.at), (Action::Host, FESTIVAL, 6));
    assert_eq!((g.festival(), g.rent(6)), (Some((6, 2)), 2 * base));
    for boost in [3u32, 3] {
        g.plies = 0;
        g.players[0].at = FESTIVAL - 2;
        roll(&mut g, pair(1, 1));
        choose(&mut g, HOST + 6);
        assert_eq!(g.rent(6), boost * base);
    }
    g.plies = 0;
    own(&mut g, 0, 9, 1);
    g.players[0].at = FESTIVAL - 2;
    roll(&mut g, pair(1, 1));
    choose(&mut g, HOST + 9);
    assert_eq!((g.festival(), g.rent(6)), (Some((9, 2)), base));
    g.plots[9] = Plot::default();
    assert_eq!(g.rent(9), 0);
}

#[test]
fn the_airport_books_a_flight_without_the_start_bonus() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 5, 1);
    own(&mut g, 1, 6, 1);
    g.players[0].at = AIRPORT - 2;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.offer(1).unwrap().action, Action::Skip);
    for (choice, ok) in [(FLY, false), (FLY + 5, true), (FLY + 6, true), (FLY + AIRPORT as u8, false), (FLY + 8, false), (FLY + 3, true)] {
        assert_eq!(g.offer(choice).is_some(), ok, "{choice}");
    }
    assert!(g.offer(FLY + 32).is_none());
    let r = choose(&mut g, FLY + 3);
    assert_eq!((r.action, r.amount, r.at), (Action::Flight, AIR_FARE, 3));
    assert_eq!(g.players[0].flight, Some(3));
    assert_eq!(g.players[0].cash, START_CASH - AIR_FARE);
    others(&mut g);
    let r = roll(&mut g, pair(6, 6));
    assert_eq!((r.action, r.from, r.at, r.amount), (Action::Fly, AIRPORT, 3, 0));
    assert!(!g.players[0].lapped, "a flight over Start is not a lap");
    assert_eq!(g.players[0].flight, None);
    assert_eq!(g.offer(1).unwrap().action, Action::Buy);

    let mut g = Game::new(3).unwrap();
    g.players[0].at = AIRPORT - 2;
    g.players[0].cash = AIR_FARE - 1;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1]);
}

#[test]
fn a_takeover_pays_rent_then_twice_the_cost_to_the_owner_but_never_for_a_hotel() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 1, 3, 2);
    g.players[0].at = 1;
    roll(&mut g, pair(1, 1));
    let rent = g.rent(3);
    let cost = g.takeover(3);
    assert_eq!(cost, 2 * g.plots[3].value(3));
    let r = choose(&mut g, TAKEOVER);
    assert_eq!((r.action, r.amount), (Action::Takeover(1), rent + cost));
    assert_eq!(g.plots[3], Plot { owner: Some(0), level: 2 });
    assert_eq!(g.players[0].cash, START_CASH - rent - cost);
    assert_eq!(g.players[1].cash, START_CASH + rent + cost);
    assert_eq!((g.score(0), g.score(1)), (QUAYS_BUILD_SCORE, QUAYS_RENT_SCORE));

    let mut g = Game::new(3).unwrap();
    own(&mut g, 1, 3, MAX_LEVEL);
    g.players[0].at = 1;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1]);

    let mut g = Game::new(3).unwrap();
    own(&mut g, 1, 3, 1);
    g.players[0].at = 1;
    g.players[0].cash = g.rent(3) + g.takeover(3) - 1;
    roll(&mut g, pair(1, 1));
    assert!(g.offer(TAKEOVER).is_none());
}

#[test]
fn tax_is_a_tenth_of_property_value_with_a_floor() {
    let mut g = Game::new(3).unwrap();
    g.players[0].at = 7;
    roll(&mut g, pair(1, 2));
    assert_eq!(choose(&mut g, 1).amount, 50_000);
    let mut g = Game::new(3).unwrap();
    for at in [25, 26, 27, 29, 31] {
        own(&mut g, 0, at, 3);
    }
    let value: u32 = g.holdings(0).map(|(i, p)| p.value(i)).sum();
    g.players[0].at = 28;
    roll(&mut g, pair(1, 1));
    assert_eq!(choose(&mut g, 1).amount, value / 100_000 * 10_000);
}

fn draw(seed: &mut u64, n: usize) -> usize {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    (*seed % n as u64) as usize
}

#[test]
fn a_won_room_replays_and_rejects_further_actions() {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    for n in 0..60 {
        let mask = [3, 7, 15][n % 3];
        let mut g = Game::room(mask).unwrap();
        let (mut rolls, mut choices) = (Vec::new(), Vec::new());
        while !g.over() {
            let r = Roll::new(draw(&mut seed, ROLLS)).unwrap();
            let choice = g.bot();
            assert!(choice == 0 || g.choices().any(|c| c == choice));
            if choice == 0 {
                rolls.push(r.index());
            }
            choices.push(choice);
            g.apply(g.turn(), choice, r).unwrap();
        }
        assert_eq!(Game::replay(mask, &rolls, &choices).unwrap().0, g);
        choices.push(0);
        rolls.resize(choices.len().div_ceil(2), 0);
        assert!(Game::replay(mask, &rolls, &choices).is_none());
    }
}

#[test]
fn random_legal_play_conserves_wealth_and_refuses_every_other_choice() {
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    let mut seen = [false; 256];
    for n in 0..300 {
        let mask = [3, 5, 7, 14, 15][n % 5];
        let mut g = Game::room(mask).unwrap();
        while !g.over() {
            let seat = g.turn();
            let next = g.roll().unwrap_or_else(|| Roll::new(draw(&mut seed, ROLLS)).unwrap());
            let legal: Vec<u8> = if g.roll().is_none() { [0].into() } else { g.choices().collect() };
            let odd = draw(&mut seed, 256) as u8;
            let choice = legal[draw(&mut seed, legal.len())];
            let before = g.clone();
            if !legal.contains(&odd) {
                assert_eq!(g.apply(seat, odd, next), Err(Error::Invalid));
                assert_eq!(g, before);
            }
            let offer = g.offer(choice);
            let r = g.apply(seat, choice, next).unwrap();
            seen[usize::from(choice)] = true;
            let total = |g: &Game| g.seats().map(|s| i64::from(g.worth(s))).sum::<i64>();
            let lost: i64 = (0..STOPS)
                .filter(|&i| before.plots[i].owner.is_some() && g.plots[i].owner.is_none())
                .map(|i| i64::from(before.plots[i].value(i) - before.plots[i].resale(i)))
                .sum();
            let amount = i64::from(r.amount);
            let flow = match r.action {
                Action::Move | Action::Reward => amount,
                Action::Tax | Action::Fee | Action::Ferry | Action::Flight => -amount,
                _ => 0,
            };
            assert_eq!(total(&g) - total(&before), flow - lost, "{r:?}");
            if let Some(o) = offer {
                assert!((o.at, o.action) == (r.at, r.action) && r.amount <= o.amount);
            }
            let freed = (0..STOPS).filter(|&i| before.plots[i].owner.is_some() && g.plots[i].owner.is_none()).count();
            assert_eq!(freed, usize::from(r.sold) + usize::from(r.action == Action::Sell));
            for (i, p) in g.plots.iter().enumerate() {
                let top = match square(i) {
                    Square::City(_) => MAX_LEVEL,
                    Square::Beach => 1,
                    _ => 0,
                };
                assert!(p.level <= top && p.owner.is_some() == (p.level > 0));
                assert!(p.level <= before.plots[i].level || p.level < MAX_LEVEL || before.plots[i].level == 4);
            }
            for s in g.seats() {
                assert!(g.players[s].at < STOPS && g.score(s) <= proto::QUAYS_MAX_SCORE);
            }
        }
    }
    for c in [0, 1, 2, 3, TAKEOVER, HOUSE2, HOUSE3, KEEP] {
        assert!(seen[usize::from(c)], "{c} never came up");
    }
    for first in [HOST, FLY, CREW] {
        assert!((0..STOPS as u8).any(|i| seen[usize::from(first + i)]), "{first} never came up");
    }
}

#[test]
fn a_bot_never_rehosts_a_festival_already_at_its_peak() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 6, 1);
    own(&mut g, 0, 5, 2);
    g.players[0].at = FESTIVAL - 2;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.bot(), HOST + 5);
    g.festival = Some((5, FESTIVAL_MAX));
    assert_eq!(g.bot(), HOST + 6);
    g.plots[6] = Plot::default();
    assert_eq!(g.bot(), 1);
}

fn land(g: &mut Game, at: usize) -> Receipt {
    let seat = g.turn();
    g.players[seat].at = (at + STOPS - 2) % STOPS;
    g.players[seat].stuck = 0;
    roll(g, pair(1, 1))
}

fn fill(g: &mut Game, seat: usize, side: usize) {
    for at in side * 8..side * 8 + 8 {
        match square(at) {
            Square::City(_) => own(g, seat, at, 2),
            Square::Beach => own(g, seat, at, 1),
            _ => {}
        }
    }
}

#[test]
fn four_beaches_sit_one_per_side_and_every_colour_keeps_two_cities() {
    let beaches: Vec<_> = (0..STOPS).filter(|&i| square(i) == Square::Beach).collect();
    assert_eq!(beaches, BEACHES);
    for (side, at) in beaches.into_iter().enumerate() {
        assert_eq!(at / 8, side);
        assert_eq!(district(at).count(), 0);
        assert!(price(at) > 0);
    }
    for d in 0..8 {
        assert!((0..STOPS).filter(|&i| square(i) == Square::City(d)).count() >= 2);
    }
}

#[test]
fn each_level_costs_and_earns_more_than_the_one_before() {
    for at in (0..STOPS).filter(|&i| matches!(square(i), Square::City(_))) {
        let mut g = Game::new(3).unwrap();
        let (mut value, mut step, mut rent) = (0, 0, 0);
        for level in 1..=MAX_LEVEL {
            own(&mut g, 0, at, level);
            let v = g.plots[at].value(at);
            assert!(v - value >= step && g.rent(at) > rent, "{at} {level}");
            (value, step, rent) = (v, v - value, g.rent(at));
        }
    }
}

#[test]
fn a_first_lap_buys_up_to_two_houses_and_later_laps_three() {
    let mut g = Game::new(3).unwrap();
    land(&mut g, 3);
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, 2, 3, HOUSE2]);
    for (choice, level) in [(1, 1), (3, 2), (HOUSE2, 3)] {
        let mut b = g.clone();
        let r = choose(&mut b, choice);
        assert_eq!(b.plots[3], Plot { owner: Some(0), level });
        assert_eq!(r.amount, b.plots[3].value(3));
        assert_eq!((b.worth(0), b.score(0)), (START_CASH, QUAYS_BUILD_SCORE));
    }
    let mut g = Game::new(3).unwrap();
    land(&mut g, 5);
    choose(&mut g, 2);
    others(&mut g);
    assert!(!g.players[0].lapped);
    g.players[0].at = 30;
    assert_eq!(roll(&mut g, pair(2, 3)).amount, SALARY);
    assert!(g.players[0].lapped);
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, 2, 3, HOUSE2, HOUSE3]);
    assert_eq!(choose(&mut g, HOUSE3).action, Action::Develop);
    assert_eq!(g.plots[3].level, 4);
}

#[test]
fn an_owner_picks_a_level_keeps_or_sells_and_no_choice_repeats_a_result() {
    for (level, expect) in [
        (1, &[1, 2, HOUSE2, HOUSE3, KEEP][..]),
        (2, &[1, 2, HOUSE3, KEEP]),
        (3, &[1, 2, KEEP]),
        (4, &[1, 2, KEEP]),
        (5, &[1, 2]),
    ] {
        let mut g = Game::new(3).unwrap();
        g.players[0].cash = 20_000_000;
        g.players[0].lapped = true;
        own(&mut g, 0, 3, level);
        land(&mut g, 3);
        assert_eq!(g.choices().collect::<Vec<_>>(), expect, "level {level}");
        let ends: Vec<_> = g
            .choices()
            .map(|c| {
                let mut b = g.clone();
                choose(&mut b, c);
                b
            })
            .collect();
        for (i, a) in ends.iter().enumerate() {
            assert!(ends[i + 1..].iter().all(|b| a != b));
        }
        if level < MAX_LEVEL {
            let up = &ends[0];
            assert_eq!(up.plots[3].level, level + 1);
            assert_eq!(up.worth(0), g.worth(0));
            assert_eq!(ends.last().unwrap().plots, g.plots);
        }
    }
}

#[test]
fn a_hotel_needs_three_houses_from_an_earlier_visit() {
    for level in 0..=3 {
        for cash in [START_CASH, 90_000_000] {
            let mut g = Game::new(3).unwrap();
            g.players[0].cash = cash;
            g.players[0].lapped = true;
            if level > 0 {
                own(&mut g, 0, 3, level);
            }
            land(&mut g, 3);
            for c in g.choices() {
                let mut b = g.clone();
                choose(&mut b, c);
                assert!(b.plots[3].level < MAX_LEVEL, "{c} from {level}");
            }
        }
    }
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 3, 3);
    land(&mut g, 3);
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, 2], "the third house waits for Start");
    assert_eq!(g.offer(1).unwrap().action, Action::Skip);
}

#[test]
fn an_upgrade_costs_the_difference_and_needs_the_cash() {
    for (level, choice, to) in [(1, HOUSE2, 3), (1, HOUSE3, 4), (2, HOUSE3, 4), (4, 1, 5)] {
        let mut g = Game::new(3).unwrap();
        g.players[0].lapped = true;
        own(&mut g, 0, 21, level);
        let built = Plot { owner: Some(0), level: to };
        let cost = built.value(21) - g.plots[21].value(21);
        g.players[0].cash = cost;
        land(&mut g, 21);
        let mut poor = g.clone();
        poor.players[0].cash -= 1;
        assert!(poor.offer(choice).is_none_or(|r| r.action == Action::Skip));
        let r = choose(&mut g, choice);
        assert_eq!((r.action, r.amount, g.players[0].cash), (Action::Upgrade, cost, 0));
        assert_eq!(g.plots[21], built);
    }
}

#[test]
fn selling_returns_three_quarters_of_everything_invested() {
    for level in 1..=MAX_LEVEL {
        let mut g = Game::new(3).unwrap();
        own(&mut g, 0, 3, level);
        let value = g.plots[3].value(3);
        land(&mut g, 3);
        assert_eq!(choose(&mut g, 2).amount, value * 3 / 4);
        assert_eq!(g.plots[3], Plot::default());
        assert_eq!(g.players[0].cash, START_CASH + value * 3 / 4);
    }
}

#[test]
fn a_beach_is_bought_kept_or_sold_and_its_rent_grows_with_every_beach() {
    let mut g = Game::new(3).unwrap();
    g.players[0].lapped = true;
    land(&mut g, 7);
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, 2]);
    assert_eq!(choose(&mut g, 1).action, Action::Buy);
    assert_eq!((g.plots[7], g.beaches(0)), (Plot { owner: Some(0), level: 1 }, 1));
    assert_eq!(g.worth(0), START_CASH);
    let mut last = g.rent(7);
    assert!(last > 0);
    for at in [13, 19] {
        own(&mut g, 0, at, 1);
        assert!(g.rent(7) > last);
        assert_eq!(g.rent(7), g.rent(at));
        last = g.rent(7);
    }
    others(&mut g);
    land(&mut g, 7);
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, 2]);
    assert_eq!(g.offer(1).unwrap().action, Action::Skip);
    assert_eq!(choose(&mut g, 2).action, Action::Sell);
    assert_eq!(g.beaches(0), 2);
}

#[test]
fn a_beach_never_hosts_the_festival_but_takes_a_flight() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 7, 1);
    own(&mut g, 1, 13, 1);
    let mut f = g.clone();
    land(&mut f, FESTIVAL);
    assert_eq!(f.choices().collect::<Vec<_>>(), [1]);
    assert_eq!(f.bot(), 1);
    land(&mut g, AIRPORT);
    assert!(g.offer(FLY + 7).is_some());
    assert!(g.offer(FLY + 19).is_some());
    assert!(g.offer(FLY + 13).is_some());
}

#[test]
fn a_beach_costs_more_to_take_over_and_the_fourth_wins_at_once() {
    let mut g = Game::new(7).unwrap();
    for at in [7, 13, 19] {
        own(&mut g, 0, at, 1);
    }
    own(&mut g, 1, 26, 1);
    assert!(g.takeover(26) > 2 * price(26));
    g.players[0].cash = g.rent(26) + g.takeover(26);
    land(&mut g, 26);
    let paid = g.offer(TAKEOVER).unwrap().amount;
    let mut pass = g.clone();
    choose(&mut pass, 1);
    assert!(!pass.over());
    choose(&mut g, TAKEOVER);
    assert_eq!((g.victory(), g.winners()), (Some((0, Win::Beaches)), 1));
    assert_eq!(g.players[1].cash, START_CASH + paid);
    assert_eq!(g.score(0), QUAYS_BUILD_SCORE + QUAYS_WIN_SCORE);
    assert_eq!(g.apply(g.turn(), 0, pair(1, 1)), Err(Error::Over));

    let mut g = Game::new(3).unwrap();
    for at in [7, 13, 26] {
        own(&mut g, 0, at, 1);
    }
    land(&mut g, 19);
    choose(&mut g, 1);
    assert_eq!((g.beaches(0), g.victory()), (4, Some((0, Win::Beaches))));
}

#[test]
fn progress_prefers_the_more_developed_of_two_equally_close_sides() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, BEACHES[0], 1);
    assert_eq!(g.best_line(0), (1, 6));
    own(&mut g, 0, 9, 2);
    assert_eq!(g.best_line(0), (1, 5));
    own(&mut g, 0, 1, 2);
    assert_eq!(g.best_line(0), (2, 6));
}

#[test]
fn a_side_needs_a_house_in_every_city_and_its_beach() {
    for (side, last) in [(0, 6), (1, 15), (2, 23), (3, 31)] {
        let mut g = Game::new(3).unwrap();
        fill(&mut g, 0, side);
        let total = g.best_line(0).1;
        assert_eq!(g.best_line(0), (total, total));
        own(&mut g, 0, last, 1);
        assert_eq!(g.best_line(0), (total - 1, total));
        let mut kept = g.clone();
        land(&mut kept, last);
        choose(&mut kept, KEEP);
        assert_eq!(kept.victory(), None, "land alone never wins");
        land(&mut g, last);
        assert_eq!(choose(&mut g, 1).action, Action::Upgrade);
        assert_eq!(g.victory(), Some((0, Win::Line)));

        let mut g = Game::new(3).unwrap();
        fill(&mut g, 0, side);
        g.plots[BEACHES[side]] = Plot::default();
        own(&mut g, 0, last, 2);
        land(&mut g, last);
        choose(&mut g, 1);
        assert_eq!(g.victory(), None, "the beach is part of the side");
        others(&mut g);
        land(&mut g, BEACHES[side]);
        choose(&mut g, 1);
        assert_eq!(g.victory(), Some((0, Win::Line)));

        let mut g = Game::new(3).unwrap();
        fill(&mut g, 0, side);
        g.plots[last] = Plot::default();
        let mut bare = g.clone();
        land(&mut bare, last);
        choose(&mut bare, 1);
        assert_eq!(bare.victory(), None);
        land(&mut g, last);
        choose(&mut g, 3);
        assert_eq!(g.victory(), Some((0, Win::Line)));
    }
}

#[test]
fn a_won_side_lights_only_where_every_city_has_a_house() {
    let mut g = Game::new(5).unwrap();
    fill(&mut g, 2, 0);
    fill(&mut g, 2, 1);
    own(&mut g, 2, 1, 1);
    assert!((0..STOPS).all(|at| !g.winning(at)));
    g.victor = Some((2, Win::Line));
    for at in 0..STOPS {
        assert_eq!(g.winning(at), at / 8 == 1 && price(at) > 0, "{at}");
    }
    g.victor = Some((0, Win::Line));
    assert!((0..STOPS).all(|at| !g.winning(at)));
    assert!(!g.winning(STOPS));
}

#[test]
fn a_side_without_its_beach_stays_dark_and_beaches_need_no_house() {
    let mut g = Game::new(5).unwrap();
    for side in 0..4 {
        fill(&mut g, 2, side);
    }
    g.plots[BEACHES[0]] = Plot::default();
    g.victor = Some((2, Win::Line));
    assert!((0..8).all(|at| !g.winning(at)));
    assert!(g.winning(9));
    own(&mut g, 2, BEACHES[0], 1);
    g.victor = Some((2, Win::Beaches));
    for at in 0..STOPS {
        assert_eq!(g.winning(at), BEACHES.contains(&at), "{at}");
    }
}

#[test]
fn colour_groups_double_rent_but_never_win() {
    let mut g = Game::new(3).unwrap();
    for at in [9, 11, 17, 18, 25, 27, 29] {
        own(&mut g, 0, at, 2);
    }
    assert_eq!((g.groups(0), g.rent(9)), (3, 2 * price(9)));
    let mut bare = g.clone();
    land(&mut bare, 31);
    choose(&mut bare, 1);
    assert_eq!((bare.groups(0), bare.rent(31)), (3, 2 * (price(31) / 3)));
    others(&mut bare);
    land(&mut bare, 31);
    choose(&mut bare, 1);
    assert_eq!((bare.groups(0), bare.victory()), (4, None));
    own(&mut g, 1, 31, 2);
    land(&mut g, 31);
    choose(&mut g, TAKEOVER);
    assert_eq!((g.groups(0), g.victory()), (4, None));
    assert!(!g.over());
}

#[test]
fn closing_ranks_by_wealth_without_touching_the_history_or_a_win() {
    let mut g = Game::new(7).unwrap();
    own(&mut g, 2, 31, 3);
    g.players[1].cash += 1;
    g.players[2].cash -= 1;
    assert_eq!((g.leaders(), g.winners()), (4, 0));
    roll(&mut g, pair(1, 2));
    let before = g.clone();
    g.close();
    assert!(g.over() && g.roll().is_none());
    assert_eq!((g.plies(), g.winners(), g.leaders()), (1, 4, 4));
    assert_eq!((g.players, g.plots), (before.players, before.plots));
    let end = g.clone();
    g.close();
    assert_eq!(g, end);

    let mut g = Game::new(3).unwrap();
    g.victor = Some((0, Win::Beaches));
    g.players[1].cash *= 9;
    g.close();
    assert_eq!((g.winners(), g.leaders()), (1, 1));
}

#[test]
fn only_a_room_stops_at_the_safety_limit() {
    for mask in [3, 7, 15] {
        let mut local = Game::new(mask).unwrap();
        let mut room = Game::room(mask).unwrap();
        local.plies = QUAYS_MAX_PLIES - 1;
        local.roll = Some(pair(1, 1));
        room.plies = local.plies;
        room.roll = local.roll;
        choose(&mut local, 1);
        choose(&mut room, 1);
        assert!(!local.over() && room.over());
        assert_eq!(room.apply(room.turn(), 0, pair(1, 1)), Err(Error::Over));
        roll(&mut local, pair(1, 2));
        assert_eq!(local.plies(), QUAYS_MAX_PLIES + 1);
    }
    let long = [0; QUAYS_MAX_PLIES as usize + 1];
    assert!(Game::replay(3, &long[..long.len().div_ceil(2)], &long).is_none());
}

#[test]
fn a_very_long_game_caps_the_score_and_never_overflows_cash() {
    let most = proto::QUAYS_MAX_SCORE - QUAYS_WIN_SCORE;
    let mut g = Game::new(3).unwrap();
    g.players[0].score = most - 10;
    g.players[1].score = most;
    g.players[0].cash = u32::MAX - 5;
    g.players[1].cash = u32::MAX - 5;
    own(&mut g, 1, 3, 4);
    land(&mut g, 3);
    choose(&mut g, TAKEOVER);
    assert_eq!((g.score(0), g.score(1)), (most, most));
    assert_eq!((g.players[1].cash, g.worth(1)), (u32::MAX, u32::MAX));
    g.players[1].at = 30;
    roll(&mut g, pair(1, 1));
    choose(&mut g, 1);
    g.players[0].cash = u32::MAX;
    land(&mut g, 0);
    choose(&mut g, 1);
    own(&mut g, 0, 5, 5);
    assert_eq!((g.players[0].cash, g.worth(0)), (u32::MAX, u32::MAX));
    g.close();
    assert_eq!(g.score(0).max(g.score(1)), proto::QUAYS_MAX_SCORE);
}

#[test]
fn a_bot_takes_a_win_and_blocks_a_rival_one_step_away() {
    let mut g = Game::new(3).unwrap();
    fill(&mut g, 0, 0);
    own(&mut g, 0, 6, 1);
    g.players[0].cash = price(6);
    land(&mut g, 6);
    choose_bot(&mut g);
    assert_eq!(g.victory(), Some((0, Win::Line)));

    let mut g = Game::new(3).unwrap();
    for at in [7, 13, 19] {
        own(&mut g, 0, at, 1);
    }
    own(&mut g, 1, 26, 1);
    g.players[0].cash = g.rent(26) + g.takeover(26);
    land(&mut g, 26);
    assert_eq!(g.bot(), TAKEOVER);

    let mut g = Game::new(3).unwrap();
    for at in [7, 13, 19] {
        own(&mut g, 1, at, 1);
    }
    let mut open = g.clone();
    open.players[0].cash = price(26);
    land(&mut open, 26);
    assert_eq!(open.bot(), 1);
    land(&mut g, AIRPORT);
    blocks(g);

    let mut g = Game::new(3).unwrap();
    for at in [7, 13, 19] {
        own(&mut g, 1, at, 1);
    }
    g.players[0].cash = g.rent(7) + g.takeover(7) + 100_000;
    land(&mut g, 7);
    assert_eq!(g.bot(), TAKEOVER);
}

fn blocks(mut g: Game) {
    assert_eq!(g.beaches(1), 3);
    assert_eq!(choose_bot(&mut g).action, Action::Flight);
    others(&mut g);
    roll(&mut g, pair(1, 2));
    choose_bot(&mut g);
    assert_eq!((g.beaches(0), g.victory()), (1, None), "the rival still needs a takeover or two visits");
}

fn choose_bot(g: &mut Game) -> Receipt {
    let c = g.bot();
    choose(g, c)
}

#[test]
fn a_bot_builds_with_spare_cash_but_keeps_a_reserve() {
    let mut g = Game::new(3).unwrap();
    land(&mut g, 3);
    assert_eq!(choose_bot(&mut g).action, Action::Develop);
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 31, 4);
    g.players[0].lapped = true;
    g.players[0].cash = 700_000;
    land(&mut g, 31);
    assert_eq!(g.bot(), KEEP);
    g.players[0].cash = 9_000_000;
    assert_eq!(g.bot(), 1);
}

#[test]
fn the_special_squares_stand_where_the_harbour_puts_them() {
    assert_eq!((AIRPORT, ISLE, FESTIVAL), (4, 12, 20));
    assert_eq!(square(AIRPORT), Square::Airport);
    assert_eq!(square(ISLE), Square::Isle);
    assert_eq!(square(FESTIVAL), Square::Festival);
    for at in [8, 16, 24, 28] {
        assert_eq!(square(at), Square::Chance);
    }
    for at in [10, 30] {
        assert_eq!(square(at), Square::Tax);
    }
}

#[test]
fn every_fortune_pays_or_charges_its_own_amount() {
    for at in [8, 16, 24, 28] {
        for (event, action, amount) in [
            (0, Action::Reward, 250_000),
            (1, Action::Reward, 150_000),
            (2, Action::Fee, 80_000),
            (3, Action::Reward, 160_000),
            (4, Action::Fee, 150_000),
            (5, Action::Reward, 300_000),
        ] {
            let mut g = Game::new(3).unwrap();
            own(&mut g, 0, 5, 3);
            own(&mut g, 0, 7, 1);
            g.players[0].at = at - 2;
            roll(&mut g, Roll::new(event * 36).unwrap());
            let r = choose(&mut g, 1);
            assert_eq!((r.action, r.amount, r.sold), (action, amount, 0));
            let cash = if action == Action::Fee { START_CASH - amount } else { START_CASH + amount };
            assert_eq!(g.players[0].cash, cash);
        }
    }
}

#[test]
fn a_debt_sells_the_fewest_lots_and_pays_only_what_the_player_can_raise() {
    let mut g = Game::new(3).unwrap();
    g.players[0].cash = 0;
    for (at, level) in [(1, 1), (2, 1), (7, 1), (31, 1), (29, 3)] {
        own(&mut g, 0, at, level);
    }
    own(&mut g, 1, 21, 2);
    let rent = g.rent(21);
    assert_eq!(rent, 270_000);
    land(&mut g, 21);
    let r = choose(&mut g, 1);
    assert_eq!((r.amount, r.sold, r.sold_plots), (rent, 1, 1 << 29));
    let left: Vec<_> = g.holdings(0).map(|(i, _)| i).collect();
    assert_eq!(left, [1, 2, 7, 31]);
    assert_eq!(g.players[0].cash, price(29) * 3 * 3 / 4 - rent);

    let mut g = Game::new(3).unwrap();
    g.players[0].cash = 10;
    own(&mut g, 0, 1, 1);
    own(&mut g, 0, 2, 1);
    own(&mut g, 1, 31, MAX_LEVEL);
    land(&mut g, 31);
    let r = choose(&mut g, 1);
    assert_eq!((r.amount, r.sold, r.sold_plots), (180_010, 2, 0b110));
    assert_eq!((g.players[0].cash, g.worth(0), g.holdings(0).count()), (0, 0, 0));
    assert_eq!(g.players[1].cash, START_CASH + 180_010);
}

#[test]
fn a_price_outside_the_board_is_zero() {
    let g = Game::new(3).unwrap();
    for at in [STOPS, usize::MAX] {
        assert_eq!((g.rent(at), g.takeover(at)), (0, 0));
    }
}

#[test]
fn a_beach_owner_calls_the_crew_boat_to_lots_on_the_same_shore() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 13, 1);
    own(&mut g, 0, 7, 1);
    for (at, level) in [(5, 5), (9, 1), (11, 3), (14, 4), (17, 1)] {
        own(&mut g, 0, at, level);
    }
    let mut early = g.clone();
    land(&mut early, FESTIVAL);
    let crew = |g: &Game| g.choices().filter(|&c| c >= CREW).map(|c| c - CREW).collect::<Vec<_>>();
    assert_eq!(crew(&early), [9], "the third house and the hotel wait for Start");
    g.players[0].lapped = true;
    let mut dry = g.clone();
    dry.plots[13].owner = Some(1);
    land(&mut dry, FESTIVAL);
    assert_eq!(crew(&dry), [], "another player's beach brings no boat");
    land(&mut g, FESTIVAL);
    assert_eq!(crew(&g), [9, 11, 14]);
    assert!(g.offer(1).is_some() && g.offer(HOST + 9).is_some());
    for at in [9usize, 11, 14] {
        let mut b = g.clone();
        let level = g.plots[at].level + 1;
        let cost = Plot { owner: Some(0), level }.value(at) - g.plots[at].value(at);
        let r = choose(&mut b, CREW + at as u8);
        assert_eq!((r.action, r.from, r.at, r.amount), (Action::Upgrade, FESTIVAL, at, cost));
        assert_eq!(b.plots[at].level, level);
        assert_eq!((b.players[0].cash, b.players[0].at), (START_CASH - cost, FESTIVAL));
        assert_eq!((b.score(0), b.festival()), (QUAYS_BUILD_SCORE, None));
        g.players[0].cash = cost - 1;
        assert!(g.offer(CREW + at as u8).is_none());
        g.players[0].cash = START_CASH;
    }
    let mut air = Game::new(3).unwrap();
    air.players[0].lapped = true;
    own(&mut air, 0, 7, 1);
    own(&mut air, 0, 6, 1);
    land(&mut air, AIRPORT);
    assert!(crew(&air).is_empty());
}

#[test]
fn the_crew_boat_can_finish_a_side_and_a_bot_calls_it() {
    let mut g = Game::new(3).unwrap();
    fill(&mut g, 0, 1);
    own(&mut g, 0, 9, 1);
    land(&mut g, FESTIVAL);
    assert_eq!(g.bot(), CREW + 9);
    choose_bot(&mut g);
    assert_eq!(g.victory(), Some((0, Win::Line)));

    let mut g = Game::new(3).unwrap();
    fill(&mut g, 0, 1);
    own(&mut g, 0, 9, 1);
    g.plots[14] = Plot::default();
    land(&mut g, FESTIVAL);
    assert_eq!(g.bot(), CREW + 9, "one step closer to a win beats the festival");
}

#[test]
fn every_code_is_refused_outside_its_own_square() {
    for at in 0..STOPS {
        for owner in [None, Some(0), Some(1)] {
            let mut g = Game::new(3).unwrap();
            g.players[0].cash = 50_000_000;
            g.players[0].lapped = true;
            for i in (0..STOPS).filter(|&i| price(i) > 0) {
                g.plots[i] = Plot { owner, level: u8::from(owner.is_some()) };
            }
            g.players[0].at = at;
            g.roll = Some(pair(1, 1));
            let top = match square(at) {
                Square::City(_) | Square::Beach => 1..=KEEP,
                Square::Festival => 1..=u8::MAX,
                Square::Airport | Square::Chance => 1..=CREW - 1,
                Square::Isle => 1..=2,
                _ => 1..=1,
            };
            let offered: Vec<u8> = g.choices().collect();
            assert!(offered.contains(&1));
            for c in 0..=u8::MAX {
                let mut b = g.clone();
                let done = b.apply(0, c, pair(1, 1));
                assert_eq!(done.is_ok(), offered.contains(&c), "{at} {owner:?} {c}");
                if let Err(e) = done {
                    assert_eq!((e, &b), (Error::Invalid, &g));
                } else {
                    let odd = square(at) == Square::Festival && (2..HOST).contains(&c)
                        || square(at) == Square::Festival && (FLY..CREW).contains(&c)
                        || matches!(square(at), Square::Airport | Square::Chance) && (2..FLY).contains(&c);
                    assert!(top.contains(&c) && !odd, "{at} {owner:?} {c}");
                }
            }
        }
    }
}

#[test]
fn walking_past_start_pays_half_a_million_and_flying_pays_nothing() {
    assert_eq!(SALARY, 500_000);
    for at in [AIRPORT, 8, 16, 24, 28] {
        let mut g = Game::new(3).unwrap();
        land(&mut g, at);
        choose(&mut g, FLY + 3);
        others(&mut g);
        let r = roll(&mut g, pair(1, 2));
        assert_eq!((r.action, r.from, r.at, r.amount), (Action::Fly, at, 3, 0));
        assert_eq!(g.players[0].cash, START_CASH - AIR_FARE);
        assert!(!g.players[0].lapped && g.offer(HOUSE3).is_none());
    }
}

#[test]
fn a_fortune_can_be_traded_for_a_flight() {
    for at in [8, 16, 24, 28] {
        for event in 0..6 {
            let mut g = Game::new(3).unwrap();
            own(&mut g, 1, 9, MAX_LEVEL);
            own(&mut g, 1, 11, 4);
            own(&mut g, 1, 13, 1);
            own(&mut g, 0, 15, MAX_LEVEL);
            g.players[0].at = at - 2;
            roll(&mut g, Roll::new(event * 36).unwrap());
            let flights: Vec<_> = g.choices().filter(|&c| c != 1).map(|c| usize::from(c - FLY)).collect();
            let open: Vec<_> = (0..STOPS).filter(|&i| price(i) > 0 && i != 9).collect();
            assert_eq!(flights, open, "every lot but a rival hotel, and never Start");
            let mut poor = g.clone();
            poor.players[0].cash = AIR_FARE - 1;
            assert_eq!(poor.choices().collect::<Vec<_>>(), [1]);
            let r = choose(&mut g, FLY + 11);
            assert_eq!((r.action, r.from, r.at, r.amount), (Action::Flight, at, 11, AIR_FARE));
            assert_eq!(g.players[0].cash, START_CASH - AIR_FARE);
        }
    }
}

#[test]
fn a_flight_to_a_rival_owes_rent_and_decides_the_takeover_on_arrival() {
    for at in [13, 11] {
        let mut g = Game::new(3).unwrap();
        own(&mut g, 1, at, 1);
        land(&mut g, 28);
        choose(&mut g, FLY + at as u8);
        others(&mut g);
        roll(&mut g, pair(1, 2));
        assert_eq!(g.choices().collect::<Vec<_>>(), [1, TAKEOVER]);
        let rent = g.rent(at);
        let mut raid = g.clone();
        let r = choose(&mut raid, TAKEOVER);
        assert_eq!((r.action, r.amount), (Action::Takeover(1), rent + g.takeover(at)));
        assert_eq!(raid.plots[at].owner, Some(0));
        g.players[0].cash = rent + g.takeover(at) - 1;
        assert_eq!(g.choices().collect::<Vec<_>>(), [1]);
        assert_eq!(choose(&mut g, 1).action, Action::Rent(1));
    }
    let mut g = Game::new(3).unwrap();
    own(&mut g, 1, 11, 4);
    land(&mut g, AIRPORT);
    choose(&mut g, FLY + 11);
    others(&mut g);
    own(&mut g, 1, 11, MAX_LEVEL);
    roll(&mut g, pair(1, 2));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1], "a hotel built meanwhile only takes rent");
}

#[test]
fn flights_from_fortunes_and_to_rivals_replay_exactly() {
    let mut seed = 0x1234_5678_9abc_def1u64;
    let (mut traded, mut raids) = (0, 0);
    for n in 0..30 {
        let mask = [3, 7, 15][n % 3];
        let mut g = Game::room(mask).unwrap();
        let (mut rolls, mut choices) = (Vec::new(), Vec::new());
        while !g.over() {
            let next = Roll::new(draw(&mut seed, ROLLS)).unwrap();
            let choice = g.bot();
            if choice == 0 {
                rolls.push(next.index());
            }
            choices.push(choice);
            let r = g.apply(g.turn(), choice, next).unwrap();
            let trade = r.action == Action::Flight && square(r.from) == Square::Chance;
            let raid = r.action == Action::Fly && g.plots[r.at].owner.is_some_and(|o| o != r.seat);
            traded += usize::from(trade);
            raids += usize::from(raid);
            if trade || raid || g.over() {
                assert_eq!(Game::replay(mask, &rolls, &choices), Some((g.clone(), Some(r))));
            }
        }
    }
    assert!(traded > 0 && raids > 0, "{traded} {raids}");
}

#[test]
fn a_bot_flies_from_a_fortune_to_win_or_block() {
    let mut g = Game::new(3).unwrap();
    for at in [7, 13, 19] {
        own(&mut g, 0, at, 1);
    }
    let mut block = g.clone();
    for at in [7, 13, 19] {
        own(&mut block, 1, at, 1);
    }
    own(&mut g, 1, 26, 1);
    land(&mut g, 16);
    assert_eq!(g.bot(), FLY + 26, "a rival beach that wins");
    land(&mut block, 16);
    blocks(block);
    let mut calm = Game::new(3).unwrap();
    calm.players[0].cash = 200_000;
    land(&mut calm, 16);
    assert_eq!(calm.bot(), 1);
}

#[test]
fn a_single_sale_that_covers_the_bill_spares_two_smaller_lots() {
    let mut g = Game::new(3).unwrap();
    g.players[0].cash = 0;
    for at in [1, 2, 25, 31] {
        own(&mut g, 0, at, 1);
    }
    own(&mut g, 1, 6, 2);
    land(&mut g, 6);
    let r = choose(&mut g, 1);
    assert_eq!((r.amount, r.sold, r.sold_plots), (150_000, 1, 1 << 25));
    assert_eq!(g.holdings(0).map(|(i, _)| i).collect::<Vec<_>>(), [1, 2, 31]);
}

#[test]
fn the_published_prices_and_rents_match_every_building_level_and_beach_count() {
    let mut g = Game::new(3).unwrap();
    for (i, (capital, rent)) in [(150, 50), (300, 150), (450, 250), (600, 400), (900, 650)].into_iter().enumerate() {
        own(&mut g, 0, 6, i as u8 + 1);
        assert_eq!((g.plots[6].value(6), g.rent(6)), (capital * 1_000, rent * 1_000));
    }
    for (at, rent) in BEACHES.into_iter().zip([50, 100, 200, 400]) {
        own(&mut g, 0, at, 1);
        assert_eq!((price(at), g.rent(at)), (200_000, rent * 1_000));
    }
}

#[test]
fn a_vacant_plot_previews_the_next_rent_without_changing_the_game() {
    let mut g = Game::new(15).unwrap();
    own(&mut g, 0, 2, 1);
    own(&mut g, 0, 3, 1);
    own(&mut g, 0, 7, 1);
    for at in [1, 5, 13] {
        let mut bought = g.clone();
        land(&mut bought, at);
        assert_eq!(choose(&mut bought, 1).action, Action::Buy);
        assert_eq!(g.purchase_rent(at), bought.rent(at));
        assert_eq!(g.rent(at), 0);
    }
    for at in [0, 2, 7, STOPS] {
        assert_eq!(g.purchase_rent(at), 0);
    }
}
