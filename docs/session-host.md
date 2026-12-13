# Local session host and Player contract

The local host that owns a session and serves the Player and agents. Scope: one OS user on one
machine. Sources: PADR-0004/0005/0011/0014/0015/0016/0029, `src/host/protocol.ts`, `limits.ts`,
`server.ts`, `session.ts` and `mirror.ts`. Security overview: [threat model](security/threat-model.md).

## Start and authentication

`serve [world-directory|world.pnworld] --seed 42 --task T3` (alias `play`; without a world the
bundled example) packs a source world or loads a validated package. The host listens on an
OS-selected random port on **127.0.0.1 only** and prints a link
`http://127.0.0.1:<port>/#code=<128-bit hex>`, which it opens in the user's default browser
(`open` on macOS, `xdg-open` on Linux, `cmd /c start` on Windows; `--no-open` skips this). The
code is valid once for **5 minutes**. `o` + Enter in the terminal issues a new link and revokes the
unused previous one, so at most one code is outstanding; a reused code is refused with 401
`bootstrap_used`, a revoked or unknown one with 401 `token_invalid`. The terminal also prints the
public origin and the practice-token file for attaching an agent; the token itself is never printed.
Ctrl+C (SIGINT/SIGTERM/SIGHUP) closes the host, its mirror and children and removes the token file.

The code travels only in the URL fragment: browsers never send a fragment to a server or in a
`Referer`, and the Player removes it from the address bar before its first request. It may remain
in the local browser history as an already consumed or expired code, and the printed link is
visible to whoever can read the terminal; both are the same local user. Agents attach with the
token file, never with the code.
`POST /api/bootstrap` exchanges it for a 256-bit random session token. Every tab bootstrapped from
a link of this host joins the same session. The token travels only in `X-Practonaut-Token` on API/SSE/PNG requests.
PADR-0016 replaces the earlier memory-only browser lifetime with tab-and-origin-scoped
`sessionStorage`, so a same-tab reload can authenticate `GET /api/resume`. No token cookie,
URL parameter, `localStorage`, CORS header or external asset is used. Browser restore can
persist sessionStorage; this is not a RAM-only secrecy claim. A different loopback port,
including the isolated editor, has no access. Closing the host invalidates this credential.
If a reload loses the connection or the host is temporarily unavailable during the resume
request, keep the tab open. Check that the original Practonaut process is still running
and choose **Reconnect**. This repeats only the
read-only checks for the same session. Workspaces stay closed until the checks succeed.
An invalid credential or another session ID clears access in this tab. The one-time start
code is never replayed. A recording never restarts automatically.
Browser extensions and same-user instrumentation of the user's own browser can read the page;
this is no secrecy claim against the local user's software.

The static shell and four fixed assets are public. Every session read and mutation is
header-authenticated. Exact Host and same Origin are enforced; absent Origin is permitted for
local clients with the token, foreign and null Origin are rejected. Mutations require JSON.
The bootstrap exception is protected by its one-use code and the same Host/Origin/JSON checks.
CSP allows scripts/styles/connections only from this host, images from self/blob, and forbids
inline scripts, plugins and HTML injection sinks. The Player permits a frame from one separate
random loopback origin for the local editor. Author strings are text nodes.

The token is created exclusively without following symlinks in a same-user **0700** directory
(`~/.practonaut/host`, or `$PRACTONAUT_HOME/host`), as a **0600** random `.token` file. Existing
symlink ancestors, unsafe permissions or ownership are rejected. On Windows there are no POSIX
owner/mode bits (`src/platform/private-fs.ts`): type, link and symlink checks remain, ownership and
mode checks are skipped, and privacy relies on the user-profile ACL of the default location; a
`PRACTONAUT_HOME` outside the profile is the operator's responsibility. Shutdown removes only the owned token inode.
The CLI prints only the public origin, practice-token file path and private export directory.
Catalogued bootstrap failures omit upstream text, URLs, codes, tokens, stack and cause.
The browser itself legitimately holds practice and author capabilities in its scoped tab cache;
same-user instrumentation can inspect them, so this is no OS secrecy or sealed-evaluation claim.

