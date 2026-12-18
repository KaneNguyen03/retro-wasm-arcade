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
fn everyone_leaves_from_start_and_leads_the_same_number_of_rounds() {
    for mask in [0, 1, 2, 4, 8, 17, 255] {
        assert!(Game::new(mask).is_none())
    }
    for mask in 3u8..16 {
        if mask.count_ones() < 2 {
            continue;
        }
        let mut g = Game::new(mask).unwrap();
        let mut order = [0; QUAYS_SEATS];
        let mut first = [0; QUAYS_SEATS];
        for (i, s) in g.seats().enumerate() {
            order[i] = s;
            assert_eq!((g.players[s].at, g.players[s].cash), (0, 2_000_000));
        }
        let order = &mut order[..mask.count_ones() as usize];
        for round in 1..=QUAYS_ROUNDS {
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
        assert!(g.over());
        for s in g.seats() {
            assert_eq!(first[s], QUAYS_ROUNDS / order.len() as u8)
        }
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
    for choice in [0, 2, 3, 255] {
        let before = g.clone();
        assert_eq!(g.apply(1, choice, pair(2, 3)), Err(Error::Invalid));
        assert_eq!(before, g);
    }
    choose(&mut g, 1);
    assert_eq!(g.plots[5], Plot::default());
}

#[test]
fn buy_build_upgrade_then_sell_for_three_quarters_of_cost() {
    let mut g = Game::new(3).unwrap();
    let r = roll(&mut g, pair(1, 2));
    assert_eq!(r.action, Action::Move);
    assert_eq!(r.at, 3);
    assert_eq!(g.offer(2).unwrap().action, Action::Skip);
    assert_eq!(choose(&mut g, 3).action, Action::Develop);
    assert_eq!(
        g.plots[3],
        Plot {
            owner: Some(0),
            level: 2
        }
    );
    assert_eq!((g.worth(0), g.score(0)), (START_CASH, 40));
    g.players[1].at = 5;
    roll(&mut g, pair(1, 2));
    choose(&mut g, 1);
    roll(&mut g, pair(4, 4));
    choose(&mut g, 1);
    g.players[0].at = 0;
    roll(&mut g, pair(1, 2));
    assert_eq!(choose(&mut g, 1).action, Action::Upgrade);
    assert_eq!(g.plots[3].level, 3);
    g.players[0].at = 0;
    roll(&mut g, pair(1, 2));
    assert_eq!(g.offer(1).unwrap().action, Action::Skip);
    assert_eq!(choose(&mut g, 2).amount, price(3) * 3 * 3 / 4);
    assert_eq!(g.plots[3], Plot::default());
    assert_eq!(g.score(0), 80);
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
    g.plots[31] = Plot {
        owner: Some(0),
        level: 1,
    };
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
    for target in [0, 4, 8, 10, 16, 24, 30] {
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
    for n in 0..240 {
        let mask = [3, 7, 15, 9, 11, 14][n % 6];
        let mut g = Game::new(mask).unwrap();
        let mut rolls = [0; 48];
        let mut choices = [0; 96];
        while !g.over() {
            let r = Roll::new((n + g.plies() as usize * 31) % ROLLS).unwrap();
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
                || g.plies() as u32 == 2 * QUAYS_ROUNDS as u32 * mask.count_ones()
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
    g.players[0].at = 5;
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
    g.players[0].at = 4;
    roll(&mut g, pair(2, 2));
    assert_eq!(g.players[0].stuck, ISLE_TRIES);
    choose(&mut g, 1);
    others(&mut g);
    roll(&mut g, pair(3, 3));
    assert_eq!((g.players[0].at, g.players[0].stuck), (ISLE + 6, 0));

    let mut g = Game::new(3).unwrap();
    g.players[0].at = 5;
    roll(&mut g, pair(1, 2));
    let r = choose(&mut g, 2);
    assert_eq!((r.action, r.amount), (Action::Ferry, FERRY_FARE));
    assert_eq!((g.players[0].cash, g.players[0].stuck), (START_CASH - FERRY_FARE, 0));
    others(&mut g);
    roll(&mut g, pair(1, 2));
    assert_eq!(g.players[0].at, ISLE + 3);

    let mut g = Game::new(3).unwrap();
    g.players[0].at = 5;
    g.players[0].cash = FERRY_FARE - 1;
    roll(&mut g, pair(1, 2));
    assert!(g.offer(2).is_none());
}

#[test]
fn the_festival_multiplies_one_lot_and_grows_when_hosted_there_again() {
    let mut g = Game::new(3).unwrap();
    g.players[0].at = 14;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1]);
    assert_eq!(choose(&mut g, 1).amount, 100_000);

    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 6, 2);
    own(&mut g, 1, 7, 2);
    let base = g.rent(6);
    g.players[0].at = 14;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.choices().collect::<Vec<_>>(), [1, HOST + 6]);
    assert!(g.offer(HOST + 7).is_none());
    let r = choose(&mut g, HOST + 6);
    assert_eq!((r.action, r.from, r.at), (Action::Host, 16, 6));
    assert_eq!((g.festival(), g.rent(6)), (Some((6, 2)), 2 * base));
    for boost in [3u32, 3] {
        g.plies = 0;
        g.players[0].at = 14;
        roll(&mut g, pair(1, 1));
        choose(&mut g, HOST + 6);
        assert_eq!(g.rent(6), boost * base);
    }
    g.plies = 0;
    own(&mut g, 0, 5, 1);
    g.players[0].at = 14;
    roll(&mut g, pair(1, 1));
    choose(&mut g, HOST + 5);
    assert_eq!((g.festival(), g.rent(6)), (Some((5, 2)), base));
    g.plots[5] = Plot::default();
    assert_eq!(g.rent(5), 0);
}

#[test]
fn the_airport_books_a_flight_to_an_open_or_own_lot_for_the_next_turn() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 5, 1);
    own(&mut g, 1, 6, 1);
    g.players[0].at = 22;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.offer(1).unwrap().action, Action::Skip);
    for (choice, ok) in [(FLY, false), (FLY + 5, true), (FLY + 6, false), (FLY + 4, false), (FLY + 24, false), (FLY + 3, true)] {
        assert_eq!(g.offer(choice).is_some(), ok, "{choice}");
    }
    assert!(g.offer(FLY + 32).is_none());
    let r = choose(&mut g, FLY + 3);
    assert_eq!((r.action, r.amount, r.at), (Action::Flight, AIR_FARE, 3));
    assert_eq!(g.players[0].flight, Some(3));
    assert_eq!(g.players[0].cash, START_CASH - AIR_FARE);
    others(&mut g);
    let r = roll(&mut g, pair(6, 6));
    assert_eq!((r.action, r.from, r.at, r.amount), (Action::Fly, 24, 3, SALARY));
    assert_eq!(g.players[0].flight, None);
    assert_eq!(g.offer(1).unwrap().action, Action::Buy);

    let mut g = Game::new(3).unwrap();
    g.players[0].at = 22;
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
    assert_eq!(cost, 4 * price(3));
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
fn a_whole_side_or_three_colour_groups_ends_the_game_at_once() {
    let mut g = Game::new(7).unwrap();
    for at in [1, 2, 3, 5, 6] {
        own(&mut g, 0, at, 1);
    }
    own(&mut g, 1, 7, 1);
    g.players[0].at = 5;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.offer(TAKEOVER).unwrap().action, Action::Takeover(1));
    choose(&mut g, TAKEOVER);
    assert!(g.over());
    assert_eq!((g.victory(), g.winners()), (Some((0, Win::Line)), 1));
    assert_eq!(g.score(0), QUAYS_BUILD_SCORE + QUAYS_WIN_SCORE);
    assert_eq!(g.apply(g.turn(), 0, pair(1, 1)), Err(Error::Over));

    let mut g = Game::new(7).unwrap();
    for at in [1, 2, 3, 13, 14, 15, 29] {
        own(&mut g, 0, at, 1);
    }
    g.players[0].at = 29;
    roll(&mut g, pair(1, 1));
    assert!(!g.over());
    choose(&mut g, 1);
    assert_eq!(g.victory(), Some((0, Win::Triple)));
    assert_eq!(g.winners(), 1);

    let mut g = Game::new(3).unwrap();
    for at in [1, 2, 3, 5, 6, 7] {
        own(&mut g, 0, at, 1);
    }
    g.players[0].at = 22;
    roll(&mut g, pair(1, 1));
    choose(&mut g, 1);
    assert_eq!(g.victory(), None, "only a purchase or takeover ends the game");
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

