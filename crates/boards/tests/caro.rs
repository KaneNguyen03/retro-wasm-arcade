use boards::caro::{SIDE, SQUARES};
use boards::{Duel, End, Game, Reason, Refused, RESIGN};
use rng::Rng;

type Square = (i32, i32);

const N: i32 = SIDE as i32;
const DIRECTIONS: [Square; 4] = [(0, 1), (1, 0), (1, 1), (1, -1)];

fn number((row, column): Square) -> i32 {
    row * N + column
}

fn on_board((row, column): Square) -> bool {
    (0..N).contains(&row) && (0..N).contains(&column)
}

fn along(from: Square, step: Square, n: i32) -> Square {
    (from.0 + step.0 * n, from.1 + step.1 * n)
}

fn row_of(from: Square, step: Square, n: i32) -> Vec<Square> {
    (0..n).map(|i| along(from, step, i)).collect()
}

fn sorted(squares: &[Square]) -> Vec<usize> {
    let mut out: Vec<usize> = squares.iter().map(|s| number(*s) as usize).collect();
    out.sort_unstable();
    out
}

fn ended(duel: &Duel) -> Option<End> {
    duel.result().map(|mut end| {
        end.line.sort_unstable();
        end
    })
}

fn line(winner: u8, squares: &[Square]) -> Option<End> {
    Some(End { winner: Some(winner), reason: Reason::Line, line: sorted(squares) })
}

fn place(first: u8, mine: &[Square], theirs: &[Square]) -> Duel {
    let mut taken: Vec<Square> = mine.iter().chain(theirs).copied().collect();
    let mut spare = || {
        let free = (0..N * N).map(|i| (i / N, i % N)).find(|s| taken.iter().all(|t| (t.0 - s.0).abs().max((t.1 - s.1).abs()) > 1));
        let free = free.expect("a square away from every stone");
        taken.push(free);
        free
    };
    let (mut mine, mut theirs) = (mine.to_vec(), theirs.to_vec());
    while mine.len() <= theirs.len() {
        mine.insert(0, spare());
    }
    while theirs.len() + 1 < mine.len() {
        theirs.push(spare());
    }
    let mut duel = Duel::new(Game::Caro, first).expect("a seat");
    for (i, stone) in mine.iter().enumerate() {
        assert_eq!(duel.result(), None, "over before the last stone: {mine:?} {theirs:?}");
        assert_eq!(duel.apply(first, number(*stone)), Ok(()));
        if let Some(stone) = theirs.get(i) {
            assert_eq!(duel.apply(1 - first, number(*stone)), Ok(()));
        }
    }
    duel
}

fn with_last(mut stones: Vec<Square>, last: usize) -> Vec<Square> {
    let stone = stones.remove(last);
    stones.push(stone);
    stones
}

#[test]
fn a_game_has_two_seats_and_either_may_begin() {
    assert_eq!((Game::Caro as u32, Game::from_number(0)), (0, Some(Game::Caro)));
    assert!((1..300).chain([u32::MAX]).all(|n| Game::from_number(n).is_none()));
    assert_eq!((SIDE, SQUARES), (15, 225));
    for first in [0, 1] {
        let duel = Duel::new(Game::Caro, first).expect("a seat");
        assert_eq!((duel.game(), duel.turn(), duel.moves(), duel.result()), (Game::Caro, first, &[][..], None));
        assert!((0..SQUARES).all(|i| duel.cell(i) == 0 && duel.legal(i as i32)));
    }
    assert!((2..=u8::MAX).all(|first| Duel::new(Game::Caro, first).is_none()));
}

