# PADR-0054 — Reuse a draw.io practice export in its original application

Status: proposed · Date: 2026-12-12 · Extends [PADR-0052](0052-session-to-task.md)

## Decision

Use the existing session and native file from one practice export. Let
`tasks from-session --app drawio` select the bundled draw.io world. Excalidraw
remains the default. A custom `--world` selects its own application. Reject a
conflicting explicit choice before writing any file.

Both libraries use world/2 actions. Validate and replay the session in the
original world. For draw.io use the independent XML reader in the own-export
mode of [PADR-0049](0049-drawio-adapter.md). Compare all live objects. The
session history retains deletions. Keep Excalidraw's check for unsupported
elements. The source application and its constraints must apply when deriving
the task and verifying the reference and negative examples. Keep the existing
CC0 requirement, worker bounds and private sidecar. The same revision lower bound
and unambiguous endpoint and frame requirements apply to both applications.
Unsigned files can establish consistency but cannot authenticate their origin.

## Alternatives and limits

A user could rebuild the exercise in Excalidraw. That loses the evidence
for the original route and can change which group operations are possible.
Inferring the application from the file extension saves an option but lets a
rename select the reader. A general two-file XML importer would introduce
a separate trust boundary and still lack the demonstrated route.

This change needs no new dependency, service, embedded editor or file format.
Import runs offline without starting either application. Real playback still
needs the corresponding runtime. Keep the original export to repeat the import.
Reverting the option leaves generated packs in the existing format.

## Review

Before merge the implementer will exercise at least one real export per
application and replay each reference on a second seed. An independent reviewer
will check the evidence and the refusal paths. Reject the change if a pair with inconsistent
hashes, state or history passes, a negative example succeeds, the app changes silently
or a private intermediate label reaches the public world. Reassess at the
0.3.0 release check and before extending the vocabulary.
