# PADR-0051 — Named local task packs

Status: proposed for merge · Date: 2026-12-11

## Context

[Issue #57](https://github.com/godarg/practonaut/issues/57) asks for community tasks people can
bench by name. Today a caller has to pair a public world with each of its private oracle files.
[PADR-0036](0036-bench-report-v2-any-world-stored-world.md) already makes a bench portable.
The authoring CLI already writes the two parts of a single-task pack.

## Decision

Use the directory name under one caller-selected parent as a local alias. Default to
`./packs`. Accept the existing `world/world.json` and `oracle.json` layout. For multiple tasks
use one sidecar per task in `oracles/`. Require a complete set even for a filtered bench.
Keep this first format small and auditable. Allow only those data files and optional plain
documentation at the root. Reject links, unexpected entries and excessive input before running
an agent. The parent is chosen by the user. Like a world source, the folder must stay unchanged
while it is read.

Use the same loader for validation and bench. Validate the structure and identities of every
sidecar, then replay each selected reference for every requested seed through the existing
independent check. Validation selects all tasks. Near misses are authoring data and never
contribute to scoring. Keep the existing own-world report and verification path. The alias
has no authority over identity. Moving or renaming the source cannot invalidate the report.

## Options and consequences

A registry with installation and updates would need a new trust policy and persistent state.
A new archive format would require another parser and a conversion step for existing tasks.
Local folders need neither. They do require explicit distribution, and the recipient must trust
the source before exposing a model to its prompts. Users who need assets or partial references
can continue using `--world`. Removing the aliases later would leave stored reports readable.

## Review

Before merging this development build, contributors must show a generated pack passes in a
separate folder, its moved report verifies without the source, and malformed input stops before
agent startup. Any failure blocks the change. Revisit the format when a contributed task requires
assets or a shared discovery service.