#[test]
fn stones_are_laid_by_turns_on_their_row_and_column() {
    let mut duel = Duel::new(Game::Caro, 1).expect("a seat");
    for (seat, mv) in [(1, 0), (0, 14), (1, 15), (0, 224)] {
        assert_eq!((duel.turn(), duel.legal(mv)), (seat, true));
        assert_eq!(duel.apply(seat, mv), Ok(()));
        assert_eq!((duel.cell(mv as usize), duel.legal(mv)), (seat + 1, false));
    }
    assert_eq!(duel.moves(), [0, 14, 15, 224]);
    assert_eq!((duel.cell(1), duel.cell(SQUARES), duel.cell(usize::MAX)), (0, 0, 0));
}

#[test]
fn five_win_everywhere_on_the_board_whichever_stone_is_last() {
    let mut rows = 0;
    for step in DIRECTIONS {
        for from in (0..N * N).map(|i| (i / N, i % N)).filter(|from| on_board(along(*from, step, 4))) {
            rows += 1;
            let five = row_of(from, step, 5);
            for last in 0..5 {
                let first = (last % 2) as u8;
                let duel = place(first, &with_last(five.clone(), last), &[]);
                assert_eq!(ended(&duel), line(first, &five));
                assert_eq!(duel.turn(), first);
            }
        }
    }
    assert_eq!(rows, 2 * 15 * 11 + 2 * 11 * 11);
}

#[test]
fn a_row_does_not_go_on_round_the_edge() {
    assert_eq!(place(0, &[(3, 12), (3, 13), (3, 14), (4, 0), (4, 1)], &[]).result(), None);
    assert_eq!(place(0, &[(3, 12), (4, 13), (5, 14), (7, 0), (8, 1)], &[]).result(), None);
    assert_eq!(place(0, &[(3, 2), (4, 1), (5, 0), (5, 14), (6, 13)], &[]).result(), None);
}

#[test]
fn four_do_not_win_and_more_than_five_do() {
    for step in DIRECTIONS {
        let from = (5, 7);
        assert_eq!(place(0, &row_of(from, step, 4), &[]).result(), None);
        let gap = [0, 1, 2, 4, 5].map(|i| along(from, step, i));
        assert_eq!(place(0, &gap, &[]).result(), None, "two rows with a hole");
        for (n, last) in [(6, 2), (7, 3), (9, 4)] {
            let from = along((7, 7), step, -4);
            let row = row_of(from, step, n);
            assert_eq!(ended(&place(0, &with_last(row.clone(), last), &[])), line(0, &row), "{n} in a row");
        }
    }
}

#[test]
fn only_stones_at_both_ends_stop_a_row() {
    for step in DIRECTIONS {
        for n in [5, 6] {
            let from = along((7, 7), step, -2);
            let row = row_of(from, step, n);
            let (before, after) = (along(from, step, -1), along(from, step, n));
            for last in n as usize - 5..5 {
                let mine = with_last(row.clone(), last);
                let shut = place(0, &mine, &[before, after]);
                assert_eq!((shut.result(), shut.turn()), (None, 1), "{n} shut at both ends");
                assert_eq!(ended(&place(0, &mine, &[before])), line(0, &row), "shut before");
                assert_eq!(ended(&place(0, &mine, &[after])), line(0, &row), "shut after");
                let far = [before, along(from, step, n + 1)];
                assert_eq!(ended(&place(0, &mine, &far)), line(0, &row), "a free square before the stone");
            }
        }
    }
}

#[test]
fn the_edge_does_not_stop_a_row() {
    for (from, step) in [((7, 0), (0, 1)), ((0, 7), (1, 0)), ((0, 3), (1, 1)), ((3, 0), (1, 1)), ((0, 9), (1, -1)), ((3, 14), (1, -1))] {
        let row = row_of(from, step, 5);
        assert!(!on_board(along(from, step, -1)));
        assert_eq!(ended(&place(1, &row, &[along(from, step, 5)])), line(1, &row), "from the edge at {from:?}");
    }
    for (from, step) in [((7, 10), (0, 1)), ((10, 7), (1, 0)), ((10, 3), (1, 1)), ((3, 10), (1, 1)), ((10, 9), (1, -1)), ((3, 4), (1, -1))] {
        let row = row_of(from, step, 5);
        assert!(!on_board(along(from, step, 5)));
        assert_eq!(ended(&place(1, &row, &[along(from, step, -1)])), line(1, &row), "up to the edge from {from:?}");
    }
    let row = row_of((7, 0), (0, 1), 5);
    assert_eq!(ended(&place(0, &row, &[(7, 5), (6, 14)])), line(0, &row), "the square numbered before the row's first is on another row");
}

