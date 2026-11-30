use cards::Game;
use cards::poker::{Move, Table};

fn bust_after_call(stacks: &[u32], caller: u8, busted: usize) -> Table {
    (1..1000u64)
        .map(|seed| {
            let mut t = Table::deal(seed, stacks, 0, 20).unwrap();
            t.apply(caller, Move::Call).unwrap();
            t
        })
        .find(|t| t.is_over() && t.stacks[busted] == 0)
        .expect("a seed where the short stack busts")
}

#[test]
fn heads_up_the_button_passes_to_a_seat_that_went_bust() {
    let t = bust_after_call(&[1000, 20], 0, 1);
    assert_eq!(t.settlement().unwrap().units, vec![20, -20]);
    assert_eq!(t.next_button(), 1);
}

#[test]
fn the_button_skips_a_seat_that_was_not_dealt_in() {
    let mut t = Table::deal(7, &[1000, 0, 1000], 0, 20).unwrap();
    while !t.is_over() {
        let seat = t.turn;
        t.apply(seat, Move::Fold).unwrap();
    }
    assert_eq!(t.next_button(), 2);
}
