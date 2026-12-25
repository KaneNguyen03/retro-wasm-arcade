use super::scene::{self, city, CORAL, CREAM, GOLD, INK, SEATS};
use super::*;
use crate::art::{self, hex, Frame};
use crate::common::{alpha, clampf, label};
use crate::kit;
use crate::ui::size;
use std::f32::consts::TAU;

const DIM: Color = hex(0x6b5650);
const TEAL: Color = hex(0x2c6a55);
const RUST: Color = hex(0xa4371f);
const COUNT: f32 = 0.7;
pub(super) const COLUMNS: [f32; 6] = [0., 0.22, 0.475, 0.73, 0.87, 1.];
pub(super) const HEADS: [S; 5] = [S::QPeople, S::QCash, S::QWorth, S::QSands, S::QSide];

fn plate(r: Rect, radius: f32, fill: Color) {
    let w = scene::LINE;
    art::rrect(r, radius, INK);
    let inner = Rect::new(r.x + w, r.y + w, r.w - 2. * w, r.h - 2. * w);
    art::rrect(inner, (radius - w).max(0.), fill);
}

fn raised(r: Rect, drop: f32, radius: f32, fill: Color) {
    let (w, deep) = (scene::LINE, drop * 1.7);
    art::rrect(Rect::new(r.x, r.y, r.w, r.h + deep), radius, INK);
    let side = Rect::new(r.x + w, r.y + w, r.w - 2. * w, r.h + deep - 2. * w);
    art::rrect(side, (radius - w).max(0.), solid::tone(fill, 0.));
    plate(r, radius, fill);
}

fn halo(r: Rect, g: f32, radius: f32, c: Color) {
    art::rrect(Rect::new(r.x - g, r.y - g, r.w + 2. * g, r.h + 2. * g), radius, c);
}

fn box_at(r: Rect) {
    let panel = Rect::new(r.x - 8., r.y - 6., r.w + 16., r.h + 9.);
    raised(panel, 3., 17., CREAM);
}

fn amount(r: Receipt) -> String {
    if r.amount == 0 {
        return String::new();
    }
    format!(
        "{}{}",
        if r.action.cost() { "−" } else { "+" },
        thousands(r.amount)
    )
}

fn minutes(left: f32) -> String {
    let secs = left.ceil() as u32;
    format!("{}:{:02}", secs / 60, secs % 60)
}

fn sales(r: Receipt) -> String {
    let mut lots = (0..quays::STOPS).filter(|i| r.sold_plots & (1 << i) != 0).map(city);
    let mut text = tr(S::QSold).to_string();
    for (i, lot) in lots.by_ref().take(3).enumerate() {
        text.push_str(if i == 0 { " " } else { ", " });
        text.push_str(lot);
    }
    let more = lots.count();
    if more > 0 {
        let _ = write!(text, " +{more}");
    }
    text
}

fn verb(a: Action) -> &'static str {
    tr(match a {
        Action::Buy => S::QBuy,
        Action::Develop => S::QDevelop,
        Action::Upgrade => S::QUpgrade,
        Action::Sell => S::QSell,
        Action::Skip => S::QPass,
        Action::Rent(_) | Action::Fee | Action::Tax => S::QPay,
        Action::Reward => S::QCollect,
        Action::Move => S::QRoll,
        Action::Fly => S::QFly,
        Action::Takeover(_) => S::QTakeover,
        Action::Ferry => S::QFerry,
        Action::Host => S::QHostHere,
        Action::Flight => S::QFlyHere,
    })
}

fn fortune(roll: Roll) -> &'static str {
    tr([
        S::QGift,
        S::QDividend,
        S::QRepair,
        S::QCashback,
        S::QBill,
        S::QWindfall,
    ][roll.event()])
}

fn vacant(at: usize) -> &'static str {
    tr(if quays::square(at) == Square::Beach { S::QBeach } else { S::QOpen })
}

fn level_name(at: usize, level: u8) -> String {
    match level {
        1 if quays::square(at) == Square::Beach => tr(S::QBeach).into(),
        1 => tr(S::QBare).into(),
        quays::MAX_LEVEL => tr(S::QHotel).into(),
        n => format!("{} {}", tr(S::QHouse), n - 1),
    }
}

pub(super) fn deal_name(r: Receipt, after: quays::Plot, roll: Option<Roll>) -> String {
    if let Some(pair) = roll.filter(|_| quays::square(r.at) == Square::Chance) {
        return fortune(pair).into();
    }
    match r.action {
        Action::Buy if quays::square(r.at) == Square::Beach => tr(S::QBuyBeach).into(),
        Action::Develop | Action::Upgrade => level_name(r.at, after.level),
        Action::Skip if after.owner == Some(r.seat) => tr(S::QKeep).into(),
        a => verb(a).into(),
    }
}

pub(super) fn thousands(n: u32) -> String {
    let whole = kit::num((n / 1000).into(), false);
    match (n % 1000 / 100, crate::i18n::lang()) {
        (0, _) => format!("{whole}K"),
        (part, crate::i18n::Lang::Vi) => format!("{whole},{part}K"),
        (part, _) => format!("{whole}.{part}K"),
    }
}

fn waiting(at: Vec2, t: f32) {
    for i in 0..3 {
        let hop = if common::calm() {
            0.
        } else {
            (t * 4. - i as f32 * 0.7).sin().max(0.) * 5.
        };
        art::disc(at + vec2(i as f32 * 16. - 16., -hop), 4., GOLD);
        art::ring(at + vec2(i as f32 * 16. - 16., -hop), 4., 1., RUST);
    }
}

fn goal_icon(f: Frame, goal: usize, c: Color) {
    match goal {
        0 => {
            f.seg(0., -6., 0., 8., 1.8, INK);
            f.half(0., 0., 9., 9., true, c);
            f.half(0., 0., 3.5, 9., true, CREAM);
            f.ellipse(0., 8., 8., 2., GOLD);
        }
        _ => {
            for x in [-7., 0., 7.] {
                f.rect(x - 2.7, 0., 5.4, 7., c);
                f.tri((x - 4., 0.5), (x + 4., 0.5), (x, -5.), INK);
            }
        }
    }
}

fn line(s: &str, r: Rect, y: f32, height: f32, c: Color) {
    kit::label(
        s,
        r.center().x,
        r.y + y,
        height,
        r.w,
        size::LABEL * kit::field_k(),
        c,
        0.5,
    );
}

