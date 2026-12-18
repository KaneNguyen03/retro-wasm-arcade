use super::scene::{self, city, CORAL, CREAM, GOLD, INK, SEATS};
use super::*;
use crate::art::{self, hex, Frame};
use crate::common::{alpha, label};
use crate::kit;
use crate::ui::size;
use std::f32::consts::TAU;

const DIM: Color = hex(0x775b5d);
const PANEL: Color = hex(0xfffaec);
const TEAL: Color = hex(0x106e70);
const RUST: Color = hex(0xab4229);

fn box_at(r: Rect) {
    let panel = |y| Rect::new(r.x - 6., r.y - 5. + y, r.w + 12., r.h + 10.);
    art::rrect(panel(5.), 16., alpha(INK, 0.38));
    kit::surface(panel(0.), 16., PANEL, hex(0xf1bd7f));
}

fn amount(r: Receipt) -> String {
    if r.amount == 0 {
        return String::new();
    }
    kit::num(
        if r.action.cost() {
            -i64::from(r.amount)
        } else {
            i64::from(r.amount)
        },
        true,
    )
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

    pub(super) fn leader(&self, b: &Game) -> String {
        let wins = b.winners();
        if let Some((seat, how)) = b.victory() {
            let how = tr(match how {
                quays::Win::Line => S::QLineWin,
                quays::Win::Triple => S::QTripleWin,
            });
            format!("{} · {} · {how}", tr(S::QFirst), self.name_at(seat))
        } else if wins.count_ones() == 1 {
            let seat = wins.trailing_zeros() as usize;
            format!("{} · {}", tr(S::QFirst), self.name_at(seat))
        } else {
            let mut title = tr(S::QTie).to_owned();
            for s in b.seats().filter(|i| wins & (1 << i) != 0) {
                let _ = write!(title, " #{}", s + 1);
            }
            title
        }
    }

    pub(super) fn paint(&self) {
        let (w, h) = (self.size.x, self.size.y);
        scene::sky(self.size, self.clock);
        let p = self.panel();
        let error = self.net.as_ref().and_then(|n| n.error.as_ref());
        if let Some(b) = self.board.as_ref().filter(|_| error.is_none()) {
            scene::board(self, b);
            self.fx.draw();
            for seat in b.seats() {
                self.status_card(b, seat);
            }
            if self.assets || self.guide || b.over() && self.moving <= 0. {
                art::rect(0., 0., w, h, alpha(INK, 0.48));
                box_at(p);
                if self.guide {
                    self.instructions(p);
                } else {
                    self.ledger(b, p);
                }
            } else {
                self.play_area(b);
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
                let large = common::clampf(area.w * 0.080, 25., 45.);
                common::text_pop(
                    caption.unwrap_or(self.title()),
                    area.center().x,
                    area.y + area.h * 0.15 + large * 0.16,
                    large,
                    CREAM,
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
                    GOLD,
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
                    let mut breaks =
                        crate::ui::wrap(message, p.w - 8.0, |s| common::text_width(s, height));
                    breaks.push(message.len());
                    for (i, span) in breaks.windows(2).enumerate() {
                        let part = message[span[0]..span[1]].trim();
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
                }
            } else {
                line(tr(S::QLocal), p, 21.0, size::HEAD - 5.0, INK);
                let tags = Rect::new(p.x + 3.0, p.y, p.w - 222.0, p.h);
                side(tr(S::QPeople), tags, 63.0, INK, false);
                side(tr(S::QBots), tags, 119.0, INK, false);
                let online = tables::available();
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
        for (key, r, on) in self.buttons() {
            if self.keys && on && self.focus == i {
                art::rrect(
                    Rect::new(r.x - 3.0, r.y - 3.0, r.w + 6.0, r.h + 6.0),
                    16.0,
                    GOLD,
                );
            }
            self.button(key, r, on);
            i += usize::from(on);
        }
    }

    fn instructions(&self, p: Rect) {
        line(tr(S::QHelp), p, 24.0, size::HEAD - 3.0, RUST);
        for (i, s) in [
            S::QGuide1,
            S::QGuide2,
            S::QGuide3,
            S::QGuide8,
            S::QGuide4,
            S::QGuide5,
            S::QGuide6,
            S::QGuide9,
            S::QGuide7,
        ]
        .into_iter()
        .enumerate()
        {
            line(
                tr(s),
                p,
                50.0 + 21.0 * i as f32,
                size::LABEL + 1.0,
                if i == 7 { TEAL } else { INK },
            );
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
            let y = 42.0 + i as f32 * 21.0;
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
            line(tr(S::QGoal), p, 170.0, size::LABEL + 2.0, INK);
        }
        if t.players() >= 2 {
            if let Some(left) = t.starts_in {
                label(
                    format_args!("{} {}s", tr(S::QStartsIn), left.ceil() as u32),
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

    fn status_card(&self, b: &Game, s: usize) {
        let w = self.size.x;
        let h = self.size.y;
        let right = s >= 2;
        let bottom = s == 0 || s == 3;
        let width = (w * if h > w { 0.456 } else { 0.218 })
            .max(146.)
            .min(w * 0.47);
        let height = common::clampf(width * 0.311, 48., 92.);
        let border = common::clampf(w * 0.01, 4., 12.);
        let x = if right { w - width - border } else { border };
        let y = if bottom { h - height - border } else { border };
        let on = if b.over() {
            b.winners() & (1 << s) != 0
        } else {
            b.turn() == s
        };
        let c = SEATS[s];
        let r = Rect::new(x, y, width, height);
        if on {
            art::rrect(
                Rect::new(x - 4., y - 4., width + 8., height + 8.),
                14.,
                GOLD,
            );
        }
        art::rrect(Rect::new(x, y + 4., width, height), 11., alpha(INK, 0.26));
        kit::surface(r, 10., CREAM, c);
        let top = if bottom { y + height * 0.535 } else { y };
        let ribbon = Frame::stretched(
            vec2(if right { x + width } else { x }, top),
            0.,
            if right { -1. } else { 1. },
            1.,
        );
        ribbon.quad(
            (4., 0.),
            (width - 1., 0.),
            (width + 6., height * 0.47),
            (4., height * 0.47),
            c,
        );
        ribbon.rect(
            width - 3.,
            height * 0.38,
            7.,
            height * 0.09,
            art::mix(c, INK, 0.23),
        );
        let head = height * 0.98;
        let avatar = Rect::new(if right { r.right() - head } else { x }, y, head, height);
        kit::surface(avatar, 10., art::mix(c, WHITE, 0.55), WHITE);
        let f = Frame::new(avatar.center() + vec2(0., height * 0.051), 0., height / 39.);
        pieces::face(f, s);
        let tx = if right { x + 3. } else { x + head + 3. };
        let room = width - head - 7.;
        let col = if s == 3 { INK } else { WHITE };
        let size = (height * 0.25).max(size::LABEL);
        kit::label(
            &self.name_at(s),
            tx + room * 0.5,
            top + height * 0.232 + size * 0.34,
            size,
            room,
            size::LABEL,
            col,
            0.5,
        );
        let cash_y = if bottom {
            y + height * 0.27
        } else {
            y + height * 0.735
        };
        let cash_size = (height * 0.28).max(size::LABEL + 1.);
        let text = kit::num(b.players()[s].cash.into(), false);
        let coin = height * 0.32;
        let tw = kit::label(
            &text,
            tx + (room - coin) * 0.5,
            cash_y + cash_size * 0.34,
            cash_size,
            room - coin,
            size::LABEL,
            INK,
            0.5,
        );
        pieces::coin(Frame::new(
            vec2(tx + (room + tw) * 0.5 + 2., cash_y),
            0.,
            height / 67.,
        ));
        if on {
            let p = vec2(
                if right {
                    avatar.right() - 3.
                } else {
                    avatar.x + 4.
                },
                if bottom { y + 4. } else { r.bottom() - 4. },
            );
            art::disc(p, 10., WHITE);
            art::disc(p, 8.5, GOLD);
            Frame::at(p).star(0., 0., 7., 3.8, 5, -1.57, hex(0x994619));
        }
    }

    fn ledger(&self, b: &Game, p: Rect) {
        let end = b.over();
        let title = if end {
            self.leader(b)
        } else {
            tr(S::QAssets).to_owned()
        };
        line(&title, p, 24., size::HEAD - 3., RUST);
        let col =
            |start: f32, end: f32| Rect::new(p.x + p.w * start, p.y, p.w * (end - start) - 4., p.h);
        side(tr(S::Player), col(0., 0.32), 48., DIM, false);
        side(tr(S::QCash), col(0.32, 0.54), 48., DIM, true);
        side(tr(S::QLand), col(0.54, 0.72), 48., DIM, true);
        side(tr(S::QWorth), col(0.72, 1.), 48., DIM, true);
        for (i, s) in b.seats().enumerate() {
            let y = 72. + i as f32 * 24.;
            if b.winners() & (1 << s) != 0 {
                art::rrect(
                    Rect::new(p.x, p.y + y - 18., p.w, 23.),
                    6.,
                    alpha(GOLD, 0.47),
                );
            }
            art::disc(vec2(p.x + 6., p.y + y - 5.), 5., SEATS[s]);
            let name = if self.net.is_none() && s < self.people {
                format!("{}{}", tr(S::QSeat), s + 1)
            } else {
                self.name_at(s)
            };
            side(&name, col(0.05, 0.30), y, INK, false);
            side(
                &kit::num(b.players()[s].cash.into(), false),
                col(0.30, 0.56),
                y,
                INK,
                true,
            );
            side(
                &b.holdings(s).count().to_string(),
                col(0.56, 0.70),
                y,
                TEAL,
                true,
            );
            side(
                &kit::num(b.worth(s).into(), false),
                col(0.71, 1.),
                y,
                INK,
                true,
            );
        }
        if end && self.net.is_some() {
            if let Some(secs) = self.table().and_then(|t| t.starts_in) {
                label(
                    format_args!("{} {}s", tr(S::QNextIn), secs.ceil() as u32),
                    |s| line(s, p, 169., size::LABEL, DIM),
                );
            }
        } else if end {
            label(format_args!("{} · {}", tr(S::QScore), b.score(0)), |s| {
                line(s, p, 199., size::HEAD - 4., RUST)
            });
        } else {
            line(tr(S::QGuide5), p, 183., size::LABEL + 1., TEAL);
            line(tr(S::QGuide7), p, 212., size::LABEL + 1., INK);
        }
    }

    fn play_area(&self, b: &Game) {
        let map = scene::Board::new(self.size);
        let w = self.size.x;
        let tall = self.size.y > w;
        let cy = map.o.y - map.ry * if tall { 0.32 } else { 0.465 };
        let sz = common::clampf(map.ry * 0.108, size::LABEL + 4., size::HEAD + 8.);
        let sign = Frame::new(vec2(map.o.x, cy), 0., sz / 20.);
        for x in [-31., 31.] {
            sign.rect(x, -1., 3., 25., hex(0x735143));
        }
        sign.rrect(-43., -15., 86., 33., 4., hex(0x9c7567));
        sign.rrect(-43., -16., 86., 32., 4., INK);
        sign.rect(-39., -14., 78., 1., alpha(WHITE, 0.44));
        let secs = self.remaining.ceil() as u32;
        label(format_args!("{:02}:{:02}", secs / 60, secs % 60), |s| {
            common::text_center(s, map.o.x, cy + sz * 0.33, sz, WHITE)
        });
        let roll = self.roll_button();
        if self.moving > 0. {
            if let Some(r) = self.last {
                if r.action.roll() && (r.action == Action::Move || r.from != r.at) {
                    if let Some(pair) = b.roll().filter(|_| r.action == Action::Move) {
                        let age = WALK - self.moving;
                        let k = common::clampf(map.rx / 340., 0.72, 1.2);
                        for i in 0..2 {
                            let dir = if i == 0 { -1. } else { 1. };
                            let a = if common::calm() {
                                1.
                            } else {
                                (age / DICE).min(1.)
                            };
                            let flight = (a * TAU * 0.5).sin();
                            let val = if a < 0.92 {
                                ((a * 18.) as u8 + 3 * i as u8) % 6 + 1
                            } else {
                                pair.dice()[i]
                            };
                            let pos = map.o
                                + vec2(dir * (26. + flight * 12.) * k, (8. - flight * 17.) * k);
                            pieces::die(
                                Frame::new(
                                    pos,
                                    dir * (0.19 + (1. - a) * TAU),
                                    k * (1. + flight * 0.4),
                                ),
                                val,
                            );
                        }
                    }
                } else {
                    let text = format!("{}  {}", verb(r.action), amount(r));
                    common::banner(
                        text.trim(),
                        None,
                        map.o.x,
                        map.o.y + 6.,
                        (w * 0.75).min(310.),
                        size::HEAD - 3.,
                        GOLD,
                        1.,
                    );
                }
            }
        } else if b.roll().is_some() {
            self.offer_panel(b);
        } else {
            let (name, round) = (self.name_at(b.turn()), b.round());
            let status = if let Some(n) = &self.net {
                if !n.connected() {
                    tr(S::QRecover).to_owned()
                } else if n.table.as_ref().is_some_and(|t| t.you.is_none()) {
                    tr(S::QNext).to_owned()
                } else {
                    format!("{} · {}s", name, n.left.ceil() as u32)
                }
            } else {
                name
            };
            let text = format!("{} {round}/{} · {status}", tr(S::QRound), QUAYS_ROUNDS);
            let cap = Rect::new(
                roll.center().x - roll.w * 0.69,
                roll.y - 28.,
                roll.w * 1.38,
                25.,
            );
            line(&text, cap, 20., (sz * 0.70).max(size::LABEL + 1.), INK);
        }
    }

    fn offer_panel(&self, b: &Game) {
        let p = self.info();
        box_at(p);
        let Some(r) = Self::preview_offer(b, 1) else {
            return;
        };
        let Some(pair) = b.roll() else { return };
        let who = self.name_at(r.seat);
        let [a, d] = pair.dice();
        let walked = self.last.is_none_or(|m| m.action == Action::Move && m.from != m.at);
        let mut title = match self.last {
            Some(m) if m.action == Action::Fly => format!("{who} · {}", tr(S::QFly)),
            _ if walked => format!("{who} · {a} + {d} = {}", a + d),
            _ => format!("{who} · {a} + {d}"),
        };
        if let Some(n) = &self.net {
            let _ = write!(title, " · {}s", n.left.ceil() as u32);
        }
        line(&title, p, 19., size::LABEL + 1., DIM);
        line(city(r.at), p, 48., size::HEAD, RUST);
        let plot = b.plots()[r.at];
        let me = b.players()[r.seat];
        let pick = self.picked(b).and_then(|c| Self::preview_offer(b, c));
        let detail = if let Some(target) = pick {
            if target.action == Action::Host {
                let boost = match b.festival() {
                    Some((f, n)) if f == target.at => (n + 1).min(quays::FESTIVAL_MAX),
                    _ => 2,
                };
                format!("{} {} · x{boost}", tr(S::QHostOn), city(target.at))
            } else {
                format!("{} {}", tr(S::QFlyTo), city(target.at))
            }
        } else if quays::square(r.at) == Square::Isle {
            tr(if me.stuck > 0 { S::QStranded } else { S::QFreeIsle }).to_owned()
        } else if quays::square(r.at) == Square::Festival {
            tr(S::QNoLots).to_owned()
        } else if quays::square(r.at) == Square::Airport {
            tr(S::QNoFlight).to_owned()
        } else if r.sold > 0 {
            format!("{} {} · {}", tr(S::QSold), r.sold, amount(r))
        } else if let Action::Rent(owner) = r.action {
            let mut text = format!("{} · {}", tr(S::QRent), self.name_at(owner));
            if plot.level == quays::MAX_LEVEL {
                let _ = write!(text, " · {}", tr(S::QSafe));
            }
            text
        } else if let Square::City(_) = quays::square(r.at) {
            if r.action == Action::Skip {
                tr(if plot.level == quays::MAX_LEVEL {
                    S::QMax
                } else {
                    S::QShort
                })
                .to_owned()
            } else {
                let rent = Self::projected_rent(b, 1).unwrap_or_default();
                let mut text = format!("{} +{}", tr(S::QRent), kit::num(rent.into(), false));
                if let Some(house) = Self::projected_rent(b, 3) {
                    let _ = write!(text, "  /  +{}", kit::num(house.into(), false));
                }
                text
            }
        } else if quays::square(r.at) == Square::Chance {
            tr([
                S::QGift,
                S::QDividend,
                S::QRepair,
                S::QCashback,
                S::QBill,
                S::QWindfall,
            ][pair.event()])
            .into()
        } else {
            amount(r)
        };
        line(&detail, p, 73., size::LABEL + 2., TEAL);
        if let Some(last) = self
            .last
            .filter(|m| m.action.roll() && m.amount > 0)
        {
            label(format_args!("{} {}", tr(S::QSalary), amount(last)), |s| {
                line(s, p, 92., size::LABEL, RUST)
            });
        }
    }
    fn button(&self, key: Key, r: Rect, on: bool) {
        use Key::*;
        let depth = self.press.depth(r);
        let button = |c: Color| {
            let c = if on { c } else { hex(0xb2a3a0) };
            let face = Rect::new(r.x, r.y + depth * 3., r.w, r.h - 4.);
            art::rrect(r, 12., art::mix(c, INK, 0.42));
            art::rrect_v(face, 12., art::mix(c, WHITE, 0.12), c);
            art::rrect(
                Rect::new(face.x + 8., face.y + 2., face.w - 16., 1.5),
                0.7,
                alpha(WHITE, 0.4),
            );
            face
        };
        let blue = hex(0x287eae);
        let green = hex(0x168968);
        let red = hex(0xc64439);
        let plum = hex(0x62445b);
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
                let Some(rct) = self.board.as_ref().and_then(|g| Self::preview_offer(g, i)) else {
                    return;
                };
                let bg = button(match rct.action {
                    Action::Sell | Action::Rent(_) | Action::Tax | Action::Fee => red,
                    Action::Skip => plum,
                    Action::Develop | Action::Flight | Action::Ferry => blue,
                    Action::Takeover(_) => hex(0xb8641c),
                    _ => green,
                });
                let name = if rct.action == Action::Upgrade
                    && self
                        .board
                        .as_ref()
                        .is_some_and(|b| b.plots()[rct.at].level == 2)
                {
                    tr(S::QHotel)
                } else {
                    verb(rct.action)
                };
                line(
                    name,
                    bg,
                    if rct.amount > 0 { 21. } else { 32. },
                    size::LABEL + 2.,
                    WHITE,
                );
                if rct.amount > 0 {
                    line(&amount(rct), bg, 43., size::LABEL + 1., WHITE);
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
            Assets | Guide | Share if self.board.is_some() => {
                let center = r.center() + vec2(0., depth * 2.);
                art::disc(center + vec2(0., 2.), 20., alpha(INK, 0.3));
                art::disc(center, 20., WHITE);
                art::disc(center, 17., blue);
                match key {
                    Assets => pieces::coin(Frame::new(center, 0., 1.34)),
                    Share => line(tr(S::QBriefShare), r, 29., size::LABEL + 1., WHITE),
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
                        if on { hex(0xf7ead9) } else { hex(0xefe6da) },
                        hex(0xe8ceae),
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
                            hex(0xb0a098)
                        },
                    )
                });
                return;
            }
            Guide => (S::QHelp, plum),
            Local => (S::QStart, green),
            Host => (S::QCreate, blue),
            Code => (S::QCode, plum),
            Back => (S::QClose, green),
            Begin => (S::QBegin, green),
            Share => (S::QInvite, blue),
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
            Finish => (S::QFinish, green),
        };
        let bg = button(c);
        line(tr(key), bg, bg.h * 0.63, size::LABEL + 3., WHITE);
    }
}
