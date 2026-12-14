//! From the rules' settlement (whole units per seat, zero-sum over the
//! seats) to the coins each staked player gets back: [`payouts`].
//!
//! Only players with a stake in the hand take part. Bots and players sitting
//! without a stake (too new, no coins, at the daily loss cap) neither pay nor
//! get paid: their units are left out, so coins only ever move between staked
//! players, and the payouts add up to exactly the stakes held (what
//! `settleHand` in `server/src/coins/coins.ts` requires).
//!
//! 1. Each staked seat's result in coins is its units times the table's unit.
//! 2. A loser pays at most its stake (what is held in escrow).
//! 3. What changes hands is the smaller of what the losers pay and what the
//!    winners are owed. When every loser can pay in full that is exactly the
//!    rules' result. When a loser cannot (its stake runs out), the winners
//!    share what was paid in proportion to what they were owed, in whole
//!    coins (largest remainders), and payers are matched to winners in seat
//!    order.
//! 4. Each flow from one account to another is cut to what that pair may
//!    still move today and this week (anti chip dumping), and each winner's
//!    total is cut to what they may still win at tables today.
//!
//! Every number is an `f64` and every step is the arithmetic of the
//! TypeScript this replaced, so both give the same coins for any input
//! (`server/test/settle.test.ts` holds them together).

#![allow(clippy::needless_range_loop, reason = "the settlement indexes several per-seat arrays by the same seat, as the TypeScript it was ported from did")]

/// Most staked players a settlement takes.
pub const SEATS: usize = 6;

/// One player with a stake in the hand.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Staked {
    /// The seat: an index into the units.
    pub seat: usize,
    /// Coins held in escrow for this hand.
    pub hold: f64,
}

/// A settlement, by staked player (its place in the `staked` slice).
#[derive(Clone, Debug, PartialEq)]
pub struct Payouts {
    /// What each staked player gets back from escrow: its stake, plus or minus.
    pub amounts: [f64; SEATS],
    /// The coins that move after the caps: `flows[i][j]` from player `i` to player `j`.
    pub flows: [[f64; SEATS]; SEATS],
    /// The flows a cap cut, in order, as (winner, loser); the first `cuts` are used.
    pub cut: [(u8, u8); 2 * SEATS * SEATS],
    /// How many of `cut` are used.
    pub cuts: usize,
}

/// Why a settlement cannot be made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Invalid {
    /// The table's unit is not a positive whole number.
    Unit,
    /// A staked seat's units are missing or not a whole number.
    Units,
    /// More than [`SEATS`] staked players.
    Seats,
}

const EXACT: f64 = 4_503_599_627_370_496.0;

fn floor(x: f64) -> f64 {
    if !(x > -EXACT && x < EXACT) {
        return x;
    }
    let t = x as i64 as f64;
    let f = if t > x { t - 1.0 } else { t };
    if f == 0.0 && x.is_sign_negative() { -0.0 } else { f }
}

fn is_whole(x: f64) -> bool {
    x.is_finite() && floor(x) == x
}

fn not_below_zero(x: f64) -> f64 {
    if x.is_nan() || x > 0.0 { x } else { 0.0 }
}

fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b || (a == b && a.is_sign_negative()) {
        a
    } else {
        b
    }
}

fn sum(xs: &[f64]) -> f64 {
    xs.iter().fold(0.0, |s, x| s + x)
}

fn apportion(total: f64, weights: &[f64]) -> [f64; SEATS] {
    let mut out = [0.0; SEATS];
    let n = weights.len();
    let total_weight = sum(weights);
    if total == 0.0 || total_weight == 0.0 {
        return out;
    }
    let mut exact = [0.0; SEATS];
    for i in 0..n {
        exact[i] = (weights[i] * total) / total_weight;
        out[i] = floor(exact[i]);
    }
    let mut left = total - sum(&out[..n]);
    let mut order = [0usize; SEATS];
    for i in 0..n {
        order[i] = i;
    }
    let after = |a: usize, b: usize| {
        let d = (exact[b] - floor(exact[b])) - (exact[a] - floor(exact[a]));
        if d > 0.0 {
            true
        } else if d < 0.0 {
            false
        } else {
            a > b
        }
    };
    for i in 1..n {
        let mut k = i;
        while k > 0 && after(order[k - 1], order[k]) {
            order.swap(k - 1, k);
            k -= 1;
        }
    }
    for &i in &order[..n] {
        if left == 0.0 {
            break;
        }
        out[i] += 1.0;
        left -= 1.0;
    }
    out
}

