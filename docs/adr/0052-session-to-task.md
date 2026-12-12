# PADR-0052 — Turn an exported practice session into a task

Status: proposed for merge · Date: 2026-12-12

## Context

[Issue #56](https://github.com/godarg/practonaut/issues/56) asks for a reusable task from one
demonstration. Two drawings show the change, but a planner can take a different route and
discard intermediate steps. The existing session export retains the active actions since reset.
Undo removes an action from that path. The file cannot prove who acted or who made the export.

## Decision

Use the existing session and native file from one explicit export. Bind the pair and independently
replay every step against the source world and variant. Require agreement with the native drawing
and reject unmodeled content. The first format is Excalidraw world/2, whose action vocabulary
matches the state-based authoring core. Reuse its bounded worker and checker. Keep the demonstrated
order, including detours. Translate references to newly created objects into action indices so
another seed or task id can generate different ids. Keep literal labels literal.
The revision must cover every active action. Undo, hints and resets can advance it further.
Without a trusted external record the exact revision and origin cannot be authenticated.
Require unique, non-empty names for connected steps and occupied frames because the
goal identifies endpoints and frame membership by name.

Derive the new goal from the observed end state. A move of an existing step also fixes its
destination and size, identified by its unique label. Reject changes the goal cannot distinguish
from the start. Use a neutral public instruction and the final conditions. Only the private
sidecar records the demonstrated actions and negative examples. Write a new local directory in
the [task pack format](0051-local-task-packs.md) after verification. Existing commands keep
their behaviour. This operation creates an exercise, with no claim about the original task's
verdict or whether a human acted alone.

## Alternatives and limits

A new recorder would duplicate the log and need another synchronization and trust boundary.
Inferring the reference entirely from the two states would lose demonstrated order. An unsigned
export can be recreated by anyone. Replay checks consistency only. Users must review intermediate
labels in the private file and rights to the drawing before sharing. No model or remote service
participates.

## Review

Before merge, exercise an exported library task through a real mirror and an installed CLI.
Replay the demonstrator's reference on another seed. Require the independent checker to accept
the reference and reject each negative case. Block on a substituted or modified file being
admitted, the reference appearing in the public prompt, or an overwrite. Revisit for a new
adapter or action vocabulary before widening support.