fn side(s: &str, r: Rect, y: f32, c: Color, right: bool) {
    kit::label(
        s,
        if right { r.right() } else { r.x },
        r.y + y,
        size::LABEL + 1.0,
        r.w,
        size::LABEL * kit::field_k(),
        c,
        if right { 1.0 } else { 0.0 },
    );
}

impl LanternQuays {
    fn name_at(&self, s: usize) -> String {
        if let Some(v) = self.table() {
            let x = &v.seats[s];
            if x.kind == SeatKind::Empty && v.phase == Phase::Waiting {
                return tr(S::QEmpty).into();
            }
            if Some(s as u8) == v.you {
                return tr(S::You).into();
            }
            if !x.name.is_empty() {
                return x.name.clone();
            }
        }
        format!(
            "{} {}",
            tr(if self.net.is_none() && s >= self.people {
                S::QBot
            } else {
                S::Player
            }),
            s + 1
        )
    }

    pub(super) fn tag(&self, s: usize) -> String {
        let name = self.name_at(s);
        if self.net.is_none() && s < self.people || name.chars().count() > 8 {
            format!("{}{}", tr(S::QSeat), s + 1)
        } else {
            name
        }
    }

    fn naming(&self, say: impl Fn(&dyn Fn(usize) -> String) -> String) -> String {
        format!(
            "{}\n{}",
            say(&|s| self.name_at(s)),
            say(&|s| self.tag(s))
        )
    }

    pub(super) fn outcome_line(&self, b: &Game) -> String {
        let wins = b.winners();
        let who: Vec<String> = b
            .seats()
            .filter(|s| wins & (1 << s) != 0)
            .map(|s| self.tag(s))
            .collect();
        let why = match b.victory() {
            Some((_, quays::Win::Line)) => tr(S::QLineWin).to_owned(),
            Some((_, quays::Win::Beaches)) => tr(S::QBeachWin).to_owned(),
            None => format!(
                "{} {}",
                tr(S::QWorth),
                thousands(b.worth(wins.trailing_zeros() as usize))
            ),
        };
        let line = format!("{} · {why}", who.join(", "));
        if who.len() > 1 {
            format!("{line}\n{} · {why}", tr(S::QTie))
        } else {
            line
        }
    }

    fn leader(&self, b: &Game) -> String {
        let line = self.outcome_line(b);
        let place = tr(if b.winners().count_ones() == 1 {
            S::QFirst
        } else {
            S::QTie
        });
        format!("{place} · {line}\n{line}")
    }

    pub(super) fn paint(&self) {
        let (w, h) = (self.size.x, self.size.y);
        scene::paint(self);
        let lift = self.lift();
        let mut p = self.panel();
        p.y += lift;
        let error = self.net.as_ref().and_then(|n| n.error.as_ref());
        if let Some(b) = self.board.as_ref().filter(|_| error.is_none()) {
            self.fx.draw();
            let results = b.over() && self.moving <= 0.;
            if !results {
                for seat in b.seats() {
                    self.status_card(b, seat);
                }
            }
            if self.assets || self.guide || results {
                if !results {
                    art::rect(0., 0., w, h, alpha(INK, 0.48));
                }
                box_at(p);
                if self.guide {
                    self.instructions(p);
                } else {
                    self.ledger(b, p);
                }
            } else {
                self.play_area(b, lift);
            }
        } else {
            if !self.guide {
                let area = if h > w {
                    Rect::new(0., 0., w, p.y - 12.)
                } else {
                    Rect::new(0., 0., p.x - 12., h)
                };
                let caption = self
                    .table()
                    .filter(|v| v.phase == Phase::Waiting)
                    .and_then(|v| v.code.as_deref());
                let large = common::clampf(area.w * 0.089, 25., 49.);
                let title = caption.unwrap_or(self.title());
                let brief = format!("{} / {}", tr(S::QBeachWin), tr(S::QLineWin));
                let note = tr(if caption.is_some() { S::QRoomCode } else { S::QGoal });
                let fine = size::LABEL + 1.;
                let wide = common::text_width(title, large)
                    .max(common::text_width(note, fine) + 6.)
                    .min(area.w - 44.)
                    + 32.;
                let y = common::clampf(area.h * 0.05, 10., 40.);
                let board = Rect::new(area.center().x - wide * 0.5, y, wide, large + 36.);
                raised(board, 4., 18., CREAM);
                common::text_center(title, board.center().x, y + 4. + large * 0.92, large, INK);
                let note = format!("{note}\n{}", if caption.is_some() { note } else { &brief });
                line(&note, Rect { x: board.x + 12., w: wide - 24., ..board }, large + 22., fine, RUST);
            }
            box_at(p);
            if self.guide {
                self.instructions(p);
            } else if let Some(n) = &self.net {
                if let Some(err) = &n.error {
                    line(tr(S::QPrivate), p, 74.0, size::HEAD - 3.0, RUST);
                    let message = match err.as_str() {
                        "bad_code" => tr(S::QBadCode),
                        "bad_state" => tr(S::QBadState),
                        _ => tables::error_text(err),
                    };
                    let height = (size::LABEL + 1.0).max(size::LABEL * kit::field_k());
                    let parts =
                        crate::ui::lines(message, p.w - 8.0, |s| common::text_width(s, height));
                    for (i, part) in parts.into_iter().enumerate() {
                        line(part, p, 117.0 + i as f32 * 22.0, height, RUST);
                    }
                } else if let Some(t) = &n.table {
                    if t.phase == Phase::Results {
                        line(tr(S::QAborted), p, 90., size::HEAD, RUST);
                    } else {
                        self.room(t, p);
                    }
                } else {
                    line(tr(S::QJoin), p, 138., size::HEAD - 3., RUST);
                    waiting(vec2(p.center().x, p.y + 170.), self.clock);
                }
            } else {
                let mut paint = pieces::field(1.6);
                for x in [p.x + 14., p.right() - 14.] {
                    pieces::hang(&mut paint, vec2(x, p.y + 13.), 0.8, pieces::Kind::Lantern, CORAL, 0.);
                }
                drop(paint);
                line(tr(S::QLocal), p, 21.0, size::HEAD - 5.0, INK);
                let tags = Rect::new(p.x + 3.0, p.y, p.w - 222.0, p.h);
                side(tr(S::QPeople), tags, 63.0, INK, false);
                side(tr(S::QBots), tags, 119.0, INK, false);
                let online = tables::available();
                art::rect(p.x + 5., p.y + 203., p.w - 10., 1., alpha(INK, 0.3));
                line(
                    tr(if online { S::QPrivate } else { S::QUnavailable }),
                    p,
                    p.h - 66.0,
                    size::LABEL + 2.0,
                    if online { RUST } else { DIM },
                );
            }
        }
        if let Some((ref code, _)) = self.net.as_ref().and_then(|n| n.notice.as_ref()) {
            let banner = Rect::new(
                w * 0.5 - (w - 18.).min(440.) / 2.,
                h - 55.,
                (w - 18.).min(440.),
                45.,
            );
            kit::surface(banner, 10., INK, CORAL);
            line(
                tables::error_text(code),
                banner,
                28.,
                size::LABEL + 1.,
                CREAM,
            );
        }
        let mut i = 0;
        let bot = self.local_bot().map(Key::Deal);
        for (key, r, on) in self.buttons() {
            let depth = self.press.depth(r);
            if (self.keys && on && self.focus == i) || bot == Some(key) {
                halo(r, 3., 16., GOLD);
            }
            self.button(key, r, on, depth);
            i += usize::from(on);
        }
    }

