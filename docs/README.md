# Opifex

A self-contained chart comparing coding model configurations using Artificial Analysis data. See [RATIONALE.md](RATIONALE.md) for the methodology, limitations, and sources.

```sh
bun install
bun run refresh     # Fetch a new public AA evaluation snapshot into data/
bun run dev         # Build and serve at http://localhost:3000
bun run build       # Open dist/opifex.html in a browser
bun run check-live  # Validate live data without writing a snapshot
bun run check       # Typecheck, Effect diagnostics, lint, format, tests, mutants, build
```

Snapshots are not tracked in git: every checkout or deployment runs `bun run refresh` before building. Refresh and the live check require network access but no API key. Refresh validates the AA evaluation data and methodology, checks coverage against the last snapshot, and atomically publishes a timestamped snapshot without overwriting earlier ones. Build also writes the per-model elbow table to `dist/elbows.md`. The chart also runs offline as a file. `bun run dev` serves the built chart over HTTP, listening on all interfaces. Set `PORT` to change the port. The **Refresh data** button fetches and builds a new snapshot and updates the current view without reloading; it is available when the chart is served by this app. Other open tabs do not update automatically. Rebuild and reload after changing source files.

The chart and build share the scoring and elbow calculations in `src/core/`. The snapshot records the AA methodology and its source; local conventions are in `config/rules.json`.

The methodology parser recognizes both the current `FrontierCode-AA 2.0` name and the `FrontierCode 2.0` name in recorded snapshots. Both map to `frontierCode20`; unknown benchmark versions still stop refresh rather than reusing old task counts or weights. Terminal-Bench is versioned upstream: snapshots built from `Terminal-Bench 4.0` remain readable, current `Terminal-Bench 4.1` snapshots use `terminalBench41`, and local rules refer to the version-independent `terminalBench` score slot. The parser also accepts `AutomationBench-AA 1.5`, `AutomationBench-AA v1.5`, and `GDP.pdf v1.1`, and either `CritPt v2 (Hard Subset)` or its replacement `FrontierPhysics` in the index.

Refresh checks scored and plottable counts, Terminal-Bench and Omniscience score coverage, and the number of configurations with cost data for each active benchmark. Each previously positive count must stay above the fraction set by `minimumScoredPopulationRatio` (currently 50%). Pages checks the recorded fixture and the last deployment’s `health.json`. New benchmarks establish their own cost baseline. A failed check leaves the previous deployment online.

Scheduled deployments compare `version.txt` against a digest of decoded rows and methodology values. Source timestamps, raw response hashes and row order do not trigger a deployment. Pushes and manual runs still deploy after validation. The first deployment and migration from the old two-hash version use the fixture when no health file exists.

Type-aware lint remains enabled across the project. UI files have a scoped exception for `prefer-readonly-parameter-types` because the DOM and interactive state are intentionally mutable; their size limits are 400 lines per file and 80 lines per function.

## Continuous integration and deployment

`.github/workflows/check.yml` runs `bun run check` on pushes to `main` and on pull requests. It builds from the recorded snapshot in `test/fixtures/`, so it does not depend on AA being reachable.

`.github/workflows/pages.yml` publishes the chart to GitHub Pages on pushes to `main`, every four hours, and on demand. It seeds `data/` with the recorded snapshot as the population baseline and runs `bun run refresh`. Each deployment includes `version.txt` with the SHA-256 of the AA evaluation data and methodology; a scheduled run that finds the same hashes on the live site skips the build and deploy. Otherwise it runs `bun run build` and deploys `dist/opifex.html` as the site index and `dist/elbows.md` at `/elbows.md`. If the refresh fails, the run stops and the previous deployment stays online. The published page hides the **Refresh data** button because the static host has no refresh endpoint. In the repository settings, set **Pages → Source** to **GitHub Actions**.

## License

The code is licensed under the [GNU Affero General Public License v3.0](../LICENSE). Benchmark data fetched into `data/` and recorded in `test/fixtures/` belongs to [Artificial Analysis](https://artificialanalysis.ai/) and is not covered by this license.