#[test]
fn a_game_that_ends_early_replays_and_rejects_further_actions() {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    for n in 0..40_000usize {
        let mask = [3, 7, 15][n % 3];
        let mut g = Game::new(mask).unwrap();
        let mut rolls = [0; 48];
        let mut choices = [0; 96];
        while !g.over() {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let r = Roll::new((seed % ROLLS as u64) as usize).unwrap();
            let choice = g.bot();
            assert!(choice == 0 || g.choices().any(|c| c == choice));
            if choice == 0 {
                rolls[g.plies() as usize / 2] = r.index();
            }
            choices[g.plies() as usize] = choice;
            g.apply(g.turn(), choice, r).unwrap();
        }
        let p = g.plies() as usize;
        let (rebuilt, _) = Game::replay(mask, &rolls[..p.div_ceil(2)], &choices[..p]).unwrap();
        assert_eq!(rebuilt, g);
        if g.victory().is_some() {
            assert!(Game::replay(mask, &rolls[..(p + 1).div_ceil(2)], &choices[..p + 1]).is_none());
            return;
        }
    }
    panic!("no early win in 40,000 bot games");
}

#[test]
fn a_bot_never_rehosts_a_festival_already_at_its_peak() {
    let mut g = Game::new(3).unwrap();
    own(&mut g, 0, 6, 1);
    own(&mut g, 0, 5, 2);
    g.players[0].at = 14;
    roll(&mut g, pair(1, 1));
    assert_eq!(g.bot(), HOST + 5);
    g.festival = Some((5, FESTIVAL_MAX));
    assert_eq!(g.bot(), HOST + 6);
    g.plots[6] = Plot::default();
    assert_eq!(g.bot(), 1);
}
