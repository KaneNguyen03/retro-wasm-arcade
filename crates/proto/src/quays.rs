use crate::{view::key, Fields, Phase, TableView, QUAYS_ROUNDS, QUAYS_SEATS};
use alloc::vec::Vec;

#[derive(Clone, Debug, PartialEq)]
pub struct QuaysHand {
    pub n: u32,
    pub seated: u8,
    pub match_left: f32,
    pub turn_left: f32,
    pub rolls: Vec<u8>,
    pub choices: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct QuaysView {
    pub table: TableView,
    pub hand: Option<QuaysHand>,
}

impl QuaysView {
    #[inline]
    pub fn from_fields(f: &Fields) -> Option<Self> {
        if f.str("game") != Some("lantern_quays") || f.str("kind") != Some("private") {
            return None;
        }
        let table = TableView::from_fields(f, QUAYS_SEATS as u8)?;
        let hand = match table.phase {
            Phase::Playing | Phase::Results if f.str("result.aborted").is_none() => {
                let n = f.str("hand.n")?.parse::<u32>().ok()?;
                let seated = f.str("hand.seated")?.parse::<u8>().ok()?;
                let ply = f.str("hand.ply")?.parse::<usize>().ok()?;
                let limit = 2 * seated.count_ones() as usize * QUAYS_ROUNDS as usize;
                if n == 0
                    || seated >> QUAYS_SEATS != 0
                    || seated.count_ones() < 2
                    || ply > limit
                    || (table.phase == Phase::Results) != (ply == limit)
                {
                    return None;
                }
                let items = |prefix, count| {
                    (0..count)
                        .map(|i| f.str(&key(prefix, i, ""))?.parse().ok())
                        .collect::<Option<Vec<u8>>>()
                };
                Some(QuaysHand {
                    n,
                    seated,
                    match_left: f.num("hand.matchLeft").unwrap_or_default().max(0.0) as f32
                        / 1000.0,
                    turn_left: f
                        .num("hand.turnLeft")
                        .unwrap_or_default()
                        .clamp(0.0, 60_000.0) as f32
                        / 1000.0,
                    rolls: items("hand.rolls.", ply.div_ceil(2))?,
                    choices: items("hand.choices.", ply)?,
                })
            }
            Phase::Playing => return None,
            _ => None,
        };
        Some(Self { table, hand })
    }
}
