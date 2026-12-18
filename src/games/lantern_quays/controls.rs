use super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Key {
    Local,
    People(usize),
    Bots(usize),
    Host,
    Code,
    Guide,
    Back,
    Begin,
    Share,
    Exit,
    Plus,
    Minus,
    Again,
    Setup,
    RollDice,
    Deal(u8),
    Pick(bool),
    Assets,
    Finish,
}
use Key::*;

impl Key {
    pub fn id(self) -> &'static str {
        match self {
            Local => "q_start",
            People(n) => ["q_people1", "q_people2", "q_people3", "q_people4"][n - 1],
            Bots(n) => ["q_bots0", "q_bots1", "q_bots2", "q_bots3"][n],
            Host => "q_create",
            Code => "q_join",
            Guide => "q_help",
            Back => "q_back",
            Begin => "q_begin",
            Share => "q_share",
            Exit => "q_exit",
            Plus => "q_plus",
            Minus => "q_minus",
            Again => "q_again",
            Setup => "q_setup",
            RollDice => "q_roll",
            Deal(1) => "q_take",
            Deal(2) => "q_alt",
            Deal(3) => "q_build",
            Deal(quays::TAKEOVER) => "q_takeover",
            Deal(_) => "q_pick",
            Pick(false) => "q_prev",
            Pick(true) => "q_next",
            Assets => "q_assets",
            Finish => "q_finish",
        }
    }
}

impl LanternQuays {
    pub(super) fn picks(b: &Game) -> Vec<u8> {
        let mut all: Vec<u8> = b.choices().filter(|&c| c >= quays::HOST).collect();
        let first = all.iter().position(|&c| c == b.bot()).unwrap_or(0);
        all.rotate_left(first);
        all
    }

    pub(super) fn picked(&self, b: &Game) -> Option<u8> {
        let all = Self::picks(b);
        let n = all.len() as i32;
        (n > 0).then(|| all[self.pick.rem_euclid(n) as usize])
    }

    pub(super) fn panel(&self) -> Rect {
        let (w, h) = (self.size.x, self.size.y);
        if self.assets || self.guide || self.board.is_some() {
            let width = (w - 24.).min(354.);
            return Rect::new((w - width) * 0.5, (h - 292.) * 0.5, width, 292.);
        }
        if h > w {
            Rect::new(14., h - 310., w - 28., 292.)
        } else {
            let width = common::clampf(w * 0.41, 284., 364.);
            Rect::new(
                w - width - (w * 0.04).min(48.),
                (h - 292.) * 0.5,
                width,
                292.,
            )
        }
    }

    pub(super) fn info(&self) -> Rect {
        let w = (self.size.x - 24.).min(350.);
        let y = if self.size.y > self.size.x {
            self.size.y - 164. - (self.size.x * 0.155).max(54.) - 24.
        } else {
            (self.size.y - 164.) * 0.5
        };
        Rect::new((self.size.x - w) * 0.5, y, w, 164.)
    }

    pub(super) fn roll_button(&self) -> Rect {
        let (w, h) = (self.size.x, self.size.y);
        let r = scene::Board::new(self.size);
        let height = common::clampf(r.ry * 0.25, 50., 64.);
        let span = common::clampf(r.rx * 0.5, 159., 221.);
        let y = if h > w {
            (r.o.y + r.ry + 43.)
                .max(self.info().center().y - 20.)
                .min(h - 132.)
        } else {
            r.o.y + r.ry * 0.11 - height * 0.4
        };
        Rect::new((w - span) * 0.5, y, span, height)
    }

