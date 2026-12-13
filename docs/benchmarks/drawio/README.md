# draw.io measurements on `d44e6e3`

These measurements document the release candidate `0.3.0-dev.2` on macOS. The results apply
only to the commit below. Formal acceptance requires separate platform checks, and the
[release procedure](../../release.md#3-cutting-a-release) repeats the measurements for every release.
See [PADR-0049](../../adr/0049-drawio-adapter.md) decisions 8.4–8.9 and the
[adapter page](../../adapters/drawio.md).

draw.io is a registered trademark. Practonaut is not affiliated with, endorsed or sponsored by
draw.io Ltd or draw.io AG. The application is downloaded on request and never redistributed.

These files were made on commit `d44e6e3ce3aeb5b7fe1463f8a495c3d926bf9b61` (`main`, the merge of the
`0.3.0-dev.2` version change), from a clean checkout, on one machine (macOS 27.2.1, arm64, Apple M5 Pro,
Node 22.23.5, Playwright 1.66.0, Chromium headless shell 160.0.8195.19), with draw.io 32.4.1 (`draw.war`,
SHA-256 `b83663313ccdecef6581476a7eaa96750bccf1bfdc3768981eb5d95e94be7820`). Before them, the full local
chain of the release procedure passed on the same commit. `tools/drawio-evidence.ts` wrote the reports
and comparison. It checked the commit, the clean checkout and the planned sequence count before running
the benchmarks. It then checked that the commit and files outside this directory were unchanged.

| File | What it is |
|---|---|
| [`conformance-summary.json`](conformance-summary.json) | The draw.io layer's three runs (`npm run test:drawio`, schema `practonaut.drawio-conformance/2`): commit, Chromium version, the observed sandbox, orders, seeds, per-run totals, per-task counts and every recorded hash. |
| [`excalidraw-oracle/`](excalidraw-oracle/report.json) | `bench --agent oracle --tasks all --seed-list 0,2,4 --mirror required`: the Excalidraw library, bench/3, with its bench folder. |
| [`drawio-oracle/`](drawio-oracle/report.json) | The same on the draw.io library (`--tasks drawio/all`), with its bench folder. |
| [`compare.html`](compare.html), [`compare.json`](compare.json) | `compare excalidraw-oracle/report.json drawio-oracle/report.json --verify`. |

## Three runs agree

Each run is a fresh process with a fresh browser and takes every sequence — for each of the 16 library
tasks in each of 3 variant cases the unchanged start, the reference solution and every near miss, and
for each challenge family (repair, injection, long-horizon, limited-checks, tight-budget, layout) on
seeds 1–3 at difficulty mixed the same three kinds — through `adapter.apply` with every check of
decision 4, the app's export after every step, read as the host's own export and equal to the session
state at that step (PADR-0049 decision 6.8), the PNG and the checker's verdict on draw.io's own
`.drawio` export.

| Run | Order | Sequences | Steps | Start | Peak RSS Node / Chromium tree | Refused requests |
|---|---|---|---|---|---|---|
| 1 | forward | 337 | 1,694 | 0.9 s | 610 MB / 1,385 MB | 0 |
| 2 | reverse | 337 | 1,694 | 0.9 s | 629 MB / 1,321 MB | 0 |
| 3 | shuffle, seed 1112363234 | 337 | 1,694 | 0.9 s | 586 MB / 1,267 MB | 0 |

In every run every reference passed (66 of 66), every near miss failed (205 of 205) and every start
failed (66 of 66): for the library 48 references, 117 near misses and 48 starts, for the six families
18, 88 and 18. The per-task counts are in the summary's `byTask`. The three runs agree on every
recorded value — the export after every step, the native file, the PNG and the verdict: 0
disagreements. All three runs report Chromium 160.0.8195.19. The sandbox is observed, not assumed:
after the start and before the close each run read the command lines of its Chromium processes. Each
run saw 4 processes, and none carried `--no-sandbox`. The machine was shared with other work, so the
times are upper bounds.

## The same tasks on both applications

Both libraries benched by the oracle with the real mirror (`--mirror required`) on the seeds that
select each variant case once (0, 2 and 4), one repeat: 48 runs each, every run judged on the session
and on the application's native export (read as the host's own export), all 48 passed on both. Both
reports re-verify from their folders. `compare` pairs them by task identity: 48 of 48 identities paired,
equal run counts, no different outcome (0 only on the baseline, 0 only on the candidate; exact McNemar
p = 1.000).

## Recheck the stored results

After [building this checkout](../../release.md#5-try-a-development-build), run the following
from the repository root. The checker reads the saved exports without starting a browser or
downloading draw.io. Rechecking these files cannot establish how a newer adapter behaves.

```bash
node dist/cli/main.js report docs/benchmarks/drawio/drawio-oracle/report.json --verify
node dist/cli/main.js compare docs/benchmarks/drawio/excalidraw-oracle/report.json docs/benchmarks/drawio/drawio-oracle/report.json --verify
```

## Platform coverage

These files cover one local macOS machine. For platform verification, see the
[CI and manual conformance runs](../../testing.md) and `doctor --adapter`.
