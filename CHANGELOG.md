# Changelog

All notable changes are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Playwright 1.66.1 (Chromium headless shell 161) and the MCP SDK 2.6.0 replace Playwright 1.66.0
  and MCP SDK 2.5.0. `practonaut setup` now downloads about 109 to 147 MB depending on the
  platform; the Windows archive grew by about 13 MB.

## [0.3.0-dev.2] - 2026-12-13

0.3.0-dev.1 was not published, so this prerelease also contains every change listed under
[0.3.0-dev.1](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/CHANGELOG.md#030-dev1---2026-12-12);
the changes below are relative to it. Practonaut works with Excalidraw and draw.io. draw.io is a
registered trademark; Practonaut is not affiliated with, endorsed or sponsored by draw.io Ltd or
draw.io AG.

### Added

- The Player shows how to turn your own steps in Practice or the Excalidraw editor
  into a task. It offers commands for bundled exercises and local CC0 world/2
  folders or packages. See the [authoring guide](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/authoring-guide.md).
- After a temporary connection failure during reload, you can retry in the same
  tab without repeating your last action.
- Internal scenario host for scripted changes during a task ([PADR-0048](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/adr/0048-co-actor-scenario.md)).
  Ordinary practice and benchmarks still refuse scheduled worlds until all acceptance checks pass.
  On that host the Player lists the colleague's announced changes with the outcome first and marks
  who made each edit, EN and DE; `observe` and the Player describe a planned change as an
  instruction ("Rename step …"), so a pending or refused one never reads as done.

- `tasks from-session` checks a practice export from Excalidraw or draw.io against
  the original task and saves a new task pack with the demonstrated route.
- `tasks from-scenes` now writes the reference with owner-only permissions on POSIX.
  Replacing a reference with `--force` preserves other links to the old file.

- Layout clauses in world/2 ([PADR-0047](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/adr/0047-bounded-spatial-predicates.md), issue #48):
  six operators — `noOverlap`, `aligned`, `evenlySpaced`, `within`, `arrowsNoCrossing`,
  `arrowsClearOfSteps` — judged on boxes and on straight lines between step centres, in exact
  integers, over closed selections (every object, outside every frame, or in a frame by name) with an
  expected count. Each is charged by formula before it reads a position; world validation refuses them
  in world/1, inside quantifiers and in preconditions, with another selection shape or a frame name over
  256 characters, a layout area (`within`) with a layout offset, a start that a variant offset or
  `resize_step` takes outside ±1,000,000, and a stated layout clause the start already satisfies. The
  Player, the check result and MCP narrate each clause (sentence and formal text, EN/DE; the rectangle
  `within` names is the "layout area" / "Layoutbereich") and carry its public overlay (`layout`); board
  mode draws the judged geometry in thin solid lines (segments between step centres cut around every
  label, a self-loop's ring under its label, ellipse and diamond boxes, the layout area) and each lane as
  its own frame, and the Excalidraw workspace says first in the Goal card what is judged, with a way to
  the board. Bench reports draw the same overlay on the final board and the example target, kept off
  every text and outside the export's dark filter, with marks labelled by condition ("7.1") and a legend
  with the measured numbers for unmet layout clauses.
- The spatial-layout challenge family `layout` (generator `challenge-layout` 1.0.0, PADR-0047 decision
  9): tidy a process diagram of one or two framed lanes; its fuel check adds adversarial boards and a
  search over what 60 actions can add, and `node tools/challenge-self-check.ts` checks, per difficulty,
  the distribution of its topology parts, lanes, stated clauses per lane and their combinations. The
  0.2.0 round declaration keeps its five families.
  `tasks from-scenes`' state-based core takes extra goal clauses and near-miss candidates.
- Try `codex`, `codex-oss` and `opencode-local` with the [preset guide](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/benchmarks/README.md).
  The reports distinguish the model requested from what the client reported. Local routing alone
  proves neither tool isolation nor billing. These presets are experimental and cannot enter
  the release challenge.

- `tasks init first-flow` creates a checked local task pack from two bundled drawings.
  Run its reference with `bench --pack first-flow --agent oracle --mirror off`.

- `bench --json` writes a machine-readable summary on stdout once the report and every requested
  export are saved. If a recheck or export fails after the report is saved, stdout stays empty and
  the error on stderr includes `recovery.report`, `recovery.runsDirectory` and `recovery.resume`.
  Scripts that parsed the previous table should omit `--json`. Exit codes are unchanged.

- `bench --html <new.html>` rechecks the run artifacts and saves a static report after the bench.
- `bench --verdict <new.json>` and `report <bench.json> --verify --verdict <new.json>` recheck the run
  artifacts and write a small self-reported verdict file for deterministic graders
  (`practonaut.verdict/1`, [PADR-0053](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/adr/0053-deterministic-grader-verdicts.md)). Only a
  complete bench whose runs all passed and ended normally gets `pass`; otherwise the outcome is
  `fail`, `incomplete`, `unjudged`, `agent_failed` or `timeout`. Each file must be new.
- `report`, `report --runs` and `compare` accept a path that starts with `~/` and read it from your
  home folder without a shell, so the paths `bench` prints can be pasted back. `./~/…` still names a
  folder called `~`.
- A comparison GitHub Action at the repository root (`action.yml`, `action/compare.mjs`; see the
  [CI guide](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/benchmarks/ci-action.md)) rechecks two saved bench folders with a pinned
  Practonaut installation and fails on an instance regression or on incomplete evidence (fewer than
  three judged repeats per instance on either side, or both inputs the same report). It sets
  `outcome` (`clear`, `regression` or `invalid`), `instances` and `regressions`. This is a
  development feature and is not part of the npm package.

- **draw.io as application #2** (PADR-0049, proposed; roadmap 0.3.0 Must 2; [adapter
  page](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/adapters/drawio.md)): worlds whose `app.adapterId` is `drawio` (32.4.1, world/2 only)
  are practised, mirrored and checked like Excalidraw worlds. draw.io is a registered trademark;
  Practonaut is not affiliated with, endorsed or sponsored by draw.io Ltd or draw.io AG.
  - `npm run test:drawio` builds the engine and Player before testing the CLI on a clean checkout.
  - `practonaut setup --app drawio [--from <file>]` downloads the unmodified `draw.war` (48,442,174
    bytes) only on request, names file, source, size and SHA-256 first, and keeps it only when both
    match (redirect, scheme, stall, deadline and retry limits; a lock per version that appears whole,
    that only one setup takes over when stale and only its own setup removes, also on homes without
    hard links; atomic keep and a re-hash; `--from` hashes a file of any size, so
    a mismatch names both SHA-256 values). New codes, exit 3: `app_download_failed`, `app_download_mismatch`, `app_install_busy`,
    and before any browser starts `app_runtime_missing` and `app_runtime_unverified`; with `--mirror
    auto` such a session runs model-only and names the setup command. `doctor --adapter` lists the
    runtime and the sandboxed start.
  - The adapter serves the archive from memory through an allowlist of 14 files, with zip limits
    and one capped, CRC-checked inflation per file; talks to draw.io only through its embed JSON
    protocol; and after every write requires the declared set, a full write check of every attribute
    and child element, and integrity; every read, `snapshot()` included, also runs integrity over
    every attribute and compares the app with the last confirmed write. Chromium always runs with its
    sandbox for draw.io, and every conformance run records that none of its processes ran with
    `--no-sandbox`. Frames have unfilled title bands, arrows with a live end are drawn above every
    frame and step, and empty frames get their own places, so draw.io's picture keeps connected arrows
    and frame names visible.
  - The checker has its own allowlist-based `.drawio` reader: it reads only the cells, attributes,
    style names, keys and values the adapter writes, and only well-formed XML with draw.io's own file
    attributes; it refuses everything else by a reason from a closed list. The caller says what the file
    is. The host's own export (the export pair, a bench run, `run --export`, `report --verify`,
    `check --pair` once the pair's session replays, conformance) must equal the session state and is
    read as written: every legal state the adapter writes reads (a property test reads 5,151 random
    legal states), and the Player's download of a legal state checks with `--pair`. Any other file,
    `practonaut check` without `--pair` among them, is refused by name where something read could be
    hidden or misread (`boxes_overlap`, `frame_outside`, `arrow_hidden` with room for draw.io's end
    marker, `text_extent`; each threshold met within a millionth of a pixel, so exact values pass
    however their coordinates round), so a file drawn by hand is strict until artifact mode (Must 3)
    decides otherwise; a refusal names its reason (`artifact_invalid: boxes_overlap`).
  - Declared structural constraints in the world table (`group-within-one-frame`, `xml-text`), refused
    by name in the core (`constraint_refused`), world validation, the checker and the adapter.
  - The draw.io conformance layer (`npm run test:drawio`, `tests/adapter/drawio/`), run in CI on Linux
    after the AppArmor restriction is lifted, with the test-only variables `PN_DRAWIO_HOME` and
    `PN_DRAWIO_REQUIRED`: the library and every challenge family on seeds 1–3, three fresh runs in
    three recorded orders that must agree.
  - The draw.io library (`tasks/drawio/`): the Excalidraw library's 16 tasks in a draw.io world of the
    same task set, with the same references, near misses and seeds re-verified there. Libraries are a
    table by adapter id: `drawio/<task>` names it in `play`, `mcp --task`, `bench --tasks` (`drawio/all`)
    and `tasks list|show`; a bench mixing prefixes is refused; `report --verify` anchors a library bench
    to the library of its application and binds its references to that library's oracle file; it
    refuses a bench/3 report whose `environment.app.version` is not the stored world's pin.
  - The challenge generator writes a family for draw.io (`node tools/challenge.ts generate … --app
    drawio`): the same instances, `generatedBy` unchanged, so their identities pair.
  - The draw.io adapter follows the browser close contract (PADR-0050): its browser and its start
    check's take budget slots, its close and terminate pass the caller's deadline down and report the
    outcome, and a mirror close stops a recovery's replacement start through its abort.
  - Bench report: a draw.io run's final-board picture is placed in board coordinates by its judged
    steps (draw.io exports from its drawing's top-left corner), so it shares one viewBox with the
    target schematic as an Excalidraw run's does, and group outlines are drawn over it. Such a pair is
    drawn at exactly one px per board unit at any width, so draw.io's 12-unit text is never below 12 px (it was
    11.8 px at 1280 px and 7.8 px at 320 px wide). draw.io's picture is shown as draw.io drew it, its
    own font on a light ground in both themes, with no dark-mode filter; the note under the pair says
    how the target schematic differs. A report or compare page that names draw.io, and a draw.io
    session's Player under "Rules and origins", carry the trademark notice once, EN and DE.
  - [Release measurements](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/benchmarks/drawio/README.md) on commit `d44e6e3` (macOS, arm64):
    three conformance runs of 337 sequences each agree (in every run 66 of 66 references passed,
    205 of 205 near misses and 66 of 66 starts failed; 0 disagreements; Chromium's sandbox observed
    in every run). The oracle passed 48 of 48 runs on both libraries with `--mirror required`, and
    `compare` pairs all 48 task identities with 0 discordant outcomes. `tools/drawio-evidence.ts`
    rebuilds them on a clean release commit and refuses a summary (schema
    `practonaut.drawio-conformance/2`, with the Chromium version and the observed sandbox) made on
    another commit, from a dirty checkout or over another number of sequences than planned.
- A workflow check in `npm run check` (`tools/check-workflows.ts`): every cache and upload path and
  release asset must be listed in `.github/workflow-allowlist.json`, every other action must be on its
  list and pinned by SHA, and the draw.io CI steps must share one home and run without
  `PRACTONAUT_CHROMIUM_SANDBOX`. `test:pack` refuses a `.war` or zip archive in the tarball.
- **The 0.3.0 gate tool** ([PADR-0042](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/adr/0042-gate-for-families-on-toolchains.md), accepted
  with an amendment; roadmap 0.3.0 P1, issue #44): `node tools/challenge.ts` gates units
  (`<family>.<toolchain>`) in shape B — a probe plan committed and pushed before the first pre-probe
  run, Opus's 7-instance pre-probe (1–5 passes admit) and its committed record, the round declaration
  `practonaut.challenge-declaration/2` (ladder with preset, requested model, attestation and billing;
  funding that keeps 40 runs; held-out seeds from the unit and the pre-probe digest `/2`), the held-out
  set, the preflight, and the gate report `/2` in Markdown and JSON, with a second round at α = 0.025
  on new instances (0.075 over both rounds, as the report says). It reads `practonaut.bench/3`
  session-level reports only; a run counts as attested only from values a shipped parser re-derived
  from its bound stdout, and a run is exempt from a budget only by its re-derived structure. Every run
  on a round's instances — by task identity, on any world, under any purpose, plan or declaration —
  counts for the round and is in one repeat check, in the preflight too; a round is not declared again
  once its held-out runs started; a start without its run-end record is void whatever its folder
  holds (counted, not scored, not benched again, named; a void pre-probe run refuses the pre-probe);
  a non-run counts against passing for discrimination and the headroom ceiling; funding is read from
  the ledger and re-derived by the gate. Shape A,
  any preset but `claude-code` as a ladder agent, a local agent, too small or too large rounds and
  units outside the preregistration (approved only by name) are refused by name.
- **The release ledger and its start guard**: every model run the project makes takes a start entry
  in an append-only, hash-chained ledger before its client starts, and a run-end record with its
  hashes when it ends; a start that would pass 800 model runs is refused before the client starts
  (`release_budget_exhausted`; the cap is the release's, never the file's). One local ledger per
  user and repository, under `PRACTONAUT_HOME` and keyed by the repository's one root commit read
  without replace refs (a fork shares it; a history with more than one root is refused,
  `repository_roots`), is shared with one lock by every clone, worktree and branch; every ledger
  command refuses a shallow clone (`shallow_clone`), a `PRACTONAUT_HOME` not named fully
  (`home_not_fully_qualified`), and a `--folder` whose committed ledger lies outside the checkout
  (`ledger_outside_repository`), behind a link inside it (`ledger_path_link`) or in any folder but
  the release's (`ledger_not_release_folder`; another letter case of the release folder is the same
  folder where the file system ignores case); `ledger init`
  refuses an existing ledger first, pushed versions that are not one history and model-run folders
  outside every pushed version, and starts from the longest pushed version. Benches reach it through
  `node tools/challenge.ts bench --purpose … -- <bench arguments>`, which refuses a round's start on
  another world or instance than the round's; a killed bench, or one whose run-end could not be
  appended (it stops without a report), is recovered through it with `--recover`, which appends the
  run-end records its folders prove and keeps the outcome of every run-end record already appended.
  The committed copy (`docs/benchmarks/challenge/0.3.0/release-ledger.jsonl`) is written from it,
  every committed version on HEAD and on every remote-tracking branch must be a prefix of the
  current one (a shallow clone is refused), and `probe`, `declare` and `gate` read a run only once
  both its records are pushed and refuse a round whose instances were run outside the ledger. 0.3.0
  counts from zero: the 0.2.0 rounds stay readable and are never counted.

### Changed

- Opening the Excalidraw editor no longer triggers a Content Security Policy violation.
  The editor uses Zod's interpreter from startup, with the same strict script policy.
- Playwright 1.66.0 (Chromium headless shell 160) and the MCP SDK 2.5.0 replace Playwright 1.64.1
  and MCP SDK 2.3.1. `practonaut setup` now downloads about 109 to 140 MB depending on the
  platform, measured for the pinned browser; `setup --help` names that range.
- **Create** opens the two-drawing workflow. For an earlier three-step repair
  or a saved repair project, start `practonaut play --legacy-repair`.
- The [first challenge round](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/benchmarks/challenge/findings.md) is explained in plain language:
  on each of five task families the strongest model solved every held-out instance, so none
  qualified for the challenge tier. A unit test checks its numbers against the preregistration,
  ledger and gate reports.

- `compare --verify` re-verifies its two reports at once instead of one after the other, so it takes
  about one report's re-verification; a refusal still names the baseline's failure before the
  candidate's.
- Texts that name the running app take its fixed display name from the world's adapter id: the MCP
  instructions (built per session from the host's view, which now carries `world.adapterId`), the
  Player's mirror, model-only and evidence texts, and the CLI's setup and mirror messages. The
  Player's workspace control names the session's app in its middle segment (Practice · draw.io ·
  Create): in a draw.io session that segment and Create are disabled and say why, and the
  invitation to create an exercise is not shown; texts about the embedded Excalidraw editor keep
  naming it and appear in an Excalidraw session only, whose texts are unchanged. A model-only
  banner's command wraps at its spaces, so `setup --app drawio` stays within the page at 320 px.
- Bench report texts about the mirror, the engine picture and the mirror's failures name the
  report's application (`environment.app.adapterId`); `environment.app.version` is the version the
  world pins (a draw.io bench said 0.18.1).
- The native export file is named by its app's format: `practonaut.excalidraw` or `practonaut.drawio`
  (Player download, `run --export`). A world whose app has no editor workspaces (draw.io) gets the
  board workspace only.
- `report` and `compare` refuse a report in which a completed run records a nonzero agent exit code
  (`agentExitCode`), even when its drawing passes; older recovered runs without an exit code stay
  readable.
- The 0.2.0 challenge gate's `declare` and `gate` are replaced by the 0.3.0 ones; the 0.2.0
  declarations (`/1`) and round ledgers are only read. The bench runner takes an optional start guard
  (`practonaut bench` itself is unchanged), and `report --verify` of a /3 report also names the runs
  whose client values it re-derived.
- The world/2 Excalidraw reader rounds a step's box by its edges (PADR-0047 decision 10): a shared
  edge stays one integer, so boxes that touch in the file touch when judged, and a negative width or
  height keeps the box where it is drawn (before, x and width were rounded separately and a negative
  size moved the box). Integer drawings and the bundled library are unchanged. The reader also lists
  collapsed and rotated steps for the reading rules of a layout unit.

### Fixed

- The checker reads an Excalidraw file whose step label is near the 4,096-character
  limit. Excalidraw stores such a label wrapped, with extra line feeds, and both
  readers refused the host's own export of a board the actions allow. Line feeds of
  the wrapping now count on their own; the label limit is unchanged
  ([PADR-0048](https://github.com/godarg/practonaut/blob/v0.3.0-dev.2/docs/adr/0048-co-actor-scenario.md), addendum on wrapped labels).
- A rejected `compare --fail-on-regression --json` calculation now reports `ok: false`
  with its paired results and a `gate` reason. Exit codes stay the same. For automated
  checks require exit 0 and `gate: "clear"`. A short sample says `insufficient_repeats`.
- The Player refuses a download that belongs to a different revision or sequence
  of steps, even when both drawings look the same.
- Keyboard focus returns to a visible control after closing a practice dialog.
  The draw.io toolbar includes the visible labels in its accessible names.
- `bench --recover` no longer refuses a bench whose agent had ended because Windows had given the
  agent's recorded process id to another process ("its agent (process N) still runs"), and no longer
  tells the user to `taskkill` a process it has not identified. `agent.pid` now records the agent's
  process id with the time the bench started it (JSON; a bare id from an earlier Practonaut stays
  readable). On Windows recovery reads the creation time of the process with that id once (Windows
  PowerShell from the system root, bounded, as a UTC FILETIME, so a start in the hour repeated at the
  end of daylight saving time is not off by an hour): created within a second of the recorded start,
  it is the agent and the refusal names `taskkill /F /T /PID <pid>`; created at another time, it is
  another program and the run is recovered. The query fails closed: only a read process list without
  the id counts as gone; any error, timeout or unexpected output (or a bare id) refuses without a
  command and says what to check. POSIX keeps checking the agent's process group.
- `bench --help` (EN/DE) says that a second Ctrl+C waits up to 5 s for the agent's proven end and a
  third exits at once; it said the second stopped at once.
- The bench removes `agent.pid` once it has seen the agent's process group end (POSIX: the group is
  killed and probed within 5 s; an unproven end is said and the file stays). On Windows it removes it
  once the agent's own process has exited, and no longer runs `taskkill` on that exited process id,
  which Windows may already have given to another program; a process the agent started that broke
  away from libuv's job object is not reached (documented in the bench guide). `taskkill` runs from the
  system root instead of being looked up on `PATH`, and is awaited.
- A second Ctrl+C no longer exits before the agent's end: it kills the agent's group (tree), waits up
  to 5 s for that end to be proven, removes `agent.pid` when it is, says when it is not, and exits
  without a report; a third interrupt exits at once. Before, it exited at once and could leave
  `agent.pid` behind.
- On Windows, `bench` finds `PATH`, `PATHEXT` and `ComSpec` in any letter case, as Windows does,
  and starts an npm client shim (`codex.cmd`, `opencode.cmd`) through the system's `cmd.exe` even
  when the client's environment names only the client's folder on `PATH`. Before, a preset whose
  environment spelled `COMSPEC` refused with `bench_client_unavailable` at the client probe.
- In a narrow run card at large text sizes, the result, task, seed and repeat and a short error
  code no longer break inside a word in a wide system font (Verdana, DejaVu Sans): the result and
  the run's details step down to Footnote, the details and the code in regular weight.

- Starting a guided recording keeps the instructions in place while the host responds and
  when you retry after an error. The review step waits for the current recording to stop.

- Pack validation and bench check for changed files and directory entries during loading.
  Keep the source unchanged until loading finishes.

- "Show in the real tool" (design review D1): the picture lies on a light ground in both themes (in
  dark mode draw.io's transparent PNG showed black ink on near-black, 1.22:1), inset in its rounded
  frame; draw.io's picture is shown at its own size (one px per unit, 12 px text) in a labelled region
  that scrolls sideways. The button keeps the focus while the picture is fetched, the picture is
  brought into view and announced, and the inspector keeps its scroll position across redraws (it
  jumped to its top and the focus fell to the page). The picture's text alternative says what it shows.
- The workspace control's segments that can never open in a window (draw.io and Create in a draw.io
  session, Create in a practice window) are `aria-disabled`, so the keyboard reaches them and their
  reason is read, and spoken when one is pressed.
- The refusal of a group across frames names the way forward with the tools that take it ("put the
  steps into one frame first, or ungroup them before you change a step's frame"), for the person and
  the agent; it advised moving the steps, which never changes a frame.
- Bench report, draw.io: the frame of draw.io's picture is the picture's light ground, padded around
  the centred picture (a narrow picture was a white slab in a dark frame); a board's scroll line and
  faded edge appear only where its frame is narrower than it; the interim notice comes last in the
  closing notes. "Rules and origins" stays open across redraws, and in a world without rules says so
  before the notice. The frame of draw.io's picture keeps its corners and hairline when the picture
  scrolls (the faded edge is on an inner scroller). A step outside every frame says "no frame" in its
  chip and accessible name, since the board draws one frame around every step.
- The model-only banner names one download with its size first and keeps number and unit, and a
  product and its version, together ("one download of about 48 MB: draw.io 32.4.1"); the file name
  stays in the terminal. German names a frame "Rahmen" in the group refusal.
- `setup --app drawio` on a home without hard links: any `link()` failure other than an existing lock
  takes the exclusive-create path, so a Windows FAT or exFAT volume (EISDIR) installs too.
- The start check (`doctor --adapter`, `setup --app drawio`, `run --mirror required`) is tested to
  start Chromium under the adapter's sandbox policy.
- `tools/drawio-evidence.ts` checks after its benches and the compare that HEAD and every file outside
  its output are as before, and refuses to report otherwise.
- `setup --app drawio`: a wait cut short by the download's absolute deadline is reported as the
  deadline, not as a stall or a connect timeout (a timer can fire a fraction of a millisecond early).
- `setup --app drawio`: a retry wait keeps the process alive, so a failed first request is retried
  instead of ending the process with exit 13; a setup that has created its lock but not yet written
  it is no longer taken over by a second setup; `app_runtime_unverified` names the exact download
  size.
- draw.io mirror: the PNG of a state no longer depends by a pixel on the diagram the browser showed
  before (every write starts from the empty model).

## [0.3.0-dev.1] - 2026-12-12

This version was never published to npm (its release run was cancelled); 0.3.0-dev.2 contains
its changes.

Check `npm view practonaut dist-tags` before using the preview. Only a published prerelease
appears on `next`. The [development archive](docs/release.md#5-try-a-development-build) can be installed separately. The changes below are relative to 0.2.0.

### Added

- Development build 0.3.0-dev.1 adds [named task packs](docs/authoring-guide.md#share-a-local-task-pack).
  Use `tasks validate-pack <name>` to check the references, then `bench --pack <name> --agent oracle`.
  Existing folders from `tasks from-scenes` work directly. Multi-task packs can carry one reference
  per task. The report stays portable and uses the existing own-world format.
- Successful main builds provide a [tested installation archive](docs/release.md#5-try-a-development-build)
  and its SHA-256 checksum for seven days.
- Bench report `practonaut.bench/3` ([PADR-0044](docs/adr/0044-bench-report-v3.md), issue #46; schema
  `schemas/bench.v3.json`): `bench` writes it at the session verdict level. It names the verdict level
  (on every run, and on the header line, card, badge, JUnit properties and compare page), the
  application (`environment.app`, replacing `environment.excalidraw`) and the toolchain with the tool
  names Practonaut's bridge advertised; a task identity per instance; the agent's vendor, client,
  client version, requested model, settings and requested billing class, each with its evidence
  source; per external run the SHA-256 of its whole `agent.stdout`, the versioned parser that read it
  (`claude-code-stream/1`), the tools its client offered and the billing class its own output attests;
  a structured `failure` for every run that was not judged (reason, parser, the client's own code,
  whether it came before model work); and the agent's own action count. A preset is "tool-restricted"
  only from its runs' evidence of the tools its client offered. The validator also holds the
  artifact-judged level that artifact mode will write.
- `report --verify` re-verifies /3 reports: the application adapter and every task identity against
  the stored world, every stdout against its hash (and no readable stdout behind an unbound run), and
  every value the shipped parser reads from it — the client block, isolation, the failure of any run,
  and the agent's model, `apiKeySource`, client version, vendor, client, and for its own version the
  requested billing and settings. A report of this or an older Practonaut that names a parser this one
  does not ship is refused; a newer one's values are shown as the report's claims on every surface and
  are never taken by the challenge gate, which exempts a /3 run from the budget only by a failure its
  shipped parser re-derives. An application adapter id can no longer name a path.
- `compare` refuses reports of different verdict levels by name, and different `--checks`; it pairs
  the same tasks benched on two applications or toolchains by task identity (the distinct identity is
  the unit, rate claims only at equal run counts, no regression labels; `--fail-on-regression`
  refuses such a pair), and names more caveats (report format, isolation basis, toolchain, client
  version and settings, shared identities).
- World/2 may name its task set (`taskSet: { id, version }`): variant selection then hashes the task
  set's id and version instead of the world's own, so two worlds of one task set select the same cases
  for the same seeds. Worlds without it are unchanged.
- **Adapter registry** (PADR-0045, proposed; roadmap 0.3.0 Must 1): adapters are chosen by the
  world's `app.adapterId` through `src/adapters/registry.ts` (app versions, world schemas, runtime
  kind `bundled` or `downloaded`, read-back comparison, factory); only Excalidraw 0.18.1 is
  registered. The live mirror, `practonaut run`, `play`, `serve` and `mcp --task` resolve their
  adapter there; the checker reads exports through its own format table. A unit test keeps the
  world's table of known apps, the registry and the checker's format table equal.
- **Shared browser shell** (`src/adapters/browser/`): the one Chromium start (moved from the
  Excalidraw folder), a launch deadline the shell enforces itself (a browser that arrives late is
  closed) that also bounds the routing setup, and a deadline for the app's own start; a network
  boundary that also closes every WebSocket, puts a content security policy on every served
  response (so shared workers, frames and workers reach no other host), starts Chromium without
  WebRTC UDP, without host resolution and behind a sink proxy on 127.0.0.1 that refuses every
  connection the browser opens itself (TURN over TCP, preconnects) and reads and records nothing, so
  another local process gains nothing by connecting — measured against the real Chromium —;
  operations with one deadline that covers reading the committed scene, that end on timeout or abort
  so none of their later calls into the shell is answered, and whose undo and rollback are bounded
  too (a rollback that fails closes the shell, and the host's mirror starts a new one); PNG
  capture and artifact hashes. The Excalidraw adapter keeps read, write, projection, integrity and
  SVG.

### Changed

- Plan for 0.3.0 "Two apps, your tools": the five 0.2.0 candidate families get no second round on
  Practonaut's own actions (zero-family branch, the bundled tasks are a library, not a challenge
  tier); headroom is sought per family and toolchain and in new family types, each behind a
  pre-probe; vendor-neutral presets move from 0.4.0 into 0.3.0; the first North Star checkpoint moves
  to six weeks after the 0.3.0 launch (PADR-0041; PADR-0042 and PADR-0043 proposed).
- A world naming an application this Practonaut does not have is refused by name before anything
  starts: `E_ADAPTER_UNKNOWN`, `E_ADAPTER_VERSION_UNSUPPORTED` (known adapter, other app version)
  and `E_ADAPTER_SCHEMA_UNSUPPORTED` (adapter that does not run this world schema), at `validate`,
  `pack`, every world load (`mcp --task` included, exit 2 instead of "could not start") and in the
  checker process — instead of `E_WORLD_INVALID` with a schema message
  ([world format](docs/world-format.md) §1.4, which now also lists the world-content codes).
  The world JSON Schemas list the allowed app values; world/2's omitted `provenance.appVersion` is
  the world's `app.versionRange`.
- The host compares a mirror's read-back the way its adapter declares: the whole state with
  tombstones (Excalidraw, unchanged) or live objects only for an app that keeps no deleted objects.
- The checker request's `format` option accepts `session` or the world adapter's native format id
  (today `excalidraw`, as before); another app's format is refused.
- Proposed decision record for the spatial-layout family (PADR-0047): six bounded layout operators
  (no overlap, aligned, evenly spaced, inside a named canvas, arrows that do not cross, arrows clear of
  steps) judged on step boxes and on straight lines between step centres, with a cost bound per
  clause, EN/DE narration, the judged geometry drawn in the Player and the report, and the outline of
  the `challenge-layout` generator. No behaviour changes yet.
- Migration from `/2` to `/3`: nothing to convert. `report`, `--verify`, `compare`, `--junit`,
  `--card` and `--badge` read `/1`, `/2` and `/3` through one read-only view that keeps every `/2`
  field (tested leaf by leaf on the committed reports) and says what an older report did not record;
  `/1` and `/2` keep their schemas and rules unchanged ([benchmarks](docs/benchmarks/README.md) §5).
  `bench --recover` writes `/3` and refuses a folder an earlier Practonaut wrote. The 0.2.0 challenge
  gate reads `/2` and session-level `/3` reports.
- A browser that runs out of time says which operation and which bound: "Browser close exceeded its
  deadline of 8000 ms" instead of "Browser operation exceeded its deadline" (launch, setup, start,
  rollback, close, settlement; issue #64, where the Windows failures were the 8 s close of the real
  browser in the host deadline tests' cleanup). A close no longer fails this way: it is abandoned at its deadline (Fixed, below). For developers:
  `npm run amplify:host-deadline` repeats those two tests under load and times every browser close,
  and the manual `host-deadline-repeat` workflow runs it on each CI platform
  ([testing](docs/testing.md#host-deadline-tests)).

### Fixed

- Starting a recording keeps the current step in place as the recording bar appears, including
  when the browser requests reduced motion.

- `report --verify` no longer refuses a sound report because the machine is busy. A checker process
  that ran into its 10-second wall limit was reported as the checker refusing the artifact ("the
  checker rejects the session artifact", likewise for the export, the condition trace and a stored
  reference), although the deterministic checker had judged nothing; on 2026-11-17 this turned the
  committed `/2` fixture red on a loaded machine. A re-judge now runs a timed-out check again, up to
  3 attempts under the full limit each, and when every attempt runs out of time it says so
  (`checker_timeout`, with the run or the reference's task and seed). The limit itself and a bench
  run's single attempt are unchanged.
- A browser that closes slowly no longer fails work that succeeded (issue #64,
  [PADR-0050](docs/adr/0050-browser-close-is-a-bounded-request.md)). Every browser Practonaut starts
  — the mirror's, the start check's, the render check's, the report card's — closes through one
  contract: the caller's deadline (8 s by default) goes down, the outcome comes up as closed, failed
  or abandoned, and an abandoned close no longer fails the call (a test's cleanup, a host's close,
  `run`, a render check, a report card); Playwright itself ends a browser that has not closed 30 s
  after the request. A mirror recovery whose old browser closes slowly goes on to its replacement,
  and a session closed during a recovery stops the replacement's start instead of waiting for it;
  an author host's close also stops a practice host it is still starting, and reports a failure
  when that start's cleanup did not close (a credential it could not remove).
  Measured with the amplifier on macOS (60 attempts of the two host deadline tests per row, main
  with the previous fix against this change): with every close held 8.5 s, 60 of 60 failed before
  and 0 of 60 after, every close abandoned at its deadline and its end proven 0.5 s later; under
  load (`--cpu 20 --block 20`, 6 and 16 load workers) 0 of 60 failed before and after in each, and
  no close reached the deadline in either, so those runs do not test the cause. On CI before this
  change, 300 attempts per platform: 0 failed on Ubuntu and macOS, 3 on Windows, all at the close
  (slowest close 12.3 s); the CI after-run is still to come. Browsers launched and not yet proven
  closed are bounded per process (8; the budget's scenario peaked at 2.1–2.4 GiB of resident size
  summed over 8 browser trees on macOS); a start that finds no slot waits within its 15 s launch
  bound and is then refused as `browser_budget_exhausted` (exit 3 under `--mirror required` and
  `run`, model-only with a notice under `--mirror auto`, HTTP 503 for a practice host started from
  the author page, counted after a bench's table). A browser's sink proxy keeps its port until that
  browser's end is proven. A command reports later close outcomes on stderr (English or German),
  says when it waits for a browser to close, and exits 35 s after the latest close request if a
  browser's end is still not proven; Ctrl+C during that wait still lets Playwright end the browser
  and remove its directories. For developers: `npm run measure:browser-budget`, and the amplifier
  counts each close's outcome ([testing](docs/testing.md#browser-close-contract)).
- A browser close after a failure no longer replaces that failure (issue #64). When a session or
  host fails to start (admission, author store, listener, editor listener), a mirror recovery fails,
  an author practice host's reply is over budget, `practonaut run` or a native transfer export fails,
  or a render check or report card fails, the close that follows runs under the close contract
  (deadline 8 s, below) and the caller gets the original failure, with a close that did not close kept
  next to it as `closeError`. A failed host start tries every cleanup step on its own (the listener,
  ending its connections and event streams first; the author store; the session; the diagnostics;
  the credential), and a mirror waits no longer than the close's deadline for an old adapter, in a
  recovery too. Before, a close or cleanup step that failed replaced the failure (a native transfer
  export reported "Browser close exceeded its deadline" instead of its own error; a diagnostics file
  already gone made a failed start report `ENOENT` and keep its credential), and a close that never
  finished held these paths forever: a failed host start never removed its credential, an open event
  stream held a failed editor start for good, and an interrupted mirror recovery kept the session's
  write lock.

- The native file transfer's Open (`nativeFileTransfer`, the integration test "H1 native file", issue
  #45) sent its shortcut in the same tick as Playwright's `filechooser` listener. On macOS with the
  renderer throttled 20x, 28 of 30 Opens lost their file dialog before the change and 0 of 30 after;
  the 20 CI runs per platform are still to come. The measurements are consistent with the key being
  handled before Chromium's file-chooser interception took effect. Open now arms the waiter, clicks
  the editor, completes one page round trip that also checks keyboard focus is inside the editor
  (refused by name otherwise), then sends the shortcut, never after the wait has ended or the limit
  has passed. The whole Open shares one limit of at most 10 s from arming, checked by timer and by
  clock (before: 10 s for the click and 10 s for the shortcut and dialog). An attempt keeps a best-effort screenshot from before Open and the page
  console in its evidence; CI uploads that evidence on failure on every platform;
  `.github/workflows/native-open-repeat.yml` repeats the test by hand and fails unless it ran and
  passed; `npm run clean` removes `.local/native-transfer/` ([testing](docs/testing.md#native-open-ordering)).
- A bench host refused only a change to another task: a variant request without a task id (a new
  seed) or naming the run's own task (a restart outside the counted resets) was accepted, and the
  bench neither counted nor recorded it. The session token is in a file that the agent's own MCP
  config names, so an agent with a shell, running as the same OS user, could switch the run's
  variant over HTTP; the judged session's seed then no longer matched the run's. Measured with a
  stand-in command-template agent that reads the token file: before, both requests were answered
  200 and the run ended `infra_error` (the checker rejected the session); after, both are refused
  with `invalid_request` (400) and the run is judged at its own seed. A hint request was accepted the
  same way, also with the action budget used up: it opened a hint and raised the revision, and
  neither the counters, the mutation log nor the stored session showed it; it is now refused too.
  A sweep of every route the session token opens on a bench host found no other such path: the
  reads, the tool image and the export change nothing, act, undo, reset and check are counted and
  logged, and the demonstration and editor routes do not exist there. A single-task host now refuses
  every variant and hint request; `practonaut`, `play`, `serve` and `mcp --task` keep every task,
  variant and hint ([session host](docs/session-host.md), [benchmarks](docs/benchmarks/README.md) §4).
- Accessible names in the Player now contain the visible labels as whole words (WCAG 2.5.3 Label in
  Name), so a voice-control user who says what they see reaches the control. axe-core 4.14 checks
  this by whole words and reported five places: the language switch (now **EN, English** and **DE,
  Deutsch** instead of **English** and **Deutsch**); a step label that wraps at narrow widths (its
  lines joined into one word; a zero-width space now keeps the word boundary, the line does not
  move); a button with a key cap such as **Stop Esc** (named by its label and key, the longer text
  is its description); the evidence rows of the create flow (named by what they show, in that
  order); and the frame tool **Frame name** (tooltip **Change the frame name**, DE
  **Rahmenname ändern**) ([design language](docs/design/design-language.md) §9, §10.1, §12).

### Internal

- CI: the required `test (<os>)` job has 90 minutes instead of 60. On Ubuntu it runs the browser
  layers (demo, adapter, e2e, a11y) and was measured at 44 to 58 minutes; two runs on `main` were
  cancelled at 60 after a Chromium cache miss. The layers stay in the required check;
  `tests/unit/ci-workflows.test.ts` holds both.
- The development checkout keeps `node_modules` at what `package-lock.json` pins:
  `tests/unit/lockfile-drift.test.ts` and `npm run doctor` name every package installed at another
  version, from another archive, missing or no longer locked (remedy `npm ci`); the `post-merge`
  and `post-checkout` git hooks, enabled by `npm run bootstrap`, run `npm ci` when a pull, merge or
  branch switch leaves `node_modules` behind; and `tools/measure-headless-shell.ts` measures nothing
  on such an install. `tests/unit/setup.test.ts` reads the Playwright pin from `package-lock.json`
  instead of `node_modules`: after a pull without `npm ci` it used to name the measuring tool as the
  remedy, which would have written the previous Playwright back as the pin.

## [0.2.0] - 2026-10-16

"Real signal" ([roadmap](docs/roadmap.md#020--real-signal-target-december-2026)): bench your own
tasks, results you can act on, a lean agent surface, the first 60 seconds, and a challenge tier whose
families are published only after a preregistered ladder gate. Measured for this release:

- Agent surface against 0.1.0 on `excalidraw/connect` (same machine, same day): an `act` result
  866 bytes instead of up to 63 KB, client round trip 10.4 ms instead of 133.7 ms (33.6 ms instead
  of 150.0 ms with the real mirror); oracle episodes on the six hardest tasks −79 % result bytes; no
  paired regression on the 0.1.0 grid (24/24 with Opus and Haiku on both versions).
- From `npx practonaut` to the first demonstrated action: 2.1 s model-only, 2.5 s with the real
  engine (median of 3, warm npx cache, Apple M4).
- Challenge tier, ladder round 1 under the preregistered gate (Claude Opus, Sonnet and Haiku, 26
  held-out instances per family, real mirror): none of the five candidate families passes. Every
  round is valid (oracle 26/26, random 0/26, no infrastructure error), but Opus and Sonnet solve every
  instance and Haiku all but two (24/26 on tight-budget), so there is no headroom; the families stay
  unpublished ([overview](docs/benchmarks/challenge/README.md)).
- Model runs for the whole release: 470 of the 500 budgeted, all through a Claude
  subscription (`apiKeySource: none`), 70.22 USD at list price as reported by the client.

### Added

- **Bench your own tasks.** `practonaut bench --world <dir|.pnworld> [--oracle <file>]` scores any
  MCP agent on a world of your own, for example one made with `tasks from-scenes`, with its
  `oracle.json` as the reference once the checker accepts it; `--label`, and `--seed-list` for a world
  with several variants.
- **Report `practonaut.bench/2`** ([PADR-0036](docs/adr/0036-bench-report-v2-any-world-stored-world.md)):
  the world is stored in the bench folder and `report --verify` re-judges against it (named codes
  `bench_world_changed`, `bench_artifact_changed`, `bench_reference_invalid`); every agent has an
  isolation level; efficiency only with a validated reference; `apiKeySource`, `--keep-env` names and
  a command template's model are recorded. `/1` reports are still read and verified as before.
- World/2 tasks may carry `generatedBy` (generator id, version, seed, parameters) for generated instances.
- **Results you can act on** ([PADR-0039](docs/adr/0039-results-you-can-act-on-evidence-report-compare.md)).
  Each run folder keeps the bridge's call log (with the bench client's round trip for `oracle` and
  `random`), the runner's log of every act, undo and reset, the checker's trace of the goal conditions
  after every accepted mutation, and with the mirror the real Excalidraw's SVG of the final board;
  tokens, turns and cost come from the client's own output, labelled self-reported. `report --verify`
  checks and re-derives them; evidence that cannot be written never changes a verdict. Report pages and
  the terminal show the fraction with a 95 % Wilson interval (no rate finer than 1/n; every run counts,
  a run that was not judged as not passed), failures first and open with why each failed (unmet
  conditions with the action after which they were last lost, error classes, states by name), the
  trajectory, the final board above an example target at one scale (never below 12 px text; Excalidraw's
  own dark-mode colours in dark mode), and the call log; codes, hashes and the command sit under
  "Technical details".
- **`practonaut compare a.json b.json [--html] [--fail-on-regression] [--verify]`**: refuses
  incomparable reports by name (with `--html`, on a page), aggregates all repeats per instance, names
  instance regressions and gives an exact McNemar verdict ("rate difference not distinguishable at this
  n" when the sample cannot tell). `--fail-on-regression` also fails on an incomplete candidate
  (`compare_incomplete`: an instance missing, cut short or with a run that was not judged).
- **First 60 seconds.** When the real engine is not installed, `npx practonaut` opens the Player at
  once, model-only, with a banner "Not yet checked against the real Excalidraw" that names the one
  download, the Chromium headless shell, with its size. With the engine installed, the existing
  start check of Chromium runs first ([PADR-0032](docs/adr/0032-chromium-sandbox-stays-on.md)).
  From the command to the first demonstrated action: 2.1 s model-only, 2.5 s with the real engine
  (median of 3 at commit df84e38 on an Apple M4: `npx --package <packed tarball>` with a warm npx
  cache and npm offline, so no registry lookup; the click is automated, so no human reaction time;
  the result is kept locally under `.local/measure-first-action/`). On the bundled
  example **Watch a demonstration** solves the current task
  once: actions land on the board, the real Excalidraw confirms each one (or the session says
  "model only"), and the result check judges the end. It is labelled as a demonstration, never
  counts as anyone's result (its board cannot be continued or exported), and Stop or Escape ends
  it. Never on a library or bench task. Measured with `tools/measure-first-action.ts`.
- **CI recipe.** [`examples/ci/practonaut-bench.yml`](examples/ci/practonaut-bench.yml) benches your
  agent on your own world in GitHub Actions (exact versions, actions pinned by commit SHA, your own
  credentials from a repository secret), compares with a committed baseline and fails the job on an
  instance regression or an incomplete candidate; JUnit XML and the HTML pages are uploaded.
  `bench --junit <file>` and `report --junit <file>` write JUnit XML: one test case per run, a run that
  did not pass as a failure naming its unmet conditions and error classes, a run without a verdict as an
  error. `bench --fail-on-agent-error` exits 2 (`agent_failed`) when an agent failed or could not start,
  so a missing login stops the job instead of reading as regressions; for a pull request the recipe takes
  the baseline from the base commit and skips forks. A manual workflow (`.github/workflows/ci-recipe-check.yml`) proves the recipe with the oracle
  agent and a planted instance regression.
- **Result card and badge.** `practonaut report <report.json> --card <out>` writes a 1280 × 640 card as
  SVG and PNG, light and dark (the PNG drawn by the local Chromium); `--badge <out.svg>` a one-line badge.
  Both carry the fraction with its 95 % Wilson interval, n, the verification status (a consistency-checked
  report says so), the isolation level, the mirror and runs without a verdict; every caveat is SVG text,
  colours come from the design tokens, and the same report gives the same bytes.
- `practonaut validate` and `pack` print the world's content hash, the one a bench report names.
- The MCP bridge names the agent's client on `undo` and `reset` too (the host accepts an optional
  `actor` on both), so the bench's mutation log names the client of every change.
- **Task limits** ([PADR-0040](docs/adr/0040-challenge-tier-generated-families-and-gate.md)): a world/2
  task may limit an attempt's accepted changes (`limits.actions`, undo and reset included) and checks
  (`limits.checks`); the host enforces them for the Player and agents alike
  (`action_budget_exhausted`, `check_budget_exhausted`), and the Player, `observe`, every mutation
  reply and `check_result` show what is used. `--checks <n>` on `play`/`serve`, `mcp --task` and
  `bench` sets a check limit (it can only lower a task's own). A new variant of the same task counts
  like a reset. While a check limit applies, error explanations come only with a check. `report
  --verify` counts a run's accepted changes and checks from the runner's host-side log (which now
  records every `check_result`) and refuses a run beyond its task's limits. A `practonaut.bench/2`
  report made by an earlier 0.2.0 development build, whose mutation log has no `check_result`
  records, no longer passes the consistency check: bench again (bench/2 is unreleased).
- **Minimal length.** Where a bounded search is small, `bench` proves that a reference is a minimal
  solution; the report then shows "efficiency vs minimal length", otherwise "vs reference length",
  and `report --verify` recomputes the proof.
- **Challenge tier candidates** (maintainer tooling, not yet published): seeded generators for five
  families — repair, prompt injection in board content, long horizon with look-alike labels, limited
  checks, tight action budget — that materialise checked world/2 instances with oracle sidecars
  (`node tools/challenge.ts generate|verify`), and the preregistered ladder gate: a round
  declaration committed and pushed before the held-out set exists, whose development runs fix the
  held-out seeds and whose gate pair is Opus vs Haiku (`declare`), a preflight of everything but the
  ladder, and `gate`, which regenerates the held-out set, merges resumed benches, counts every model
  run in the bench folders, writes a spend ledger and reports Wilson intervals and an exact McNemar
  test.
- **Bench infrastructure errors.** A run whose client reports a usage or rate limit or an API error,
  or whose agent ends without completing and without a tool call, is `infra_error` and not judged;
  `--stop-on-infra` stops the bench there with a partial report naming the tasks to resume (exit 75).
  `bench … --recover <bench folder>` rebuilds the report of a bench killed before writing one
  (kill -9, power loss, a second Ctrl+C) from its run folders, re-verified as `report --verify` does.
  Model ids may carry a bracketed suffix (`[1m]`); Claude Code's version is recorded per run, and
  `report --verify` checks each run's model against the agent's own output.
- `bench` prints a notice (`seeds_share_variant`, EN/DE) when planned seeds pick the same variant of
  the benched tasks, naming the tasks and their variant count: such seeds bench the same board, while
  each still counts as an instance of its own. A world from `tasks from-scenes` has one variant; the
  docs and the CI recipe now bench it with one seed and `--repeats`.

### Changed

- `compare` refusing two reports of different isolation levels says that the level follows from the
  agent kind (oracle and random compare only with a built-in, the preset with itself, a command
  template with a command template) and to bench a trusted configuration of the candidate's kind as the
  baseline, in the terminal (EN/DE) and on the `--html` page; other refusals keep "bench the baseline
  again with the candidate's settings".
- `report` prints fractions instead of `pass@1 0.50` and "(50.0 %)"; `--runs <bench folder>` also
  works without `--verify` (it names where the run details come from).
- **`practonaut setup` downloads only the Chromium headless shell** the mirror runs (about 105 MB on
  Apple silicon Macs, 111 MB on Intel Macs, 126 to 128 MB on Linux and Windows, instead of the full
  browser as well) and names it with its size before anything is fetched; `doctor` counts a cache
  with only the headless shell as installed. After a Playwright update,
  `node tools/measure-headless-shell.ts --write` measures the sizes again.
- **The `claude-code` preset no longer passes provider keys.** `bench` withholds provider keys,
  tokens and billing switches in your environment from the preset agent (`*_API_KEY`,
  `*_AUTH_TOKEN`, `CLAUDE_CODE_USE_*`, gateway, profile and federation credentials,
  `ANTHROPIC_CUSTOM_HEADERS`), so Claude Code uses the login it has; a set `ANTHROPIC_API_KEY` used
  to switch it to API billing without notice. `bench` names what it withheld; `--keep-env <name,…>`
  passes named variables on
  ([PADR-0034](docs/adr/0034-preset-agents-get-no-provider-credentials.md)).
- [docs/release.md](docs/release.md) lists every place a version bump touches; the checker keeps
  accepting sessions written by the 0.2.0 development builds.
- **Lean agent surface** ([PADR-0038](docs/adr/0038-lean-mcp-replies.md)). `observe` is compact by
  default (task with goal conditions, live objects, step, revision, recent history, last check) and
  takes `detail`, `lang` and `history`; `act`, `undo` and `reset` answer with what changed instead
  of the whole view; one language unless asked for both; every result also as `structuredContent`;
  refused inputs name the path and what it expects; `stale_base` names the current step and
  revision; tool annotations; the task as resource `practonaut://task` and a `practise` prompt;
  `practonaut mcp --call-log`. Bench agents no longer see reference lengths. Measured against 0.1.0
  on `excalidraw/connect`: an `act` result 866 bytes instead of up to 63 KB, client round trip
  10.4 ms instead of 133.7 ms (33.6 ms instead of 150.0 ms with the mirror); oracle episodes on the
  six hardest tasks −79 % result bytes. Scripts that read `value.view` from a mutation reply must
  use the delta or `observe` with `detail: "full", lang: "both"`. The `random` baseline now draws
  ids from the live objects of the compact view only (0.1.0 also drew deleted ones), so its floor
  can differ slightly from 0.1.0 reports.
- **Faster transactions** ([PADR-0037](docs/adr/0037-fork-the-committed-session-for-candidates.md)):
  a candidate forks the committed session instead of being rebuilt from the log, and the world is
  validated once and frozen; the replay checks before every result check and publication stay.

### Fixed

- A click on Practice while the Excalidraw workspace is still being prepared is no longer lost: when
  the preparation ends, the Player goes to the workspace chosen last.

### Internal

- `tools/measure-agent-surface.ts`: the versioned measurement tool for the agent surface (client
  round trip, full result bytes, oracle episodes) against a published version or the local build.
- Dependabot updates `playwright` and `playwright-core` together; CI also runs on Node 24 and 26
  (separate, non-required job).

### Documentation

- Vision, roadmap to 1.0 and the product direction
  ([docs/vision.md](docs/vision.md), [docs/roadmap.md](docs/roadmap.md),
  [PADR-0033](docs/adr/0033-product-direction-measurement-you-can-act-on.md)), with a research note
  and the measured baseline of 0.1.0 ([docs/research/landscape-2026-10.md](docs/research/landscape-2026-10.md)).
- README scope: "no network calls" is about Practonaut's own process; agents get the same task and
  goal conditions as a person and act through semantic actions, not the GUI.
- [PADR-0035](docs/adr/0035-no-design-capture-or-invariants-until-needed.md): `design:capture` and
  `design:invariants`, named in PADR-0020, are not built until a review needs them.
- [`examples/agents/minimal-agent.mjs`](examples/agents/minimal-agent.mjs): a minimal command-template
  agent without a model (MCP SDK client; observe, act with `baseStep` and `expectedRevision` from the
  latest reply, check_result), run as a template by `tests/integration/bench-example-agent.test.ts`.
  The benchmark docs say to name a template's files by absolute path, where an agent's own errors
  land (`agent.stderr`) and that every template is reported as `generic` (use `--label`).

## [0.1.0] - 2026-10-13

First public version: a local practice gym for AI agents on real apps. The date is set when the
version is tagged ([docs/release.md](docs/release.md)).

### Added

- **Practice in the browser.** `npx practonaut` starts a local session on `127.0.0.1` and opens it
  in your default browser (macOS, Linux, Windows; on Linux the launcher lives under
  `$XDG_RUNTIME_DIR`, and the one-use link is always printed as well). Keyboard and pointer input,
  hints, undo/reset, seeded variants, English and German, light and dark. The history names who
  made each change: *You*, or *Agent · <client>* for an MCP agent (the client's declared name).
- **Real application in the loop.** Every action is applied to a pinned Excalidraw 0.18.1 engine
  running headless and read back before it counts. `practonaut setup` downloads Chromium once
  (naming the folder and size); without it sessions run model-only and say so
  (`--mirror auto|required|off`). Chromium starts with its sandbox; where Linux refuses only the
  sandbox (Ubuntu 23.10 and later restrict unprivileged user namespaces with AppArmor) it starts
  once without it and the session and `doctor` say so; `PRACTONAUT_CHROMIUM_SANDBOX=require`
  refuses that instead. An installed Chromium that still does not start (missing libraries, a
  damaged download) is reported with its reason: `auto` runs model-only, `required` fails as
  `browser_start_failed`, and `doctor` checks the start
  ([PADR-0032](docs/adr/0032-chromium-sandbox-stays-on.md)).
- **Task library** (world `excalidraw-library` 1.1.0). 16 Excalidraw tasks
  (`practonaut tasks list`), from one-action edits to multi-action restructuring, each with three
  label variants, a reference solution and near misses. Every requirement in a task's text has a
  goal condition.
- **Tasks from two drawings.** `practonaut tasks from-scenes start.excalidraw goal.excalidraw` turns
  the difference into a goal and only writes the task when the goal passes, the start fails, the
  reference solution passes and the near misses fail. It runs in a bounded worker with named
  limits, never writes through links and refuses an `--out` that is a file. Also in the Player
  under Create.
- **Tasks from a demonstration.** Record a change in the embedded editor, confirm it with a second
  recording, set goal, variants and examples, and compile a checked exercise (one bounded repair
  workflow).
- **Any MCP agent.** `practonaut mcp --task <task>` starts its own session and serves seven tools
  over stdio (`observe`, `list_actions`, `act`, `undo`, `reset`, `explain_result`,
  `check_result`); `--host`/`--token-file` attaches to a session a person is using. Listed in the
  official MCP Registry as `io.github.godarg/practonaut` (`server.json`, checked offline against
  the pinned registry schema). Human and agent
  share one state and history. The public goal conditions (sentence and formal form) reach agents
  exactly as the Player shows them; reference solutions and near misses do not.
- **Bench.** `practonaut bench` runs agents on library tasks across seeds and repeats, each run in
  a fresh session with the agent's data folder apart from the judged artifacts, scored only by the
  host's history and a separate checker: pass@1 (unjudged runs count as not passed), pass^k,
  actions, efficiency against the reference. Built-in `oracle` and `random` baselines, a
  `claude-code` preset limited to Practonaut's tools, and command templates for any other agent
  (on Windows, `.cmd` agents start through `cmd.exe`). Ctrl+C ends the agent's process group,
  closes its session and writes a partial report (exit 130); a second Ctrl+C stops at once.
- **Reports.** `practonaut.bench/1` JSON with a schema. `practonaut report` checks a report's
  consistency (forged numbers are refused) and says so; `report --verify` re-judges every run from
  its artifacts and re-derives its actions, reference length and the library's content hash.
  Tables and a static HTML page, with report text shown control- and bidi-safe.
- **World format** `practonaut.world/1` and `/2`: data-only packages, bounded predicates, hostile
  package checks with named rejection codes; `validate`, `pack`, `run`, `check` commands. A
  malformed request target gets 400 on the session and editor ports.

### Fixed before publication (platform fixes from the first public CI run)

- **Linux:** the real mirror did not start on Ubuntu 24.04 (Chromium sandbox under AppArmor); see
  the sandbox fallback above. A root-owned sticky shared directory such as `/tmp` is accepted as an
  ancestor of a pinned agent executable (no other user can swap entries below it).
- **Windows:** text files are checked out with LF (`.gitattributes`), so schema, library and hash
  checks compare the committed bytes. Running from a source checkout found the engine bundle only
  with `/` paths, so the mirror never started. Mirror diagnostics now rotate (an append-only handle
  cannot be truncated there). A session credential is written only when its file name is the
  regular file just created (Windows has no `O_NOFOLLOW`). `tasks from-scenes` names a file on the
  `--out` path as such, and a path in the home directory is shown from `~` also when the working
  directory is on another drive.
- **All platforms:** every option that takes a value also accepts `--option=value` (the form MCP
  registries render); an empty value is refused.
- CI runs the unit, integration, MCP and pack layers on Ubuntu, macOS and Windows and the browser
  layers on Ubuntu; one Linux step lifts the AppArmor restriction and checks the sandboxed start.

### Limits

- Excalidraw 0.18.1 is the only application.
- Agents act through Practonaut's semantic actions, not by operating the GUI with pixels.
- Agents run as your OS user; an agent with its own file or shell tools could read reference
  solutions on disk. Bench scores of such agents are not sealed results.
- The example bench report is one seed with two repeats per task; it shows the format, not a model ranking.
- Whether practising improves a person's skill in the real tool has not been studied. Manual
  screen-reader and 200 % zoom checks have not been done.
- CI covers Ubuntu, macOS and Windows; by hand, only macOS has been used.
- On Windows, private files rely on the user profile's ACL (no POSIX modes); supervised client
  evaluation in the repository tooling (`tools/agent-runs.ts`) is POSIX-only and refuses Windows.
