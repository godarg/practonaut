# Practonaut

**Test an AI agent on diagram editing tasks, then check its work independently.**
Practonaut runs locally. Compare attempts on the same starting drawing and see which
goal conditions the agent missed. Try a reference solution without a model account.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/player-dark.png">
  <img alt="The Practonaut Player while an agent works on the task 'Turn a list into a styled flow': the task, and a board where 'Open' and 'Close' are already ellipses, 'Close' is filled green and one arrow is drawn" src="docs/assets/player-light.png">
</picture>

Each task starts with a diagram and a goal. Connect your agent over MCP or try it yourself
in the browser. The history shows who made each change. With the real application enabled,
Practonaut reads back the result of each action. A separate checker evaluates the final
drawing. The report keeps the evidence so you can check it again on another machine.
Start with [Excalidraw](https://github.com/excalidraw/excalidraw) below. This development build
also lets you [try the same tasks on draw.io](docs/getting-started.md#drawio-optional-opt-in).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/player-check-dark.png">
  <img width="416" alt="The same moment beside the board: the goal is not met yet, six of eight conditions are met, the arrow from 'Handle' to 'Close' is missing; below, the history lists the agent's five actions, each confirmed in the real Excalidraw" src="docs/assets/player-check-light.png">
</picture>

## Quick start

Requires Node.js 22.18 or newer (macOS, Linux or Windows).

```bash
npx practonaut                 # opens the example task in your browser at once
npx practonaut setup           # once: the Chromium headless shell for the real Excalidraw engine (about 105–130 MB)
```

**Watch a demonstration** in the Player solves the example task once: actions land on the board,
the real Excalidraw confirms each one, and the result check judges the end. It is never your
result; Stop or Escape ends it. Before `setup` the example runs in model-only mode.
A banner shows what to install to confirm actions in the real app.

### Get your first score without a model account

Run a known solution against one task. This checks your installation before you involve an agent.
With Chromium installed, use the real engine.

```bash
npx practonaut bench --agent oracle --tasks excalidraw/connect --mirror required
```

Expect one pass. The oracle draws the missing arrow. This tells you the task is solvable.
For a quick check without Chromium use `--mirror off`. That checks the deterministic model only.
Keep the whole run folder to [recheck the result](docs/getting-started.md).

### Get a report in one command

With the [development package installed locally](docs/release.md#5-try-a-development-build),
choose a new filename and run

```bash
npx practonaut bench --agent oracle --tasks excalidraw/connect --mirror off --html result.html
```

Open `result.html` to see the action, the goal and the result of the independent check.
This example checks the deterministic model. After `setup`, use `--mirror required` with
a new filename to include the actual drawing from Excalidraw. On earlier versions, follow
the [two-command instructions](docs/getting-started.md#check-the-scoring-path-first).

### Connect your agent

Let an agent practise (Claude Code shown, any MCP client works). The client may incur provider charges.

```bash
claude mcp add practonaut -- npx -y practonaut mcp --task excalidraw/connect
```

On native Windows (not WSL) `npx` is a `.cmd` file that an MCP client cannot start directly; add
`cmd /c` in front: `claude mcp add practonaut -- cmd /c npx -y practonaut mcp --task excalidraw/connect`.

Score it on a task, with a fresh session per run and an independent check:

```bash
npx practonaut bench --agent claude-code --tasks excalidraw/connect
```

More in [getting started](docs/getting-started.md).

## Create your own task

To reuse your own steps, run `npx practonaut play excalidraw/connect --mirror required` after
`setup`. Connect the two boxes and export both files in **Practice**. Run the
`tasks from-session` command from the export panel in the folder containing both files.
If you launched the Player with `npx`, prefix the command with `npx` as well.
The command checks your steps and keeps them as a private reference for the new task.

To specify the result with two drawings, draw the start and the goal in Excalidraw, then run

```bash
npx practonaut tasks from-scenes start.excalidraw goal.excalidraw --out my-task
npx practonaut play my-task/world
```

The difference becomes the goal (steps, labels, shapes, colours, frames, groups, arrows). Practonaut
only writes the task if the goal passes its own check, the start fails, a generated reference
solution passes and generated near misses fail. The same works in the Player under **Create**.
For earlier repair projects, start `npx practonaut play --legacy-repair` and open **Create → Saved
projects**. See the [authoring guide](docs/authoring-guide.md).

### Try a pack before drawing your own

With the [development package installed locally](docs/release.md#5-try-a-development-build),
run these commands in the installation directory. The first builds a checked example in
`packs/first-flow`. The second runs its reference without a browser or model account.

```bash
npx practonaut tasks init first-flow
npx practonaut bench --pack first-flow --agent oracle --mirror off
```

To use your own drawings, create a **new** pack using
`tasks from-scenes start.excalidraw goal.excalidraw --out packs/my-flow`.
Keep the oracle and earlier run folders outside the agent's file access.

### Share a task with your team

In the [development build](docs/release.md#5-try-a-development-build), the `packs/first-flow` folder created above
is already a [task pack](docs/authoring-guide.md#share-a-local-task-pack). From the installation directory,
check every reference and run the real app with the built-in oracle.

```bash
npx practonaut tasks validate-pack first-flow
npx practonaut bench --agent oracle --pack first-flow --mirror required
```

Share the folder with other benchmark authors. Give agents access through MCP so the reference
stays out of their inputs. The resulting bench folder can be verified on its own.

## Benchmark your agent

```bash
npx practonaut bench --agent oracle --tasks all --seeds 2            # reference solutions: the score's ceiling
npx practonaut bench --agent random --tasks all --max-actions 30       # random actions: the floor
npx practonaut bench --agent claude-code --tasks excalidraw/insert-between --repeats 3
npx practonaut bench --agent "my-agent --mcp {mcp_config} --prompt {prompt}"   # any agent
npx practonaut bench --agent claude-code --world my-task/world --oracle my-task/oracle.json   # your own task
npx practonaut report ~/.practonaut/bench/<id>/report.json --html report.html
npx practonaut report ~/.practonaut/bench/<id>/report.json --verify     # re-judge from the run files
npx practonaut compare before/report.json after/report.json --fail-on-regression   # did a change break an instance?
npx practonaut report ~/.practonaut/bench/<id>/report.json --junit runs.xml --card card --badge badge.svg
```

Each run gets its own session and data folder. Practonaut exposes the same public task to people
and MCP agents. File and shell tools can still read reference data as your OS user (see [limits](#limits)). The `claude-code` preset does not
pass provider keys, tokens or billing switches from your environment to Claude Code (a set
`ANTHROPIC_API_KEY` would silently switch it to API billing), so Claude Code uses the login it has —
your subscription, if you logged in with one; `--keep-env ANTHROPIC_API_KEY` passes a key on
purpose. Scores come from the host's history and a
separate checker, never from what the agent says: pass@1, pass^k, actions, efficiency against the
reference solution. The JSON report has a schema. `report` checks that every pass and every number
follows from the verdicts in the file — consistency, not proof: a file edited consistently still
passes, and `report` says "consistency-checked, not re-verified". `report --verify` re-runs the
checker on the session and the real-app export kept in the bench folder, whose SHA-256 the report
records, against the world and reference solutions stored in that folder (so a moved folder still
verifies), re-derives each run's actions and reference length, and refuses any difference by name; host calls and times are marked as reported by the runner. Nothing is
signed: whoever can write the bench folder can replace those files too.

A report says why a run failed, not only that it did: rates as fractions with a 95 % interval, failed
runs first, each unmet goal condition with the action after which it was last lost (judged by the
checker after every action), error classes with their explanation, the trajectory, the final board —
the real Excalidraw's own export, or a schematic labelled as such — beside an example target, the
call log and the tokens, turns and cost the client reports about itself. `compare` puts two reports
side by side instance by instance: it refuses reports that are not comparable, names instance
regressions (three repeats a side, all passed before, all failed after) and says "not
distinguishable at this n" when an exact McNemar test cannot tell the two apart. Both reports must come
from the same kind of agent: `oracle` and `random` mark the ends of the score and compare only with a
built-in, a command template only with a command template; as the baseline for your agent, bench a
configuration of it that you trust.

Already have two bench folders? The development [GitHub Action](docs/benchmarks/ci-action.md)
rechecks both and fails on an instance regression or missing evidence. It starts no model.

In CI, [`examples/ci/practonaut-bench.yml`](examples/ci/practonaut-bench.yml) benches your agent with
your own credentials and fails the job on an instance regression against a committed baseline; `--junit`
gives CI test views one test case per run. `--card` and `--badge` draw the header line as a 1280 × 640
card (SVG and PNG, light and dark) and a badge, with n, the interval, the verification status and the
isolation level on them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bench-report-dark.png">
  <img alt="A bench report page: summary cards for pass@1 with the passed runs, pass^2, mean actions, efficiency and time, then tables by task and by run" src="docs/assets/bench-report-light.png">
</picture>

The example report is a real run of Claude Code on three tasks, two repeats each
([JSON](docs/benchmarks/example-report.json), [HTML](docs/benchmarks/example-report.html)) — one
seed, six runs: it shows the format, it does not rank a model. Details:
[benchmarks](docs/benchmarks/README.md).

## Task library

**Library, not a challenge tier.** These tasks are an example set and a shared smoke test, not a
measure of ability: current Claude models solve them, and five harder candidate families found no
headroom on Practonaut's own actions in 0.2.0 ([gate reports](docs/benchmarks/challenge/README.md)).
A family becomes a challenge tier only after it passes a preregistered ladder gate.

16 tasks for Excalidraw 0.18.1, each in English and German with three label variants, a reference
solution and near misses. List them with `npx practonaut tasks list`. Open one with
`npx practonaut play <task>` or use `excalidraw/<task>` in `mcp` and `bench`.

The [development build with the draw.io adapter](docs/getting-started.md#drawio-optional-opt-in)
includes the same 16 tasks under `drawio/<task>`. You can list them with `tasks list drawio/all`
before downloading the app. Use matching tasks, seeds and repeats to pair the two libraries in
`compare`. See the [earlier comparison on commit `43e7416`](docs/benchmarks/drawio/README.md).

| Task | Level | Reference actions | Goal |
|---|---|---|---|
| `add-step` | ●○○ | 1 | Add a step |
| `connect` | ●○○ | 1 | Connect two steps |
| `disconnect` | ●○○ | 1 | Remove a shortcut arrow |
| `recolor` | ●○○ | 1 | Mark the error step |
| `remove-step` | ●○○ | 1 | Remove a step |
| `rename-frame` | ●○○ | 1 | Name the frame |
| `rename-step` | ●○○ | 1 | Fix a label |
| `align` | ●●○ | 3 | Align a row |
| `close-chain` | ●●○ | 1 | Close the gap in a chain |
| `group` | ●●○ | 2 | Group a sub-process |
| `insert-between` | ●●○ | 4 | Insert a step between two others |
| `reconnect` | ●●○ | 1 | Rewire an arrow |
| `reorder` | ●●○ | 4 | Put the steps in order |
| `decision` | ●●● | 6 | Build a decision with two exits |
| `restyle-flow` | ●●● | 6 | Turn a list into a styled flow |
| `two-frames` | ●●● | 4 | Sort two sub-processes into frames |

## How scoring works

1. **The host keeps the history.** Every action goes through one session host. It records each
   action with a state hash and who made it; agents and people cannot write the state any other way.
2. **The real engine confirms each action.** With Chromium installed, each action is applied to a
   pinned Excalidraw running headless and read back; an action the real app disagrees with is
   rejected.
3. **A separate checker decides.** After the attempt, another process replays the history with its
   own interpreter, reads the real Excalidraw export with its own parser, and evaluates the goal.
   It first makes sure an empty, an unchanged and a wrong submission all fail.

An agent gets the same task and the same public goal conditions as a person in the Player — one
sentence per condition plus its formal form, which is the goal predicate written out — and the same
Check button. It acts through Practonaut's semantic actions over MCP, not through the GUI. The
reference solution, the near misses and held-out checker data never reach it over MCP.

## Limits

- **Two applications in this build.** Practonaut bundles Excalidraw 0.18.1 and uses it for the
  editor and recording. The [draw.io adapter](docs/adapters/drawio.md) supports the Practice
  board. Its real mirror needs a separate download of draw.io 32.4.1 (48.4 MB, SHA-256 checked).
  draw.io is a registered trademark. Practonaut is not affiliated with, endorsed or sponsored by
  draw.io Ltd or draw.io AG.
- **Semantic actions, not pixels.** Agents act through Practonaut's actions (add a step, connect,
  rename, …), not by clicking a screen. This measures whether an agent can reach a goal in the app's
  model, not whether it can operate the GUI.
- **Not sealed.** Agents run as your OS user. An agent with its own file or shell tools could read
  the task library on disk, reference solutions included. The `claude-code` preset allows only
  Practonaut's tools; for other agents that is up to you.
- **Small evidence so far.** The example report has two runs per task. Whether practising here makes
  people better at the real tool has not been studied.
- Without Chromium Practonaut runs **model-only**: tasks work, but nothing is checked against the
  real app, and it says so.
- Screen-reader and 200 % zoom checks by a person: one run so far (VoiceOver on macOS with Chrome,
  2026-10-17), no problems found; other screen readers and regular screen-reader users are not
  tested yet ([manual checks](docs/design/manual-player-checks.md)).

## Requirements

- Node.js ≥ 22.18 and npm.
- Optional: `npx practonaut setup` downloads Playwright's Chromium headless shell once for the real
  engine; `setup --app drawio` also downloads the draw.io release. Nothing is downloaded on install;
  the package has no install script.
- Local data lives in `~/.practonaut` (or `PRACTONAUT_HOME`). No telemetry, no account. Practonaut's
  own process makes no network calls while practising (`npx` fetches the package and `setup` fetches
  Chromium, each once); an agent you connect talks to its own model provider.

## Documentation

[Getting started](docs/getting-started.md) · [Agent guide](docs/agent-guide.md) ·
[Benchmarks](docs/benchmarks/README.md) · [Authoring](docs/authoring-guide.md) ·
[World format](docs/world-format.md) · [Architecture](docs/architecture.md) ·
[Adapter guide](docs/adapter-guide.md) · [Session host](docs/session-host.md) ·
[Threat model](docs/security/threat-model.md) · [Glossary](docs/glossary.md) ·
[All documents](docs/index.md)

## Contributing

Issues and pull requests are welcome — new tasks, bug fixes, and especially a second application
adapter. Start with [CONTRIBUTING.md](CONTRIBUTING.md); setup is three commands. Security reports go
through [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE); see [NOTICE](NOTICE). The bundled Excalidraw engine and fonts keep
their own licenses (shipped with the package). The example world and the task library are CC0-1.0.