## Routes, payloads and events

Canonical TypeScript definitions are `src/host/protocol.ts`. JSON replies are
`{ok:true,value:…}` or `{ok:false,error:{code,message,details?}}`. Every mutation carries the
observed `expectedRevision`; stale tabs receive `stale_base` with the current `step` and
`revision` in `details`. Revision increases independently of the core action count and hash (hints
also change revision). A mutation reply carries the new view and the `delta` (changed objects as
they are now, created and removed ids, effects, error explanations); with `reply:"delta"` in the
request (the MCP bridge sends it, PADR-0038) the view is left out.

| Method/route | Input | Result |
|---|---|---|
| POST `/api/bootstrap` | `{code}` | token and initial public view (plus the Player metadata below); code consumed once |
| GET `/api/resume` | token header; no query | current public view, local editor address and Player metadata; no new token or state mutation |
| GET `/api/observe` | token header | state/hash/log/history, task/public conditions, rules/provenance, hints, mirror mode |
| POST `/api/act` | revision, `{action:{name,params}}`, optional `actor:{kind:"agent",client}` (set by the MCP bridge; absent = a person), optional `reply:"delta"` | atomic action, new view (history entry with its actor), delta, mirror confirmation and measured latency |
| POST `/api/undo` | revision, optional `actor:{kind:"agent",client}` (set by the MCP bridge), optional `reply:"delta"` | last committed action removed in core and mirror |
| POST `/api/reset` | revision, `confirmed:true`, optional `actor:{kind:"agent",client}` (set by the MCP bridge), optional `reply:"delta"` | original task state, hints/history cleared, new attempt |
| POST `/api/variant` | revision, `confirmed:true`, optional `taskId` | next distinct finite case; task-only change preserves seed; a bench host refuses every request (`invalid_request`) |
| POST `/api/hint` | revision | next public hint, never hidden data; a bench host refuses every request (`invalid_request`) |
| POST `/api/check` | revision | replay-checked public conditions and end-state-only verdict; with a check limit also `checksRemaining` |
| GET `/api/events` | token header via fetch | SSE ready/changed/rejected/heartbeat/demonstration; never browser-supplied confirmation |
| GET `/api/tool.png` | token header | host-rendered image/png with nosniff; no SVG or HTML |
| POST `/api/demonstration` | revision, `confirmed:true` | bundled example only: a new attempt, then its demonstration plays (see below); returns its status at once |
| POST `/api/demonstration/stop` | `{}` | stops after the action in flight; idempotent |

`changed` contains the committed view. `rejected` contains the unchanged revision/hash and a
named error. When the attempt has limits (a task's `limits`, or `--checks` on `play`/`serve`,
`mcp --task` and `bench`; [PADR-0040](adr/0040-challenge-tier-generated-families-and-gate.md)), the
view and every mutation delta carry `limits: { actions?: {limit, used}, checks?: {limit, used} }`;
accepted act, undo, reset and editor changes count as actions, evaluated checks as checks, a refused
request counts for neither. A new variant of the same task counts like a reset (one change, counts
kept, refused once the changes are used up); only another task starts fresh counts. While a check
limit applies, error classes (evaluated against the board like the goal) appear only in a check's
result: the view's `errors`, every mutation delta's `errors` and history consequences are empty, so
they cannot serve as a free partial check. Heartbeat contains revision only. Practice does not load a checker bundle.
Quantified predicates remain whole public conditions so different witnesses cannot incorrectly
satisfy split fragments. Every result is explicitly end-state-only, not learner attestation.

**Player metadata.** Bootstrap and resume replies may also carry `modelOnly` (why a session runs
without the mirror, set by the CLI: `missing` with the `setup` command and the named download and
its size, `start` with `doctor --adapter`, or `off` for `--mirror off`) and, in a session of the
bundled example, `demonstration` (`tasks` that have one and its current `status`). Neither is part
of `observe`, so agents read nothing new.

