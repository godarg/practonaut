# Create your own task

Each method produces a world that a person or any MCP agent can
practise and that the independent checker can score.

| Way | You provide | Good for |
|---|---|---|
| **One practice export** | the two files from the same session | retaining the actual sequence as a private reference |
| **Two drawings** | a start and a goal drawing | most diagram edits: add, remove, rename, restyle, group, frame, connect |
| **Demonstration** | you perform the change in the real editor, twice | teaching a behaviour from observed evidence (bounded: one repair workflow) |

## From one practice session

Run `npx practonaut setup` once, then `npx practonaut play excalidraw/connect --mirror required`.
Connect the two boxes in the direction the task asks for. Under **Save this exercise state**,
choose **Prepare files**, then **Save session** and **Save Excalidraw file**.
Keep `practonaut-session.json` and `practonaut.excalidraw` together. In that folder, run

```bash
npx practonaut tasks from-session practonaut-session.json practonaut.excalidraw --out packs/my-route
npx practonaut tasks validate-pack my-route --seed-list 2,5
npx practonaut bench --pack my-route --agent oracle --seed-list 5 --mirror required
```

Open the new task with `npx practonaut play packs/my-route/world`. Check the prompt and goal
conditions before sharing. The private file `packs/my-route/oracle.json` contains the exact route
including detours and intermediate labels. Keep the original export and benchmark folders
private too. They can contain the same intermediate labels in the session, action log and
reference files. Share only `world/` with the agent. A command with
filesystem access can read nearby files, so keep private data out of its accessible directories.
The built-in oracle run checks your setup and says nothing about a model's ability.

For the draw.io library, run `npx practonaut setup --app drawio` once, then
`npx practonaut play drawio/connect --mirror required`. In a separate
folder, save both downloads from the same export. Use the same application when importing.

```bash
npx practonaut tasks from-session practonaut-session.json practonaut.drawio --app drawio --out packs/my-diagram
npx practonaut tasks validate-pack my-diagram --seed-list 2,5
npx practonaut bench --pack my-diagram --agent oracle --seed-list 5 --mirror required
```

The importer checks the live objects in the native drawing against the replayed session.
Use the [draw.io setup instructions](../README.md) before playing or running a real mirror.
The import itself needs no running application. A pair of arbitrary XML files has no session history.

For Excalidraw, you can also switch to the editor during practice. Only changes the
host confirms enter the route. Switch back to **Practice** to export the files. If
you launched the Player with `npx`, prefix the displayed command with `npx` too.

### Reuse a task from your own world

Keep the original CC0 world/2 source, even if you changed only the prompt of a bundled task.
The Player shows the library command only for an unchanged library world. For a local task,
open **Make a task from these steps** after preparing both downloads. Choose the form of
your **Original world**. The choice changes the instructions and command only.

1. Save both downloads in a new folder. Open a terminal there.
2. Copy your original world folder into it as `source`, so `source/world.json` exists.
   If you used a `.pnworld` package instead, copy that file as `source.pnworld`.
   Keep the source separate from the downloads and leave any private `oracle.json` out of it.
3. Run the command shown in the Player. For example, these commands use an Excalidraw
   folder and a draw.io package respectively. Both source forms work with either app.

```bash
npx practonaut tasks from-session practonaut-session.json practonaut.excalidraw --world ./source --out packs/my-route
npx practonaut tasks from-session practonaut-session.json practonaut.drawio --world ./source.pnworld --out packs/my-route
```

You can also pass your original folder or package path directly to `--world`. The Player
does not read local paths. After reloading a live session, prepare both files again.
The source world determines the app. A conflicting `--app` is refused. Use `--task <id>` to change the new task id from the
pack name. The destination must be new. Use only material you can share under CC0, the licence
of generated worlds. The converter refuses private source worlds. It also refuses mismatched files,
unmodeled elements, replay errors, empty attempts and demonstrations over 1,000 active actions.

The exported route starts at the last reset or variant change. It excludes actions you undid.
The export cannot prove who acted or authenticate a revision, so use a session you controlled.
Give connected steps and occupied frames unique names so the checker can distinguish
arrow direction and frame membership. The end state defines a new
goal even if you were practising a different one. Existing steps you moved or resized must have
unique labels and reach the demonstrated position and size exactly. Other conditions follow
the drawing semantics below. A task is written only if the independent checker accepts the
demonstration, rejects the unchanged start and rejects each generated near miss.

## 1. From two drawings

Draw the start in Excalidraw, save it as `start.excalidraw`; change the drawing into the goal and
save it as `goal.excalidraw`. What a drawing needs, so that Practonaut reads it as you meant it:

