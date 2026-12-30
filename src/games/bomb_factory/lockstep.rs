use arena::bot::{Bot, LEVELS};
use arena::{Arena, Event, Input, SEATS};
use proto::{arena_input, arena_is_tick_code, ArenaInput, ArenaSender, ArenaTick, ARENA_BOT_TAKES, ARENA_HASH_EVERY, ARENA_PERSON_TAKES};

pub(super) struct Lockstep {
    bots: [Option<Bot>; SEATS],
    sender: ArenaSender,
    ended: bool,
    taken: u8,
}

impl Lockstep {
    pub(super) fn new() -> Self {
        Self { bots: [None; SEATS], sender: ArenaSender::default(), ended: false, taken: 0 }
    }

    pub(super) fn tick(&mut self, arena: &mut Arena, tick: &ArenaTick, code: u8, live: bool, events: &mut Vec<Event>) -> Option<ArenaInput> {
        if tick.tick != arena.tick {
            return None;
        }
        let mut bots = self.bots;
        let inputs = decode(arena, tick, &mut bots)?;
        let fresh = |s: usize| bots[s].is_some() && self.bots[s].is_none() && arena.seats[s].alive;
        self.taken |= (0..SEATS).filter(|&s| fresh(s)).fold(0, |m, s| m | 1 << s);
        self.bots = bots;
        arena.step(&inputs, tick.random, events);
        if !live || arena.over {
            return None;
        }
        let sent = self.sender.tick(code);
        if arena.tick % ARENA_HASH_EVERY == 0 {
            self.sender.report(arena.tick, arena.hash());
        }
        sent
    }

    pub(super) fn taken(&self) -> u8 {
        self.taken
    }

    pub(super) fn over(&mut self, arena: &Arena, ticks: u32, live: bool) -> Option<ArenaInput> {
        if self.ended || !live || arena.tick != ticks {
            return None;
        }
        self.ended = true;
        self.sender.end(ticks, arena.hash())
    }
}