**Demonstration** (`src/host/demonstration.ts`, roadmap 0.2.0 Should 7). Only `practonaut` and
`play` without a world offer it, and the host also checks that the world is the bundled example
(never a library or bench task) and that no check limit applies (`--checks` would let it spend the
attempt's changes and checks). Hidden data stays hidden: what it plays is a solution derived from
each task's public third hint, never a checker fixture, and the host enforces the world (its id and
version) as well as the CLI flag. It starts an attempt of its own (a reset or variant afterwards
continues the person's attempt count as if it had not run) and plays the current task's third hint
through the session's own `act` with the actor `{kind:"demonstration"}` (no request can claim
it), about one action a second, then runs the same result check as the Check button. The real
mirror confirms each action when the session has one. The script never travels as a whole; the
Player sees each action only once it is committed. Its status (`running`, `finished` with
`passed`, `stopped`, `failed` with the refusal's code, plus `done` of `total` actions) arrives as a
`demonstration` event; a new stream gets the current one after `ready`. While it runs, every other
mutation, check and the tool image are refused with `demonstration_running` (409). Afterwards the
attempt stays the demonstration's until a reset or variant: act, undo, hints, editor input and the
export are refused with `demonstration_attempt` (409), so its board is never continued or saved as
anyone's result. Every view of that attempt (bootstrap, resume, observe, events) and every check of it
carries `demonstration: true` and `practiceEvidence: false`, its last result too; a verdict that a Stop
overtook while the check read the real tool back is never published.

## Atomic mirror and diagnostics

The task selector only stages a choice; Apply task sends the request. Task/variant changes with
existing work or opened hints require a safe confirmation dialog. Cancel and Escape preserve
the committed state, log and hints; global undo is suppressed behind a dialog. A task-only
change keeps the seed; New variant chooses a distinct case. The host refuses variants without
confirmed:true, including direct API clients. A bench host (one task per host,
[PADR-0036](adr/0036-bench-report-v2-any-world-stored-world.md)) refuses every variant request with
`invalid_request`, whether it names another task, its own task or none: the run is judged at its
own task and seed, its token is in a file the agent's OS user can read, and a reset is the counted
way back to the start. It refuses every hint request the same way: bench agents have no hint tool,
and a hint opened over HTTP would be help that no count, mutation log or stored session shows. Every
other route the session token opens on a bench host either changes nothing (the reads, the tool
image, the export) or is counted and written to the run's mutation log (act, undo, reset, check);
the demonstration and editor routes do not exist there.

The host is the only writer and serializes transactions. It replays the committed prefix into
a candidate Session, applies the requested core action and checks coverage/replay. The adapter
applies it to the pinned engine, independently reads back and checks integrity. Exact agreement
commits both; disagreement, crash or timeout restores the last committed scene, retaining core
state/hash/log/history/revision. Undo/reset/variant use the same replacement transaction.
Replay is checked at each mutation checkpoint and before every result check.

The mirror target is **2,000 ms** per step and its operation deadline **5,000 ms**
(`src/host/mirror.ts`). Actual times are emitted in history and measured by the real integration
suite; a target is not a universal latency guarantee. Timeout closes the stale browser before
recovery starts a replacement, which is published only after its read-back equals the committed
state; the old browser's close has its deadline of 8 s and a browser still closing then keeps its slot
and sink, as another process with its own page that cannot write into the recovered session
([PADR-0050](adr/0050-browser-close-is-a-bounded-request.md)). A session closed during a recovery
does not wait for it: the replacement's start is stopped and what exists is closed by the close's
deadline.

Rejected mirror transactions are recorded privately alongside the token as `.mirror.jsonl`:
error, revision, operation, before/predicted/read-back states and their hashes. Unavailable
read-back is explicit null. A close of the session's browser that was abandoned at its deadline or
failed, in a recovery or at the session's close, is recorded there too (`browser_close_abandoned`,
`browser_close_failed`, with the phase and revision); later outcomes go to the command's stderr. The exclusive 0600 log stays in the 0700 directory, has no Player
route and remains after shutdown for diagnosis. Session capabilities are redacted if they
appear in supplied data; the `redacted` flag distinguishes that case. Hashes describe the original
states. The host caps the diagnostic file at 4 MiB, retaining the latest records by truncating
before a new record exceeds the cap. An oversized single record or write failure rejects with
`diagnostic_limit`/`diagnostic_unavailable` and still rolls back. Remove an unneeded private log
locally; it can contain world labels. No automatic upload or recording of the real desktop occurs.

