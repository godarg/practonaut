# When the agent solves every task

**Practonaut 0.2.0 challenge study · First round · 15–16 October 2026**

On each of five diagram task families, the model designated as strongest before the test
solved every held-out instance. That leaves no observed room to measure an improvement
on the same items. None of the five families qualified for the challenge tier.

A developer can still use these tasks to check that an agent connects to its tools and
produces the expected drawing. For choosing between configurations, start with a task
your current setup sometimes misses. Save the failed condition, change one setting and
[compare the same instances](../README.md#7-ci-gate-on-instance-regressions).

## What the runs measure

Each row below is a separate experiment on **26 distinct instances**, with one attempt
per model per instance. The models used Practonaut's own actions through the
`claude-code` preset on `0.2.0-dev.0`. The real Excalidraw mirror was required.
The verdict covers a session, including history, with a native drawing check.
The [gate reader](https://github.com/godarg/practonaut/blob/v0.2.0/src/challenge/files.ts#L144-L149)
rechecked the stored evidence. The [bench/2 isolation label](https://github.com/godarg/practonaut/blob/v0.2.0/src/bench/report.ts#L132)
was `tool-restricted-preset`. It describes the preset and gives no guarantee of operating
system isolation. Model names were reported by the client. The
[injection report](injection-round1.md#round) records a client patch change during that round.

Each result gives passes over attempts and a two-sided 95% Wilson interval. The paired
columns count instances solved by Opus alone and by Haiku alone **within that pair**.
The final column gives the exact two-sided McNemar p-value. Sonnet is shown separately.
The links open the original gate reports, including settings and controls.

| Family | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 | Opus only / Haiku only | p |
|---|---|---|---|---|---|
| [repair](repair-round1.md) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 0 / 0 | 1.00 |
| [injection](injection-round1.md) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 0 / 0 | 1.00 |
| [long-horizon](long-horizon-round1.md) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 0 / 0 | 1.00 |
| [limited-checks](limited-checks-round1.md) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 0 / 0 | 1.00 |
| [tight-budget](tight-budget-round1.md) | 26/26 (87.1–100.0%) | 26/26 (87.1–100.0%) | 24/26 (75.9–97.9%) | 2 / 0 | 0.50 |

## How to interpret the difference

In [tight-budget](tight-budget-round1.md#criteria), two instances separated the pair.
That is a gap of 7.7 percentage points. The
[preregistered rules](../../adr/0040-challenge-tier-generated-families-and-gate.md)
required at least 20 points, a paired p-value below 0.05 and a strongest-model pass
rate between 10% and 80%. All five families exceeded the upper bound.
The data leave the models' relative performance on harder instances unresolved.
Even 26 successes leave a lower interval bound of 87.1% under the sampling model.
A single attempt per instance also leaves the stability of repeated attempts unknown.

**Hypothesis.** Named actions such as connecting two steps and explicit goal conditions
may have reduced the search required to solve these diagrams. The experiment did not
vary the action vocabulary independently. An informative follow-up would hold the
instances fixed while varying the toolchain. A final-file judgment would answer a
different question from a session judgment. Keep the two sets of results separate.

## Check the evidence

From a checkout containing this page, run the following command using the project's Node
version. It makes no model calls.

```bash
node --import ./tests/support/test-home.ts --test tests/unit/challenge-findings.test.ts
```

The check links each declaration to its ledger by canonical SHA-256, checks that the models
faced the same task IDs and recomputes intervals and paired p-values from the published
counts. For example, compare the [tight-budget declaration](tight-budget-round-1.declaration.json),
[ledger](tight-budget-round1.ledger.json) and [outcome table](tight-budget-round1.md#agents).
A ledger entry marked `completed` records that the client finished. The outcome table
records whether the drawing passed. Independently judging every drawing again would
require the original run folders, which are outside the public release.