    fn instructions(&self, p: Rect) {
        let title = if self.details { S::QSpecial } else { S::QHelp };
        let time = if self.net.is_some() { S::QRoomTime } else { S::QSettleAt };
        let rules = if self.details {
            [S::QGuide4, S::QGuide5, S::QGuide6, S::QGuide7, S::QGuide8, S::QGuide11, S::QGuide12]
        } else {
            [S::QGuide9, S::QGuide10, S::QGuide1, S::QGuide2, S::QGuide3, S::QOrder, time]
        };
        line(tr(title), p, 27., size::HEAD - 2., INK);
        for (i, s) in rules.into_iter().enumerate() {
            let rule = tr(s).replace("{}", &thousands(quays::SALARY));
            let c = if i < 2 && !self.details { TEAL } else { INK };
            line(&rule, p, 55. + 23. * i as f32, size::LABEL + 2., c);
        }
        if let Some(n) = self.net.as_ref().filter(|_| self.board.is_some()) {
            let clock = format!("{} · {}s", tr(S::QLive), n.left.ceil() as u32);
            line(&clock, p, 221., size::LABEL, RUST);
        } else {
            for i in 0..2 {
                let c = if usize::from(self.details) == i { TEAL } else { DIM };
                art::disc(vec2(p.center().x - 7. + 14. * i as f32, p.y + 216.), 3., c);
            }
        }
    }

    fn room(&self, t: &TableView, p: Rect) {
        let status = if !self.net.as_ref().is_some_and(Net::connected) {
            S::QRecover
        } else if t.players() < 2 {
            S::QNeed
        } else if t.host {
            S::QPrivate
        } else {
            S::QWaiting
        };
        line(tr(status), p, 19.0, size::LABEL + 2.0, RUST);
        for (i, s) in t.seats.iter().enumerate() {
            let y = 39.0 + i as f32 * 19.5;
            self.badge(p, y, i);
            let (info, c) = if s.host {
                (tr(S::QHost), RUST)
            } else if s.kind == SeatKind::Bot {
                (tr(S::QBot), DIM)
            } else if s.away {
                (tr(S::QAway), CORAL)
            } else if s.connected {
                (tr(S::QReady), TEAL)
            } else {
                ("", DIM)
            };
            side(
                &self.name_at(i),
                Rect::new(p.x + 30.0, p.y, p.w - 120.0, p.h),
                y,
                if s.kind == SeatKind::Empty { DIM } else { INK },
                false,
            );
            side(info, p, y, c, true);
        }
        if !t.host {
            line(tr(S::QGoal), p, 152.0, size::LABEL + 2.0, INK);
            waiting(vec2(p.center().x, p.y + 178.), self.clock);
        }
        if t.players() >= 2 {
            if let Some(left) = t.starts_in {
                label(
                    format_args!("{} {}", tr(S::QStartsIn), minutes(left)),
                    |s| {
                        line(
                            s,
                            p,
                            if t.host { p.h - 176.0 } else { 204.0 },
                            size::LABEL,
                            DIM,
                        )
                    },
                );
            }
        }
    }

    fn badge(&self, p: Rect, y: f32, s: usize) {
        let center = vec2(p.x + 14.0, p.y + y - 5.0);
        art::disc(center, 9.6, SEATS[s]);
        label(format_args!("{}", s + 1), |n| {
            kit::label(
                n,
                center.x,
                center.y + 4.8,
                size::LABEL,
                18.0,
                size::LABEL,
                INK,
                0.5,
            )
        });
    }

    pub(super) fn seat_card(&self, s: usize) -> Rect {
        let (w, h) = (self.size.x, self.size.y);
        if !self.tall() {
            let x = w - column(self.size) + 6.;
            let room = column(self.size) - 12.;
            if h >= 600. {
                return Rect::new(x, 10. + s as f32 * 74., room, 64.);
            }
            let height = if self.tight() { 32. * self.unit } else { 52. };
            let width = (room - 8.) * 0.5;
            return Rect::new(
                x + (s % 2) as f32 * (width + 8.),
                6. + (s / 2) as f32 * (height + 7.),
                width,
                height,
            );
        }
        let width = (w * 0.456).max(146.).min(w * 0.47);
        let height = common::clampf(width * 0.311, 48., (h * 0.1).max(48.));
        let border = common::clampf(w * 0.01, 4., 12.);
        Rect::new(
            if s >= 2 { w - width - border } else { border },
            if s == 0 || s == 3 {
                h - height - border
            } else {
                border
            },
            width,
            height,
        )
    }

    pub(super) fn shown_cash(&self, b: &Game, s: usize) -> u32 {
        let cash = b.players()[s].cash;
        let Some(r) = self
            .last
            .filter(|r| self.moving > 0. && r.amount > 0 && r.sold == 0 && !common::calm())
        else {
            return cash;
        };
        let k = if r.action.roll() {
            1. - self.moving / COUNT
        } else {
            (TURN_END - self.moving) / COUNT
        };
        let rest = (r.amount as f32 * (1. - art::smooth(common::clampf(k, 0., 1.)))) as u32;
        let rest = rest / 1000 * 1000;
        let owner = match r.action {
            Action::Rent(o) | Action::Takeover(o) => Some(o),
            _ => None,
        };
        if owner == Some(s) || r.seat == s && !r.action.cost() {
            cash.saturating_sub(rest)
        } else if r.seat == s {
            cash + rest
        } else {
            cash
        }
    }