`--mirror auto` is the `serve` default: it resolves to `required` when Playwright Chromium is installed and otherwise to `off`, with a warning in the terminal and a Player banner ("Not yet checked against the real Excalidraw") naming `practonaut setup` and its one download, the Chromium headless shell, with its size. `--mirror required` refuses to start without Chromium. `--mirror off` never starts an engine, is labelled
**model only** and sets practice evidence false for every view/result even when conditions pass.

## Scripted changes in the internal scenario host

[PADR-0048](adr/0048-co-actor-scenario.md) reserves `schedule` for a scripted colleague. Only an
internal host can run these fixtures. No CLI option, request, tool or token grants the role.
The ordinary world loader refuses schedules. The scenario host disables export and makes no
practice evidence claim. Bench recording, recovery and public verification of scheduled tasks
remain unavailable.

The internal checker in `src/checker/schedule.ts` takes the original world, task, seed, a bounded
list of parsed mutation records and the expected counts and schedule digest. A judged run requires
its session file. It resolves every target independently on the replayed board, checks the next
record at each trigger and binds the remaining actions, step hashes and final hash to the session,
even without a trace. Undo and reset can remove an edit from history without undoing its trigger.
A core or predicate refusal must be reproducible. The checker has no browser, host view or clock,
so it can check the consistency of a reported mirror failure, size refusal or deadline but cannot
establish that it happened. The returned history explains attribution. It grants no verdict.
The caller still has to validate the full world across all variants, verify the run files and their
hashes, and reject incomplete logs. Public entry points keep refusing schedules until that integration
is available.

The host counts accepted owner changes, including undo, reset, editor gestures and changes of
variant on the same scheduled task. Hints, checks and refusals do not count. After the triggering
commit the host holds the same writer lock for a second transaction with its own five-second
deadline. The colleague uses the current step, consumes no action allowance and cannot trigger
another entry. It uses the unique live match, otherwise the identity fixed at the start. Undo
removes the last change by either actor. Reset clears the board history. Neither resets the count
or repeats an entry. Opening another task starts a fresh count.

The original reply describes the owner's revision. Its schedule shows the outcome when sent.
A successful edit publishes its own revision and a history item attributed to `co-actor`.
A refusal publishes a changed status at the same revision and leaves the owner's edit intact.
Only the in-process caller gets full resolution and refusal stage. Board and predicate refusals
are distinguished from replay, mirror and deadline failures. An unexpected pair of stage and
code is a defect. A machinery failure or defect blocks further result checks for this attempt,
even after a reset. The bridge timeout covers two nominal transaction budgets. Measurements of
worst-case cleanup and stress boards are still required before activation.

## Named budgets and failure paths

These are fixed constants, not environment overrides. Tests exercise each relevant rejection.

