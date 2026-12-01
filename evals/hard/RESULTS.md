# Hard eval: partial run, stopped early

**Status: INCOMPLETE.** This was planned as 54 runs (9 cases × 2 arms × 3 repeats), using `claude-opus-5-5`. Only the first repetition was attempted, and only for five cases; the remaining 45 planned runs were **NOT RUN**. Repeated HTTP 429/529 rate limits caused prolonged retries, and a separate wording defect made `table-auto-setting-writes` invalid for the intended broader claim. The experiment was stopped; do not infer a comparative harness effect from this partial sample.

Run details: PR branch `KaneNguyen03/eval-cases-from-real`, head `38963ca95254ead629a520569815974d3e75d7e8`; store `~/hard-eval-store/run1`; runner `evals/runs/run_eval.sh`, `SET=hard`, `REPEATS=3`, `MODEL=claude-opus-5-5`, `nice -n 19`. The runner-side `cost_total.txt` currently reports **$16.28**. The runner-side `cost_total.txt` reports $16.28. Recomputing from stored Claude Code stream result events gives $16.2793 when summing every event and $12.1520 when taking only the final event per transcript. The stream repeats cumulative usage on some rate-limited attempts, so event-by-event summation likely double-counts; however, the interrupted B `table-room-stuck` transcript has no final usage event. **Actual billed spend cannot be reconciled from the local files alone.** The $16.28 value is the runner record, not a verified invoice total. No evaluations have been resumed since stop. Do not use the earlier `$2.43` figure; it is unsupported. The store is outside git and contains the full audit trail.

## Completed graded runs

All are repetition 1 and used the same case prompt in both arms. Cost and output tokens below are from each run's final Claude Code result event; wall time is Claude Code's run duration. Rate-limited attempts preceding a completed grade are not counted as failures.

| Case | Arm A | A wall s | A turns | A cost $ | A output tokens | Arm B | B wall s | B turns | B cost $ | B output tokens |
| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| `points-zero-run` | PASS | 161.5 | 18 | 0.7812 | 5,839 | PASS | 348.2 | 17 | 0.7413 | 6,714 |
| `poker-raise-cap` | PASS | 336.5 | 22 | 0.5514 | 5,827 | PASS | 1,861.4 | 2* | 1.6059 | 1,051 |
| `poker-short-allin` | PASS | 174.7 | 20 | 0.4129 | 3,185 | PASS | 388.6 | 24 | 0.5380 | 3,211 |
| `table-auto-setting-writes`† | PASS | 234.9 | 26 | 0.4161 | 4,610 | PASS | 510.7 | 49 | 0.9929 | 7,649 |
| `table-idle-seat` | FAIL | 323.3 | 26 | 0.5272 | 5,664 | FAIL | 1,463.3 | 101* | 3.8465 | 11,505 |

`*` B `poker-raise-cap` result reports only 2 turns, and B `table-idle-seat` ended `error_max_turns` at 101; preserve these as recorded, not normalized or corrected. Both grades are what the runner wrote.

| Arm | Completed grades | PASS | FAIL | Rate-limit retry events | Cost of graded attempts $ | Output tokens (graded attempts) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 5 | 4 | 1 | 18 | 2.6887 | 25,125 |
| B | 5 | 4 | 1 | 11 | 7.7247 | 30,130 |
| **Total** | **10** | **8** | **2** | **29** | **10.4134** | **55,255** |

The 29 explicit rate-limit retry events are in `run.log`. Several rate-limited attempts consumed billable tokens; they are included in the observed transcript spend above. There was also an interrupted B `table-room-stuck r1` run, not graded, and it is **not included** in the attempt-cost sum because its stream had no final result event. There are no results for repetitions 2 or 3, and none for the other four cases.

## Invalidated / limited case

† **Do not use `table-auto-setting-writes` to claim a harness success or failure about active-play alarm behavior.** Its prompt says changing auto-finish must not write to storage “at all,” while the case's hidden test only toggles the setting in the waiting room and checks that those toggles cause no storage writes. A legitimate alarm update during active play is charged to the hand and is outside that hidden-test coverage. The scope mismatch was reported in the CodeRabbit thread: https://github.com/KaneNguyen03/retro-wasm-arcade/pull/21#discussion_r4742940591. Both arms had already consumed the original prompt before the mismatch was recognized, so no prompt amendment was applied and no past run was rescored. Their PASS entries report only the original grader outcome; they are invalidated for a broader active-play claim.

## Remaining planned runs

The 45 runs after these first-repetition attempts were **NOT RUN**. This includes all repetitions 2 and 3, plus the remaining cases `table-room-stuck`, `tl-auto-finish-leak`, `tl-cong-bottom`, and `tl-led-bomb-chop` in repetition 1 (and the unattempted opposite-arm/repetition work as applicable). B `table-room-stuck r1` was started but stopped before a grade; it is not a completed run. Do not resume this frozen experiment without a new decision about how to handle the invalid case and its already-consumed old prompt.

The working tree was not changed by the experiment. No browser check ran, `/tmp/arcade-browser.lock` was not taken, and no evaluation transcripts were added to git.