    fn status_card(&self, b: &Game, s: usize) {
        let right = self.tall() && s >= 2;
        let bottom = self.tall() && (s == 0 || s == 3);
        let r = self.seat_card(s);
        let Rect {
            x,
            y,
            w: width,
            h: height,
        } = r;
        let on = if b.over() {
            b.winners() & (1 << s) != 0
        } else {
            self.actor(b) == s
        };
        if on {
            let g = if common::calm() {
                3.
            } else {
                3.2 + 0.8 * (self.clock * 4.).sin()
            };
            halo(r, g, 14., CREAM);
        }
        raised(r, 2.6, 13., if on { GOLD } else { CREAM });
        let head = height * 0.98;
        let avatar = Rect::new(if right { r.right() - head } else { x }, y, head, height);
        let center = avatar.center();
        art::disc(center, height * 0.41, INK);
        art::disc(center, height * 0.41 - 2., art::mix(SEATS[s], CREAM, 0.62));
        let spot = center + vec2(0., height * 0.04);
        let side = if right { -1. } else { 1. };
        pieces::portrait(&mut pieces::field(height / 21.), spot, height / 58., s, side);
        let tx = if right { x + 3. } else { x + head + 3. };
        let room = width - head - 7.;
        let col = if on { INK } else { DIM };
        let floor = size::LABEL * self.unit;
        let size = (height * 0.25).max(floor);
        kit::label(
            &self.naming(|name| name(s)),
            tx + room * 0.5,
            y + height * 0.258 + size * 0.34,
            size,
            room,
            floor,
            col,
            0.5,
        );
        let cash_y = y + height * 0.72;
        let cash_size = (height * 0.30).max(floor);
        let cash = self.shown_cash(b, s);
        let text = if self.tight() {
            thousands(cash)
        } else {
            kit::num(cash.into(), false)
        };
        let coin = if self.tight() { 0. } else { height * 0.32 };
        let tw = kit::label(
            &text,
            tx + (room - coin) * 0.5,
            cash_y + cash_size * 0.34,
            cash_size,
            room - coin,
            floor,
            INK,
            0.5,
        );
        if coin > 0. {
            let spot = vec2(tx + (room + tw) * 0.5 + 2., cash_y);
            pieces::coin(&mut pieces::field(1.6), spot, height / 72., -0.4);
        }
        if on {
            let p = vec2(
                if right {
                    avatar.right() - 8.
                } else {
                    avatar.x + 8.
                },
                if bottom { y + 8. } else { r.bottom() - 8. },
            );
            let f = Frame::new(p, 0., (height / 48.).min(1.));
            f.disc(0., 0., 10., INK);
            f.disc(0., 0., 7.9, CORAL);
            f.star(0., 0., 6.4, 3., 5, -1.57, CREAM);
        }
    }

    fn ledger(&self, b: &Game, p: Rect) {
        let end = b.over();
        let title = if self.settlement == Settlement::Asking {
            tr(S::QAsk).to_owned()
        } else if end {
            self.leader(b)
        } else {
            tr(S::QAssets).to_owned()
        };
        line(&title, p, 24., size::HEAD - 3., RUST);
        let col =
            |start: f32, end: f32| Rect::new(p.x + p.w * start, p.y, p.w * (end - start) - 4., p.h);
        for (i, head) in HEADS.into_iter().enumerate() {
            side(tr(head), col(COLUMNS[i], COLUMNS[i + 1]), 48., DIM, i > 0);
        }
        let ahead = if end { b.winners() } else { b.leaders() };
        let marked = end || ahead.count_ones() < b.seats().count() as u32;
        for (i, s) in b.seats().enumerate() {
            let y = 72. + i as f32 * 24.;
            if marked && ahead & (1 << s) != 0 {
                art::rrect(
                    Rect::new(p.x, p.y + y - 18., p.w, 23.),
                    6.,
                    alpha(GOLD, if end { 0.47 } else { 0.22 }),
                );
            }
            art::disc(vec2(p.x + 6., p.y + y - 5.), 5., SEATS[s]);
            let name = if self.net.is_none() {
                self.tag(s)
            } else {
                format!("{}\n{}{}", self.name_at(s), tr(S::QSeat), s + 1)
            };
            side(&name, col(0.05, COLUMNS[1]), y, INK, false);
            for (n, i) in [(b.players()[s].cash, 1), (b.worth(s), 2)] {
                side(&thousands(n), col(COLUMNS[i], COLUMNS[i + 1]), y, INK, true);
            }
            for (i, (got, need)) in Self::progress(b, s).into_iter().enumerate() {
                label(format_args!("{got}/{need}"), |s| {
                    side(
                        s,
                        col(COLUMNS[i + 3], COLUMNS[i + 4]),
                        y,
                        if got + 1 >= need { RUST } else { TEAL },
                        true,
                    )
                });
            }
        }
        if end && self.net.is_some() {
            if let Some(secs) = self.table().and_then(|t| t.starts_in) {
                label(
                    format_args!("{} {}", tr(S::QNextIn), minutes(secs)),
                    |s| line(s, p, 169., size::LABEL, DIM),
                );
            }
        } else if end {
            label(format_args!("{} · {}", tr(S::QScore), b.score(0)), |s| {
                line(s, p, 199., size::HEAD - 4., RUST)
            });
        } else if self.can_settle() {
            line(tr(S::QSettleNow), p, 167., size::LABEL, TEAL);
        } else {
            for (i, rule) in [S::QGuide9, S::QGuide10, S::QGuide5].into_iter().enumerate() {
                line(tr(rule), p, 166. + 17. * i as f32, size::LABEL, TEAL);
            }
            let time = if self.net.is_some() {
                S::QRoomTime
            } else {
                S::QSettleAt
            };
            line(tr(time), p, 222., size::LABEL, INK);
        }
    }

    pub(super) fn lift(&self) -> f32 {
        let Some(b) = self.board.as_ref() else {
            return 0.;
        };
        let up = b.over() || b.roll().is_some();
        if !up || self.moving > 0. || self.guide || self.assets || self.stage >= 0.3 {
            return 0.;
        }
        let panel = if b.over() { self.panel() } else { self.info() };
        let bottom = if !b.over() && self.tall() {
            self.seat_card(0).y
        } else {
            self.size.y
        };
        let room = common::clampf(bottom - panel.bottom() - 6., 0., 26.);
        (1. - common::drop_in(self.stage / 0.3)) * room
    }