| Budget | Constant | Rejection |
|---|---|---|
| JSON request | 64 KiB | body_too_large |
| HTTP headers | 16 KiB; header deadline 10 s; request deadline 30 s | HTTP 431 / connection timeout |
| Requests | burst 200, refill 50/s, one bucket per host | rate_limited |
| JSON/PNG reply | 4 MiB | result_too_large |
| SSE | 8 clients; 4 MiB queued per client; heartbeat 15 s | rate_limited / stream closed |
| Bootstrap | one use, 5 min, one outstanding code, at most 1000 links per session | bootstrap_used / bootstrap_expired / token_invalid / limit_exceeded |
| Mirror operation | 5 s | mirror_timeout / mirror_unavailable / real_tool_disagrees |
| Browsers per process (PADR-0050) | 8 running and closing; a mirror start waits for a slot while its launch keeps 5 s of its 15 s bound; a close's deadline 8 s | browser_budget_exhausted (a required mirror: exit 3; `--mirror auto`: model-only with a notice; a practice host started from the author page: HTTP 503) |
| Private diagnostic | 4 MiB file and single-record cap | diagnostic_limit / diagnostic_unavailable |
| Optional network startup probe | 3 s | E_NETWORK_AVAILABLE when external reachability is observed |
| Bench action budget (bench runs only) | `--max-actions`, default 50 act/undo/reset per run | action_budget_exhausted (HTTP 429) |
| Task action limit (PADR-0040) | a task's `limits.actions`: accepted act/undo/reset/editor changes per attempt | action_budget_exhausted (HTTP 429) |
| Check limit (PADR-0040) | a task's `limits.checks` and `--checks`, the smaller one: evaluated checks per attempt | check_budget_exhausted (HTTP 429) |

Other named guards include token_required/token_invalid/token_in_query, host_rejected,
origin_rejected, json_required, invalid_request, token_file_unsafe, stale_base, session_busy, demonstration_running, demonstration_attempt,
replay_mismatch and the core's explicit unmodeled/failure codes. Internal exception messages are
not returned to the browser. The short-lived URL should be opened by the local user only.

## Evidence and limits

`test`: actual HTTP/security and mirror tests under `tests/integration`, actual DOM and
requested-action/core/independent hash/replay oracles under `tests/e2e`. The installed package smoke
starts this same host and checks public result plus PNG. Build inventory enforces Player-only
runtime imports and zero external requests. Normal serve makes no startup egress probe unless
--require-offline is requested.

Automated axe, keyboard, reflow and reduced-motion scans run on the Player; manual screen-reader
and 200% zoom checks are still to be done ([manual checks](design/manual-player-checks.md)).

## Authoring and editor boundary

`serve` also starts a second owned loopback listener serving only pinned editor assets.
Bootstrap supplies its origin after the initial view passes the reply budget, before consuming
the one-use code. The child has no APIs or session token. Its `connect-src 'none'` blocks network
fetches; local fonts load before recording. Excalidraw needs inline geometry styles, permitted
only in this separate origin. The parent retains its strict script/style policy. A sandboxed
cross-origin frame and an exact-origin MessageChannel handshake carry scenes and observations.
The parent authenticates every write to the host. Both listeners close with the session.

`src/host/author-protocol.ts` defines authenticated author routes: GET `/api/author`,
`/api/recording?id=…`, `/api/author/project` and `/api/editor/scene`; POST `/api/record/start`,
`/api/record/gesture`, `/api/record/stop`, `/api/record/delete`, `/api/author/analyze`,
`/api/author/project`, `/api/author/confirm`, `/api/author/compile` and `/api/editor`.
All retain Host, Origin, token, JSON, request-size and revision guards. Author and practice
revisions are independent. Project edits can supply tasks and notes but cannot alter hypotheses
or evidence statuses. Compilation rereads the private recordings and rechecks all evidence.

Author recordings are bounded to 30 minutes, 1000 gestures/elements and 3 MiB; the store admits
at most 100 recordings/64 MiB. Stop returns `{view, recordingId}`; review loads that recording
through a separate authenticated GET, so a recording and a large project never share one reply.
Start, gesture and active-project admission also reserve the later stopped view before changing
revision. Every accepted prefix can therefore be stopped within the single-host response budget.
A full store or stale filesystem lock can still block saving; accepted observations then remain
in memory only; durable retention after a failed save is not claimed.
The full prospective author view is checked before adopting a project. Host practice views are
admitted before mirror writes and commits, leaving room inside the 4 MiB transport envelope.
The UI compiler limits output to 96 managed files/64 MiB across sessions with an exclusive
compilation lock; its files are private. A recording referenced by a saved project cannot be
deleted until that project is explicitly removed. Recording deletion then revokes matching
managed compilation outputs across sessions, without silently removing saved projects.