#[test]
fn one_stone_may_end_two_rows() {
    let (across, down) = (row_of((7, 5), (0, 1), 5), row_of((5, 7), (1, 0), 5));
    let mut mine: Vec<Square> = across.iter().chain(&down).copied().filter(|s| *s != (7, 7)).collect();
    mine.push((7, 7));
    assert_eq!(ended(&place(0, &mine, &[])), line(0, &mine), "both rows are marked, the shared square once");
    assert_eq!(ended(&place(0, &mine, &[(7, 4), (7, 10)])), line(0, &down), "across is shut");
    assert_eq!(ended(&place(0, &mine, &[(4, 7), (10, 7)])), line(0, &across), "down is shut");
    assert_eq!(place(0, &mine, &[(7, 4), (7, 10), (4, 7), (10, 7)]).result(), None, "both are shut");
}

fn fill(seat_of: impl Fn(Square) -> u8, last: Square) -> Duel {
    let of = |seat: u8| (0..N * N).map(|i| (i / N, i % N)).filter(|s| *s != last && seat_of(*s) == seat).collect::<Vec<_>>();
    let (mut mine, theirs) = (of(0), of(1));
    mine.push(last);
    assert_eq!((mine.len(), theirs.len(), seat_of(last)), (113, 112, 0));
    place(0, &mine, &theirs)
}

fn no_row((row, column): Square) -> u8 {
    ((row / 2 + column) % 2) as u8
}

#[test]
fn a_full_board_without_a_row_is_a_draw() {
    let duel = fill(no_row, (14, 13));
    assert_eq!(duel.result(), Some(End { winner: None, reason: Reason::Full, line: Vec::new() }));
    assert_eq!(duel.moves().len(), SQUARES);
}

#[test]
fn a_row_on_the_last_free_square_wins() {
    let top = |(row, column): Square| match (row, column) {
        (0, 1 | 3) => 0,
        (14, 1 | 13) => 1,
        square => no_row(square),
    };
    let duel = fill(top, (0, 2));
    assert_eq!(ended(&duel), line(0, &row_of((0, 0), (0, 1), 5)));
    assert_eq!(duel.moves().len(), SQUARES);
}

fn refused(duel: &Duel, seat: u8, mv: i32, why: Refused) {
    let mut after = duel.clone();
    assert_eq!(after.apply(seat, mv), Err(why), "{seat} {mv}");
    assert_eq!(&after, duel);
}

const NONE: [i32; 6] = [i32::MIN, -2, 225, 226, 256, i32::MAX];

#[test]
fn a_refused_move_changes_nothing() {
    let mut duel = Duel::new(Game::Caro, 0).expect("a seat");
    assert_eq!(duel.apply(0, 112), Ok(()));
    for mv in NONE.into_iter().chain([112]) {
        refused(&duel, 1, mv, Refused::Invalid);
        assert!(!duel.legal(mv));
        refused(&duel, 0, mv, Refused::Turn);
    }
    for seat in [0, 2, u8::MAX] {
        for mv in [0, RESIGN] {
            refused(&duel, seat, mv, Refused::Turn);
        }
    }
    let won = place(0, &row_of((7, 5), (0, 1), 5), &[]);
    assert_eq!(duel.apply(1, RESIGN), Ok(()));
    for over in [won, duel] {
        for seat in [0, 1, 2] {
            for mv in NONE.into_iter().chain([0, 112, 224, RESIGN]) {
                refused(&over, seat, mv, Refused::Over);
                assert!(!over.legal(mv));
            }
        }
    }
}