    fn dice(&self, r: Receipt, pair: [u8; 2], spot: Vec2, k: f32) {
        let age = WALK - self.moving;
        let a = if common::calm() {
            1.
        } else {
            (age / DICE).min(1.)
        };
        let (hop, turn) = if a < 0.62 {
            ((a / 0.62 * TAU * 0.5).sin(), 1. - a / 0.62)
        } else {
            (((a - 0.62) / 0.38 * TAU * 0.5).sin() * 0.24, 0.)
        };
        for (i, &face) in pair.iter().enumerate() {
            let dir = if i == 0 { -1. } else { 1. };
            let ground = spot + vec2(dir * (27. + hop * 12.) * k, 8. * k);
            let up = ground - vec2(0., hop * 40. * k);
            let tumble = vec3(turn * 9., dir * (0.5 + turn * 4.), turn * dir * 7.);
            let mut paint = pieces::field(clampf(k * 2.4, 2., 4.4));
            pieces::die(&mut paint, up, k * (0.98 + hop * 0.35), face, tumble);
        }
        if a >= 1. {
            let [x, y] = pair;
            let text = if r.from == r.at {
                format!("{x} + {y}")
            } else {
                format!("{x} + {y} = {} · {}", x + y, city(r.at))
            };
            self.plate(&text, if x == y { hex(0xf0a184) } else { CREAM }, age - DICE);
        }
    }

    fn plate(&self, text: &str, edge: Color, age: f32) {
        let roll = self.roll_button();
        let height = 34. * self.unit;
        let drop = (1. - common::drop_in(common::clampf(age / 0.25, 0., 1.))) * 8.;
        let r = Rect::new(roll.x, roll.center().y - height * 0.5 + drop, roll.w, height);
        raised(r, 3., 10., edge);
        let size = size::LABEL + 3.;
        let word = Rect::new(r.x + 8., r.y, r.w - 16., r.h);
        line(text, word, r.h * 0.5 + size * 0.36, size, INK);
    }

    fn receipt(&self, b: &Game, r: Receipt) {
        let age = TURN_END - self.moving;
        let mut p = self.outcome();
        p.y += 5.;
        p.h -= 5.;
        p.y += (1. - common::drop_in((age / 0.25).min(1.))) * 14.;
        box_at(p);
        let plot = b.plots()[r.at];
        let title = format!("{}  {}", deal_name(r, plot, None), amount(r));
        let who = self.naming(|name| match r.action {
            Action::Rent(o) | Action::Takeover(o) => {
                format!("{} {} {}", name(r.seat), tr(S::QPaysTo), name(o))
            }
            _ => format!("{} · {}", name(r.seat), city(r.at)),
        });
        let note = if r.sold > 0 {
            sales(r)
        } else if plot.owner.is_some() {
            format!("{} · {}", city(r.at), Self::standing(b, r.at))
        } else {
            String::new()
        };
        let tint = if r.action.cost() { RUST } else { TEAL };
        let head = (p.h * 0.25).min(size::HEAD);
        for (text, y, size, c) in [
            (title.trim(), 0.27, head, tint),
            (&who, 0.59, size::LABEL + 1., INK),
            (&note, 0.88, size::LABEL, DIM),
        ] {
            line(text, p, p.h * y, size, c);
        }
    }

    fn turn_cap(&self, b: &Game, mine: bool) {
        let seat = self.actor(b);
        let alone = self.net.is_some() || self.people == 1;
        let text = self.naming(|name| {
            let who = if mine && alone {
                tr(S::QYourTurn).to_owned()
            } else {
                name(seat)
            };
            let status = match &self.net {
                Some(n) if !n.connected() => tr(S::QRecover).to_owned(),
                Some(n) if n.table.as_ref().is_some_and(|t| t.you.is_none()) => {
                    tr(S::QNext).to_owned()
                }
                Some(n) if self.moving <= 0. => format!("{}s · {who}", n.left.ceil() as u32),
                _ => who,
            };
            format!("{status} · {} {}", tr(S::QRound), b.round())
        });
        let late = mine && self.net.as_ref().is_some_and(|n| n.left <= 5.);
        let mut cap = self.cap();
        if self.moving <= 0. {
            cap.y -= (1. - common::drop_in((self.stage / 0.25).min(1.))) * 10.;
        }
        plate(cap, 12., CREAM);
        art::disc(vec2(cap.x + 14., cap.center().y), 5.6, INK);
        art::disc(vec2(cap.x + 14., cap.center().y), 3.8, SEATS[seat]);
        line(
            &text,
            Rect::new(cap.x + 22., cap.y, cap.w - 32., cap.h),
            cap.h * 0.7,
            size::LABEL + 1.,
            if late { RUST } else { INK },
        );
    }

    fn goal_strip(&self, b: &Game) {
        if self.near() && !self.tall() && self.inspect.is_none() {
            return;
        }
        let seat = self.actor(b);
        let p = self.goals();
        raised(p, 3., 12., CREAM);
        let u = self.unit;
        if let Some(at) = self.inspect {
            let title = format!("{} · {}", city(at), scene::short(at));
            let detail = if let Some(owner) = b.plots()[at].owner {
                format!("{} · {}", self.tag(owner), Self::standing(b, at))
            } else {
                format!("{} · {} · {} +{}", tr(S::QOpen), thousands(quays::price(at)),
                    tr(S::QRentShort), thousands(b.purchase_rent(at)))
            };
            line(&title, p, 16. * u, size::LABEL + 2., INK);
            line(&detail, p, 34. * u, size::LABEL + 1., TEAL);
            return;
        }
        let w = p.w / 2.;
        for (i, (name, (got, need))) in [S::QSands, S::QSide]
            .into_iter()
            .zip(Self::progress(b, seat))
            .enumerate()
        {
            let x = p.x + w * i as f32;
            let c = if got + 1 >= need { RUST } else { TEAL };
            goal_icon(Frame::new(vec2(x + 16. * u, p.y + 18. * u), 0., u), i, c);
            let word = Rect::new(x + 29. * u, p.y, w - 32. * u, p.h);
            line(tr(name), word, 16. * u, size::LABEL, INK);
            label(format_args!("{got}/{need}"), |s| {
                line(s, word, 31. * u, size::LABEL + 1., c)
            });
            let bar = Rect::new(x + 8. * u, p.y + p.h - 8. * u, w - 16. * u, 4. * u);
            let segment = (bar.w + 3.) / need as f32;
            for j in 0..need {
                let cell = Rect { x: bar.x + segment * j as f32, w: segment - 3., ..bar };
                art::rrect(cell, 2. * u, if j < got { c } else { hex(0xdcc9a0) });
            }
        }
    }