- **Where:** [excalidraw.com](https://excalidraw.com) or Excalidraw 0.18.1, the version Practonaut
  runs, saved as a `.excalidraw` file.
- **Steps** are rectangles, ellipses or diamonds, each with its label typed inside the box (double-click
  the box, then type). Text placed next to a box is not its label and is reported as ignored. Give
  each step its own label: arrows are identified by the labels at their ends.
- **Arrows** (the arrow tool, not lines) are attached to a box at both ends: drag each end onto a box
  until the box is highlighted. A goal arrow with a loose end cannot be built by any action
  (`oracle_unavailable`).
- **Colours** come from the five swatches Excalidraw shows beside *Stroke* (black, red, green, blue,
  orange) and *Background* (none, red, green, blue, yellow); any other colour counts as the nearest
  of these.

`tasks/excalidraw/sources/` holds a start and a goal drawing for each library task to copy from. Then:

```bash
npx practonaut tasks from-scenes start.excalidraw goal.excalidraw --out my-task
npx practonaut play my-task/world        # practise it
npx practonaut mcp --task my-task/world  # or hand it to an agent
```

The same works in the Player: **Create → Draw start and goal**. Draw in the embedded editor,
take the drawing as start, change it, take it as goal, then **Create exercise** and **Open my
exercise**. Nothing is recorded on this path.

What becomes the goal is the difference between the drawings: counts of steps and arrows, labels,
shapes, palette colours, frames, groups, arrows identified by the labels at their ends, and the size
(± tolerance) of every step the solution resizes. Without `--task`, world and task are named after
the `--out` folder. The default prompt says what to change ("Fill “Ship” green.", "Resize “Done” to
260 × 120."); a move is only asked for when `--layout` or `--align` checks it.

Limits: at most 200 steps, 400 arrows and 40 frames per drawing (`scene_too_large`); a goal with
more conditions than the checker can evaluate within its budget is refused as `goal_too_complex`
(many distinct steps joined by arrows reach this first); the derivation runs in a worker and stops
after 60 s (`from_scenes_timeout`). `--out` never writes through a symbolic link or junction in the
output folder, its `world` folder or a target file.
Options:

| Option | Effect |
|---|---|
| `--layout relative` | also require the left-to-right order of the steps |
| `--align` | keep aligned rows and columns, within `--tolerance` pixels (default 8) |
| `--task <id>` | task id in the generated world |
| `--force` | overwrite an existing output directory |

Before anything is written, Practonaut checks the result with the independent checker: the goal
drawing must pass, the start must fail, a generated reference solution must pass and generated near
misses must fail. If any of these fails, no task is written and the error says why (for example
`start_accepted`, `goal_not_accepted`, or `oracle_unavailable` when the goal needs an operation the
model does not have yet, such as creating a frame or leaving a loose arrow end).

Output: `my-task/world/world.json` (a `practonaut.world/2` world, see [world format](world-format.md))
and `my-task/oracle.json` beside it (reference solution and near misses, omitted from MCP).
Keep the reference private. On POSIX, the CLI creates or replaces it with owner-only
permissions (at most `0600`). On Windows, check the permissions of the containing folder.
An agent running under your account can still read your files. For blind evaluation,
give it access only to the world and keep the reference outside its filesystem view.
Use a fresh output directory. With `--force`, each file is replaced separately. If a
write fails, recreate the pair in a new directory before using it.
Drawing elements the model does not cover (for example images) are reported as ignored.

**Bench it.** Score any MCP agent on your task, with the oracle as its reference
([benchmarks](benchmarks/README.md)):

```bash
npx practonaut bench --agent oracle --world my-task/world --oracle my-task/oracle.json      # solvable through MCP?
npx practonaut bench --agent claude-code --world my-task/world --oracle my-task/oracle.json --repeats 3
npx practonaut report ~/.practonaut/bench/<id>/report.json --verify
```

A task from two drawings has one variant: every seed shows the same board. Run it more often with
`--repeats`, not with more seeds, which would count the same board as several instances (`bench` says
so on stderr, `seeds_share_variant`).

The checker must accept the oracle for every seed before the bench starts. A failed reference
gives `bench_oracle_invalid`. MCP does not expose the oracle. An agent with file or shell access
can still read the source files and previous bench folders. See [isolation and its limits](benchmarks/README.md#4-isolation-and-its-limits).
The report's efficiency compares each run with the length of the reference. Without
`--oracle` a task is benched with "no reference". The bench folder stores the world and the
reference, so `report --verify` re-judges it anywhere, also after `my-task/` was edited or deleted.
Keep `oracle.json` beside the world folder, not inside it: a world folder packs only `world.json`
and allowed assets, and `bench` refuses anything else in it.

The bundled library in `tasks/excalidraw/` is built exactly this way: each task is a folder with
`start.excalidraw`, `goal.excalidraw` and a `task.json` (title and prompt in EN/DE, difficulty,
options, two label variants). After editing one, run `npm run library:write`;
[tasks/excalidraw/README.md](../tasks/excalidraw/README.md) has the details.

### Share a local task pack

Use the [development build](release.md#5-try-a-development-build) for these commands. A pack is
a folder of data. Copy it under `packs/` in a project and use the folder name in scripts and CI.
To try one without preparing drawings or installing Chromium, run these commands from a
project with the development package installed.

```bash
npx practonaut tasks init first-flow
npx practonaut bench --pack first-flow --agent oracle --mirror off
```

The first command builds and validates a task from the bundled `connect` drawings. It creates
`packs/first-flow/world/world.json` and `packs/first-flow/oracle.json` and refuses to overwrite an
existing pack. The second runs the reference solution. Expect one successful action in the
deterministic model. To confirm it in the real app, run `npx practonaut setup` once and repeat
the bench with `--mirror required`.

Use `tasks from-scenes` for your own drawings. This example uses the drawings in a checkout
with the CLI installed locally and Chromium set up.

```bash
npx practonaut tasks from-scenes tasks/excalidraw/sources/connect/start.excalidraw tasks/excalidraw/sources/connect/goal.excalidraw --out packs/handoff
npx practonaut tasks validate-pack handoff --json
npx practonaut bench --pack handoff --agent oracle --mirror required
```

The example needs one arrow. The oracle should pass in one action. Run
`npx practonaut report <bench-folder>/report.json --verify` using the path printed by the bench.
Keep the whole bench folder when you move it. You can delete the source pack after the run.

For a shared directory, add `--packs-dir ../shared` to validation and bench. This resolves
`handoff` to `../shared/handoff`. The name starts with an ASCII letter or digit and contains
up to 64 ASCII letters, digits, underscores or hyphens in total. Windows device names are
reserved on every platform. The name is local. The pack's world selects the application. For example, a pack
built from the draw.io library uses draw.io, including for `bench --pack handoff --tasks connect`.
Use the IDs in the pack without a library prefix. For the real draw.io mirror, first follow
[the adapter setup](adapters/drawio.md#setup). The starter pack from `tasks init` uses Excalidraw.
Reports identify the world by its own ID,
version and content hash.

| Entry | Purpose |
|---|---|
| `world/world.json` | Public task definitions in the [world format](world-format.md) |
| `oracle.json` | A single task's reference, as written by `tasks from-scenes` |
| `oracles/<task-id>.json` | Alternative to `oracle.json` for one or more tasks. Include exactly one per task, with matching case, world ID and task ID |
| `README.md`, `LICENSE`, `NOTICE` | Optional files at the pack root for instructions, attribution and rights. Practonaut ignores their contents |

Use regular files only. Links, extra files (including hidden files), missing entries and mixed
layouts fail with `task_pack_invalid`. Each oracle is at most 4 MiB and together they may
occupy up to 16 MiB. The usual world limits apply. Use `--world` and `--oracle` directly for
worlds with assets or incomplete reference sets.

Validation runs the independent checker on every reference for seed 1 by default. Supply
`--seed-list 2,5` to check two other seeds. A bench checks all sidecar schemas and IDs and
replays only the references selected by `--tasks` for the planned seeds. A malformed oracle
or a reference that misses the goal gives `bench_oracle_invalid`. Near misses are authoring
examples and are never scored by these commands. Use the same seeds when comparing agents.

Keep the directory unchanged during loading. The loader checks file identities and metadata
around each read and checks the directory listings again. If it detects a change, it stops with
`task_pack_invalid`. Wait for the copy or edit to finish, then validate the pack again. A folder
can still change between checks. Work from a private local copy if someone else can write to it.

Review the public prompts before connecting an external agent. Practonaut keeps the answers
out of MCP. An agent with file or shell tools running as your user can read the original pack
and earlier bench folders, including `references.json`. Disable those tools or isolate the agent
from these files before relying on its score. For participants who only need to practise,
distribute just the `world/` directory. See [isolation and its limits](benchmarks/README.md#4-isolation-and-its-limits).

## 2. By demonstration

To reuse the steps of your own solution, run `npx practonaut setup` once. Open an Excalidraw
library task and export both files in **Practice**. To continue a saved three-step repair or
teach the same bounded workflow, start a session with the compatibility switch.

```bash
npx practonaut play --legacy-repair
```

Open **Create**. Select **Saved projects** for existing work or follow the six steps below.
The switch also works with `serve`. It changes the Player view for this host only. It grants no
extra access, starts no recording and leaves saved projects and the `record` and `compile`
commands unchanged. Finished steps keep a summary and stay editable.

1. **Plan.** Name the project and the three steps of a process. The before/goal drawing updates
   as you type; the starting scene is prepared from your labels.
2. **Record.** Choose who demonstrates (a person or a program) and release the recording under
   CC0. Start, then in the real editor remove the middle step, reconnect the arrow to the last
   step and remove the spare arrow. Stop with **Stop and review**.
3. **Review.** Each recorded change is shown as a before/after drawing. Derive rules from it.
4. **Confirm.** **Record confirmation** reloads the start and records again. A rule needs this
   second, separate recording: a proposal never confirms itself.
5. **Goal.** Titles (EN/DE), the step to remove, variants with different step names (**Suggest
   names** fills them from a small built-in list) and the examples: two valid results and a near
   miss. Accept the examples after looking at them. Save the project.
6. **Finish.** Check and create the exercise, then open it.

Compilation runs every solution for every variant through a fresh session and the independent
checker. Normal authoring needs no JSON, ids or gesture indices; technical details are under
**Technical authoring details**.

This path covers one bounded workflow: removing the middle step of a three-step process and
reconnecting the rest. It is not general task induction.

### How rules are learned

Recording starts only when you press Start, after the editor's local fonts are ready. Changes
are grouped into gestures at pointer release, a key boundary, 120 ms of quiet, or stop
(`excalidraw-gesture-v1`). Each gesture is compared, as a complete before/after state, against a
closed set of rule templates: create, rename and move a step; create, rewire and remove an
arrow; delete a step. Changes outside the model are kept visible as `unmodeled` and are never
evidence.

When one demonstration cannot tell two explanations apart (deleting an unconnected step does not
show what happens to attached arrows), both stay proposed and Practonaut asks for a new
demonstration that separates them. Evidence references name the recording, the gesture index and
a SHA-256 of the gesture; a source changed after confirmation makes compilation fail. Free-text
notes have no evidence weight.

Authoring works without a language model. An optional provider interface exists but no provider
is configured; model output could only ever become a hypothesis, never a rule.

## 3. Saved projects and local data

| What | Where (inside `~/.practonaut` or `PRACTONAUT_HOME`) |
|---|---|
| Recordings | `recordings/` |
| Named author projects | `projects/` |
| Exercises compiled from the Player | `author/` |

Save the project before closing the browser; unsaved drafts do not survive a restart. After a
restart with `--legacy-repair`, open the new link and pick the project under **Create → Saved
projects**. Opening re-checks every source recording. A missing or changed source blocks restoring
and compiling. A damaged entry is shown as unavailable while other projects stay usable. Removing it
is an explicit action.

```bash
practonaut record list
practonaut record review <id>
practonaut record delete <id>      # refused while a saved project still uses it
practonaut compile project.author.json --out my-world.pnworld [--checker my-world.pncheck]
```

Deleting a recording also removes the compiled exercises built from it in `author/`. Copies you
exported elsewhere must be removed separately. Recordings never leave your machine.

## 4. The author project format (advanced)

`practonaut.author/1` holds the initial state, hypotheses, questions, recording identities,
public tasks, finite variants and notes. Each public task has `solutions` keyed by variant id
(modeled actions) and `checkerFixtures`: an alternative valid state and a near miss, both
specified independently of the solution. Held-out tasks live in `heldOutTasks` with their
solutions in `heldOutSolutions`; their contents go only into the separate `.pncheck` bundle.

`practonaut compile` validates the project, rereads every source recording, requires CC0 rights,
explicit consent, an author and pinned app/adapter provenance, and admits only confirmed rules.
Hypotheses, questions, notes, solutions and fixtures never enter the `.pnworld`. Every solution is
run through a fresh session and the checker, including empty, unchanged-start and wrong-artifact
counter-probes; a missing or failing solution is `variant_unsolved`. The output archives are
deterministic.

## 5. Limits

- One application: Excalidraw 0.18.1. The demonstration path covers one repair workflow; the
  two-drawing path covers the operations listed in section 1.
- The native Excalidraw canvas needs a pointer; the Practice board is the keyboard path.
- Only the bundled Cascadia font (family 3) is supported in recorded workflows.
- Whether practising a task improves a person's skill in the real tool has not been studied.