/// The coins each staked player gets back from a hand that ended with
/// `units` per seat at a table whose unit is `unit` coins, with what each
/// pair may still move (`pair_room[from][to]`, by staked player, `INFINITY`
/// for no limit; rounded down) and what each player may still win at tables
/// today (`win_room`, by staked player; not rounded). What the losers pay
/// and the winners get is split in whole coins: each share rounded down, then
/// one more for the largest remainders, the lower place first among equal ones.
pub fn payouts(units: &[f64], unit: f64, staked: &[Staked], pair_room: &[[f64; SEATS]; SEATS], win_room: &[f64; SEATS]) -> Result<Payouts, Invalid> {
    let n = staked.len();
    if n > SEATS {
        return Err(Invalid::Seats);
    }
    if !is_whole(unit) || unit <= 0.0 {
        return Err(Invalid::Unit);
    }
    let mut result = [0.0; SEATS];
    for (i, s) in staked.iter().enumerate() {
        let u = units.get(s.seat).copied().filter(|&u| is_whole(u)).ok_or(Invalid::Units)?;
        result[i] = u * unit;
    }
    let mut loss = [0.0; SEATS];
    let mut owed = [0.0; SEATS];
    for i in 0..n {
        loss[i] = if result[i] < 0.0 { min(-result[i], staked[i].hold) } else { 0.0 };
        owed[i] = if result[i] > 0.0 { result[i] } else { 0.0 };
    }
    let moved = min(sum(&loss[..n]), sum(&owed[..n]));

    let mut pays = apportion(moved, &loss[..n]);
    let mut gets = apportion(moved, &owed[..n]);
    let mut flows = [[0.0; SEATS]; SEATS];
    let mut j = 0;
    for i in 0..n {
        while pays[i] > 0.0 {
            while j < n && gets[j] == 0.0 {
                j += 1;
            }
            if j == n {
                break;
            }
            let f = min(pays[i], gets[j]);
            flows[i][j] += f;
            pays[i] -= f;
            gets[j] -= f;
        }
    }

    let mut cut = [(0u8, 0u8); 2 * SEATS * SEATS];
    let mut cuts = 0;
    for i in 0..n {
        for j in 0..n {
            if flows[i][j] == 0.0 {
                continue;
            }
            let room = not_below_zero(floor(pair_room[i][j]));
            if flows[i][j] > room {
                flows[i][j] = room;
                cut[cuts] = (j as u8, i as u8);
                cuts += 1;
            }
        }
    }
    for j in 0..n {
        let incoming = (0..n).fold(0.0, |s, i| s + flows[i][j]);
        if incoming == 0.0 {
            continue;
        }
        let room = not_below_zero(win_room[j]);
        if incoming > room {
            for i in 0..n {
                if flows[i][j] > 0.0 {
                    flows[i][j] = floor((flows[i][j] * room) / incoming);
                    cut[cuts] = (j as u8, i as u8);
                    cuts += 1;
                }
            }
        }
    }

    let mut amounts = [0.0; SEATS];
    for i in 0..n {
        amounts[i] = staked[i].hold;
    }
    for i in 0..n {
        for j in 0..n {
            let f = flows[i][j];
            if f > 0.0 {
                amounts[i] -= f;
                amounts[j] += f;
            }
        }
    }
    Ok(Payouts { amounts, flows, cut, cuts })
}

#[cfg(test)]
mod tests {
    use super::*;

    const OPEN: [[f64; SEATS]; SEATS] = [[f64::INFINITY; SEATS]; SEATS];
    const WIN_OPEN: [f64; SEATS] = [f64::INFINITY; SEATS];

    fn holds(seats: &[Option<f64>]) -> ([Staked; SEATS], usize) {
        let mut out = [Staked { seat: 0, hold: 0.0 }; SEATS];
        let mut n = 0;
        for (seat, h) in seats.iter().enumerate() {
            if let Some(hold) = h {
                out[n] = Staked { seat, hold: *hold };
                n += 1;
            }
        }
        (out, n)
    }

    #[test]
    fn four_staked_players_get_units_times_the_unit_zero_sum() {
        let (s, n) = holds(&[Some(100.0); 4]);
        let p = payouts(&[2.0, 1.0, -1.0, -2.0], 10.0, &s[..n], &OPEN, &WIN_OPEN).unwrap();
        assert_eq!(&p.amounts[..4], &[120.0, 110.0, 90.0, 80.0]);
    }

    #[test]
    fn a_loser_pays_at_most_its_stake_and_the_winners_share_what_was_paid() {
        let (s, n) = holds(&[Some(100.0); 4]);
        let p = payouts(&[14.0, 1.0, -1.0, -14.0], 10.0, &s[..n], &OPEN, &WIN_OPEN).unwrap();
        assert_eq!((p.amounts[3], p.amounts[2]), (0.0, 90.0));
        assert_eq!(p.amounts[..4].iter().sum::<f64>(), 400.0);
        assert!(p.amounts[0] > p.amounts[1]);
    }