    fn progress(b: &Game, s: usize) -> [(usize, usize); 2] {
        [
            (b.beaches(s), quays::BEACHES.len()),
            b.best_line(s),
        ]
    }

    fn play_area(&self, b: &Game, lift: f32) {
        let map = scene::Board::new(self.size);
        let near = self.near();
        let stage = self.stage();
        let zoom = art::smooth(self.zoom);
        let small = size::LABEL * self.unit + 1.;
        let large = common::clampf(map.ry * 0.108, size::LABEL + 1., size::HEAD + 8.);
        let sz = large + (small - large) * zoom;
        let corner = if self.tall() {
            vec2(10. + small * 2.1, self.seat_card(1).bottom() + 10. + small)
        } else {
            vec2(stage.o.x, 14. + small)
        };
        let clock = (map.o - vec2(0., map.ry * 0.32)).lerp(corner, zoom);
        let sign = Frame::new(clock, 0., sz / 20.);
        sign.rrect(-42., -16., 84., 34., 16., INK);
        for x in [-33., 33.] {
            sign.disc(x, 0., 2.2, GOLD);
        }
        let last_minute = self.net.is_some() && self.remaining <= 60.;
        let secs = if self.net.is_some() {
            self.remaining.ceil() as u32
        } else {
            (MATCH_SECONDS - self.remaining) as u32
        };
        label(format_args!("{:02}:{:02}", secs / 60, secs % 60), |s| {
            common::text_center(s, clock.x, clock.y + sz * 0.39, sz, if last_minute { GOLD } else { CREAM })
        });
        let roll = self.roll_button();
        if self.moving > 0. {
            self.goal_strip(b);
            if let Some(r) = self.last {
                if r.action.roll() {
                    self.turn_cap(b, false);
                    if let Some(pair) = b.roll().filter(|_| r.action == Action::Move) {
                        let (spot, k) = if near {
                            let k = common::clampf(stage.u, 0.8, 1.4);
                            let y = (stage.o.y - 88. * stage.u).max(self.sky() + 66. * k);
                            (vec2(stage.o.x, y), k)
                        } else {
                            (map.o, common::clampf(map.rx / 340., 0.72, 1.2))
                        };
                        self.dice(r, pair.dice(), spot, k);
                    } else {
                        let text = format!("{} · {}", tr(S::QFly), city(r.at));
                        self.plate(&text, CREAM, WALK - self.moving);
                    }
                } else {
                    self.receipt(b, r);
                }
            }
        } else if b.roll().is_some() {
            self.offer_panel(b, lift);
        } else {
            let mine = self.mine(b.turn());
            self.goal_strip(b);
            if b.round() == 1 && self.inspect.is_none() {
                let p = self.goals();
                let y = if self.tall() { p.y - 27. } else { p.bottom() + 7. };
                if (self.tall() && y > map.o.y + map.ry + 5.) || (!self.tall() && y + 22. < self.size.y) {
                    let r = Rect::new(p.center().x - 103., y, 206., 22.);
                    art::rrect(r, 11., INK);
                    line(tr(S::QTapLot), r, 16., size::LABEL, CREAM);
                }
            }
            self.turn_cap(b, mine);
            if mine && !common::calm() {
                let g = 2.5 + 1.5 * (self.clock * 4.).sin();
                halo(roll, g, 19., CREAM);
            }
        }
    }

    fn standing(b: &Game, at: usize) -> String {
        format!(
            "{} · {} {}",
            level_name(at, b.plots()[at].level),
            tr(S::QRentShort),
            thousands(b.rent(at))
        )
    }

    fn plot_line(&self, b: &Game, at: usize) -> String {
        match b.plots()[at].owner {
            None => vacant(at).into(),
            Some(o) if o != b.turn() => {
                self.naming(|name| format!("{} · {}", Self::standing(b, at), name(o)))
            }
            Some(_) => Self::standing(b, at),
        }
    }

    pub(super) fn hint(&self, b: &Game, r: Receipt) -> Option<String> {
        let plot = b.plots()[r.at];
        let me = b.players()[r.seat];
        let own = plot.owner == Some(r.seat);
        let lot = matches!(quays::square(r.at), Square::City(_) | Square::Beach);
        if r.sold > 0 {
            return Some(sales(r));
        }
        if matches!(r.action, Action::Rent(_)) {
            if plot.level == quays::MAX_LEVEL {
                return Some(tr(S::QSafe).into());
            }
            if b.offer(quays::TAKEOVER).is_none() {
                return Some(tr(S::QShortBuy).into());
            }
        }
        if lot && r.action == Action::Skip && !own
            || own
                && r.action == Action::Skip
                && quays::square(r.at) != Square::Beach
                && plot.level < quays::MAX_LEVEL
                && (plot.level != 3 || me.lapped)
        {
            return Some(tr(S::QShort).into());
        }
        if let Some(m) = self.last.filter(|m| m.action.roll() && m.amount > 0) {
            return Some(format!("{} {}", tr(S::QSalary), amount(m)));
        }
        let hint = if own && quays::square(r.at) == Square::Beach {
            S::QNoBuild
        } else if own && plot.level == quays::MAX_LEVEL {
            S::QMax
        } else if matches!(quays::square(r.at), Square::City(_))
            && plot.owner.is_none_or(|o| o == r.seat)
            && plot.level < 4
            && !me.lapped
        {
            S::QLapFirst
        } else {
            return None;
        };
        Some(tr(hint).into())
    }

