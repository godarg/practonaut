# Compare two benchmark folders in GitHub Actions

Use the [comparison action](../../action.yml) when your CI already produces Practonaut reports.
It checks both sets of saved runs again and applies the same instance regression rule as
[`compare --fail-on-regression`](README.md). It starts no model, downloads no tools and
needs no token. This is a development feature.

## Prepare the evidence

1. Keep a trusted baseline for the same tasks, seeds, agent type, application, toolchain and
   settings as the candidate. Run at least three repeats per instance on each side.
2. Keep the **entire** folder from each bench, including its original `report.json`. Leave each
   report beside its run directories. A report saved elsewhere with `--out` is insufficient.
   Compare two independent runs in read-only folders. Pointing both inputs at the same
   report file, even through different directory names or hard links, is invalid. The action
   cannot tell whether somebody copied a report and called it a new run.
3. On a clean runner, install the same pinned Practonaut package used for the runs under
   `$RUNNER_TEMP/practonaut`. Prepare that directory in a trusted step. An example in Bash for
   an already verified local package archive is
   `npm install --prefix "$RUNNER_TEMP/practonaut" --ignore-scripts --no-audit --no-fund ./practonaut.tgz`.
   No browser is needed for comparison.

A completed run with a recorded nonzero agent exit code is inconsistent. Practonaut rejects
that report even if the final drawing passes. Older recovered reports can have a missing
exit code (`null`). Neither a consistency check nor a recheck of the drawing proves who
created the files.

## Add the step

The example uses a trusted checkout of this repository in `tools/practonaut`. In a consumer
repository, pin that checkout to a reviewed commit. Keep the runner and the comparison code
separate from the agent that produced the candidate. Do not execute candidate code or install
candidate dependencies in this job. Give the job read-only permissions. Do not pass secrets.

```yaml
- name: Compare verified runs
  id: quality
  uses: ./tools/practonaut
  with:
    baseline: evidence/baseline
    candidate: evidence/candidate
```

The two inputs name directories, relative to the workspace or absolute. The action uses the
runner's Node 24 runtime and the trusted package at the fixed installation path. It writes
three outputs and fails the step for either a regression or invalid evidence.

| Output `outcome` | Exit | Meaning |
|---|---|---|
| `clear` | 0 | All instances paired and none passed every baseline repeat and failed every candidate repeat. |
| `regression` | 2 | At least one instance flipped from all passing to all failing. |
| `invalid` | 1 | No decision. Check the two paths, installations, process exits, repeat counts and saved evidence. |

`instances` counts compared instances. `regressions` counts the complete flips.
For invalid evidence the former is zero and the latter is empty. Infrastructure errors,
failed clients, timeouts, interruptions, missing files and too few repeats block a clear result.
The action cross-checks the CLI's exit code and paired results against the explicit
`gate` field when present. Earlier CLIs omit this field and use `ok` for the calculation.
A clear result says nothing about untested tasks or performance on another model.
For example, going from three passes to one pass in three attempts is worth investigating
even though it does not meet the complete-flip rule.

## Investigate a failure locally

```bash
practonaut compare evidence/baseline/report.json evidence/candidate/report.json --verify --fail-on-regression
practonaut report evidence/candidate/report.json --verify --html candidate.html
```

Inspect the changed instances and their unmet conditions. The action additionally requires
complete runs on **both** sides and at least three judged repeats of every paired instance.
It keeps report text out of the workflow log. A comparison taking over ten minutes or
exceeding the 32 MiB command output limit fails closed.

A recheck establishes consistency with the saved evidence. Anyone able to replace that
evidence can change the comparison. The folders may contain reference solutions, labels and
client output. Keep them out of public uploads and out of the tested agent's read access.
See [isolation and its limits](README.md#4-isolation-and-its-limits).