#[test]
fn giving_up_on_your_turn_loses() {
    for first in [0, 1] {
        let mut duel = Duel::new(Game::Caro, first).expect("a seat");
        assert!(duel.legal(RESIGN));
        assert_eq!(duel.apply(1 - first, RESIGN), Err(Refused::Turn));
        assert_eq!(duel.apply(first, RESIGN), Ok(()));
        assert_eq!(duel.result(), Some(End { winner: Some(1 - first), reason: Reason::Resigned, line: Vec::new() }));
        assert_eq!((duel.moves(), duel.turn()), (&[RESIGN][..], first));
    }
}

#[derive(Default)]
struct Slow {
    won: Vec<(u8, Vec<Square>)>,
    shut: usize,
}

fn slow(duel: &Duel) -> Slow {
    let stone = |s: Square| if on_board(s) { duel.cell(number(s) as usize) } else { 0 };
    let mut found = Slow::default();
    for from in (0..N * N).map(|i| (i / N, i % N)).filter(|s| stone(*s) != 0) {
        for step in DIRECTIONS {
            let (own, before) = (stone(from), stone(along(from, step, -1)));
            if before == own {
                continue;
            }
            let n = (1..).find(|n| stone(along(from, step, *n)) != own).expect("the board ends");
            if n < 5 {
                continue;
            }
            if before != 0 && stone(along(from, step, n)) != 0 {
                found.shut += 1;
            } else {
                found.won.push((own - 1, row_of(from, step, n)));
            }
        }
    }
    found
}

#[test]
fn random_games_end_as_a_slow_look_at_the_whole_board_says() {
    let (mut lines, mut doubles, mut shut, mut full, mut resigned) = (0, 0, 0, 0, 0);
    for seed in 0..3_000u64 {
        let mut rng = Rng::new(seed);
        let first = (seed / 4 % 2) as u8;
        let mut duel = Duel::new(Game::Caro, first).expect("a seat");
        let width = [6, 7, 9, 15][seed as usize % 4];
        let corner = [(0, 0), (N - width, N - width), (4, 0)][seed as usize % 3];
        let corner = (corner.0.min(N - width), corner.1);
        let mut free: Vec<i32> = (0..width * width).map(|i| number((corner.0 + i / width, corner.1 + i % width))).collect();
        rng.shuffle(&mut free);
        let mut seen = Slow::default();
        for mv in free {
            let seat = duel.turn();
            if rng.below(600) == 0 {
                assert_eq!(duel.apply(seat, RESIGN), Ok(()));
                resigned += 1;
                break;
            }
            assert_eq!(duel.apply(seat, mv), Ok(()));
            seen = slow(&duel);
            let mut squares: Vec<Square> = seen.won.iter().flat_map(|(_, row)| row).copied().collect();
            squares.sort_unstable();
            squares.dedup();
            let want = match seen.won.first() {
                Some((winner, _)) => line(*winner, &squares),
                None if duel.moves().len() == SQUARES => Some(End { winner: None, reason: Reason::Full, line: Vec::new() }),
                None => None,
            };
            assert_eq!(ended(&duel), want, "seed {seed}, moves {:?}", duel.moves());
            if want.is_some() {
                break;
            }
            assert_eq!(duel.turn(), 1 - seat);
        }
        lines += usize::from(!seen.won.is_empty());
        doubles += usize::from(seen.won.len() > 1);
        shut += usize::from(seen.shut > 0);
        full += usize::from(duel.moves().len() == SQUARES);
        let mut again = Duel::new(Game::Caro, first).expect("a seat");
        for mv in duel.moves() {
            assert_eq!(again.apply(again.turn(), *mv), Ok(()));
        }
        assert_eq!(again, duel);
    }
    assert!(lines > 1_000 && doubles > 0 && shut > 20 && resigned > 20, "{lines} rows, {doubles} double, {shut} shut, {full} full, {resigned} given up");
}
