use super::scene::{self, city, CORAL, CREAM, GOLD, INK, SEATS};
use super::*;
use crate::art::{self, hex, Frame};
use crate::common::{alpha, label};
use crate::kit;
use crate::ui::size;
use std::f32::consts::TAU;

const DIM: Color = hex(0x466372);
const PANEL: Color = hex(0xfffdf3);
const TEAL: Color = hex(0x006a66);
const RUST: Color = hex(0xab3724);
const COUNT: f32 = 0.7;
pub(super) const COLUMNS: [f32; 6] = [0., 0.22, 0.475, 0.73, 0.87, 1.];
pub(super) const HEADS: [S; 5] = [S::QPeople, S::QCash, S::QWorth, S::QSands, S::QSide];

fn raised(r: Rect, drop: f32, radius: f32, shade: f32, fill: Color, edge: Color) {
    art::rrect(Rect::new(r.x, r.y + drop, r.w, r.h), radius, alpha(INK, shade));
    kit::surface(r, radius, fill, edge);
}

fn halo(r: Rect, g: f32, radius: f32, c: Color) {
    art::rrect(Rect::new(r.x - g, r.y - g, r.w + 2. * g, r.h + 2. * g), radius, c);
}

fn box_at(r: Rect) {
    let panel = Rect::new(r.x - 6., r.y - 5., r.w + 12., r.h + 10.);
    raised(panel, 4., 16., 0.22, PANEL, hex(0xd4ebdf));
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
        scene::sky(self.size, self.clock);
        let lift = self.lift();
        let mut p = self.panel();
        p.y += lift;
        let error = self.net.as_ref().and_then(|n| n.error.as_ref());
        if let Some(b) = self.board.as_ref().filter(|_| error.is_none()) {
            scene::board(self, b);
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
                common::text_center(
                    caption.unwrap_or(self.title()),
                    area.center().x,
                    area.y + area.h * 0.15 + large * 0.16,
                    large,
                    INK,
                );
                line(
                    tr(if caption.is_some() {
                        S::QRoomCode
                    } else {
                        S::QGoal
                    }),
                    area,
                    area.h * 0.15 + large * 0.16 + 22.,
                    size::LABEL + 3.,
                    INK,
                );
                scene::miniature(
                    Rect::new(area.x, area.h * 0.26 + 14., area.w, area.h * 0.73 - 14.),
                    self.clock,
                );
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
                for x in [p.x + 14., p.right() - 14.] {
                    pieces::lantern(Frame::new(vec2(x, p.y + 13.), 0., 0.74), CORAL);
                }
                line(tr(S::QLocal), p, 21.0, size::HEAD - 5.0, INK);
                let tags = Rect::new(p.x + 3.0, p.y, p.w - 222.0, p.h);
                side(tr(S::QPeople), tags, 63.0, INK, false);
                side(tr(S::QBots), tags, 119.0, INK, false);
                let online = tables::available();
                art::rect(p.x + 5., p.y + 203., p.w - 10., 1., hex(0xc5dbda));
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
            kit::surface(banner, 8., INK, CORAL);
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
        let c = SEATS[s];
        if on {
            let g = if common::calm() {
                3.
            } else {
                3.2 + 0.8 * (self.clock * 4.).sin()
            };
            halo(r, g, 14., GOLD);
        }
        let fill = if on { INK } else { PANEL };
        raised(r, 2.8, 12., 0.17, fill, if on { GOLD } else { hex(0xc6e5de) });
        let head = height * 0.98;
        let avatar = Rect::new(if right { r.right() - head } else { x }, y, head, height);
        let center = avatar.center();
        art::disc(center, height * 0.45, c);
        art::disc(center, height * 0.4, art::mix(c, WHITE, 0.72));
        let f = Frame::new(center + vec2(0., height * 0.04), 0., height / 47.);
        pieces::face(f, s);
        let tx = if right { x + 3. } else { x + head + 3. };
        let room = width - head - 7.;
        let col = if on { GOLD } else { DIM };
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
            if on { WHITE } else { INK },
            0.5,
        );
        if coin > 0. {
            pieces::coin(Frame::new(
                vec2(tx + (room + tw) * 0.5 + 2., cash_y),
                0.,
                height / 67.,
            ));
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
            f.disc(0., 0., 10., WHITE);
            f.disc(0., 0., 8.5, GOLD);
            f.star(0., 0., 7., 3.8, 5, -1.57, hex(0x7b3725));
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

    fn dice(&self, r: Receipt, pair: [u8; 2], map: scene::Board) {
        let age = WALK - self.moving;
        let k = common::clampf(map.rx / 340., 0.72, 1.2);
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
            let val = if turn > 0. {
                ((a * 20.) as u8 + 3 * i as u8) % 6 + 1
            } else {
                face
            };
            let ground = map.o + vec2(dir * (26. + hop * 12.) * k, 8. * k);
            Frame::new(ground, 0., k).ellipse(
                0.,
                18.,
                20. - hop * 7.,
                6. - hop * 2.,
                alpha(INK, 0.28 - hop * 0.14),
            );
            pieces::die(
                Frame::new(
                    ground - vec2(0., hop * 40. * k),
                    dir * (0.19 + turn * TAU * 1.25),
                    k * (1. + hop * 0.35),
                ),
                val,
            );
        }
        if a >= 1. {
            let [x, y] = pair;
            let text = if r.from == r.at {
                format!("{x} + {y}")
            } else {
                format!("{x} + {y} = {} · {}", x + y, city(r.at))
            };
            self.plate(&text, if x == y { CORAL } else { GOLD }, age - DICE);
        }
    }

    fn plate(&self, text: &str, edge: Color, age: f32) {
        let roll = self.roll_button();
        let height = 34. * self.unit;
        let drop = (1. - common::drop_in(common::clampf(age / 0.25, 0., 1.))) * 8.;
        let r = Rect::new(roll.x, roll.center().y - height * 0.5 + drop, roll.w, height);
        raised(r, 3., 10., 0.3, CREAM, edge);
        let size = size::LABEL + 3.;
        let word = Rect::new(r.x + 8., r.y, r.w - 16., r.h);
        line(text, word, r.h * 0.5 + size * 0.36, size, INK);
    }

    fn receipt(&self, b: &Game, r: Receipt) {
        let age = TURN_END - self.moving;
        let mut p = self.outcome();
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
        kit::surface(cap, 11., CREAM, SEATS[seat]);
        line(
            &text,
            Rect::new(cap.x + 8., cap.y, cap.w - 16., cap.h),
            cap.h * 0.7,
            size::LABEL + 1.,
            if late { RUST } else { INK },
        );
    }

    fn goal_strip(&self, b: &Game) {
        let seat = self.actor(b);
        let p = self.goals();
        raised(p, 3., 11., 0.3, CREAM, SEATS[seat]);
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
                art::rrect(cell, 2. * u, if j < got { c } else { hex(0xcfdfda) });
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
        let cy = map.o.y - map.ry * 0.3;
        let sz = common::clampf(map.ry * 0.108, size::LABEL + 1., size::HEAD + 8.);
        let sign = Frame::new(vec2(map.o.x, cy), 0., sz / 20.);
        sign.rrect(-40., -14., 80., 30., 14., alpha(INK, 0.25));
        sign.rrect(-40., -16., 80., 30., 14., INK);
        for x in [-32., 32.] {
            sign.disc(x, -1., 1.8, GOLD);
        }
        let last_minute = self.net.is_some() && self.remaining <= 60.;
        let secs = if self.net.is_some() {
            self.remaining.ceil() as u32
        } else {
            (MATCH_SECONDS - self.remaining) as u32
        };
        label(format_args!("{:02}:{:02}", secs / 60, secs % 60), |s| {
            common::text_center(s, map.o.x, cy + sz * 0.33, sz, if last_minute { GOLD } else { WHITE })
        });
        let roll = self.roll_button();
        if self.moving > 0. {
            self.goal_strip(b);
            if let Some(r) = self.last {
                if r.action.roll() {
                    self.turn_cap(b, false);
                    if let Some(pair) = b.roll().filter(|_| r.action == Action::Move) {
                        self.dice(r, pair.dice(), map);
                    } else {
                        let text = format!("{} · {}", tr(S::QFly), city(r.at));
                        self.plate(&text, GOLD, WALK - self.moving);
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
                halo(roll, g, 14., alpha(GOLD, 0.8));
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
            None => format!("{} · {}", level_name(at, 1), tr(S::QOpen)),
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
        let late = self.net.as_ref().is_some_and(|n| n.left <= 5.);
        let tint = if late { RUST } else { DIM };
        let [y0, y1, y2, y3, ..] = self.offer_lines();
        let extra = if self.tight() { 0. } else { 1. };
        line(&title, p, y0, size::LABEL + extra, tint);
        let head = if self.tight() { 17. * self.unit } else { size::HEAD };
        let me = b.players()[r.seat];
        let choice = self.picked(b);
        let preview = choice.and_then(|c| Self::preview(b, c));
        let pick = preview.as_ref().map(|(r, _)| *r);
        let square = quays::square(r.at);
        let heading = if square == Square::Chance && pick.is_some() {
            tr(S::QLuckOrFly)
        } else {
            city(r.at)
        };
        line(heading, p, y1, head, RUST);
        let detail = if let Some(target) = pick {
            if target.action == Action::Host {
                let boost = match b.festival() {
                    Some((f, n)) if f == target.at => (n + 1).min(quays::FESTIVAL_MAX),
                    _ => 2,
                };
                format!("{} {} · x{boost}", tr(S::QHostOn), city(target.at))
            } else if target.action == Action::Upgrade {
                format!("{} {}", tr(S::QCrew), city(target.at))
            } else {
                format!("{} {}", tr(S::QFlyTo), city(target.at))
            }
        } else {
            match square {
                Square::Isle => tr(if me.stuck > 0 {
                    S::QStranded
                } else {
                    S::QFreeIsle
                })
                .to_owned(),
                Square::Festival => tr(S::QNoLots).to_owned(),
                Square::Airport => tr(S::QNoFlight).to_owned(),
                Square::City(_) | Square::Beach => self.plot_line(b, r.at),
                Square::Chance => fortune(pair).into(),
                _ => amount(r),
            }
        };
        line(&detail, p, y2, size::LABEL + 2. * extra, TEAL);
        let hint = match pick {
            Some(t) if t.action == Action::Host => {
                let rent = preview.as_ref().map(|(_, after)| after.rent(t.at));
                rent.map(|n| format!("{} {}", tr(S::QRent), thousands(n)))
            }
            Some(t) if b.plots()[t.at].owner.is_none() => Some(format!(
                "{} · {}",
                tr(S::QOpen),
                thousands(quays::price(t.at))
            )),
            Some(t) => Some(self.plot_line(b, t.at)),
            None => self.hint(b, r),
        };
        if let Some(hint) = hint {
            line(&hint, p, y3, size::LABEL, RUST);
        }
    }

    fn button(&self, key: Key, r: Rect, on: bool, depth: f32) {
        use Key::*;
        let button = |c: Color| {
            let c = if on { c } else { hex(0x607885) };
            let face = Rect::new(r.x, r.y + depth * 2., r.w, r.h - 2.);
            art::rrect(r, 11., art::mix(c, INK, 0.46));
            art::rrect(face, 11., c);
            face
        };
        let blue = hex(0x135f94);
        let green = TEAL;
        let red = hex(0xbf3b28);
        let plum = INK;
        let (key, c) = match key {
            RollDice => {
                let active = self.board.as_ref().is_some_and(|b| self.mine(b.turn()));
                let bg = button(red);
                let k = r.h / 68.;
                for (dx, y, a, n) in [(20., 0., -0.18, 5), (42., 5., 0.28, 3)] {
                    pieces::die(
                        Frame::new(vec2(r.x + dx * k, bg.center().y + y * k), a, k * 0.63),
                        n,
                    );
                }
                let offset = 57. * k;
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
                    WHITE,
                );
                return;
            }
            Deal(i) => {
                let Some((rct, b)) = self.board.as_ref().and_then(|b| Self::preview(b, i)) else {
                    return;
                };
                let after = b.plots()[rct.at];
                let bg = button(match rct.action {
                    Action::Sell | Action::Rent(_) | Action::Tax | Action::Fee => red,
                    Action::Skip => plum,
                    Action::Develop | Action::Upgrade if after.level == quays::MAX_LEVEL => plum,
                    Action::Develop | Action::Upgrade | Action::Flight | Action::Ferry => blue,
                    Action::Takeover(_) => hex(0x9c5012),
                    _ => green,
                });
                let word = Rect::new(bg.x + 1., bg.y, bg.w - 2., bg.h);
                let name = deal_name(rct, after, self.board.as_ref().and_then(Game::roll));
                let mut rows = vec![name];
                if rct.amount > 0 {
                    rows.push(amount(rct));
                }
                if matches!(
                    rct.action,
                    Action::Buy | Action::Develop | Action::Upgrade | Action::Takeover(_)
                ) {
                    let rent = thousands(b.rent(rct.at));
                    rows.push(format!("{} +{rent}\n+{rent}", tr(S::QRentShort)));
                }
                let step = if self.tight() { 14.5 * self.unit } else { 16. };
                let first = bg.h * 0.5 + 5.5 * self.unit - step * 0.5 * (rows.len() - 1) as f32;
                for (n, text) in rows.iter().enumerate() {
                    let tint = if n == 2 { hex(0xffefa7) } else { WHITE };
                    let size = size::LABEL + if n == 0 && !self.tight() { 2. } else { 0. };
                    let floor = if n == 2 { size::CAPTION } else { size::LABEL };
                    kit::label(
                        text,
                        word.center().x,
                        word.y + first + step * n as f32,
                        size.max(size::LABEL * kit::field_k()),
                        word.w,
                        floor * kit::field_k(),
                        tint,
                        0.5,
                    );
                }
                return;
            }
            Pick(next) => {
                let bg = button(plum);
                let f = Frame::new(bg.center() + vec2(0., 1.), 0., 1.);
                let d = if next { 1. } else { -1. };
                f.tri((-5. * d, -10.), (7. * d, 0.), (-5. * d, 10.), WHITE);
                return;
            }
            Assets | Guide if self.board.is_some() => {
                let center = r.center() + vec2(0., depth * 2.);
                art::disc(center + vec2(0., 2.), 20., alpha(INK, 0.3));
                art::disc(center, 20., WHITE);
                art::disc(center, 17., blue);
                match key {
                    Assets => pieces::coin(Frame::new(center, 0., 1.34)),
                    _ => line("?", r, 31., size::HEAD, WHITE),
                }
                return;
            }
            People(n) | Bots(n) => {
                let active = matches!(key, People(_)) && n == self.people
                    || matches!(key, Bots(_)) && n == self.bots;
                let bg = if active {
                    button(green)
                } else {
                    kit::surface(
                        r,
                        11.,
                        if on { hex(0xe1f0ec) } else { hex(0xecefea) },
                        hex(0xcde2db),
                    );
                    r
                };
                label(format_args!("{n}"), |s| {
                    line(
                        s,
                        bg,
                        bg.h * 0.64,
                        size::HEAD - 4.,
                        if active {
                            WHITE
                        } else if on {
                            INK
                        } else {
                            hex(0x889ca0)
                        },
                    )
                });
                return;
            }
            Guide => (S::QHelp, plum),
            Page => (if self.details { S::QBasics } else { S::QMore }, blue),
            Local => (S::QStart, red),
            Host => (S::QCreate, green),
            Code => (S::QCode, plum),
            Back if self.settlement == Settlement::Asking => (S::QKeepPlaying, green),
            Back => (S::QClose, green),
            Begin => (S::QBegin, green),
            Share => (if self.guide { S::QBriefShare } else { S::QInvite }, blue),
            Exit => (
                if self.table().is_some() {
                    S::QExit
                } else {
                    S::QBack
                },
                red,
            ),
            Plus => (S::QAdd, plum),
            Minus => (S::QRemove, plum),
            Again => (
                if self
                    .table()
                    .is_some_and(|t| t.you.is_none_or(|s| t.seats[s as usize].ready))
                {
                    S::QEnded
                } else {
                    S::PlayAgain
                },
                green,
            ),
            Setup => (S::QSetup, blue),
            Assets => (S::QAssets, blue),
            Settle => (S::QSettle, plum),
            Confirm => (S::QConfirm, red),
            Finish => (S::QFinish, green),
        };
        let bg = button(c);
        line(tr(key), bg, bg.h * 0.63, size::LABEL + 3., WHITE);
    }
}
