use super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Key {
    Local,
    People(usize),
    Bots(usize),
    Host,
    Code,
    Guide,
    Page,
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
    Map,
    Assets,
    Settle,
    Confirm,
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
            Page => "q_page",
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
            Deal(quays::HOUSE2) => "q_house2",
            Deal(quays::HOUSE3) => "q_house3",
            Deal(quays::KEEP) => "q_keep",
            Deal(_) => "q_pick",
            Pick(false) => "q_prev",
            Pick(true) => "q_next",
            Map => "q_map",
            Assets => "q_assets",
            Settle => "q_settle",
            Confirm => "q_confirm",
            Finish => "q_finish",
        }
    }
}

impl LanternQuays {
    pub(super) fn suggest(&self, b: &Game) -> u8 {
        let ply = b.plies();
        if let Some((_, choice)) = self.suggested.get().filter(|s| s.0 == ply) {
            return choice;
        }
        let choice = b.bot();
        self.suggested.set(Some((ply, choice)));
        choice
    }

    fn picks(&self, b: &Game) -> Vec<u8> {
        let mut all: Vec<u8> = b.choices().filter(|&c| c >= quays::HOST).collect();
        if !all.is_empty() {
            let best = self.suggest(b);
            let first = all.iter().position(|&c| c == best).unwrap_or(0);
            all.rotate_left(first);
        }
        all
    }

    pub(super) fn picked(&self, b: &Game) -> Option<u8> {
        let all = self.picks(b);
        let n = all.len() as i32;
        (n > 0).then(|| all[self.pick.rem_euclid(n) as usize])
    }

