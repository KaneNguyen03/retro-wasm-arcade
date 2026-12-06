/// A day, in ms.
pub const DAY_MS: i64 = 86_400_000;

/// Vietnam's clock (Asia/Ho_Chi_Minh) ahead of UTC, in ms. Vietnam keeps
/// UTC+7 all year, with no daylight saving, so a fixed offset is exact.
pub const VN_OFFSET_MS: i64 = 25_200_000;

/// The day number since 1 January 1970 on the Vietnam clock of a time in ms
/// since 1970 UTC. Rounded down, so a time before 1970 counts back from day
/// 0. Defined for whole numbers of ms with |ms| < 2^43, where the generated
/// TypeScript `dayOf` computes the same number in doubles.
pub fn day_of(ms: i64) -> i64 {
    (ms + VN_OFFSET_MS).div_euclid(DAY_MS)
}

/// The week number of a day number: weeks start on Monday and are counted
/// from the week of 1 January 1970 (day 0, a Thursday), so week 0 runs from
/// day -3 to day 3.
pub fn week_of_day(day: i64) -> i64 {
    (day + 3).div_euclid(7)
}

/// The week number on the Vietnam clock of a time in ms since 1970 UTC: week
/// n runs from Monday 00:00 to Sunday 24:00 in Vietnam.
pub fn week_of(ms: i64) -> i64 {
    week_of_day(day_of(ms))
}

/// When week `week` starts (Monday 00:00 in Vietnam, Sunday 17:00 UTC), in
/// ms since 1970 UTC.
pub fn week_start(week: i64) -> i64 {
    (week * 7 - 3) * DAY_MS - VN_OFFSET_MS
}
