use super::{list, seed_of, set_out, BAD_INPUT, NO_TABLE};
use cards::Rng;
use quays::{Error, Game, Roll, ROLLS};
use std::cell::RefCell;

struct Market {
    game: Game,
    rng: Rng,
    rolls: Vec<u8>,
}

impl Market {
    fn view(&self) -> String {
        let g = &self.game;
        let mut out = format!(
            r#"{{"turn":{},"over":{},"winners":{},"leaders":{},"rolls":"#,
            g.turn(),
            g.over(),
            g.winners(),
            g.leaders()
        );
        list(&mut out, self.rolls.iter());
        out.push('}');
        out
    }
}

thread_local! {
    static MARKETS: RefCell<Vec<Option<Market>>> = const { RefCell::new(Vec::new()) };
}

fn with<R>(h: u32, f: impl FnOnce(&mut Market) -> R) -> Option<R> {
    MARKETS.with(|s| {
        s.borrow_mut()
            .get_mut(h as usize)
            .and_then(Option::as_mut)
            .map(f)
    })
}

#[no_mangle]
pub extern "C" fn lq_new(hi: u32, lo: u32, mask: u32) -> i32 {
    let rng = Rng::new(seed_of(hi, lo));
    let Some(game) = u8::try_from(mask).ok().and_then(Game::room) else {
        return BAD_INPUT;
    };
    let rolls = Vec::new();
    let m = Some(Market { game, rng, rolls });
    MARKETS.with(|s| {
        let mut s = s.borrow_mut();
        let i = s.iter().position(Option::is_none).unwrap_or(s.len());
        if i == s.len() {
            s.push(m)
        } else {
            s[i] = m
        }
        i as i32
    })
}

#[no_mangle]
pub extern "C" fn lq_free(h: u32) {
    MARKETS.with(|s| {
        if let Some(m) = s.borrow_mut().get_mut(h as usize) {
            *m = None
        }
    })
}

#[no_mangle]
pub extern "C" fn lq_apply(h: u32, seat: u32, choice: u32) -> i32 {
    let Ok(choice) = u8::try_from(choice) else {
        return BAD_INPUT;
    };
    with(h, |m| {
        let mut rng = m.rng.clone();
        let Some(next) = m.game.roll().or_else(|| Roll::new(rng.below(ROLLS))) else {
            return BAD_INPUT;
        };
        match m.game.apply(seat as usize, choice, next) {
            Ok(_) => {
                if choice == 0 {
                    m.rng = rng;
                    m.rolls.push(next.index());
                }
                if m.game.over() {
                    5
                } else {
                    1
                }
            }
            Err(Error::Invalid) => BAD_INPUT,
            Err(Error::Turn) => -2,
            Err(Error::Over) => -1,
        }
    })
    .unwrap_or(NO_TABLE)
}

#[no_mangle]
pub extern "C" fn lq_bot(h: u32) -> i32 {
    with(h, |m| {
        if m.game.over() {
            -1
        } else {
            i32::from(m.game.bot())
        }
    })
    .unwrap_or(NO_TABLE)
}

#[no_mangle]
pub extern "C" fn lq_view(h: u32) -> u32 {
    with(h, |m| set_out(m.view())).unwrap_or(0)
}

#[cfg(test)]
mod tests;
