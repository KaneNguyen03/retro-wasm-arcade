//! A game played by people who do not trust each other: every step is one
//! number, a host checks it against the rules before it asks for any chance,
//! and the steps with the chances they used are enough to play the game again.
use super::*;

/// The steps after which a game ends with the turn in play, for whoever is worth
/// most (the later in the order of play, if equal). A safety net for a game that
/// nobody wins: bots need 670 at most in the games measured.
pub const STEP_CAP: u32 = 2_000;

const ROLL: u8 = 0;
const FLY: u8 = 5;
const END: u64 = 1 << 50;
const LUCK: usize = 12;
const OPEN: usize = ROLLS / LUCK;

/// What the active player asks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Roll,
    /// Uses the ticket; nothing leaves the square to the bot's pick.
    Fly(Option<usize>),
    /// A choice of [`Game::choices`], with the aim of a card and the squares
    /// sold for the player's own bill.
    Choose { choice: u8, aim: Aim, sell: u32 },
    /// A duel with the owner of the square ([`Game::duel`]) and both picks of
    /// it, the challenger's and the owner's. The rules never hold one pick
    /// without the other: a host keeps the first to itself until it has the
    /// second, and only then writes this step for the challenger.
    Duel { mine: u8, theirs: u8 },
}

impl Step {
    /// The step as a whole number below 2^50, exact in an `f64`: the choice in
    /// bits 0 to 5, the target and the lot plus one in 6 to 11 and 12 to 17,
    /// the squares to sell in 18 to 49. A duel is choice 6 with the
    /// challenger's pick in bits 6 to 11 and the owner's in 12 to 17; a pick
    /// that is none of the three writes a number that is no step.
    pub fn number(self) -> f64 {
        let spot = |x: Option<usize>| x.map_or(0, |x| x as u64 + 1);
        let (choice, a, b, sell) = match self {
            Step::Roll => (ROLL, 0, 0, 0),
            Step::Fly(target) => (FLY, spot(target), 0, 0),
            Step::Choose { choice, aim, sell } => (choice, spot(aim.target), spot(aim.lot), sell),
            Step::Duel { mine, theirs } => (DUEL, u64::from(mine.min(63)), u64::from(theirs.min(63)), 0),
        };
        (u64::from(choice) | a << 6 | b << 12 | u64::from(sell) << 18) as f64
    }