    pub(super) fn buttons(&self) -> Vec<(Key, Rect, bool)> {
        let mut out = Vec::with_capacity(12);
        let p = self.panel();
        let row = |y: f32| Rect::new(p.x, p.y + y, p.w, 52.0);
        let sides = |y: f32, right: bool| {
            let w = (p.w - 8.0) * 0.5;
            Rect::new(if right { p.x + w + 8.0 } else { p.x }, p.y + y, w, 52.0)
        };
        let bottom = p.h - 54.0;
        if self.status != Status::Running {
            return out;
        }
        if self.guide || self.assets {
            out.push((Back, row(bottom), true));
        } else if let Some(n) = self
            .net
            .as_ref()
            .filter(|n| n.error.is_some() || n.table.is_none())
        {
            out.push((Exit, row(bottom), n.asked_done()));
        } else if let Some(t) = self.table().filter(|v| v.phase != Phase::Playing) {
            let n = self.net.as_ref().unwrap();
            if self.moving > 0.0 {
                return out;
            }
            if t.phase == Phase::Waiting {
                if t.host {
                    out.push((Begin, row(bottom), t.players() >= 2 && n.ready()));
                    out.push((
                        Plus,
                        sides(bottom - 116.0, false),
                        n.seat(true).is_some() && n.ready(),
                    ));
                    out.push((
                        Minus,
                        sides(bottom - 116.0, true),
                        n.seat(false).is_some() && n.ready(),
                    ));
                }
                let y = if t.host { bottom - 58.0 } else { bottom };
                out.push((Share, sides(y, false), true));
                out.push((Exit, sides(y, true), true));
            } else {
                let ready = t
                    .you
                    .and_then(|i| t.seats.get(i as usize))
                    .is_some_and(|x| x.ready);
                out.push((Again, row(bottom), !ready && n.ready() && t.you.is_some()));
                if t.host {
                    out.push((Setup, sides(bottom - 58.0, false), n.ready()));
                    out.push((Exit, sides(bottom - 58.0, true), true));
                } else {
                    out.push((Exit, row(bottom - 58.0), true));
                }
            }
        } else if let Some(b) = &self.board {
            if self.moving > 0.0 {
                return out;
            }
            if b.over() {
                out.push((Finish, row(bottom), true));
            } else {
                let turn = self.mine(b.turn()) && self.net.as_ref().is_none_or(Net::ready);
                if b.roll().is_some() {
                    let p = self.info();
                    let (y, h) = (p.bottom() - 67., 57.);
                    if let Some(c) = self.picked(b) {
                        let arrow = 48.;
                        let width = (p.w - 20. - 2. * arrow - 18.) * 0.5;
                        let mut x = p.x + 10.;
                        for (key, w) in [
                            (Deal(1), width),
                            (Pick(false), arrow),
                            (Deal(c), width),
                            (Pick(true), arrow),
                        ] {
                            out.push((key, Rect::new(x, y, w, h), turn));
                            x += w + 6.;
                        }
                    } else {
                        let deals: Vec<u8> = [1, 3, quays::TAKEOVER, 2]
                            .into_iter()
                            .filter(|&i| b.offer(i).is_some())
                            .collect();
                        let count = deals.len();
                        let width = (p.w - 20. - 6. * (count - 1) as f32) / count as f32;
                        for (index, i) in deals.into_iter().enumerate() {
                            out.push((
                                Deal(i),
                                Rect::new(p.x + 10. + (width + 6.) * index as f32, y, width, h),
                                turn,
                            ));
                        }
                    }
                } else {
                    out.push((RollDice, self.roll_button(), turn));
                    let portrait = self.size.y > self.size.x;
                    let x = self.size.x - 54.;
                    let y = if portrait {
                        self.roll_button().y + (self.roll_button().h - 48.) * 0.5
                    } else {
                        self.size.y * 0.5 - 52.
                    };
                    out.push((Assets, Rect::new(x, y, 48., 48.), true));
                    let p = if portrait {
                        vec2(6., y)
                    } else {
                        vec2(x, y + 54.)
                    };
                    out.push((
                        if self.net.is_none() { Guide } else { Share },
                        Rect::new(p.x, p.y, 48., 48.),
                        true,
                    ));
                }
            }
        } else if self.net.is_none() {
            let online = tables::available();
            out.push((Local, sides(145.0, false), true));
            for (which, y) in [32.0, 88.0].into_iter().enumerate() {
                for i in 0..QUAYS_SEATS {
                    let r = Rect::new(
                        p.right() - 52.0 - (QUAYS_SEATS - 1 - i) as f32 * 55.0,
                        p.y + y,
                        52.0,
                        52.0,
                    );
                    if which == 0 {
                        out.push((People(i + 1), r, true));
                    } else {
                        out.push((Bots(i), r, (2..=QUAYS_SEATS).contains(&(self.people + i))));
                    }
                }
            }
            out.push((Guide, sides(145.0, true), true));
            out.push((Host, sides(bottom, false), online));
            out.push((Code, sides(bottom, true), online));
        }
        out
    }

    pub(super) fn input(&mut self, input: &Input) {
        let axis = if input.dx != 0 { input.dx } else { input.dy };
        let delta = if axis != self.axis { axis } else { 0 };
        self.axis = axis;
        if input.pointer_pressed {
            self.keys = false;
        }
        if !input.pointer_pressed
            && !input.pointer_down
            && self.press.released().is_none()
            && !input.action_pressed
            && delta == 0
        {
            return;
        }
        let buttons = self.buttons();
        self.press
            .track(|p| buttons.iter().any(|(_, r, on)| *on && r.contains(p)));
        let enabled = || buttons.iter().filter(|(_, _, on)| *on);
        let count = enabled().count();
        if count == 0 {
            return;
        }
        if delta != 0 {
            self.keys = true;
            self.focus = (self.focus as i32 + delta).rem_euclid(count as i32) as usize;
            sound::play(Sfx::Move);
        }
        let key = if input.action_pressed {
            self.keys = true;
            enabled().nth(self.focus % count)
        } else {
            enabled().find(|(_, r, _)| self.press.tapped(*r))
        };
        if let Some(&(k, _, _)) = key {
            self.act(k);
        }
    }

    fn act(&mut self, k: Key) {
        self.changed();
        sound::play(if matches!(k, Back | Exit) {
            Sfx::Back
        } else {
            Sfx::Select
        });
        match k {
            Local => {
                let mask = (1u8 << (self.people + self.bots)) - 1;
                self.board = Game::new(mask);
                self.pick = 0;
                self.remaining = MATCH_SECONDS;
            }
            People(n) => {
                self.people = n;
                self.bots = usize::from(n == 1);
            }
            Bots(n) => self.bots = n,
            Guide => self.guide = true,
            Back => {
                self.guide = false;
                self.assets = false;
            }
            Assets => self.assets = true,
            Host | Code => {
                self.net = Some(Net::new(if k == Host {
                    tables::Start::Create
                } else {
                    tables::Start::Ask
                }))
            }
            RollDice => self.play(0),
            Deal(i) => self.play(i),
            Pick(next) => self.pick += if next { 1 } else { -1 },
            Finish => self.finish(),
            Exit => self.leave(),
            _ => {
                let Some(n) = &mut self.net else { return };
                match k {
                    Begin => n.send(ClientMsg::Start),
                    Share => n.conn.share(),
                    Again => n.send(ClientMsg::Again),
                    Setup => n.send(ClientMsg::Setup),
                    Plus | Minus => {
                        let add = k == Plus;
                        if let Some(seat) = n.seat(add) {
                            n.send(ClientMsg::Seat {
                                seat,
                                bot: add.then_some(0),
                            });
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}
