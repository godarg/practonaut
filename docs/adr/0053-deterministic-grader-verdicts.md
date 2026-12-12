# PADR-0053 — Verdict files for deterministic graders

Status: proposed for merge · Date: 2026-12-12

## Context

[Issue #55](https://github.com/godarg/practonaut/issues/55) needs a result a deterministic grader
can read after an eval. The [Claude Code grader contract](https://code.claude.com/docs/en/plugin-evals)
supports a regular expression on a workspace file. A successful CLI invocation can report failed
runs. A passing checker verdict can also describe the board an agent left before crashing.
[PADR-0044](0044-bench-report-v3.md) keeps these facts separate.

## Options considered

A substring match against stdout or the report can pick up labels, task names or untrusted
agent text. A signed receipt would need a trusted runner, key handling, a challenge unique to
each evaluation and a verifier outside the agent's reach. A local file with a fixed grammar and
an explicit trust label is useful for a smoke test today.

## Decision

Add an opt-in projection of one bench. During an eval the invoked command writes a fresh file
in the eval workspace after the independent checker re-judges the saved evidence, including
when exporting a previous report. Use the same verifier as `report --verify`. Preserve the
ordinary reports, JUnit per-run semantics, CLI exit codes and comparison rules. Refuse existing
destinations and require a fresh directory per eval. Write the verdict last, with exclusive
creation. A reader must match the complete record and reject missing or malformed output.

Use a single versioned JSON line with fixed keys, enumerations, counts and a digest over the
selected grid. No prompts, agent text, task names, paths, references or credentials enter it.
A positive result requires a nonempty complete plan, every checker verdict re-derived and
passing, and every run completed normally. Distinguish partial plans, unjudged runs, agent
errors and timeouts from goal failures. Only the goal is independently checked. Process status
is still the runner's claim. See the [file contract](../benchmarks/README.md#deterministic-grader-files).

Always mark the file `self-reported`. An agent with workspace write access can replace it or
substitute other evidence or commands. Neither the digest nor a recheck authenticates the
producer. For decisions about a regression use a separately controlled run and comparison
with a protected baseline. Never grant a shell to an untrusted agent just to produce this file.

## Consequences and re-assessment

Export costs a second check of the artifacts and needs the full bench folder. A pure file
grader cannot establish freshness in a reused workspace. Revisit this decision if a grader
can authenticate a separate producer or if a supported grading interface changes its file
semantics. A change to record order or meaning requires a new format version.
