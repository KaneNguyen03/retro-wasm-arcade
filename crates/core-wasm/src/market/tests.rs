use super::*;

#[test]
fn the_wasm_never_sends_the_seed_or_unplayed_rolls_and_reuses_a_freed_slot() {
    assert_eq!(lq_new(7, 1, 256 + 3), BAD_INPUT);
    assert_eq!(lq_new(7, 1, 1), BAD_INPUT);
    for mask in [3, 9, 7, 15] {
        let a = lq_new(8, 21, mask) as u32;
        let b = lq_new(8, 21, mask) as u32;
        assert_eq!(a, 0);
        assert_eq!(lq_apply(a, 1, 0), -2);
        assert_eq!(lq_apply(a, 0, 256), BAD_INPUT);
        assert_eq!(lq_apply(a, 0, 7), BAD_INPUT);
        let mut choices = Vec::new();
        while !with(a, |m| m.game.over()).unwrap() {
            let (v, seat) = with(a, |m| (m.view(), m.game.turn() as u32)).unwrap();
            assert_eq!(Some(v.clone()), with(b, |m| m.view()));
            assert!(!v.contains("seed"));
            assert!(!v.contains("account"));
            let leaders = with(a, |m| m.game.leaders()).unwrap();
            assert!(leaders != 0 && u32::from(leaders) & !mask == 0);
            assert!(v.contains(&format!(r#""winners":0,"leaders":{leaders},"#)), "{v}");
            let mv = lq_bot(a);
            assert!((0..256).contains(&mv));
            choices.push(mv as u8);
            let code = lq_apply(a, seat, mv as u32);
            assert!(code > 0);
            assert_eq!(code, lq_apply(b, seat, mv as u32));
            with(a, |m| {
                assert_eq!(m.rolls.len(), choices.len().div_ceil(2));
                assert_eq!(
                    Game::replay(mask as u8, &m.rolls, &choices).unwrap().0,
                    m.game
                );
            })
            .unwrap();
        }
        let (v, winners) = with(a, |m| (m.view(), m.game.winners())).unwrap();
        assert!(v.contains(&format!(r#""winners":{winners},"leaders":{winners},"#)), "{v}");
        assert_eq!(lq_apply(a, 0, 0), -1);
        assert_eq!(lq_bot(a), -1);
        lq_free(a);
        lq_free(b);
        assert_eq!(lq_view(a), 0);
        assert_eq!(lq_apply(b, 0, 0), NO_TABLE);
    }
}