The browser scene is untrusted. The host compares its predecessor with committed state, maps
one declared action, compares the complete expected successor and then invokes the same live
mirror transaction as Board input. Unmodeled gestures and `editor_divergence` are visible;
resynchronisation replaces the input scene with the authoritative host scene. Native undo is
routed through host undo. The child never asserts mirror agreement or practice evidence.

## Recovery authoring, durable projects and practice launch

All routes retain header authentication, Host/Origin, JSON/body/reply budgets and expectedRevision
for mutations. They accept identifiers as data, never user-selected filesystem paths.

| Method/route | Author intent or input | Result |
|---|---|---|
| POST `/api/author/prepare` | title, author, three visible labels | prepared project, initial editor scene and exact independent result examples; recording stays off |
| POST `/api/author/configure` | bounded repair intent, titles, finite cases, explicit example review | task/variants/solutions and independent examples; behaviour authority unchanged |
| POST `/api/author/save` | current revision | fsynced named project; all evidence reread/reconstructed |
| GET `/api/author/projects` | authenticated read | bounded named project list with save dates |
| POST `/api/author/open` | saved project identifier | schema/source/evidence-revalidated project and initial scene |
| POST `/api/author/launch` | current revision and compilation SHA-256 | exact managed public world in owned child practice host, required native mirror; one-use browser link |

Private project store: 0700 same-user directory, 0600 single-link files, no symlink ancestors,
fixed identifier grammar and integrity envelope `practonaut.saved-author/1`. Limits are 32
projects, 32 MiB aggregate at peak (including the old target until rename) and 3 MiB per file. A write lock serializes atomic temp/rename and
file/directory fsync; changed inodes, unsafe ownership/modes/links, stale locks and quota violations
are named errors. Source validation, not the envelope hash or persisted status, grants authority.

Repair analysis uses only the active project's recordings. Deleting an unrelated recording
preserves it. Deleting a referenced recording is refused and names the referencing saved
projects. After their explicit deletion, removing the recording revokes matching managed compilations. Explicit unmanaged
exports remain the author's responsibility. Sources and rights are still required at compilation.

Launch rereads its internally managed compilation without following links, checks ownership,
permissions and exact bytes hash, validates the package, then starts practice from its public
world alone. A valid substituted package still fails `compilation_changed`. Checker fixtures,
private solutions and author draft do not enter practice. Parent shutdown closes its own children.
Opening/saving never reseeds the current practice host or disables its mirror.

Same-tab reload authenticates with its cached credential and restores the chosen workspace,
language and theme. Named projects remain host-side authority, revalidated on open. An active
recording is not automatically restarted: completed host gestures remain, the unfinished
native gesture cannot be recovered, and Stop and review is an explicit author action.
Unsaved form text is not durable project data. If the browser denies sessionStorage, initial
bootstrap still works and the UI explains that reload needs a fresh local start. Invalid cached
credentials are cleared; there is no unauthenticated fallback. Host restart and port change
require the new link, after which saved projects can be opened. A same-host
second practice-only tab does not gain author capability. Invalid or old cache envelopes are
cleared; an `author_required` response does not clear an otherwise valid practice session.

`mirrorHealth` distinguishes available, unavailable, closed and model-only, with recovery count.
Recovery is bounded to one relaunch. Close serializes against recovery and becomes terminal,
so no new browser can start after close. If availability is lost, checks cannot produce practice
evidence; restarting a session is explicit. Production lifecycle probes inspect real engine PIDs,
state/hash, revision, action log, history and actual read-back after failure and recovery.

### Interrupted author saves