    /// The step `x` stands for; nothing for a number no step writes.
    pub fn from_number(x: f64) -> Option<Self> {
        let n = x as u64;
        if n as f64 != x || n >= END {
            return None;
        }
        let spot = |shift: u32| match (n >> shift & 63) as usize {
            0 => Some(None),
            s if s <= STOPS => Some(Some(s - 1)),
            _ => None,
        };
        let (choice, aim, sell) = ((n & 63) as u8, Aim { target: spot(6)?, lot: spot(12)? }, (n >> 18) as u32);
        match choice {
            ROLL => (n == 0).then_some(Step::Roll),
            FLY => (aim.lot.is_none() && sell == 0).then_some(Step::Fly(aim.target)),
            DUEL => {
                let pick = |shift: u32| Some((n >> shift & 63) as u8).filter(|p| (STRIKE..=FEINT).contains(p));
                (sell == 0).then_some(Step::Duel { mine: pick(6)?, theirs: pick(12)? })
            }
            _ => Some(Step::Choose { choice, aim, sell }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    Over,
    Turn,
    Invalid,
}

impl Game {
    /// Carries out `step` for `seat`, or refuses it and changes nothing.
    /// `chance` gives a number below its argument. It is asked at most once,
    /// and only for a step that is already accepted: the dice and the card of a
    /// roll (with the charm for passing Start, in a game with charms), the luck
    /// of a contest once its opponent is chosen, or the draw of a duel that
    /// neither the picks nor the charms settle. So a roll that is shown to
    /// everyone never tells how a contest would end.
    ///
    /// Stricter than [`Game::decide`]: a card is aimed only where it may go,
    /// and nobody picks the squares another player sells.
    pub fn apply(&mut self, seat: usize, step: Step, chance: impl FnOnce(usize) -> usize) -> Result<Receipt, Refused> {
        if self.over() {
            return Err(Refused::Over);
        }
        if seat != self.turn {
            return Err(Refused::Turn);
        }
        let done = match step {
            Step::Roll if self.roll.is_none() => self.roll_with(chance(if self.charms { OPEN * CHARMS } else { OPEN })),
            Step::Roll => None,
            Step::Duel { mine, theirs } => self.fight([mine, theirs], chance),
            Step::Fly(to) => self.depart(to),
            Step::Choose { choice, aim, sell } => self.choose(choice, aim, sell, chance),
        };
        let r = done.ok_or(Refused::Invalid)?;
        self.steps += 1;
        if self.steps >= STEP_CAP && self.roll.is_none() && !self.over() {
            self.victor = self.leader().map(|s| (s, Win::Worth));
        }
        Ok(r)
    }

    fn roll_with(&mut self, n: usize) -> Option<Receipt> {
        let charm = Some(n / OPEN).filter(|&c| c < if self.charms { CHARMS } else { 1 })? as u8;
        self.start_with(Roll::new(n % OPEN)?, charm)
    }

    fn fight(&mut self, picks: [u8; 2], chance: impl FnOnce(usize) -> usize) -> Option<Receipt> {
        let owner = self.duel()?;
        let seat = self.turn;
        self.order.iter().position(|&s| s == seat)?;
        let at = self.players[seat].at;
        let charms = [self.players[seat].charm?, self.players[owner].charm?];
        let [mine, theirs] = picks;
        if !picks.iter().all(|p| (STRIKE..=FEINT).contains(p)) {
            return None;
        }
        let (won, by) = if mine != theirs {
            (pick_beats(mine, theirs), Settled::Pick)
        } else if charms[0] != charms[1] {
            (charm_beats(charms[0], charms[1]), Settled::Charm)
        } else {
            (Some(chance(2)).filter(|&n| n < 2)? == 0, Settled::Draw)
        };
        self.players[seat].charm = None;
        self.players[owner].charm = None;
        let (amount, sold) = self.bill(seat, Some(owner), if won { 0 } else { self.duel_rent(at) }, 0);
        let passed = self.pass(seat);
        debug_assert!(passed.is_some(), "a seat that plays is in the order of play");
        let duel = Some(Duel { picks, charms, won, by });
        Some(Receipt { seat, from: at, at, action: Action::Duel(owner), amount, sold, drawn: None, charm: None, duel })
    }

    fn choose(&mut self, choice: u8, aim: Aim, sell: u32, chance: impl FnOnce(usize) -> usize) -> Option<Receipt> {
        let offer = self.offer(choice)?;
        if offer.action != Action::Card {
            return if aim == Aim::default() { self.decide(choice, aim, sell) } else { None };
        }
        let roll = self.roll?;
        let open = self.targets(offer.seat, roll.card());
        let aimed = aim.target.is_none_or(|t| t < STOPS && open >> t & 1 == 1);
        let brought = aim.lot.is_none_or(|i| roll.card() == INVITATION && i < STOPS && self.owns(offer.seat, i));
        if !aimed || !brought || sell != 0 {
            return None;
        }
        if roll.card() == CONTEST && open != 0 {
            let luck = Some(chance(LUCK)).filter(|&n| n < LUCK)?;
            self.roll = Roll::new(usize::from(roll.0) % OPEN + luck * OPEN);
        }
        self.decide(choice, aim, 0)
    }

    /// Who is worth most of those still in the game: the later in the order of play,
    /// if equal.
    pub fn leader(&self) -> Option<usize> {
        let left = self.order.into_iter().filter(|&s| self.alive >> s & 1 == 1);
        left.max_by_key(|&s| self.worth(s))
    }

    /// The step a bot takes for the active player, or for a person who is away.
    /// `picks` are the two picks of a duel, should the bot start one: the host
    /// draws them where no player can work them out, apart from the chances of
    /// the game.
    pub fn bot_step(&self, picks: [u8; 2]) -> Option<Step> {
        if self.over() {
            return None;
        }
        Some(match self.roll {
            Some(_) if self.bot_duels() => Step::Duel { mine: picks[0], theirs: picks[1] },
            Some(_) => Step::Choose { choice: self.bot(), aim: Aim::default(), sell: 0 },
            None if self.flights() != 0 => Step::Fly(None),
            None => Step::Roll,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::vec::Vec;

    const NEVER_ASKED: fn(usize) -> usize = |_| panic!("a refused step asked for chance");

    fn chances(seed: u64) -> impl FnMut(usize) -> usize {
        let mut x = seed;
        move |n| {
            x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (x >> 33) as usize % n
        }
    }
    fn four() -> Game {
        Game::new(4, 0).expect("four seats")
    }
    fn at_card(g: &mut Game, card: usize) {
        g.players[g.turn].at = 7;
        g.roll = Roll::new(1 + card * 36);
    }
    fn main(target: Option<usize>, lot: Option<usize>, sell: u32) -> Step {
        Step::Choose { choice: MAIN, aim: Aim { target, lot }, sell }
    }

    #[test]
    fn every_step_is_one_exact_number_and_no_other_number_is_a_step() {
        let spots = [None, Some(0), Some(31)];
        let mut steps: Vec<Step> = spots.map(Step::Fly).into();
        steps.push(Step::Roll);
        for choice in [MAIN, OTHER, TICKET, TAKEOVER, HOST, HOST + 31] {
            for target in spots {
                for lot in spots {
                    steps.extend([0, 1, 1 << 31, u32::MAX].map(|sell| Step::Choose { choice, aim: Aim { target, lot }, sell }));
                }
            }
        }
        for s in &steps {
            assert_eq!(Step::from_number(s.number()), Some(*s), "{s:?}");
        }
        for bad in [-1.0, 0.5, f64::NAN, f64::INFINITY, END as f64, 64.0, (1u64 << 12) as f64, (1u64 << 18) as f64] {
            assert_eq!(Step::from_number(bad), None, "{bad}");
        }
        for (n, what) in [(1 | 33 << 6, "a target off the board"), (1 | 33 << 12, "a lot off the board"), (5 | 1 << 12, "a flight with a lot"), (5 | 1u64 << 18, "a flight with a sale")] {
            assert_eq!(Step::from_number(n as f64), None, "{what}");
        }
    }

    #[test]
    fn a_refused_step_changes_nothing_and_asks_for_no_chance() {
        let g = four();
        let refuse = |g: &Game, seat, step, why| {
            let mut then = g.clone();
            assert_eq!(then.apply(seat, step, NEVER_ASKED), Err(why), "{step:?}");
            assert_eq!(&then, g);
        };
        refuse(&g, 1, Step::Roll, Refused::Turn);
        refuse(&g, 9, Step::Roll, Refused::Turn);
        refuse(&g, 0, main(None, None, 0), Refused::Invalid);
        refuse(&g, 0, Step::Fly(None), Refused::Invalid);
        refuse(&g, 0, Step::Fly(Some(1)), Refused::Invalid);
        let mut rolled = g.clone();
        rolled.apply(0, Step::Roll, |_| 1).expect("rolls");
        refuse(&rolled, 0, Step::Roll, Refused::Invalid);
        refuse(&rolled, 0, main(Some(1), None, 0), Refused::Invalid);
        refuse(&rolled, 0, main(None, Some(1), 0), Refused::Invalid);
        refuse(&rolled, 0, Step::Choose { choice: 63, aim: Aim::default(), sell: 0 }, Refused::Invalid);
        let mut won = g;
        won.victor = Some((0, Win::Side));
        refuse(&won, 0, Step::Roll, Refused::Over);
    }

    #[test]
    fn a_roll_never_tells_how_a_contest_would_end() {
        let mut g = four();
        g.players[0].at = 4;
        let r = g.apply(0, Step::Roll, |n| {
            assert_eq!(n, 324);
            1 + CONTEST * 36
        });
        assert_eq!((r.map(|r| r.at), g.roll.map(|r| (r.card(), r.luck()))), (Ok(7), Some((CONTEST, 0))));
        assert_eq!(four().apply(0, Step::Roll, |_| 324), Err(Refused::Invalid), "no roll may carry luck");
        for (luck, cash) in [(0, START_CASH + CARD_CASH), (4, START_CASH + CARD_CASH), (5, START_CASH - CARD_CASH), (9, START_CASH - CARD_CASH), (10, START_CASH), (11, START_CASH)] {
            let mut then = g.clone();
            let r = then.apply(0, main(Some(2), None, 0), |n| {
                assert_eq!(n, 12);
                luck
            });
            assert!(r.is_ok());
            assert_eq!(then.players[0].cash, cash, "luck {luck}");
        }
    }

    #[test]
    fn a_card_is_aimed_only_where_it_may_go() {
        let mut g = four();
        g.plots[1] = Plot { owner: Some(1), level: 3 };
        g.plots[17] = Plot { owner: Some(0), level: 2 };
        for (card, good, bad) in [(1, 1, 17), (2, 3, 0), (4, 1, 0), (6, 1, 2), (8, 17, 1)] {
            at_card(&mut g, card);
            assert_eq!(g.clone().apply(0, main(Some(bad), None, 0), NEVER_ASKED), Err(Refused::Invalid), "card {card}");
            assert!(g.clone().apply(0, main(Some(good), None, 0), |_| 0).is_ok(), "card {card}");
            assert_eq!(g.clone().apply(0, main(Some(good), Some(17), 0), NEVER_ASKED), Err(Refused::Invalid), "card {card} brings nobody");
        }
        at_card(&mut g, INVITATION);
        assert_eq!(g.clone().apply(0, main(Some(1), Some(1), 0), NEVER_ASKED), Err(Refused::Invalid), "not a square of the host");
        assert!(g.apply(0, main(Some(1), Some(17), 0), NEVER_ASKED).is_ok());
    }

    #[test]
    fn nobody_picks_what_another_player_sells() {
        let mut g = four();
        g.plots[31] = Plot { owner: Some(0), level: HOTEL };
        for i in [1, 2, 9] {
            g.plots[i] = Plot { owner: Some(1), level: 4 };
        }
        g.players[1].cash = g.rent(31) - 200_000;
        at_card(&mut g, INVITATION);
        let aim = Aim { target: Some(1), lot: None };
        assert!(g.clone().decide(MAIN, aim, 1 << 9).is_some(), "at one device the invited player is asked");
        assert_eq!(g.clone().apply(0, main(Some(1), None, 1 << 9), NEVER_ASKED), Err(Refused::Invalid));
        let sold = g.clone().apply(0, main(Some(1), None, 0), NEVER_ASKED).ok().and_then(|r| r.drawn).map(|d| d.sold);
        assert_eq!(sold, g.dues(MAIN, aim).map(|d| d.sold), "the rules sell for them");

        g.turn = 1;
        g.players[1].at = 31;
        g.roll = Roll::new(1);
        assert_eq!(g.clone().apply(1, main(None, None, 1 << 31), NEVER_ASKED), Err(Refused::Invalid));
        assert_eq!(g.apply(1, main(None, None, 1 << 9), NEVER_ASKED).map(|r| r.sold), Ok(1 << 9), "their own bill they settle themselves");
    }

    #[test]
    fn a_game_with_an_empty_seat_deals_only_the_others_in() {
        assert!([0, 1, 8, 16, 0b1_0011].iter().all(|&m| Game::seated(m).is_none()));
        let g = Game::seated(0b1010).expect("seats 1 and 3");
        assert_eq!((g.turn, g.order()), (1, [1, 3, 0, 2]));
        assert_eq!(g.players.map(|p| p.cash), [0, START_CASH, 0, START_CASH]);
        assert_eq!(g.clone().in_order([3, 1, 2, 0]).map(|g| g.turn), Some(3));
        assert_eq!(g.clone().in_order([0, 1, 3, 2]), None);
        assert_eq!(Game::seated(0b111), Game::new(3, 0));
    }

    #[test]
    fn a_game_nobody_buys_in_ends_at_the_cap_for_the_richest() {
        let (mut g, mut rnd, mut steps) = (four(), chances(3), 0);
        while !g.over() {
            let step = match g.bot_step([STRIKE, GUARD]).expect("a game in play") {
                Step::Choose { .. } => {
                    let choice = if g.offer(OTHER).is_some_and(|r| r.action == Action::Skip) { OTHER } else { MAIN };
                    Step::Choose { choice, aim: Aim::default(), sell: 0 }
                }
                step => step,
            };
            g.apply(g.turn, step, &mut rnd).expect("an open step");
            steps += 1;
            assert!(steps < STEP_CAP + 5, "the cap does not end it");
        }
        assert!(steps >= STEP_CAP);
        let (winner, how) = g.victory().expect("a winner");
        assert_eq!(how, Win::Worth);
        assert!(g.seats().all(|s| g.worth(s) <= g.worth(winner)));
        assert_eq!(g.apply(g.turn, Step::Roll, NEVER_ASKED), Err(Refused::Over));
    }

    #[test]
    fn the_cap_counts_property_and_gives_a_tie_to_the_later_player() {
        for (levels, winner) in [([2, 5], 1), ([5, 2], 0), ([3, 3], 1)] {
            let mut g = Game::seated(0b11).expect("seats");
            g.plots[1] = Plot { owner: Some(0), level: levels[0] };
            g.plots[2] = Plot { owner: Some(1), level: levels[1] };
            g.steps = STEP_CAP - 1;
            g.players[0].at = FAIR;
            g.roll = Roll::new(0);
            g.apply(0, main(None, None, 0), NEVER_ASKED).expect("skips");
            assert_eq!((g.victory(), g.leader()), (Some((winner, Win::Worth)), Some(winner)), "{levels:?}");
        }
    }

    #[test]
    fn money_and_fairs_stop_at_the_most_they_can_hold() {
        let mut g = four();
        g.players[0].cash = u32::MAX;
        g.players[0].at = 31;
        g.held = u8::MAX;
        g.plots[1] = Plot { owner: Some(0), level: 2 };
        g.apply(0, Step::Roll, |_| 0).expect("passes Start");
        assert_eq!((g.players[0].cash, g.worth(0), g.next_fair()), (u32::MAX, u32::MAX, FAIR_MAX));
        g.players[0].at = FAIR;
        g.apply(0, Step::Choose { choice: HOST + 1, aim: Aim::default(), sell: 0 }, NEVER_ASKED).expect("hosts");
        assert_eq!((g.held, g.fair()), (u8::MAX, Some((1, FAIR_MAX))));
    }

    #[test]
    fn steps_and_chances_play_the_same_game_again() {
        let mut duels = 0;
        for seed in 0..60 {
            let mut rnd = chances(seed);
            let mask: u8 = [0b11, 0b1010, 0b0111, 0b1111][seed as usize % 4];
            let deal = Game::seated(mask).expect("seats");
            let deal = if seed % 8 < 4 { deal.with_charms() } else { deal };
            let (mut g, mut steps, mut drawn) = (deal.clone(), Vec::new(), Vec::new());
            while let Some(own) = g.bot_step([1 + rnd(3) as u8, 1 + rnd(3) as u8]) {
                assert!(steps.len() < 5_000, "seed {seed} does not end");
                let step = match own {
                    Step::Choose { choice: MAIN, .. } if rnd(4) == 0 => {
                        let open: Vec<u8> = g.choices().collect();
                        Step::Choose { choice: open[rnd(open.len())], aim: Aim::default(), sell: 0 }
                    }
                    step => step,
                };
                g.apply(g.turn, step, |n| {
                    drawn.push(rnd(n));
                    drawn[drawn.len() - 1]
                })
                .expect("an open step");
                duels += usize::from(matches!(step, Step::Duel { .. }));
                assert!(deal.charmed() || g.players.iter().all(|p| p.charm.is_none()), "seed {seed}: a charm in a game without them");
                steps.push(step.number());
            }
            let (mut again, mut left) = (deal, drawn.into_iter());
            for x in steps {
                let step = Step::from_number(x).expect("a step");
                again.apply(again.turn, step, |_| left.next().expect("a chance")).expect("the same game");
            }
            assert_eq!((again, left.next()), (g, None), "seed {seed}");
        }
        assert!(duels > 0, "no duel was fought");
    }

    const RENT: u32 = 120_000;

    fn duelling(mine: u8, theirs: u8) -> Game {
        let mut g = four().with_charms();
        g.plots[1] = Plot { owner: Some(1), level: 2 };
        g.players[0].at = 1;
        g.players[0].charm = Some(mine);
        g.players[1].charm = Some(theirs);
        g.roll = Roll::new(0);
        g
    }
    fn duel(mine: u8, theirs: u8) -> Step {
        Step::Duel { mine, theirs }
    }

    #[test]
    fn passing_start_draws_a_charm_which_replaces_the_one_held() {
        let mut g = four().with_charms();
        let r = g.apply(0, Step::Roll, |n| {
            assert_eq!(n, 1_620);
            1 + 3 * 324
        });
        assert_eq!((r.map(|r| (r.at, r.charm)), g.players[0].charm), (Ok((3, None)), None), "no charm short of Start");
        for (from, held, n, charm) in [(31, None, 4 * 324, 4), (30, None, 2 * 324, 2), (31, Some(4), 0, 0), (31, Some(1), 324, 1)] {
            let mut g = four().with_charms();
            g.players[0] = Player { at: from, charm: held, ..g.players[0] };
            let r = g.apply(0, Step::Roll, |_| n).expect("rolls");
            assert_eq!((r.amount, r.charm, g.players[0].charm), (SALARY, Some(charm), Some(charm)), "from {from}");
            assert!(g.players[1..].iter().all(|p| p.charm.is_none()));
        }
        let mut g = four().with_charms();
        g.players[0].at = 31;
        let before = g.clone();
        assert_eq!(g.apply(0, Step::Roll, |_| 5 * 324), Err(Refused::Invalid), "there are five charms");
        assert_eq!(g, before);
    }

    #[test]
    fn a_game_without_charms_draws_none_and_rolls_as_before() {
        let mut g = four();
        g.players[0].at = 31;
        let r = g.apply(0, Step::Roll, |n| {
            assert_eq!(n, 324);
            0
        });
        assert_eq!((r.map(|r| (r.amount, r.charm)), g.players[0].charm), (Ok((SALARY, None)), None));
        let mut g = duelling(0, 1);
        g.charms = false;
        assert_eq!((g.duel(), g.bot_duels(), g.clone().apply(0, duel(STRIKE, FEINT), NEVER_ASKED)), (None, false, Err(Refused::Invalid)));
    }

    #[test]
    fn a_duel_is_open_only_on_a_rented_square_below_a_hotel_with_two_charms() {
        let g = duelling(0, 1);
        assert_eq!((g.duel(), g.duel_rent(1)), (Some(1), RENT * 3 / 2));
        let mut beach = g.clone();
        beach.plots[4] = Plot { owner: Some(1), level: 1 };
        beach.players[0].at = 4;
        assert_eq!((beach.duel(), beach.duel_rent(4)), (Some(1), 75_000));
        type Change = fn(&mut Game);
        let closed: [(&str, Change); 9] = [
            ("the challenger holds no charm", |g| g.players[0].charm = None),
            ("the owner holds no charm", |g| g.players[1].charm = None),
            ("a hotel", |g| g.plots[1].level = HOTEL),
            ("the player's own square", |g| g.plots[1].owner = Some(0)),
            ("nobody's square", |g| g.plots[1].owner = None),
            ("before the roll", |g| g.roll = None),
            ("no rent under road works", |g| g.road_works = Some((1, 99))),
            ("another square", |g| g.players[0].at = 2),
            ("a square that is no lot", |g| g.players[0].at = FAIR),
        ];
        for (what, change) in closed {
            let mut then = g.clone();
            change(&mut then);
            let before = then.clone();
            assert_eq!((then.duel(), then.bot_duels()), (None, false), "{what}");
            assert_eq!(then.apply(0, duel(STRIKE, FEINT), NEVER_ASKED), Err(Refused::Invalid), "{what}");
            assert_eq!(then, before, "{what}");
        }
    }

    #[test]
    fn each_of_the_nine_pairs_of_picks_ends_the_stop_and_spends_both_charms() {
        let pairs = [
            (STRIKE, STRIKE, true, Settled::Charm),
            (STRIKE, GUARD, false, Settled::Pick),
            (STRIKE, FEINT, true, Settled::Pick),
            (GUARD, STRIKE, true, Settled::Pick),
            (GUARD, GUARD, true, Settled::Charm),
            (GUARD, FEINT, false, Settled::Pick),
            (FEINT, STRIKE, false, Settled::Pick),
            (FEINT, GUARD, true, Settled::Pick),
            (FEINT, FEINT, true, Settled::Charm),
        ];
        for (mine, theirs, won, by) in pairs {
            let mut g = duelling(0, 1);
            let paid = if won { 0 } else { RENT * 3 / 2 };
            let r = g.apply(0, duel(mine, theirs), NEVER_ASKED).expect("a duel");
            let fought = Duel { picks: [mine, theirs], charms: [0, 1], won, by };
            assert_eq!((r.seat, r.at, r.action, r.amount, r.sold, r.duel), (0, 1, Action::Duel(1), paid, 0, Some(fought)), "{mine} against {theirs}");
            assert_eq!([g.players[0].cash, g.players[1].cash], [START_CASH - paid, START_CASH + paid], "{mine} against {theirs}");
            assert_eq!((g.players[0].charm, g.players[1].charm, g.turn, g.roll, g.plots[1].owner), (None, None, 1, None, Some(1)));
            assert_eq!(g.apply(1, duel(mine, theirs), NEVER_ASKED), Err(Refused::Invalid), "one duel a stop");
        }
    }

    #[test]
    fn the_same_pick_goes_to_the_stronger_charm_and_the_same_charm_to_one_draw() {
        let beats = [[1, 2], [2, 3], [3, 4], [4, 0], [0, 1]];
        for a in 0..5u8 {
            for b in 0..5u8 {
                let g = duelling(a, b);
                if a == b {
                    for (draw, won) in [(0, true), (1, false)] {
                        let mut then = g.clone();
                        let r = then.apply(0, duel(GUARD, GUARD), |n| {
                            assert_eq!(n, 2);
                            draw
                        });
                        assert_eq!(r.ok().and_then(|r| r.duel).map(|d| (d.won, d.by)), Some((won, Settled::Draw)), "charm {a}");
                    }
                    let mut then = g.clone();
                    assert_eq!(then.apply(0, duel(GUARD, GUARD), |_| 2), Err(Refused::Invalid));
                    assert_eq!(then, g, "a draw that cannot be changes nothing");
                } else {
                    let won = beats[usize::from(a)].contains(&b);
                    assert_eq!((charm_beats(a, b), charm_beats(b, a)), (won, !won), "{a} against {b}");
                    let r = g.clone().apply(0, duel(FEINT, FEINT), NEVER_ASKED);
                    assert_eq!(r.ok().and_then(|r| r.duel).map(|d| (d.won, d.by)), Some((won, Settled::Charm)), "{a} against {b}");
                }
            }
        }
    }

    #[test]
    fn a_lost_duel_costs_the_rent_and_exactly_half_of_it_again() {
        for at in (0..STOPS).filter(|&i| price(i) > 0) {
            for level in 1..=HOTEL {
                let mut g = four().with_charms();
                for i in (0..STOPS).filter(|&i| price(i) > 0) {
                    g.plots[i] = Plot { owner: Some(1), level: if square(i) == Square::Beach { 1 } else { level } };
                }
                for fair in [None, Some((at, FAIR_MAX))] {
                    g.fair = fair;
                    let rent = g.rent(at);
                    assert!(rent > 0 && rent.is_multiple_of(10_000), "square {at}, level {level}: {rent}");
                    assert_eq!(u64::from(g.duel_rent(at)) * 2, u64::from(rent) * 3, "square {at}, level {level}");
                }
            }
        }
    }

    #[test]
    fn a_loser_short_of_cash_sells_by_the_rules_or_is_out() {
        let mut g = duelling(0, 1);
        g.plots[9] = Plot { owner: Some(0), level: 4 };
        g.players[0].cash = 100_000;
        let r = g.apply(0, duel(STRIKE, GUARD), NEVER_ASKED).expect("a duel");
        assert_eq!((r.amount, r.sold, g.plots[9].owner), (RENT * 3 / 2, 1 << 9, None));
        assert_eq!([g.players[0].cash, g.players[1].cash], [100_000 + value(9, 4) * 3 / 4 - RENT * 3 / 2, START_CASH + RENT * 3 / 2]);

        let mut g = Game::seated(0b11).expect("two seats").with_charms();
        g.plots[1] = Plot { owner: Some(1), level: 2 };
        g.players[0] = Player { at: 1, cash: 50_000, charm: Some(0), ..g.players[0] };
        g.players[1].charm = Some(0);
        g.roll = Roll::new(0);
        let r = g.apply(0, duel(FEINT, FEINT), |_| 1).expect("a duel");
        assert_eq!((r.amount, g.players[1].cash, g.victory()), (50_000, START_CASH + 50_000, Some((1, Win::LastStanding))));
    }

    #[test]
    fn a_challenger_who_goes_out_of_a_game_of_four_leaves_the_turn_to_the_next() {
        let mut g = duelling(0, 1);
        g.plots[9] = Plot { owner: Some(0), level: 1 };
        g.fair = Some((9, 2));
        g.players[0].cash = 0;
        let r = g.apply(0, duel(STRIKE, GUARD), NEVER_ASKED).expect("a duel");
        assert_eq!((r.amount, r.sold, g.victory(), g.turn, g.roll), (value(9, 1) * 3 / 4, 1 << 9, None, 1, None));
        assert_eq!((g.seats().count(), g.plots[9].owner, g.fair, g.players[0].charm, g.players[1].charm), (3, None, None, None, None));
        assert!(g.apply(1, Step::Roll, |_| 0).is_ok(), "the game goes on");
    }

    #[test]
    fn a_duel_at_the_last_step_ends_the_game_by_worth() {
        for (mine, winner) in [(FEINT, 0), (STRIKE, 1)] {
            let mut g = duelling(0, 1);
            g.steps = STEP_CAP - 1;
            g.players[0].cash += 300_000;
            g.apply(0, duel(mine, GUARD), NEVER_ASKED).expect("a duel");
            assert_eq!(g.victory(), Some((winner, Win::Worth)), "pick {mine}");
        }
    }

    #[test]
    fn a_duel_opens_on_the_square_a_balloon_or_a_ferry_brings_the_player_to() {
        let mut g = duelling(0, 1);
        at_card(&mut g, 0);
        assert_eq!(g.duel(), None, "not on the chance square");
        g.apply(0, main(Some(1), None, 0), NEVER_ASKED).expect("a balloon ride");
        assert_eq!((g.players[0].at, g.turn, g.duel()), (1, 0, Some(1)));
        assert!(g.apply(0, duel(FEINT, GUARD), NEVER_ASKED).is_ok());

        let mut g = duelling(0, 1);
        g.plots[11] = Plot { owner: Some(1), level: 2 };
        g.players[0] = Player { at: ISLE, stuck: 1, ..g.players[0] };
        g.roll = Roll::new(1);
        assert_eq!(g.duel(), None, "not on the isle");
        g.apply(0, Step::Choose { choice: OTHER, aim: Aim::default(), sell: 0 }, NEVER_ASKED).expect("the ferry");
        assert_eq!((g.players[0].at, g.turn, g.duel()), (11, 0, Some(1)));
        assert!(g.apply(0, duel(FEINT, GUARD), NEVER_ASKED).is_ok());
    }

    #[test]
    fn games_without_charms_play_as_they_did_before_charms() {
        let mut hash = 0xcbf2_9ce4_8422_2325_u64;
        let mut mix = |x: u64| hash = (hash ^ x).wrapping_mul(0x0000_0100_0000_01b3);
        for seed in 0..8 {
            let mut rnd = chances(seed);
            let mut g = Game::dealt([0b11, 0b1010, 0b0111, 0b1111][seed as usize % 4]).expect("seats");
            while let Some(step) = g.bot_step([STRIKE, STRIKE]) {
                g.apply(g.turn, step, |n| {
                    let c = rnd(n);
                    mix(c as u64);
                    c
                })
                .expect("an open step");
                mix(step.number() as u64);
            }
            mix(g.victory().map_or(9, |v| v.0 as u64));
        }
        assert_eq!(hash, 16_185_371_431_168_350_785, "the steps and chances of eight bot games without charms. The number is what this loop gave on main at 384eb4e, before charms, with Game::seated and bot_step() there");
    }

    #[test]
    fn a_deal_takes_the_seats_and_the_charm_bit_and_no_other() {
        assert_eq!((Game::dealt(0b0111), Game::dealt(0b1_0111)), (Game::seated(0b0111), Game::seated(0b0111).map(Game::with_charms)));
        assert!([0, 1, 16, 17, 32 + 3, 256 + 3, u32::MAX].iter().all(|&m| Game::dealt(m).is_none()));
    }

    #[test]
    fn a_duel_is_refused_from_the_wrong_seat_with_a_wrong_pick_or_as_a_plain_choice() {
        let g = duelling(0, 0);
        let refuse = |seat, step, why| {
            let mut then = g.clone();
            assert_eq!(then.apply(seat, step, NEVER_ASKED), Err(why), "{step:?}");
            assert_eq!(then, g);
        };
        refuse(1, duel(STRIKE, GUARD), Refused::Turn);
        refuse(2, duel(STRIKE, GUARD), Refused::Turn);
        for (mine, theirs) in [(0, STRIKE), (STRIKE, 0), (4, STRIKE), (STRIKE, 4), (u8::MAX, u8::MAX)] {
            refuse(0, duel(mine, theirs), Refused::Invalid);
        }
        refuse(0, Step::Choose { choice: DUEL, aim: Aim::default(), sell: 0 }, Refused::Invalid);
        refuse(0, Step::Choose { choice: DUEL, aim: Aim { target: Some(0), lot: Some(1) }, sell: 0 }, Refused::Invalid);
        let mut won = g.clone();
        won.victor = Some((1, Win::Side));
        assert_eq!(won.apply(0, duel(STRIKE, GUARD), NEVER_ASKED), Err(Refused::Over));

        assert_eq!(duel(FEINT, STRIKE).number(), (6 | 3 << 6 | 1 << 12) as f64);
        for (mine, theirs) in [(65, STRIKE), (STRIKE, 65), (0, 0), (u8::MAX, u8::MAX)] {
            assert_eq!(Step::from_number(duel(mine, theirs).number()), None, "{mine} and {theirs} write no step");
        }
        for mine in STRIKE..=FEINT {
            for theirs in STRIKE..=FEINT {
                assert_eq!(Step::from_number(duel(mine, theirs).number()), Some(duel(mine, theirs)));
            }
        }
        for bad in [6, 6 | 1 << 6, 6 | 1 << 12, 6 | 4 << 6 | 1 << 12, 6 | 1 << 6 | 4 << 12, 6 | 1 << 6 | 1 << 12 | 1 << 18] {
            assert_eq!(Step::from_number(bad as f64), None, "{bad}");
        }
    }

    #[test]
    fn a_bot_challenges_when_its_charm_does_not_lose_and_its_cash_covers_a_loss() {
        for (mine, theirs, cash, duels) in [(0, 1, 300_000, true), (0, 0, 300_000, true), (1, 0, 300_000, false), (0, 1, RENT * 3 / 2, true), (0, 1, RENT * 3 / 2 - 1, false)] {
            let mut g = duelling(mine, theirs);
            g.players[0].cash = cash;
            assert_eq!(g.bot_duels(), duels, "{mine} against {theirs} with {cash}");
            let step = if duels { duel(FEINT, GUARD) } else { main(None, None, 0) };
            assert_eq!(g.bot_step([FEINT, GUARD]), Some(step));
            assert!(g.apply(0, step, |_| 0).is_ok());
        }
    }
}