fn decode(arena: &Arena, tick: &ArenaTick, bots: &mut [Option<Bot>; SEATS]) -> Option<[Input; SEATS]> {
    if !tick.codes.iter().zip(0u8..).all(|(&code, seat)| if seat < arena.players { arena_is_tick_code(code) } else { code == 0 }) {
        return None;
    }
    let mut inputs = [Input::default(); SEATS];
    for (((input, bot), code), seat) in inputs.iter_mut().zip(bots.iter_mut()).zip(tick.codes).zip(0u8..) {
        match code.checked_sub(ARENA_BOT_TAKES) {
            Some(level) if code < ARENA_PERSON_TAKES && bot.is_none() => *bot = Some(Bot::new(*LEVELS.get(usize::from(level))?)),
            Some(_) if code == ARENA_PERSON_TAKES && bot.is_some() => *bot = None,
            None if bot.is_none() => {
                let (newest, also, plant) = arena_input(code);
                *input = Input { dir: arena.heading(seat, newest, also), plant };
            }
            None if code == 0 => {}
            _ => return None,
        }
        if let Some(bot) = bot {
            *input = bot.input(arena, seat, tick.random);
        }
    }
    Some(inputs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use arena::{ASSEMBLY_HALL, MAPS};
    use proto::{ArenaLog, ARENA_ROUND_TICKS};

    fn fixture() -> String {
        std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/server/test/fixtures/arena-parity.json")).unwrap()
    }

    fn section<'a>(text: &'a str, name: &str) -> &'a str {
        text.split(&format!("\"{name}\":[")).nth(1).unwrap().split("\n]").next().unwrap()
    }

    fn logs(text: &str) -> Vec<Vec<u8>> {
        let hex = |h: &str| (0..h.len()).step_by(2).map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap()).collect();
        section(text, "rounds").split('"').skip(1).step_by(2).map(hex).collect()
    }

    fn states(text: &str, round: usize) -> Vec<(u32, String, String)> {
        let field = |line: &str, key: &str, end: char| line.split(&format!("\\\"{key}\\\":")).nth(1).unwrap().split(end).next().unwrap().trim_matches(['"', '\\', '[']).to_string();
        let prefix = format!("[{round},");
        section(text, "steps").lines().filter_map(|l| l.strip_prefix(&prefix)).map(|l| (l.split(',').next().unwrap().parse().unwrap(), field(l, "hash", ','), field(l, "ranks", ']'))).collect()
    }

    fn ticks(bytes: &[u8]) -> (u8, u64, Vec<ArenaTick>) {
        let log = ArenaLog::parse(bytes).unwrap();
        (log.players, log.hash, log.ticks().collect())
    }

    fn animals_of(bytes: &[u8]) -> Vec<u8> {
        let log = ArenaLog::parse(bytes).unwrap();
        log.animals[..usize::from(log.players)].to_vec()
    }

    fn map_of(bytes: &[u8]) -> usize {
        usize::from(ArenaLog::parse(bytes).unwrap().map)
    }

    fn end_of(events: &[Event]) -> Option<[u8; SEATS]> {
        events.iter().find_map(|e| if let Event::End { ranks } = e { Some(*ranks) } else { None })
    }

    #[test]
    fn the_eight_logs_step_to_their_sealed_hash_and_the_places_of_their_last_state_each_on_its_map() {
        let text = fixture();
        let logs = logs(&text);
        assert_eq!((logs.len(), logs.iter().map(|l| map_of(l)).max()), (8, Some(MAPS.len() - 1)));
        assert!(logs.iter().any(|l| [50, 51, 52].iter().all(|c| ticks(l).2.iter().any(|t| t.codes.contains(c)))), "a bot of each level takes a seat, and a person takes one back");
        for (round, bytes) in logs.iter().enumerate() {
            let (_, sealed, ticks) = ticks(bytes);
            let (states, mut arena, mut lock) = (states(&text, round), Arena::of(&MAPS[map_of(bytes)], &animals_of(bytes)), Lockstep::new());
            let (mut events, mut ranks) = (Vec::new(), None);
            for tick in &ticks {
                events.clear();
                assert_eq!(lock.tick(&mut arena, tick, 0, false, &mut events), None);
                ranks = ranks.or(end_of(&events));
                if let Some(state) = states.iter().find(|s| s.0 == arena.tick) {
                    assert_eq!(format!("{:016x}", arena.hash()), state.1, "round {round}, tick {}", arena.tick);
                }
            }
            let last = states.last().unwrap();
            let ranks = ranks.map(|r| r.map(|p| p.to_string()).join(","));
            assert_eq!((arena.tick, arena.hash(), ranks), (ticks.len() as u32, sealed, Some(last.2.clone())), "round {round}");
            assert_eq!(arena.tick, last.0);
        }
    }

    #[test]
    fn two_bots_named_at_tick_0_play_from_it_and_the_round_runs_to_its_end() {
        let (_, _, logged) = ticks(&logs(&fixture())[0]);
        let mut arena = Arena::new(&ASSEMBLY_HALL, 4);
        let (start, mut lock, mut events) = (arena.seats, Lockstep::new(), Vec::new());
        let (mut moved, mut ended) = (false, false);
        for n in 0..ARENA_ROUND_TICKS {
            let mut tick = logged.get(n as usize).copied().unwrap_or(ArenaTick { tick: n, codes: [0; SEATS], random: n });
            tick.codes[2] = if n == 0 { ARENA_BOT_TAKES + 1 } else { 0 };
            tick.codes[3] = if n == 0 { ARENA_BOT_TAKES } else { 0 };
            events.clear();
            lock.tick(&mut arena, &tick, 0, false, &mut events);
            assert_eq!(arena.tick, n + 1, "every tick fits");
            moved |= (2..4).all(|s| (arena.seats[s].x, arena.seats[s].y) != (start[s].x, start[s].y));
            if end_of(&events).is_some() {
                ended = true;
                break;
            }
        }
        assert!(moved && ended, "both bots moved from their pads, and the round ended");
    }

    #[test]
    fn a_live_seat_sends_the_senders_own_messages_a_report_each_100th_tick_and_the_end_once_and_no_reply_to_the_last_tick() {
        let (players, _, logged) = ticks(&logs(&fixture())[1]);
        let first = (logged.len() - 1) % 4;
        let code = |n: usize| if n < first { 0 } else if (n - first) / 4 % 2 == 0 { 4 } else { 3 };
        let mut hashes = Vec::new();
        let (mut quiet, mut quiet_lock) = (Arena::new(&ASSEMBLY_HALL, players), Lockstep::new());
        for tick in &logged {
            quiet_lock.tick(&mut quiet, tick, 0, false, &mut Vec::new());
            if quiet.tick % 100 == 0 {
                hashes.push((quiet.tick, quiet.hash()));
            }
        }
        let (mut arena, mut lock, mut reference) = (Arena::new(&ASSEMBLY_HALL, players), Lockstep::new(), ArenaSender::default());
        let (mut sent, mut expected, mut withheld) = (Vec::new(), Vec::new(), None);
        for (n, tick) in logged.iter().enumerate() {
            sent.extend(lock.tick(&mut arena, tick, code(n), true, &mut Vec::new()));
            let reply = reference.tick(code(n));
            if arena.over {
                withheld = reply;
            } else {
                expected.extend(reply);
            }
            if let Some(&(k, h)) = hashes.iter().find(|(k, _)| *k == arena.tick) {
                reference.report(k, h);
            }
        }
        assert!(withheld.is_some(), "the round's last tick has a new code after a window: the sender would reply, and the end message is the reply instead");
        assert_eq!(sent, expected);
        assert_eq!(sent.len(), (logged.len() - 1) / 4, "the code changes every window: one message a window, but for the last");
        assert_eq!(sent.iter().filter_map(|m| m.hash).map(|(k, _)| k).collect::<Vec<_>>(), hashes.iter().map(|(k, _)| *k).filter(|k| *k + 4 < logged.len() as u32).collect::<Vec<_>>(), "each 100th tick reported, in the next message");
        let n = arena.tick;
        assert_eq!((lock.over(&arena, n + 1, true), lock.over(&arena, n, false)), (None, None), "not at the round's tick, nor with something waiting");
        assert_eq!(lock.over(&arena, n, true), Some(ArenaInput { codes: None, hash: Some((n, arena.hash())) }));
        assert_eq!(lock.over(&arena, n, true), None, "once");
    }

    #[test]
    fn a_bot_counts_as_taking_a_seat_only_while_its_robot_stands() {
        let (players, _, logged) = ticks(&logs(&fixture())[0]);
        let (mut arena, mut lock) = (Arena::new(&ASSEMBLY_HALL, players), Lockstep::new());
        let mut n = 0;
        while arena.seats.iter().take(usize::from(players)).all(|p| p.alive) {
            lock.tick(&mut arena, &logged[n], 0, false, &mut Vec::new());
            n += 1;
        }
        let out = (0..usize::from(players)).find(|&s| !arena.seats[s].alive && lock.bots[s].is_none()).unwrap();
        let stands = (0..usize::from(players)).find(|&s| arena.seats[s].alive && lock.bots[s].is_none()).unwrap();
        let mut tick = logged[n];
        (tick.codes[out], tick.codes[stands]) = (ARENA_BOT_TAKES + 1, ARENA_BOT_TAKES + 1);
        lock.tick(&mut arena, &tick, 0, false, &mut Vec::new());
        assert_eq!((lock.taken() >> out & 1, lock.taken() >> stands & 1), (0, 1), "seat {out} was out before its page left; seat {stands} still stood");
    }

    #[test]
    fn a_page_that_catches_up_steps_the_whole_round_and_sends_nothing() {
        let (players, sealed, logged) = ticks(&logs(&fixture())[2]);
        let (mut arena, mut lock) = (Arena::new(&ASSEMBLY_HALL, players), Lockstep::new());
        let sent: Vec<_> = logged.iter().filter_map(|t| lock.tick(&mut arena, t, 4, false, &mut Vec::new())).collect();
        assert_eq!((sent, lock.over(&arena, arena.tick, false), arena.hash()), (vec![], None, sealed));
    }

    #[test]
    fn a_tick_that_does_not_fit_or_holds_a_code_the_judge_refuses_changes_nothing() {
        let (players, _, logged) = ticks(&logs(&fixture())[0]);
        let mut arena = Arena::new(&ASSEMBLY_HALL, players);
        let mut lock = Lockstep::new();
        let mut events = Vec::new();
        lock.tick(&mut arena, &logged[0], 0, false, &mut events);
        let before = (arena.tick, arena.hash());
        let mut refused = logged[1];
        refused.codes = [ARENA_BOT_TAKES + 1, 0, 0, ARENA_PERSON_TAKES];
        for tick in [logged[0], logged[5], refused] {
            events.clear();
            assert_eq!(lock.tick(&mut arena, &tick, 0, true, &mut events), None);
            assert_eq!(((arena.tick, arena.hash()), events.len()), (before, 0));
        }
        lock.tick(&mut arena, &logged[1], 0, false, &mut events);
        let mut plain = Arena::new(&ASSEMBLY_HALL, players);
        let mut other = Lockstep::new();
        for tick in &logged[..2] {
            other.tick(&mut plain, tick, 0, false, &mut Vec::new());
        }
        assert_eq!((arena.tick, arena.hash()), (plain.tick, plain.hash()), "the fitting tick steps, and the refused one left no bot behind");
        let (three, _, logged) = ticks(&logs(&fixture())[1]);
        let mut arena = Arena::new(&ASSEMBLY_HALL, three);
        let mut stray = logged[0];
        stray.codes[3] = 4;
        assert_eq!((three, Lockstep::new().tick(&mut arena, &stray, 0, true, &mut events), arena.tick), (3, None, 0), "a code for a seat that does not play: the judge refuses it, and so does the stepper");
    }
}