    #[test]
    fn bots_and_unstaked_seats_neither_pay_nor_are_paid() {
        let (s, n) = holds(&[Some(100.0), Some(100.0), None, None]);
        let p = payouts(&[2.0, 1.0, -1.0, -2.0], 10.0, &s[..n], &OPEN, &WIN_OPEN).unwrap();
        assert_eq!(&p.amounts[..2], &[100.0, 100.0]);
        let (s, n) = holds(&[None, Some(100.0), Some(100.0), None]);
        let p = payouts(&[2.0, -1.0, 1.0, -2.0], 10.0, &s[..n], &OPEN, &WIN_OPEN).unwrap();
        assert_eq!(&p.amounts[..2], &[90.0, 110.0]);
        assert_eq!(p.flows[0][1], 10.0);
    }

    #[test]
    fn the_pair_cap_and_the_win_cap_cut_flows_and_say_so() {
        let (s, n) = holds(&[Some(100.0); 4]);
        let mut pair = OPEN;
        pair[3][0] = 5.9;
        let mut win = WIN_OPEN;
        win[1] = 4.0;
        let p = payouts(&[2.0, 1.0, -1.0, -2.0], 10.0, &s[..n], &pair, &win).unwrap();
        assert_eq!(p.flows[3][0], 5.0, "the pair room is rounded down");
        assert!(p.flows[2][1] + p.flows[3][1] <= 4.0);
        assert!(p.cut[..p.cuts].contains(&(0, 3)));
        assert_eq!(p.amounts[..4].iter().sum::<f64>(), 400.0);
    }

    #[test]
    fn refuses_a_bad_unit_bad_units_or_too_many_players() {
        let (s, n) = holds(&[Some(100.0); 4]);
        for unit in [0.0, -10.0, 1.5, f64::NAN, f64::INFINITY] {
            assert_eq!(payouts(&[0.0; 4], unit, &s[..n], &OPEN, &WIN_OPEN), Err(Invalid::Unit));
        }
        assert_eq!(payouts(&[0.5, 0.0, 0.0, -0.5], 10.0, &s[..n], &OPEN, &WIN_OPEN), Err(Invalid::Units));
        assert_eq!(payouts(&[0.0; 3], 10.0, &s[..n], &OPEN, &WIN_OPEN), Err(Invalid::Units));
        let many = [Staked { seat: 0, hold: 1.0 }; SEATS + 1];
        assert_eq!(payouts(&[0.0; 7], 10.0, &many, &OPEN, &WIN_OPEN), Err(Invalid::Seats));
    }

    #[test]
    fn random_settlements_conserve_the_coins_held_and_stay_within_every_cap() {
        let mut x: u64 = 7;
        let mut rnd = |n: u64| {
            x = (x * 1_103_515_245 + 12_345) % (1 << 31);
            (x % n) as f64
        };
        for _ in 0..2_000 {
            let seats = 2 + rnd(5) as usize;
            let mut units = [0.0; SEATS];
            for u in units.iter_mut().take(seats - 1) {
                *u = rnd(30) - 15.0;
            }
            units[seats - 1] = -units[..seats - 1].iter().sum::<f64>();
            let mut s = [Staked { seat: 0, hold: 0.0 }; SEATS];
            let mut n = 0;
            for seat in 0..seats {
                let hold = rnd(200);
                if rnd(4) > 0.0 {
                    s[n] = Staked { seat, hold };
                    n += 1;
                }
            }
            let mut pair = OPEN;
            let mut win = WIN_OPEN;
            for (i, row) in pair.iter_mut().enumerate() {
                for cell in row.iter_mut() {
                    *cell = if rnd(3) == 0.0 { f64::INFINITY } else { rnd(300) - 20.0 };
                }
                win[i] = if rnd(2) == 0.0 { f64::INFINITY } else { rnd(500) - 20.0 };
            }
            let p = payouts(&units[..seats], 1.0 + rnd(20), &s[..n], &pair, &win).unwrap();
            let held: f64 = s[..n].iter().map(|s| s.hold).sum();
            assert_eq!(p.amounts[..n].iter().sum::<f64>(), held, "coins are conserved");
            for i in 0..n {
                assert!(p.amounts[i] >= 0.0);
                if units[s[i].seat] <= 0.0 {
                    assert!(p.amounts[i] <= s[i].hold);
                }
                if units[s[i].seat] >= 0.0 {
                    assert!(p.amounts[i] >= s[i].hold);
                }
                for j in 0..n {
                    assert!(p.flows[i][j] <= pair[i][j].max(0.0));
                }
                let incoming: f64 = (0..n).map(|k| p.flows[k][i]).sum();
                assert!(incoming <= win[i].max(0.0));
            }
        }
    }
}