    pub(super) fn panel(&self) -> Rect {
        let (w, h) = (self.size.x, self.size.y);
        if self.assets || self.guide || self.board.is_some() {
            let width = (w - 24.).min(354.);
            if self.board.as_ref().is_some_and(Game::over) {
                if self.tall() {
                    return Rect::new((w - width) * 0.5, h - 306., width, 292.);
                }
                let side = column(self.size);
                return Rect::new(w - side + 6., (h - 292.) * 0.5, side - 12., 292.);
            }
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

    pub(super) fn deals(b: &Game) -> Vec<u8> {
        use quays::{HOUSE2, HOUSE3, KEEP, TAKEOVER};
        [1, 3, HOUSE2, HOUSE3, TAKEOVER, KEEP, 2]
            .into_iter()
            .filter(|&c| b.offer(c).is_some())
            .collect()
    }

    pub(super) fn tall(&self) -> bool {
        self.size.y > self.size.x
    }

    pub(super) fn tight(&self) -> bool {
        !self.tall() && self.size.y < 460.
    }

    pub(super) fn beside(&self, b: &Game) -> bool {
        self.picked(b).is_none() && !(self.tight() && Self::deals(b).len() > 4)
    }

    pub(super) fn offer_lines(&self, b: &Game) -> ([f32; 4], f32, f32) {
        let u = self.unit;
        match (self.beside(b), self.tight()) {
            (true, true) => ([13., 29., 0., 0.].map(|y| y * u), 35. * u, 46. * u),
            (true, false) => ([16., 36., 0., 0.], 46., 50. * u),
            (false, true) => ([13., 31., 47., 62.].map(|y| y * u), 68. * u, 52. * u),
            (false, false) => ([16., 41., 62., 81.], 91., 52. * u),
        }
    }

    pub(super) fn offers(&self, b: &Game) -> (Option<Rect>, Vec<(u8, Rect)>) {
        let p = self.info();
        let (_, top, h) = self.offer_lines(b);
        let cell = |row: usize, i: usize, n: usize| {
            let gap = if n > 2 { 4. } else { 6. };
            let w = (p.w - gap * (n - 1) as f32) / n as f32;
            let y = p.y + top + (h + 6.) * row as f32;
            Rect::new(p.x + (w + gap) * i as f32, y, w, h)
        };
        let deals = Self::deals(b);
        if !self.beside(b) {
            let at = |(n, c): (usize, &u8)| (*c, cell(n / 3, n % 3, if n < 3 { 3 } else { deals.len() - 3 }));
            return (None, deals.iter().enumerate().map(at).collect());
        }
        let first = cell(0, 0, 1);
        let split = first.w * 0.4;
        let words = Rect { w: split - 8., ..first };
        let mut out = vec![(deals[0], Rect::new(first.x + split, first.y, first.w - split, h))];
        for (row, pair) in deals[1..].chunks(2).enumerate() {
            for (i, &c) in pair.iter().enumerate() {
                out.push((c, cell(row + 1, i, pair.len())));
            }
        }
        (Some(words), out)
    }

    pub(super) fn map_button(&self) -> Rect {
        let side = 44.5 * self.unit;
        if self.tall() {
            let y = self.seat_card(2).bottom() + 5.;
            Rect::new(self.size.x - side - 4., y, side, side)
        } else {
            Rect::new(8., 8., side, side)
        }
    }

    fn below_cards(&self) -> Rect {
        let last = self.board.as_ref().and_then(|b| b.seats().max());
        let y = self.seat_card(last.unwrap_or(0)).bottom() + if self.tight() { 9. } else { 18. };
        let w = column(self.size) - 14.;
        Rect::new(self.size.x - w - 7., y, w, self.size.y - y - 9.)
    }

    pub(super) fn info(&self) -> Rect {
        let (w, h) = (self.size.x, self.size.y);
        let height = self.board.as_ref().filter(|b| b.roll().is_some()).map_or(0., |b| {
            let (_, top, row) = self.offer_lines(b);
            let n = Self::deals(b).len();
            let rows = if self.beside(b) { 1 + n.saturating_sub(1).div_ceil(2) } else { 2 };
            top + rows as f32 * (row + 6.) - 2.
        });
        if self.tall() {
            let width = (w - 24.).min(350.);
            let y = h - height - (w * 0.155).max(54.) - 24.;
            Rect::new((w - width) * 0.5, y, width, height)
        } else {
            Rect {
                h: height,
                ..self.below_cards()
            }
        }
    }

    pub(super) fn can_settle(&self) -> bool {
        self.net.is_none()
            && self.remaining <= 0.0
            && self
                .board
                .as_ref()
                .is_some_and(|b| !b.over() && b.roll().is_none() && b.round() > 1)
    }

    pub(super) fn roll_button(&self) -> Rect {
        let (w, h) = (self.size.x, self.size.y);
        if !self.tall() {
            let p = self.below_cards();
            let height = if self.tight() { 52. * self.unit } else { 64. };
            return Rect::new(p.x, p.y + 32. * self.unit, p.w, height);
        }
        let r = scene::Board::new(self.size);
        let height = common::clampf(r.ry * 0.25, 50., 64.);
        let span = common::clampf(r.rx * 0.5, 159., 221.);
        let y = (r.o.y + r.ry + 43.)
            .max(h - 126. - (w * 0.155).max(54.))
            .min(h - 132.);
        Rect::new((w - span) * 0.5, y, span, height)
    }

    pub(super) fn cap(&self) -> Rect {
        let roll = self.roll_button();
        let width = if self.tall() { roll.w * 1.38 } else { roll.w };
        let height = 25. * self.unit;
        Rect::new(
            roll.center().x - width * 0.5,
            roll.y - height - 6.,
            width,
            height,
        )
    }

    pub(super) fn goals(&self) -> Rect {
        let height = 42. * self.unit;
        if self.tall() {
            let width = (self.size.x - 24.).min(350.);
            let y = self.cap().y - height - 10.;
            Rect::new((self.size.x - width) * 0.5, y, width, height)
        } else {
            let p = self.below_cards();
            let y = self.roll_button().bottom() + 48. * self.unit + 12.;
            Rect::new(p.x, y, p.w, height)
        }
    }

    pub(super) fn outcome(&self) -> Rect {
        let (cap, roll, goals) = (self.cap(), self.roll_button(), self.goals());
        Rect::new(goals.x, cap.y, goals.w, roll.bottom() - cap.y)
    }

    pub(super) fn buttons(&self) -> Vec<(Key, Rect, bool)> {
        let mut out = Vec::with_capacity(12);
        let p = self.panel();
        let row = |y: f32| Rect::new(p.x, p.y + y, p.w, 52.0);
        let sides = |y: f32, right: bool| {
            let w = (p.w - 8.0) * 0.5;
            Rect::new(if right { p.x + w + 8.0 } else { p.x }, p.y + y, w, 52.0)
        };
        let third = |y: f32, i: usize| {
            let w = (p.w - 12.) / 3.;
            Rect::new(p.x + i as f32 * (w + 6.), p.y + y, w, 52.)
        };
        let bottom = p.h - 54.0;
        if self.status != Status::Running {
            return out;
        }
        if self.guide {
            if self.net.is_some() && self.board.is_some() {
                out.push((Back, third(bottom, 0), true));
                out.push((Page, third(bottom, 1), true));
                out.push((Share, third(bottom, 2), true));
            } else {
                out.push((Back, sides(bottom, false), true));
                out.push((Page, sides(bottom, true), true));
            }
        } else if self.assets {
            out.push((Back, row(bottom), true));
            if self.can_settle() {
                let action = if self.settlement == Settlement::Asking { Confirm } else { Settle };
                out.push((action, row(bottom - 60.), true));
            }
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
                out.push((Share, third(y, 0), true));
                out.push((Guide, third(y, 1), true));
                out.push((Exit, third(y, 2), true));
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
                let turn = self.mine(b.turn())
                    && self
                        .net
                        .as_ref()
                        .is_none_or(|n| n.ready() && n.left > 0.0 && self.remaining > 0.0);
                if b.roll().is_some() {
                    if let Some(c) = self.picked(b) {
                        let p = self.info();
                        let (_, top, h) = self.offer_lines(b);
                        let mid = Rect::new(p.x, p.y + top, p.w, h);
                        let arrow = 50. * self.unit;
                        out.push((Deal(1), Rect { y: mid.y + h + 6., ..mid }, turn));
                        out.push((Pick(false), Rect { w: arrow, ..mid }, turn));
                        out.push((
                            Deal(c),
                            Rect::new(mid.x + arrow + 6., mid.y, mid.w - 2. * arrow - 12., h),
                            turn,
                        ));
                        out.push((
                            Pick(true),
                            Rect::new(mid.right() - arrow, mid.y, arrow, h),
                            turn,
                        ));
                    } else {
                        let deals = self.offers(b).1;
                        out.extend(deals.into_iter().map(|(c, r)| (Deal(c), r, turn)));
                        out.push((Map, self.map_button(), true));
                    }
                } else {
                    let roll = self.roll_button();
                    out.push((RollDice, roll, turn));
                    let side = 48. * self.unit;
                    let (a, g) = if self.tall() {
                        let y = roll.center().y - side * 0.5;
                        (vec2(self.size.x - side - 6., y), vec2(6., y))
                    } else {
                        let y = roll.bottom() + 8.;
                        let x = roll.center().x;
                        (vec2(x + 8., y), vec2(x - side - 8., y))
                    };
                    out.push((Assets, Rect::new(a.x, a.y, side, side), true));
                    out.push((Guide, Rect::new(g.x, g.y, side, side), true));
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
        let lift = self.lift();
        for (_, r, _) in out.iter_mut().filter(|(k, _, _)| *k != Map) {
            r.y += lift;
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
        } else if let Some(point) = self.press.released() {
            let rolling = buttons.iter().any(|(k, _, _)| *k == RollDice);
            if rolling || enabled().any(|(k, _, _)| matches!(k, Pick(_))) {
                self.touch_board(point, rolling);
            }
        }
    }

    fn touch_board(&mut self, point: Vec2, rolling: bool) {
        let Some(b) = self.board.as_ref().filter(|_| !self.near()) else { return };
        let map = scene::Board::new(self.size);
        let distance = |i| map.center(i).distance_squared(point);
        let Some(at) = (0..quays::STOPS).min_by(|&a, &b| distance(a).total_cmp(&distance(b))) else {
            return;
        };
        let radius = (map.rx * 0.085).max(self.unit * crate::ui::MIN_TARGET * 0.5);
        let pos = map.center(at) - Vec2::splat(radius);
        if !self.press.tapped(Rect::new(pos.x, pos.y, radius * 2., radius * 2.)) {
            return;
        }
        if rolling {
            self.inspect = (self.inspect != Some(at) && quays::price(at) > 0).then_some(at);
        } else {
            let all = self.picks(b);
            let start = (self.pick + 1).rem_euclid(all.len() as i32) as usize;
            let next = (start..all.len()).chain(0..start).find(|&i| {
                usize::from(all[i] - quays::HOST) % quays::STOPS == at
            });
            let Some(i) = next else { return };
            self.pick = i as i32;
        }
        sound::play(Sfx::Move);
    }

    fn act(&mut self, k: Key) {
        let focus = self.focus;
        self.changed();
        if matches!(k, Pick(_) | People(_) | Bots(_) | Map) {
            self.focus = focus;
        }
        sound::play(if matches!(k, Back | Exit) {
            Sfx::Back
        } else {
            Sfx::Select
        });
        match k {
            Local => {
                let mask = (1u8 << (self.people + self.bots)) - 1;
                let seed = crate::harness::param("seed")
                    .map_or_else(|| common::rnd_index(u32::MAX as usize) as u64, u64::from);
                self.rng = Rng::new(seed);
                self.board = Game::new(mask);
                self.pick = 0;
                self.map = false;
                self.last = None;
                self.stage = 0.0;
                self.remaining = MATCH_SECONDS;
            }
            People(n) => {
                if n != self.people {
                    self.people = n;
                    self.bots = usize::from(n == 1);
                }
            }
            Bots(n) => self.bots = n,
            Guide => {
                self.guide = true;
                self.details = false;
            }
            Page => self.details = !self.details,
            Back => {
                if self.settlement == Settlement::Asking {
                    self.settlement = Settlement::Deferred;
                }
                self.guide = false;
                self.assets = false;
            }
            Map => self.map = !self.map,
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
            Settle => self.settlement = Settlement::Asking,
            Confirm => self.settle(),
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
