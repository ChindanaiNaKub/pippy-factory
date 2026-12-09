# Benchmark

Times the two gates a user waits on, through the real built CLI. It calls no
model, costs no tokens, and measures this repository wherever it runs, because
the subject is the CLI in this checkout.

```bash
npm run build
node bench/run.mjs                              # scan + prove, 5 measured runs each
node bench/run.mjs --only scan --runs 1 --warmup 0
node bench/run.mjs --out ./bench-results.json   # machine-readable runs behind the medians
```

One warmup round per subject is discarded. Measured rounds interleave the
subjects, so warmup and drift favour neither. A run counts as an error when
the CLI exits non-zero, times out, or — for `prove` — its output does not
contain `invariants`. Errors are printed, kept in the JSON, and make the
benchmark exit `1`. Usage errors, a missing build, and invalid numbers exit
`2` before any subject runs.

Each subject prints its median, range, run count, and error count. If the
range is wider than the median, the print says the number is inconclusive —
run again on a quieter machine instead of trusting it. The benchmark does
not guess a limiter: Node exposes no child CPU time to the parent here, so
naming the limiter needs a profile of one unreported run, for example
`node --cpu-prof dist/src/cli/main.js prove`, then map the hot spot to
source. The shell `time` of that same run gives a measured user/wall hint.

A median is a regression tripwire, not a guarantee. Compare medians only
between runs with the same `runs`, `warmup`, machine, and load, and check the
recorded `loadavg` and `cores` in the JSON before you claim a speedup.

The prove subject runs with `--no-mutants`: the benchmark measures the
simulation and native-command path, while the mutant gate (on by default in
`prove`) re-runs the whole test suite once per mutant and is measured by
running it directly.

`prove` is cache-sensitive: with an unchanged tree it reuses the native
command results in `.pippy/native.json` (typecheck, build, test) and costs
a fraction of a second; a cold prove runs those commands for real and takes
seconds. The JSON records `nativeCachePresent`, but presence alone does not
prove a hit — the cached tree digest must also match. The default medians
here are therefore the warm, repeat-prove path a user feels when they prove
twice in a row. To measure cold, delete `.pippy/native.json` first (the next
prove regenerates it), then run the benchmark; never compare a cold median
against a warm one.

`--out` is written through a temporary file plus rename, so two benchmarks
sharing one output path cannot leave a torn JSON file: the last rename wins
whole. `--timeout-ms` caps each spawned run; a timeout is an error, not a
fast median.