    fn offer_panel(&self, b: &Game, lift: f32) {
        let mut p = self.info();
        p.y += lift;
        box_at(p);
        let Some((r, _)) = Self::preview(b, 1) else {
            return;
        };
        let Some(pair) = b.roll() else { return };
        let [a, d] = pair.dice();
        let walked = self.last.is_none_or(|m| m.action == Action::Move && m.from != m.at);
        let place = city(r.at);
        let title = self.naming(|name| {
            let who = name(r.seat);
            let mut title = match self.last {
                Some(m) if m.action == Action::Fly => format!("{who} · {}", tr(S::QFly)),
                _ if walked => format!("{who} · {a} + {d} = {}", a + d),
                _ => format!("{who} · {a} + {d}"),
            };
            if let Some(n) = &self.net {
                let _ = write!(title, " · {}s", n.left.ceil() as u32);
            }
            title
        });
        let title = format!("{} · {place}\n{title}", title.lines().next().unwrap_or(""));
        let late = self.net.as_ref().is_some_and(|n| n.left <= 5.);
        let tint = if late { RUST } else { DIM };
        let ([y0, y1, y2, y3], ..) = self.offer_lines(b);
        let extra = if self.tight() { 0. } else { 1. };
        line(&title, p, y0, size::LABEL + extra, tint);
        let head = if self.tight() { 17. * self.unit } else { size::HEAD };
        let me = b.players()[r.seat];
        let square = quays::square(r.at);
        let Some((target, after)) = self.picked(b).and_then(|c| Self::preview(b, c)) else {
            let note = match square {
                Square::Isle => Some(tr(if me.stuck > 0 { S::QStranded } else { S::QFreeIsle })),
                Square::Festival => Some(tr(S::QNoLots)),
                Square::Airport => Some(tr(S::QNoFlight)),
                _ => None,
            };
            let hint = self.hint(b, r).or(note.map(str::to_owned)).unwrap_or_default();
            let lot = matches!(square, Square::City(_) | Square::Beach);
            let owner = b.plots()[r.at].owner;
            let level = level_name(r.at, b.plots()[r.at].level);
            let what = match owner {
                _ if square == Square::Chance => fortune(pair).to_owned(),
                _ if !lot => city(r.at).to_owned(),
                None => vacant(r.at).to_owned(),
                Some(o) if o != r.seat => {
                    self.naming(|name| format!("{level} · {}", name(o))) + "\n" + &level
                }
                Some(_) => level,
            };
            let gain = if !lot {
                amount(r)
            } else if owner.is_none() {
                format!("{} +{}", tr(S::QRentShort), thousands(b.purchase_rent(r.at)))
            } else {
                format!("{} {}", tr(S::QRentShort), thousands(b.rent(r.at)))
            };
            if let Some(words) = self.offers(b).0 {
                line(&hint, p, y1, size::LABEL, RUST);
                let words = Rect { x: words.x + 4., y: words.y + lift, w: words.w - 4., ..words };
                let floor = size::LABEL * kit::field_k();
                let size = (size::LABEL + 3. * extra).max(floor);
                let rows: &[&str] = if gain.is_empty() { &[&what] } else { &[&what, &gain] };
                let step = size + 4.;
                for (i, text) in rows.iter().enumerate() {
                    let y = words.center().y + size * 0.35 + step * (i as f32 - (rows.len() - 1) as f32 * 0.5);
                    kit::label(text, words.x, y, size, words.w, floor, INK, 0.);
                }
            } else {
                line(city(r.at), p, y1, head, INK);
                line(&format!("{} · {gain}", what.lines().last().unwrap_or("")), p, y2, size::LABEL, TEAL);
                line(&hint, p, y3, size::LABEL, RUST);
            }
            return;
        };
        let heading = if square == Square::Chance { tr(S::QLuckOrFly) } else { city(r.at) };
        line(heading, p, y1, head, INK);
        let detail = if target.action == Action::Host {
            let boost = match b.festival() {
                Some((f, n)) if f == target.at => (n + 1).min(quays::FESTIVAL_MAX),
                _ => 2,
            };
            format!("{} {} · x{boost}", tr(S::QHostOn), city(target.at))
        } else if target.action == Action::Upgrade {
            format!("{} {}", tr(S::QCrew), city(target.at))
        } else {
            format!("{} {}", tr(S::QFlyTo), city(target.at))
        };
        line(&detail, p, y2, size::LABEL + 2. * extra, TEAL);
        let hint = if target.action == Action::Host {
            format!("{} {}", tr(S::QRent), thousands(after.rent(target.at)))
        } else if b.plots()[target.at].owner.is_none() {
            format!("{} · {}", vacant(target.at), thousands(quays::price(target.at)))
        } else {
            self.plot_line(b, target.at)
        };
        line(&hint, p, y3, size::LABEL, RUST);
    }

    fn atlas(&self, r: Rect) {
        let Some(b) = &self.board else { return };
        let c = r.center();
        if self.map {
            let f = Frame::new(c + vec2(0., 1.), 0., r.w / 48.);
            let tile = [(-15., 9.), (-10., -6.), (10., -6.), (15., 9.)];
            f.poly(&tile, GOLD);
            f.trace(&tile, 2., INK);
            pieces::portrait(&mut pieces::field(1.5), c - vec2(0., r.w * 0.05), r.w / 82., b.turn(), 1.);
            return;
        }
        let half = r.w * 0.34;
        let ring = [(0., half), (-half, 0.), (0., -half), (half, 0.)];
        Frame::at(c).poly(&ring, hex(0x7fc0b0));
        Frame::at(c).trace(&ring, 2., INK);
        let ends = [vec2(0., half), vec2(-half, 0.), vec2(0., -half), vec2(half, 0.)];
        let here = b.players()[b.turn()].at;
        for i in 0..quays::STOPS {
            let p = c + ends[i / 8].lerp(ends[(i / 8 + 1) % 4], (i % 8) as f32 / 8.);
            let (size, paint) = match b.plots()[i].owner {
                Some(s) => (r.w * 0.05, SEATS[s]),
                None => (r.w * 0.034, INK),
            };
            art::disc(p, size, paint);
            if i == here {
                art::ring(p, r.w * 0.085, 2., CORAL);
            }
        }
    }