Committed named projects remain readable while another or interrupted save owns the private
store. Listing validates only committed project filenames and files; opening validates the
requested committed file. Unknown names, unsafe pending files and residue quota exhaustion
do not block these reads, and unknown entries are never opened or followed. Listing bounds
enumeration to 4096 directory entries and 32 committed projects. A corrupted or unsafe committed entry is isolated in the bounded unavailable-project
list. Its original file is preserved; other valid projects and the active author flow remain
available. A direct read of the corrupt entry still rejects with its named integrity/safety
error. The UI names unavailable entries without exposing private OS paths. Writes reject unknown
entries, unsafe residue, more than 32 temporary files, or a peak byte budget above 32 MiB.
Pending files are preserved rather than silently deleted. New locks
record a process and nonce; save resumes automatically only when that process is proven dead
and an exclusive nonce claim plus unchanged inode/bytes establishes recovery ownership.
Live processes, uncertain/legacy locks and interrupted recovery claims remain protected. The
UI reports this as a save conflict and preserves the open author session; such unproven locks
require technical inspection, never guessed deletion. A process death between exclusive lock
or claim creation and completion of its record can leave an unparseable owner identity; even
after restart this intentionally blocks writes, because creator death cannot be established.
Committed projects remain openable and current author work remains in the running session.
This is bounded recovery for known local process identities in one host/PID namespace, not a guarantee
for every filesystem or crash. Opening practice revalidates the current sources and reruns
compilation; changed project or rule authority requires a newly checked exercise.

### Manual recovery of an unproven project lock

This is a single-operator maintenance procedure. An empty or partial `.projects.lock`,
or an interrupted matching `.recovery-<nonce>.claim`, intentionally leaves saves busy.
Do not retry into a guessed cleanup. Committed projects remain readable; keep unsaved
author work in its current browser until it has been preserved privately. The software
does not delete these files using their age, a guessed PID, or a missing open-file result.

1. Identify the exact private project store used by the affected host. Preserve the
   displayed draft and record the save error. Do not reuse its credential or one-use
   bootstrap code for another host, and do not put credentials in a command log.
2. Arrange a maintenance window with every owner who can write that store. Gracefully
   stop all owning Practonaut hosts and their children, including any host in another
   terminal. Prevent supervisors, scripts and other agents from starting a writer or
   save. Never stop an unrelated process or another owner's host without coordination.
   If any possible writer cannot be accounted for, keep the store read-only and stop here.
3. Prove quiescence from the complete host/process inventory and disabled restart paths.
   Inspect actual processes and open files as corroboration. `lsof` alone is insufficient:
   a process may be between file opens or about to save. Neither elapsed time nor a PID
   in a malformed record proves that the store is free.
4. Before modifying anything, make a private backup of the exact store outside its
   managed directory. Preserve permissions and original bytes, including the lock and
   claims; record hashes, ownership and inode identity. The directory must remain 0700
   and files 0600, same-user, single-link, with no symlink ancestors. If these properties
   are unexpected, do not follow or remove the entry; investigate separately.
5. Only after quiescence is established, the operator may manually remove the exact
   inspected unproven lock or claim from the managed directory. Prefer moving each named
   file to the private backup so its original bytes remain available. Recheck its identity
   immediately before the action; if it changed, stop. Do not use wildcards, remove
   committed project files, or sweep unknown entries, pending files or another store.
   There is no automatic recovery command for this case.
6. Start exactly one host with fresh credentials and open its new link. Open a known saved
   project and verify its sources. Save, restart and reopen a small named draft, then
   compare the other committed files with the backup. A renewed busy/integrity error
   leaves the store read-only for further inspection; do not repeat removal blindly.

The operator establishes that no writer exists or can start before manual recovery;
the application continues to fail closed when it cannot establish ownership. This
procedure does not promise recovery from every filesystem failure or from corrupt
committed envelopes, and it does not authorize automatic deletion of crash residue.

## Exports

Player native/session export buttons use one current hash-bound envelope and are ordinary browser
downloads: the host returns the pair, the browser saves the files where the user's browser saves
downloads. Before enabling either download, the Player checks both byte hashes and compares
the pair's revision, state hash, world, seed, task and native digest with the current export.
It also compares every active action, parameter and step hash with the current log. Two paths
to the same end state cannot substitute for one another. The original file contents are
preserved. A matching native/session pair survives host restart and can be checked with
`check <native> --world <world> --pair <session>`. This verifies exact bytes, context, end state
and the independent session-history interpretation, without actor or execution-origin attestation.
Downloaded copies are the user's files and responsibility.
