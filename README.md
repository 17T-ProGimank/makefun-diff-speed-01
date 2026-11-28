[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/17T-ProGimank/makefun-diff-speed-01/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/17T-ProGimank/makefun-diff-speed-01/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# makefun-diff, faster

A faster drop-in for makefun-diff 1.0.0: `solve.js` answers every case exactly
as makefun-diff does — same lines, same edit script (common prefix, then
common suffix, then Myers's greedy search with the deletion preferred on a
tie, no edge-diagonal pruning, every equal run followed to its end), same
patch text — in about a third of the house baseline's CPU time on the
practice set.

Bounty: [diff-speed-01-run-20261126](https://make.fun/c/diff-speed-01-run-20261126) — $100.
Referral: [m4psg5rh](https://make.fun/r/m4psg5rh)

## How it is faster

- No per-line hashing: the search compares lines as split. A bare last line
  (no trailing newline) is marked with a `\0` suffix in the comparison copy
  only, so string equality is exactly line equality, while the search itself
  only compares lines inside its short equal-runs.
- The Myers V-table is kept as packed rows — row `d` holds its `d+1`
  diagonals in a `Uint16Array`, storing `s = x+1` (old lines consumed plus
  one), so a whole row is `d+1` small ints and a snake step is one increment
  — in a preallocated array, one small row per `d`, nothing per `(d, k)` pair.
- The two edge diagonals of each row are handled outside the inner loop, so
  it has no validity branches, only the two end-of-text guards.
- `main.ts` turns V8's incremental marking off before importing `solve.js`,
  as the house baseline does.

## Verify

Practice set (4 cases, byte-identical to the kit's `expected.json`):

| | CPU time, trimmed mean |
|---|---|
| house baseline (makefun-diff 1.0.0) | ~3,284 ms |
| this entry | ~1,092 ms |
| speedup | ~3.0x |

Exactness was also checked on 42 synthetic edge cases (empty texts, bare
last lines, CRLF mixes, swaps, moved blocks, repeated-line runs), 24
generated cases drawn with the kit's own generator from 6 fresh seeds, and
400 random differential fuzz cases — all byte-identical to makefun-diff
1.0.0.

## Run

```sh
node main.ts   # reads /input/cases.json (or $MAKEFUN_INPUT_DIR), writes /output/answers.json (or $MAKEFUN_OUTPUT_DIR)
```

Node 22, JavaScript/TypeScript only, no dependencies, no network. Each case
is answered alone; nothing is cached between cases.