    fn button(&self, key: Key, r: Rect, on: bool, depth: f32) {
        use Key::*;
        let button = |c: Color| {
            let c = if on { c } else { art::mix(c, hex(0xc4b9a6), 0.7) };
            let radius = (r.h * 0.42).min(18.);
            let w = scene::LINE;
            let fill = if c == INK { hex(0x2b5f63) } else { c };
            art::rrect(r, radius, INK);
            let y = r.y + w + depth * 2.;
            let side = Rect::new(r.x + w, y, r.w - 2. * w, r.bottom() - y - w);
            art::rrect(side, radius - w, solid::tone(fill, 0.));
            let face = Rect { h: side.h - 4.4 + depth * 2., ..side };
            art::rrect(Rect { h: face.h + 1.4, ..face }, radius - w, INK);
            art::rrect(face, radius - w, fill);
            face
        };
        let ink = |c: Color| if c == INK || c == TEAL || c == RUST { CREAM } else { INK };
        let (key, c) = match key {
            RollDice => {
                let active = self.board.as_ref().is_some_and(|b| self.mine(b.turn()));
                let bg = button(GOLD);
                let k = r.h / 68.;
                let mut paint = pieces::field(clampf(k * 2., 1.6, 3.));
                for (dx, y, a, n) in [(19., -3., 0.5, 5), (39., 5., -0.35, 3)] {
                    let spot = vec2(r.x + dx * k, bg.center().y + y * k);
                    pieces::die(&mut paint, spot, k * 0.46, n, vec3(0., a, 0.));
                }
                drop(paint);
                let offset = 55. * k;
                let word = if on {
                    tr(S::QRoll)
                } else if active {
                    tr(S::QSending)
                } else {
                    tr(S::QEnded)
                };
                line(
                    word,
                    Rect::new(r.x + offset, bg.y, r.w - offset - 8., bg.h),
                    bg.h * 0.64,
                    common::clampf(k * 24., size::LABEL + 4., size::HEAD),
                    INK,
                );
                return;
            }
            Deal(i) => {
                let Some((rct, b)) = self.board.as_ref().and_then(|b| Self::preview(b, i)) else {
                    return;
                };
                let after = b.plots()[rct.at];
                let c = match rct.action {
                    Action::Rent(_) | Action::Tax | Action::Fee => RUST,
                    Action::Skip | Action::Sell => CREAM,
                    Action::Takeover(_) => GOLD,
                    Action::Develop | Action::Upgrade if after.level == quays::MAX_LEVEL => GOLD,
                    _ => INK,
                };
                let bg = button(c);
                let word = Rect::new(bg.x + 2., bg.y, bg.w - 4., bg.h);
                let name = deal_name(rct, after, self.board.as_ref().and_then(Game::roll));
                let floor = size::LABEL * kit::field_k();
                let whole = format!("{name} {}", amount(rct));
                let whole = whole.trim_end();
                let mut rows = vec![whole];
                let sum = amount(rct);
                if common::text_width(whole, floor) > word.w {
                    rows = vec![&name, &sum];
                }
                let rent = matches!(
                    rct.action,
                    Action::Buy | Action::Develop | Action::Upgrade | Action::Takeover(_)
                )
                .then(|| thousands(b.rent(rct.at)))
                .map(|n| format!("{} +{n}\n+{n}", tr(S::QRentShort)));
                let lead = i == 1 && self.board.as_ref().is_some_and(|b| self.beside(b));
                let lone = lead && rct.action == Action::Buy;
                rows.extend(rent.as_deref().filter(|_| !lone));
                let extra = if self.tight() { 0. } else { 1. };
                let size = size::LABEL + if rows.len() == 1 { 3. * extra } else { extra };
                let step = if self.tight() { 14.5 * self.unit } else { 17. };
                let first = bg.h * 0.5 + size * 0.36 - step * 0.5 * (rows.len() - 1) as f32;
                for (n, text) in rows.iter().enumerate() {
                    let gain = rent.is_some() && !lone && n + 1 == rows.len();
                    kit::label(
                        text,
                        word.center().x,
                        word.y + first + step * n as f32,
                        size.max(floor),
                        word.w,
                        if gain { size::CAPTION * kit::field_k() } else { floor },
                        if gain && c == INK { hex(0xfbd27c) } else { ink(c) },
                        0.5,
                    );
                }
                return;
            }
            Pick(next) => {
                let bg = button(GOLD);
                let f = Frame::new(bg.center() + vec2(0., 1.), 0., 1.);
                let d = if next { 1. } else { -1. };
                f.tri((-5. * d, -10.), (7. * d, 0.), (-5. * d, 10.), INK);
                return;
            }
            Map => {
                let bg = button(CREAM);
                self.atlas(bg);
                return;
            }
            Assets | Guide if self.board.is_some() => {
                let center = r.center() + vec2(0., depth * 2.);
                art::disc(center + vec2(0., 2.6), 21., INK);
                art::disc(center, 21., INK);
                art::disc(center, 18.7, CREAM);
                match key {
                    Assets => pieces::coin(&mut pieces::field(2.), center, 1.1, -0.4),
                    _ => line("?", r, 31., size::HEAD, INK),
                }
                return;
            }
            People(n) | Bots(n) => {
                let active = matches!(key, People(_)) && n == self.people
                    || matches!(key, Bots(_)) && n == self.bots;
                let bg = if active {
                    button(GOLD)
                } else {
                    let fill = if on { hex(0xfff8e6) } else { hex(0xe6d6b3) };
                    kit::surface(r, 14., fill, if on { INK } else { hex(0xb8a78c) });
                    r
                };
                label(format_args!("{n}"), |s| {
                    line(
                        s,
                        bg,
                        bg.h * 0.64,
                        size::HEAD - 4.,
                        if active || on { INK } else { hex(0x93836f) },
                    )
                });
                return;
            }
            Guide => (S::QHelp, CREAM),
            Page => (if self.details { S::QBasics } else { S::QMore }, CREAM),
            Local => (S::QStart, GOLD),
            Host => (S::QCreate, INK),
            Code => (S::QCode, CREAM),
            Back if self.settlement == Settlement::Asking => (S::QKeepPlaying, INK),
            Back => (S::QClose, INK),
            Begin => (S::QBegin, GOLD),
            Share => (if self.guide { S::QBriefShare } else { S::QInvite }, INK),
            Exit => (if self.table().is_some() { S::QExit } else { S::QBack }, CREAM),
            Plus => (S::QAdd, CREAM),
            Minus => (S::QRemove, CREAM),
            Again => (
                if self
                    .table()
                    .is_some_and(|t| t.you.is_none_or(|s| t.seats[s as usize].ready))
                {
                    S::QEnded
                } else {
                    S::PlayAgain
                },
                GOLD,
            ),
            Setup => (S::QSetup, INK),
            Assets => (S::QAssets, INK),
            Settle => (S::QSettle, CREAM),
            Confirm => (S::QConfirm, RUST),
            Finish => (S::QFinish, GOLD),
        };
        let bg = button(c);
        line(tr(key), bg, bg.h * 0.63, size::LABEL + 3., ink(c));
    }
}
