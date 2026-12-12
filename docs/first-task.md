# Turn a practice run into a reusable task

Make a one-arrow exercise, save the steps you took and check whether they still work in
a fresh session. The built-in `oracle` replays a reference solution. You need Node.js 22.18 or newer and npm. No model account is needed.

## Choose a build

For npm **0.2.0**, use the [first score and HTML report](getting-started.md#check-the-scoring-path-first).
The rest of this page uses a [development archive](release.md#5-try-a-development-build).
Install it in an empty project and keep your terminal in that directory. Run

```bash
npx practonaut tasks --help
npx practonaut bench --help
```

Look for `init` and `from-session` under `tasks`, and `--pack` and `--verdict` under `bench`.
If any are missing, check the installed archive's commit. Different builds can share a version.

## Try a ready-made pack

```bash
npx practonaut tasks init first-flow
npx practonaut bench --pack first-flow --agent oracle --mirror off --html first-flow.html
```

Open `first-flow.html` and expand the run. One action should connect the two steps and
**1/1 passed** should appear. This checks the deterministic model. Open
`packs/first-flow/world/world.json` to see the starting diagram and goal. The reference
solution and negative examples are in a separate file, `packs/first-flow/oracle.json`.

## Demonstrate the change on the Practice board

```bash
npx practonaut setup
npx practonaut doctor --adapter
npx practonaut play excalidraw/connect --mirror required
```

Look for a successful Chromium start. A warning about the optional draw.io runtime is fine
for this task. If Chromium fails, [check the reason](getting-started.md#chromium-does-not-start).

1. In **Practice**, select the box named first in the prompt, choose **Connect**, then
   select the second box. Choose **Check result**. If the arrow points the wrong way,
   undo the connection and try again.
2. Under **Save this exercise state**, choose **Prepare files**, then **Save session**
   and **Save Excalidraw file**. Put both downloads in the project directory.
   Stop the Player with Ctrl+C in the terminal.
3. Use the pair from that one export. Check the names if your browser added a suffix.

```bash
npx practonaut tasks from-session practonaut-session.json practonaut.excalidraw --out packs/my-route
npx practonaut tasks validate-pack my-route --seed-list 2,5
```

The importer checks that the goal drawing and your route pass, while the starting
drawing and a near miss fail. The new goal describes the final drawing. You can solve
it another way. To try it yourself, run `npx practonaut play packs/my-route/world --mirror required`
and stop it with Ctrl+C before continuing.

## Run and recheck the new task

```bash
npx practonaut bench --pack my-route --agent oracle --seed-list 5 --mirror required --html route.html --verdict verdict.json
```

Open `route.html`. Check the arrow direction, the goal conditions and the real Excalidraw
mirror. This exercise has a single starting diagram, so more seeds can give the same board.
A successful reference run shows the task is solvable. It says nothing about your agent yet.

Keep the whole bench folder. Replace `PATH` with the path to **report.json** printed
by the last bench. Keep the quotes around paths with spaces.

```bash
npx practonaut report "PATH" --verify --verdict rechecked.json
```

Expect one run checked again and the same result in both verdict files. For this exercise,
look for `"outcome":"pass"`, `"verification":"re-verified"` and `"passed":1`.
The [verdict](benchmarks/README.md#deterministic-grader-files) is self-reported.
Rechecking evaluates the saved session and drawing again. Anyone who can replace
all the evidence can change what gets checked.

| If you see… | Try this |
|---|---|
| A pack or output file already exists | Choose a fresh name. To check the existing example, run `npx practonaut tasks validate-pack first-flow`. |
| A missing world or run file | Use the original report inside its complete bench folder. A copy of the JSON alone lacks the evidence. |
| A failed goal | Open the run details and inspect the first unmet condition and the action history. |
| A timeout, agent error or unjudged run | Check the runner and its logs before drawing conclusions about the task. |

To [test an agent](agent-guide.md), keep its file and shell access separate from your
private export, references and bench folders. MCP exposes the public task. It cannot
restrict the agent's other tools. For another starting drawing or application, follow
the [authoring guide](authoring-guide.md).
