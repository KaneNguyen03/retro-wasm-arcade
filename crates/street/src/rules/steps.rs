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
}

impl Step {
    /// The step as a whole number below 2^50, exact in an `f64`: the choice in
    /// bits 0 to 5, the target and the lot plus one in 6 to 11 and 12 to 17,
    /// the squares to sell in 18 to 49.
    pub fn number(self) -> f64 {
        let (choice, aim, sell) = match self {
            Step::Roll => (ROLL, Aim::default(), 0),
            Step::Fly(target) => (FLY, Aim { target, lot: None }, 0),
            Step::Choose { choice, aim, sell } => (choice, aim, sell),
        };
        let spot = |x: Option<usize>| x.map_or(0, |x| x as u64 + 1);
        (u64::from(choice) | spot(aim.target) << 6 | spot(aim.lot) << 12 | u64::from(sell) << 18) as f64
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
    /// roll, or the luck of a contest once its opponent is chosen. So a roll
    /// that is shown to everyone never tells how a contest would end.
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
            Step::Roll if self.roll.is_none() => Roll::new(chance(OPEN)).filter(|r| r.luck() == 0).and_then(|r| self.start(r)),
            Step::Roll => None,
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
    pub fn bot_step(&self) -> Option<Step> {
        if self.over() {
            return None;
        }
        Some(match self.roll {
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
            let step = match g.bot_step().expect("a game in play") {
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
        for seed in 0..60 {
            let mut rnd = chances(seed);
            let mask: u8 = [0b11, 0b1010, 0b0111, 0b1111][seed as usize % 4];
            let deal = Game::seated(mask).expect("seats");
            let (mut g, mut steps, mut drawn) = (deal.clone(), Vec::new(), Vec::new());
            while let Some(own) = g.bot_step() {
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
                steps.push(step.number());
            }
            let (mut again, mut left) = (deal, drawn.into_iter());
            for x in steps {
                let step = Step::from_number(x).expect("a step");
                again.apply(again.turn, step, |_| left.next().expect("a chance")).expect("the same game");
            }
            assert_eq!((again, left.next()), (g, None), "seed {seed}");
        }
    }
}
