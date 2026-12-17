# Stage 8 · Paired food trials

Run `npm run --silent eval:cognition`. [Raw means, population SD and hardware](phase-09-results.json) cover 64 paired seeds per arm with the pinned Q1 table. The baseline uses unchanged Phase 08, including its previous bearing. Other arms add bounded memory and a near-cue requirement for intake attribution. Planning adds local steering. Individual adds a two-action bandit. Observation and reports separately add a social channel to individual. Full uses both.

A fresh teacher in each trial learns from two meals under repeated hunger resets. A novice starts 0.83–0.99 m from food. The teacher's last gesture and optional report are present for one tick, with three portions available across conditions. Then the teacher leaves. All novices obtain food within eight ticks. A fork moves the novice back 0.7 m, turns it around with matching odometry and allows 16 ticks to eat again. Separately, reload personal state and clear local bearings after unsensed relocation. Seeds 10001–10064 set test distances of 1.2–2.7 m facing the plant. Count meals within 24 ticks and charge timeouts the full duration.

|Arm|First tick /64|Return /64|New start /64|Ticks at new start, mean ± SD|
|---|---:|---:|---:|---:|
|Phase 08|64|0|38|16.19 ± 7.07|
|Episodic|64|0|44|16.25 ± 6.57|
|Semantic|64|0|44|16.25 ± 6.57|
|Planning|64|64|64|10.83 ± 3.99|
|Individual|26|64|64|10.84 ± 4.00|
|Observation|64|64|64|10.88 ± 4.01|
|Reports|64|64|64|10.88 ± 4.01|
|Full|64|64|64|10.88 ± 4.01|

The independent bandit initially explores both intake actions and takes 1.625 ± 0.545 ticks to succeed. Each social arm takes one tick. All 64 in each social arm reuse a socially acquired skill successfully after relocation. The tracker sees two holders out of two after the first tick in those arms. Full receives two signals and the visible gesture takes precedence. Prevalence is meaningful only in arms with ledgers. Repetition cannot establish causal dependence on advice.

Exploration after the test varies across individual runs (0.1225 ± 0.0193) and full runs (0.1017 ± 0.0076). Full records 64 beneficial uses in 64 repeat cue/action matches. Mean ideal-to-actual step ratio with zero on failure is 0.990 for full and 0.594 for Phase 08. All survive these short windows. The need to find food is the only measured goal.

The larger gain appears at the planning stage. Steering is engineered. Neither the personal bandit nor combined social channels beat planning alone. The early memory comparison also changes the intake guard. These data cannot isolate a pure memory effect. Patch geometry and hue stay fixed. New starts test limited transfer, with no evidence of open-world survival, emerging culture or general intelligence.

## Longer sequence and migration

The lifetime probe finds food on tick 13, retreats with odometry, serialises and reloads the same region, obtains a second meal, then encounters depleted stock. Six return steps give way to search. Two links remain at an age offset of 320 ticks and none at 700, tested by advancing the forgetting clock. This is a controlled intervention with hunger resets. Separate tests run 800 live steps, cross a seam through simulate, and inject storage failure before four controlled quarter-circle transfers. The latter isolates transactions from navigation. The browser test delegates a region with memory. Multi-generation transmission is out of scope because no reproductive lifecycle exists.
