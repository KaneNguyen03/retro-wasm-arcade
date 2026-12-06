use proto::{day_of, week_of, week_of_day, week_start, DAY_MS, VN_OFFSET_MS};

#[test]
fn the_pinned_days_and_weeks() {
    assert_eq!(day_of(1_796_007_600_000), 20_787);
    assert_eq!(week_of(1_796_007_600_000), 2_970);
    assert_eq!(week_start(2_970), 1_795_971_600_000);
    assert_eq!(week_start(2_971), 1_796_576_400_000);
    assert_eq!(week_start(0), -284_400_000);
}

#[test]
fn a_day_starts_at_midnight_in_vietnam() {
    for d in -1_000..=40_000 {
        let midnight = d * DAY_MS - VN_OFFSET_MS;
        assert_eq!(day_of(midnight), d);
        assert_eq!(day_of(midnight - 1), d - 1);
    }
}

#[test]
fn a_week_starts_on_monday_at_midnight_in_vietnam() {
    for w in -200..=6_000 {
        let s = week_start(w);
        assert_eq!((day_of(s) + 3).rem_euclid(7), 0);
        assert_eq!(day_of(s - 1), day_of(s) - 1);
        assert_eq!(week_of(s), w);
        assert_eq!(week_of(s - 1), w - 1);
    }
}

#[test]
fn week_of_day_is_the_clients_old_week_rule() {
    for d in (0..=200_000u32).chain([u32::MAX - 3]) {
        assert_eq!(week_of_day(d.into()), ((d + 3) / 7).into());
    }
}

#[test]
fn times_before_1970_round_down() {
    assert_eq!(day_of(-1), 0);
    assert_eq!(day_of(-VN_OFFSET_MS - 1), -1);
    assert_eq!(week_of(0), 0);
}
