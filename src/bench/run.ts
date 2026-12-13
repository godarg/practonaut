/**
 * `practonaut bench`: every run gets its own host, its own private run directory and a fresh agent
 * process. The agent's PRACTONAUT_HOME and working directory are the run's `agent/` subdirectory;
 * the judged artifacts are written next to it, into the run directory, after the agent has ended,
 * and replace whatever is there (a file the agent left under an artifact's name cannot block
 * judging). The agent reaches the session only through `practonaut mcp` (attach mode, session token
 * in a private file). Its output is opaque: the score comes from the host's history and from the
 * independent checker, started as a separate process after the agent ends.
 *
 * Every host loads the public world from its package bytes, which are hashed before the first run and
 * kept in memory; the world and the references are written to the bench folder only after the last
 * agent has ended (PADR-0036), so no agent finds them there while it runs.
 */
import { attribution, beginProbe, lostProbeJudgement, probeFile, probeSettings, processContext, storedProbe, type ReplayedProbe, type ScenarioProbe } from './scenario-bench.ts';
import { readScenario, sealCapture, transcript } from './scenario.ts';
import { replayBenchCapture } from './scenario-replay.ts';
import { definitionOf, presetSettings } from './presets/registry.ts';
import { configurePreset } from './presets/config.ts';
import { prepareClient, type Installation, type Launch } from './presets/client.ts';
import { collectRecord } from './presets/records.ts';
import { RuntimeError } from '../cli/runtime.ts';
import { cliText, getCliLanguage } from '../cli/messages.ts';
import { readableText } from '../cli/output.ts';
import { fill, TEXT } from './report-text.ts';
import { spawn } from 'node:child_process';
import { constants, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { arch, homedir, release } from 'node:os';
import { basename, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packWorld, readWorldPackage } from '../package/index.ts';
import { loadWorldPackage } from '../world/index.ts';
import { LIBRARIES, loadLibraryOf, type LibraryApp, type LibraryEntry } from '../library/index.ts';
import { bindNative, nativeOf } from './scenario-native.ts';
import { startHost, startScenarioProbe } from '../host/server.ts';
import { createScenarioController, createPracticeController, createPracticeSession, type PracticeSessionOptions } from '../host/session.ts';
import type { MirrorFactory } from '../host/mirror.ts';
import { CO_ACTOR_OUTCOMES } from '../host/protocol.ts';
import type { ActRequest, Actor, ControllerFactory, HostReply, MirrorMode, MutationReply, PracticeController, RunningHost } from '../host/protocol.ts';
import { ensurePrivateDirectory, isPrivateFile } from '../platform/private-fs.ts';
import { resolvedDataPaths } from '../platform/paths.ts';
import { checkInProcess, traceInProcess } from '../cli/runtime.ts';
import { PACKAGE_VERSION } from '../version.ts';
import { sha256Hex } from '../canonical/index.ts';
import type { CheckerVerdict, SessionData, World } from '../world/types.ts';
import type { TaskOracle } from '../authoring/from-scenes.ts';
import { analyseLengthForSeeds } from '../authoring/minimal-length.ts';
import { StdioMcpClient, type ClientCall, type McpServerEntry } from './mcp-client.ts';
import { coActorFaultOf, mutationCounts, MutationRecorder, normaliseCallLog, parseCallLog, parseMutations, readLogHead, RUN_EVIDENCE, timelineOf, MAX_LOG_BYTES } from './evidence.ts';
import { runOracle, runRandom } from './baselines.ts';
import { agentArguments, agentEnvironment, BENCH_PROMPT, clientOf, displayCommand, requestedBilling, requestedModelOf, vendorOf, type AgentSpec } from './agents.ts';
import { readClientEvidence, type ClientEvidence } from './client-evidence.ts';
import { apiKeySourceValue } from './parsers.ts';
import { identityCache, instanceIdentities } from './identity.ts';
import { MCP_TOOL_NAMES } from '../mcp/contracts.ts';
import { spawnable, windowsVariable } from '../platform/spawnable.ts';
import { processLedger, type BrowserLedger } from '../adapters/browser/ledger.ts';
import { BENCH_REFERENCES_FILE, BENCH_SCHEMA, BENCH_WORLD_FILE, BenchReportError, derivedPass, nativeFileName, presetIsolation, summarize, validateBenchReportV3, type AgentV3, type BenchReportV3, type BillingClass, type RunFailure, type SessionReportV3, type SessionRunV3 } from './report.ts';
import { assertReferencesFit, readAtMost, libraryBenchWorld, libraryReferences, referencesText, worldContentHash, worldFromPackage, type BenchReference, type BenchWorld } from './world.ts';
export { worldContentHash } from './world.ts';

export interface BenchOptions {
  agent: AgentSpec; tasks: string[]; seeds: number[]; repeats: number;
  timeoutSeconds: number; maxActions: number; mirrorRequested: 'auto' | 'required' | 'off'; mirror: MirrorMode;
  /** The world to bench (default: the bundled library) and the validated references of its tasks
   * (default for the library: its reference solutions; an own world has only those given). */
  world?: BenchWorld; references?: ReadonlyMap<string, BenchReference>;
  /** `--label`: stored in the report as given. */
  label?: string;
  /** `--checks`: checks allowed per run; with a task's own limit the smaller applies (PADR-0040). */
  checks?: number;
  /** `--stop-on-infra`: stop at the first infra_error run (a usage or rate limit, an API error, an
   * agent that ended without a tool call) and write the partial report (PADR-0040). */
  stopOnInfra?: boolean;
  /** Variables a preset agent gets although `withheldFromPreset` names them (`--keep-env`). */
  keepEnv?: readonly string[];
  /** Progress lines (stderr in the CLI). */
  progress?: (line: string) => void;
  /** Aborted on Ctrl+C, SIGTERM or SIGHUP: the running agent is stopped, its session closed, and the
   * report holds the runs that finished. */
  signal?: AbortSignal;
  /** A start guard for every client start (the project's release ledger, PADR-0042 decision 4):
   * consulted before an external agent's client starts, told when its run ends. */
  guard?: StartGuard;
  /** Test seam: the mirror each run's host starts instead of the registry's (the CLI never sets it). */
  mirrorFactory?: MirrorFactory;
}
/** What a start guard is told before a client starts. */
export interface StartRequest {
  bench: string; run: string; taskId: string; seed: number; repeat: number; agent: AgentSpec;
  /** The content hash of the benched world, and the task identity of the run's instance (PADR-0044
   * decision 3: the same on any world that poses the same task). */
  world: string; instance: string;
  /** The billing class the preset was set up for and the model its variable requests (PADR-0044 decision 5). */
  requested: BillingClass; model: string | null;
}
/**
 * The seam for the release ledger (PADR-0042 decision 4, PADR-0044 decision 8): `start` is awaited
 * before an external agent's client starts and before its run folder exists; when it throws, no client
 * starts and the bench stops there (the error is the bench's). `end` is awaited once that run has its
 * record, judged or not; a run cut short by a kill never reaches it, and when `end` throws the bench
 * stops at once without a report, its folder left for `--recover`. `recover` is told the runs a
 * recovered bench's folders prove (re-verified), before its report is written, and says which run-end
 * records it wrote and which starts stay void. Built-in agents start no client and are never passed to it.
 */
export interface StartGuard {
  start(request: StartRequest): Promise<number>;
  end(handle: number, run: SessionRunV3): Promise<void>;
  /** The outcomes the run-end records of a bench folder's runs state, by run id (for `--recover`). */
  recorded?(bench: string): Promise<ReadonlyMap<string, RecordedOutcome>>;
  recover?(bench: string, runs: readonly SessionRunV3[]): Promise<{ written: string[]; void: string[] }>;
}
/** How a run ended, as its run-end record states it. */
export interface RecordedOutcome { status: SessionRunV3['status']; failure: NonNullable<SessionRunV3['failure']> | null }
export interface RunCounters { observe: number; act: number; accepted: number; rejected: number; undoCalls: number; undos: number; resetCalls: number; resets: number; check: number; mutations: number }

/** Counts every host operation and refuses mutations beyond the action budget with a named error.
 * With a recorder, every act, undo and reset that reaches it is written to the run's mutation log
 * (PADR-0039): the action, the client the agent declared, accepted or rejected with the error code,
 * and the step and revision afterwards. The wrapped controller is the host's only session; this
 * changes nothing it decides. */
export function countingController(inner: PracticeController, counters: RunCounters, maxActions: number, recorder?: MutationRecorder): PracticeController {
  const exhausted = <T>(): HostReply<T> => ({ ok: false, error: { code: 'action_budget_exhausted', message: `This run's action budget (${maxActions} act, undo or reset calls) is used up` } });
  // A parallel refusal can finish between the owner's and the colleague's commits. Neither
  // record has reached us at that point. Linearise the refusal at the last complete pair.
  const position = () => {
    const now = inner.view();
    if (!now.schedule) return { step: now.step, revision: now.revision };
    const previous = recorder?.records.at(-1);
    return { step: previous?.step ?? 0, revision: previous?.revision ?? 0 };
  };
  const note = (op: 'act' | 'undo' | 'reset', reply: HostReply<MutationReply>, extra: { action?: ActRequest['action']; client?: string | null } = {}): void => {
    if (!recorder) return;
    if (reply.ok) {
      const { step, revision } = reply.value.view;
      recorder.record({ op, ...extra, outcome: 'accepted', position: () => ({ step, revision }) });
      const outcomes = reply.value[CO_ACTOR_OUTCOMES];
      if (outcomes) recorder.follow(outcomes);
      return;
    }
    recorder.record({ op, ...extra, outcome: 'rejected', code: reply.error.code, position });
  };
  const clientOf = (actor: Actor | undefined): string | null => actor?.kind === 'agent' ? actor.client : null;
  const controller: PracticeController = {
    view: () => { counters.observe++; return inner.view(); },
    act: async (request, context) => {
      counters.act++;
      const extra = { action: request.action, client: clientOf(request.actor) };
      if (counters.mutations >= maxActions) { counters.rejected++; const refused = exhausted<MutationReply>(); note('act', refused, extra); return refused; }
      counters.mutations++;
      const reply = await inner.act(request, context);
      if (reply.ok) counters.accepted++; else counters.rejected++;
      note('act', reply, extra);
      return reply;
    },
    undo: async (request, context) => {
      counters.undoCalls++;
      const extra = { client: clientOf(request.actor) };
      if (counters.mutations >= maxActions) { const refused = exhausted<MutationReply>(); note('undo', refused, extra); return refused; }
      counters.mutations++;
      const reply = await inner.undo(request, context); if (reply.ok) counters.undos++; note('undo', reply, extra); return reply;
    },
    reset: async (request, context) => {
      counters.resetCalls++;
      const extra = { client: clientOf(request.actor) };
      if (counters.mutations >= maxActions) { const refused = exhausted<MutationReply>(); note('reset', refused, extra); return refused; }
      counters.mutations++;
      const reply = await inner.reset(request, context); if (reply.ok) counters.resets++; note('reset', reply, extra); return reply;
    },
    // Every check is recorded host-side too (PADR-0040): `report --verify` counts a task's check
    // limit from these records, never from the agent's call log.
    check: async (request, context) => {
      counters.check++;
      const reply = await inner.check(request, context);
      recorder?.record({ op: 'check', client: null, outcome: reply.ok ? 'accepted' : 'rejected', ...(reply.ok ? {} : { code: reply.error.code }), position });
      return reply;
    },
    // Nothing to count: the bench host is single-task and refuses every variant and hint request.
    variant: (request, context) => inner.variant(request, context),
    hint: (request, context) => inner.hint(request, context),
    png: context => inner.png(context),
    export: (request, context, options) => inner.export(request, context, options),
    subscribe: listener => inner.subscribe(listener),
    close: deadline => inner.close(deadline),
  };
  return controller;
}

const CLI_ENTRY = fileURLToPath(new URL(`../cli/main.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url));
export function benchId(now = new Date()): string { return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') + '-' + randomBytes(2).toString('hex'); }

/** The bundled library as a bench/1 report names it: `report --verify` of a /1 report re-judges
 * against this (PADR-0030); /2 reports carry their own stored world. `contentHash` is the SHA-256 of
 * the world's canonical JSON. */
export async function libraryWorld(app: string = 'excalidraw'): Promise<{ world: World; entries: Map<string, LibraryEntry>; contentHash: string }> {
  // The library this Practonaut ships for an application (PADR-0049 decision 8.2); /1 reports name Excalidraw's.
  if (!Object.hasOwn(LIBRARIES, app)) throw new Error(`no bundled library for ${app}`);
  const library = LIBRARIES[app as LibraryApp];
  const world = loadWorldPackage(await readWorldPackage(await packWorld(library.worldDir)));
  return { world, entries: new Map(loadLibraryOf(library.app).library.tasks.map(entry => [entry.id, entry])), contentHash: worldContentHash(world) };
}

/** The public limits of the benched tasks that have them (PADR-0040), as a report records them. */
export function taskLimitsOf(world: World, tasks: readonly string[]): Array<{ taskId: string; actions?: number; checks?: number }> {
  return tasks.flatMap(taskId => { const limits = world.tasks.find(task => task.id === taskId)?.limits; return limits ? [{ taskId, ...limits }] : []; });
}

/** File names of a run's judged artifacts inside its run directory (`<bench>/<run-id>/`); `native` is
 * the Excalidraw adapter's (/1, /2), `nativeFile` names it per adapter (/3, PADR-0044 decision 1). */
export const RUN_ARTIFACTS = Object.freeze({ session: 'session.json', native: 'native.excalidraw', checker: 'checker.json' });
export const nativeFile = (adapterId: string): string => nativeFileName(adapterId);
/** The tool names Practonaut's bridge advertises to every bench agent (`toolchain.tools`). */
export const BRIDGE_TOOLS: readonly string[] = Object.freeze([...MCP_TOOL_NAMES]);
/** Writes a judged artifact through a fresh temporary file and a rename, so it replaces whatever the
 * agent may have left under that name; anything that is not a replaceable file fails the write. */
export async function writeRunArtifact(directory: string, name: string, text: string | Uint8Array): Promise<void> {
  const temporary = join(directory, `.${name}.${randomBytes(6).toString('hex')}.tmp`);
  try { await writeFile(temporary, text, { mode: 0o600, flag: 'wx' }); await rename(temporary, join(directory, name)); }
  catch (error) { await rm(temporary, { force: true }); throw error; }
}

// PADR-0046. Process status is a recovery hint, never a verdict. The agent's output and
// the independent checker cannot tell us whether the runner saw an exit or a deadline.
const PRESET_EXIT = 'preset-exit';
type JudgedStatus = Exclude<SessionRunV3['status'], 'infra_error'>;
function presetExitBinding(agent: AgentSpec, run: string, session: string, checker: string, evidence?: ClientEvidence): string {
  const identity = agent.kind === 'command' ? [agent.name, agent.command] : agent.name;
  return JSON.stringify([identity, run, sha256Hex(session), sha256Hex(checker), evidence?.stdout?.sha256 ?? null]);
}
function presetExitRecord(binding: string, status: JudgedStatus): string {
  return status + ' ' + sha256Hex(binding + status) + '\n';
}
async function recoverPresetExit(home: string, run: string, binding: string, known?: RecordedOutcome): Promise<JudgedStatus> {
  const path = join(home, PRESET_EXIT);
  const unsafe = () => new BenchReportError(`run ${run}: missing, unsafe or inconsistent ${PRESET_EXIT}. Restore the original folder and use the same agent and arguments`);
  const entry = await lstat(path).catch(() => null);
  if (!entry || !isPrivateFile(entry)) throw unsafe();
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await file.stat();
    if (!isPrivateFile(info) || info.dev !== entry.dev || info.ino !== entry.ino || info.size > 96) throw unsafe();
    const bytes = await readAtMost(file, 96);
    for (const status of ['completed', 'agent_failed', 'timeout'] as const) {
      if (bytes?.equals(Buffer.from(presetExitRecord(binding, status))) && (!known || known.status === status)) return status;
    }
    throw unsafe();
  } finally { await file.close(); }
}

/** The world the hosts run, loaded from the package bytes whose hash the report binds. */
async function benchedWorld(prepared: BenchWorld): Promise<{ world: World; bytes: Buffer; sha256: string }> {
  const bytes = Buffer.from(prepared.bytes), world = await worldFromPackage(bytes);
  if (worldContentHash(world) !== prepared.contentHash) throw new Error('the world package differs from the world prepared for the bench');
  return { world, bytes, sha256: sha256Hex(bytes) };
}
/** Writes the world beside the runs (after them, or before a scheduled probe's capture is sealed) and
 * reads it back: the stored bytes must be the bound ones. */
async function storeWorld(directory: string, bytes: Buffer, sha256: string): Promise<void> {
  await writeRunArtifact(directory, BENCH_WORLD_FILE, bytes);
  if (sha256Hex(await readFile(join(directory, BENCH_WORLD_FILE))) !== sha256) throw new Error('the stored world differs from the world the runs used');
}

/** A run note never spells out a local path: every absolute path is cut to its last component. */
export function scrubPaths(text: string): string {
  return text.replace(/(?:[A-Za-z]:)?[\\/](?:[^\s'"`\\/]+[\\/])+/g, '…/');
}
/** The note of a run that could not be judged: the error class and a path-free message. */
export function infraNote(error: unknown): string {
  if (!(error instanceof Error)) return 'infrastructure failure';
  return scrubPaths(`${(error as Error & { code?: string }).code ?? 'error'}: ${error.message}`).slice(0, 256);
}

/** Each live verdict has one attempt. Add only a fixed phase label to the checker's
 * bounded, translated runtime errors. An export failure is outside either check. */
async function checkRunArtifact(phase: 'session' | 'native', world: World, input: string, { seed, taskId }: { seed: number; taskId: string }): Promise<CheckerVerdict> {
  try {
    return await checkInProcess(world, input, phase === 'native' ? { seed, taskId, reading: 'own-export' } : { seed, taskId });
  } catch (error) {
    if (!(error instanceof RuntimeError)) throw error;
    throw new RuntimeError(error.code, `[${phase}] ${error.message}`);
  }
}

/** The note of a run that could not be judged while the process's browser budget refused a start
 * during it — its host's mirror, or a recovery's replacement that left the session without one
 * (PADR-0050): it names `browser_budget_exhausted`, so the bench counts the run as lost to the budget. */
export function budgetNote(note: string | undefined): string {
  if (note?.startsWith('browser_budget_exhausted')) return note;
  return `browser_budget_exhausted: a browser start was refused during the run; ${note ?? 'infra_error'}`.slice(0, 256);
}

/** A run that could not be judged while the ledger refused a start names the budget in its note. */
export function budgetOutcome<O extends { status: string; note?: string }>(outcome: O, refusedBefore: number, ledger: Pick<BrowserLedger, 'refusals'> = processLedger): O {
  return outcome.status === 'infra_error' && ledger.refusals > refusedBefore ? { ...outcome, note: budgetNote(outcome.note) } : outcome;
}

/** Agent processes that are running now, each with its run folder's id file; a forced stop (second
 * Ctrl+C) ends their groups (trees) and removes the id file of each whose end it proves. */
const runningAgents = new Map<number, string>();
/** The running agent's id in the run folder (`--recover` reads it): its process id (its process
 * group's on POSIX) and when the bench started it. */
const AGENT_PID_FILE = 'agent.pid';
/** What a run folder records of its agent. `spawnedAt` is the bench's clock just before it started
 * the agent and `spawnMs` how long the start took; both are null in an id file of an earlier bench,
 * which held the bare process id. */
export interface AgentRecord { pid: number; spawnedAt: number | null; spawnMs: number | null }
export function formatAgentRecord(record: { pid: number; spawnedAt: number; spawnMs: number }): string {
  return `${JSON.stringify({ pid: record.pid, spawnedAt: record.spawnedAt, spawnMs: record.spawnMs })}\n`;
}
/** Reads an id file: the bench's JSON record, or an earlier bench's bare process id; null when it holds neither. */
export function parseAgentRecord(text: string | null): AgentRecord | null {
  if (text === null) return null;
  const trimmed = text.trim();
  if (/^\d+$/.test(trimmed)) { const pid = Number(trimmed); return Number.isSafeInteger(pid) && pid > 0 ? { pid, spawnedAt: null, spawnMs: null } : null; }
  try {
    const value = JSON.parse(trimmed) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const { pid, spawnedAt, spawnMs } = value as Record<string, unknown>;
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return null;
    const time = (field: unknown): number | null => typeof field === 'number' && Number.isSafeInteger(field) && field >= 0 ? field : null;
    return { pid, spawnedAt: time(spawnedAt), spawnMs: time(spawnMs) };
  } catch { return null; }
}
/** Whether a process (POSIX: anything of the process group) with this id exists; an access-denied
 * probe counts as existing. It says nothing about which process holds the id: Windows gives the id of
 * an ended process to the next one, and a bench killed before it saw its agent end leaves the id file. */
function agentAlive(pid: number, platform: NodeJS.Platform = process.platform): boolean {
  try { process.kill(platform === 'win32' ? pid : -pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
/** How far a process's creation time may lie outside the bench's own record of the start (`spawnedAt`
 * to `spawnedAt + spawnMs`): both are read from the same system clock, whose steps are about 16 ms on
 * Windows. A second covers that and a clock correction during the start; a process Windows later gives
 * the same id to was created after the agent had ended. */
export const SPAWN_TOLERANCE_MS = 1_000;
/** How long the creation-time query may take: Windows PowerShell starts cold. */
export const IDENTITY_QUERY_MS = 15_000;
/** How recovery asks the system about a recorded process. */
export interface AgentProbe {
  alive: (pid: number, platform: NodeJS.Platform) => boolean;
  /** Windows: the process's creation time (ms since the epoch), 'gone' when the system's process list
   * was read and holds no process with the id, null when it could not be found out. */
  creationTime: (pid: number) => Promise<number | 'gone' | null>;
}
/** The fixed prefix of the identity query's one answer line; any other output is no answer. */
export const IDENTITY_ANSWER = 'practonaut-identity';
/**
 * The Windows query of a process's creation time: Windows PowerShell from the system root (never
 * looked up on PATH) asks .NET's Process.GetProcessById. Fail-closed: every error stops the script
 * (ErrorActionPreference Stop) and exits 3, except the one GetProcessById documents for an id that
 * is not in the process list it has read (exactly ArgumentException), which answers `gone`. The
 * creation time is a UTC FILETIME (StartTime.ToFileTimeUtc: the local time .NET makes of the
 * system's FILETIME keeps its daylight-saving flag, so the round trip is exact, also in the repeated
 * hour). Null without a system root or for an id outside Windows' range.
 */
export function creationTimeQuery(pid: number, env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] } | null {
  const root = windowsVariable(env, 'SystemRoot');
  if (!root || !Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return null;
  const script = [
    `$ErrorActionPreference = 'Stop'`,
    `try { $p = [System.Diagnostics.Process]::GetProcessById(${pid}) } catch { $e = $_.Exception; if ($e -is [System.Management.Automation.MethodInvocationException]) { $e = $e.InnerException }; if ($null -ne $e -and $e.GetType() -eq [System.ArgumentException]) { '${IDENTITY_ANSWER} gone'; exit 0 }; exit 3 }`,
    `try { $t = $p.StartTime.ToFileTimeUtc() } catch { exit 3 }`,
    `'${IDENTITY_ANSWER} start ' + $t; exit 0`,
  ].join('; ');
  return { command: win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script] };
}
/** 100-ns intervals from 1601-01-01 (FILETIME's epoch) to 1970-01-01 UTC. */
const FILETIME_UNIX_EPOCH = 116_444_736_000_000_000n;
/** The query's answer, read strictly: exactly one line `practonaut-identity start <FILETIME>` (a
 * creation time in ms since the epoch) or `practonaut-identity gone`; anything else is null. */
export function parseCreationTime(stdout: string | null): number | 'gone' | null {
  if (stdout === null) return null;
  const match = /^\uFEFF?practonaut-identity (?:(gone)|start (\d{1,20}))\r?\n?$/.exec(stdout);
  if (!match) return null;
  if (match[1]) return 'gone';
  const ticks = BigInt(match[2]!);
  if (ticks < FILETIME_UNIX_EPOCH) return null;
  const ms = Number((ticks - FILETIME_UNIX_EPOCH) / 10_000n);
  return Number.isSafeInteger(ms) ? ms : null;
}
function captureBounded(command: string, args: string[], limitMs: number): Promise<string | null> {
  return new Promise(resolve => {
    let out = '', done = false;
    const end = (value: string | null): void => { if (!done) { done = true; clearTimeout(timer); resolve(value); } };
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const timer = setTimeout(() => { child.kill(); end(null); }, limitMs);
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => { if (out.length < 256) out += chunk; });
    child.once('error', () => end(null));
    child.once('close', code => end(code === 0 ? out : null));
  });
}
/** Runs an identity query within its bound: its answer only when it exits 0 with one well-formed
 * line; a failed start, another exit status, a timeout or other output is null (not known). */
export async function queryCreationTime(query: { command: string; args: string[] } | null, limitMs: number = IDENTITY_QUERY_MS): Promise<number | 'gone' | null> {
  return query ? parseCreationTime(await captureBounded(query.command, query.args, limitMs)) : null;
}
const SYSTEM_PROBE: AgentProbe = {
  alive: agentAlive,
  creationTime: pid => queryCreationTime(creationTimeQuery(pid)),
};
/** Whether the agent a run folder records may still run: 'ended', 'runs' (POSIX: its group has a
 * process; Windows: the process with its id was created when the bench started the agent), or
 * 'unknown' (Windows: a process has its id, and whether it is the agent could not be found out). */
export async function agentState(record: AgentRecord, platform: NodeJS.Platform = process.platform, probe: AgentProbe = SYSTEM_PROBE): Promise<'ended' | 'runs' | 'unknown'> {
  if (!probe.alive(record.pid, platform)) return 'ended';
  if (platform !== 'win32') return 'runs';
  if (record.spawnedAt === null) return 'unknown';
  const created = await probe.creationTime(record.pid).catch(() => null);
  if (created === 'gone') return 'ended';
  if (created === null) return 'unknown';
  const from = record.spawnedAt - SPAWN_TOLERANCE_MS, to = record.spawnedAt + (record.spawnMs ?? 0) + SPAWN_TOLERANCE_MS;
  return created >= from && created <= to ? 'runs' : 'ended';
}
/** How a person ends an agent and everything it started: its process group, on Windows its tree. */
export function agentEndCommand(pid: number, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `taskkill /F /T /PID ${pid}` : `kill -9 -${pid}`;
}
/** Recovery's refusal while the agent a run folder records still runs (on Windows: its identity is confirmed). */
export function agentStillRuns(runId: string, pid: number, platform: NodeJS.Platform = process.platform): string {
  return `run ${runId}: its agent (process ${pid}) still runs; end it and its ${platform === 'win32' ? 'process tree' : 'process group'} (${agentEndCommand(pid, platform)}) and recover again`;
}
/** Recovery's refusal when a process has the agent's id and whether it is the agent is not known: no
 * command that ends it (it may be another program), only what to check. */
export function agentMayRun(runId: string, record: AgentRecord): string {
  const started = record.spawnedAt === null ? 'its start time is not recorded (the folder was written by an earlier Practonaut)' : `the bench started it at ${new Date(record.spawnedAt).toISOString()}, and the process's start time could not be read`;
  return `run ${runId}: process ${record.pid} runs, and whether it is this run's agent is not known (${started}); check in Task Manager (Details, with the Command line column) whether process ${record.pid} is the agent; if it is, end it and what it started, if it is another program, delete ${AGENT_PID_FILE} in the run folder ${runId}; then recover again`;
}
/** Recovery's check of a run folder's id file: the refusal, or null when no agent of it runs. */
export async function agentRecoveryRefusal(runId: string, text: string | null, platform: NodeJS.Platform = process.platform, probe: AgentProbe = SYSTEM_PROBE): Promise<string | null> {
  const record = parseAgentRecord(text);
  if (record === null) return null;
  const state = await agentState(record, platform, probe);
  return state === 'ended' ? null : state === 'runs' ? agentStillRuns(runId, record.pid, platform) : agentMayRun(runId, record);
}
export interface ExitedAgentDeps { killTree: (pid: number, signal: NodeJS.Signals, platform: NodeJS.Platform) => Promise<boolean>; remove: (path: string) => Promise<void> }
const removeFile = (path: string): Promise<void> => rm(path, { force: true }).catch(() => {});
const EXITED_AGENT: ExitedAgentDeps = { killTree: (pid, signal, platform) => killProcessTree(pid, signal, platform), remove: removeFile };
/**
 * After the bench has seen its agent's own process exit: whether what `--recover` checks has ended,
 * and then its id file is removed. POSIX: the rest of the agent's process group is killed and probed
 * within the bound (a group id is not reused while the group has a process); an unproven end keeps the
 * file. Windows: nothing is signalled, as the exited process's id is free for Windows to give to
 * another process; the agent's own process has ended. Its children ended with it only where libuv's
 * job object holds them: a grandchild the agent started breaks away from it and is not reached.
 */
export async function settleExitedAgent(pid: number, pidFile: string, platform: NodeJS.Platform = process.platform, deps: Partial<ExitedAgentDeps> = {}): Promise<boolean> {
  const { killTree, remove } = { ...EXITED_AGENT, ...deps };
  const ended = platform === 'win32' ? true : await killTree(pid, 'SIGKILL', platform);
  if (ended) await remove(pidFile);
  return ended;
}
/** A forced stop (second Ctrl+C) ends the running agents' groups (trees; their exit was not seen, so
 * each id still names the bench's agent) and resolves once their end is proven or the bound has
 * passed, each proven end's id file removed: whether every one of them is proven ended. */
export async function killRunningAgents(agents: ReadonlyMap<number, string> = runningAgents, platform: NodeJS.Platform = process.platform, deps: Partial<ExitedAgentDeps> = {}): Promise<boolean> {
  const { killTree, remove } = { ...EXITED_AGENT, ...deps };
  const ended = await Promise.all([...agents].map(async ([pid, pidFile]) => {
    const proven = await killTree(pid, 'SIGKILL', platform);
    if (proven) await remove(pidFile);
    return proven;
  }));
  return ended.every(Boolean);
}

export function verdictOf(verdict: CheckerVerdict, taskId: string): { passed: boolean; errorClasses: string[] } {
  const task = verdict.tasks.find(value => value.taskId === taskId);
  return { passed: verdict.passed && task?.passed === true, errorClasses: (task?.errors ?? []).map(error => error.id).slice(0, 64) };
}

interface AgentOutcome { status: SessionRunV3['status'] | 'interrupted'; exitCode: number | null; note?: string; stdout?: string; failure?: RunFailure }
/** A failure the runner itself decided (no parser, no client code, unknown model work). */
const runnerFailure = (reason: Extract<RunFailure['reason'], 'no_tool_call' | 'interrupted' | 'runner' | 'co_actor_fault' | 'evidence_incomplete'>): RunFailure => ({ reason, parser: null, code: null, beforeModelWork: null });
/** How a run's note names a client failure; the gate reads the first two (rejected by the client). */
export const CLIENT_FAILURE_WORDS = Object.freeze({ usage_limit: 'a usage or rate limit', auth: 'an authentication or billing error', api_error: 'an API error' });
/** An external run the client's own stream marks as an infrastructure error: not judged. */
class ClientInfraError extends Error { readonly outcome: AgentOutcome; constructor(outcome: AgentOutcome) { super(outcome.note ?? "infra_error"); this.outcome = outcome; } }

/** How long ending an agent's process tree may take before the bench says it is not proven. */
export const TREE_END_MS = 5_000;
/** taskkill from the system root, as `spawnable` takes cmd.exe: a bare name would be looked up on
 * PATH (the bench's own, which may name another `taskkill`). */
export function taskkillCommand(env: NodeJS.ProcessEnv = process.env): string {
  const root = windowsVariable(env, 'SystemRoot');
  return root ? win32.join(root, 'System32', 'taskkill.exe') : 'taskkill.exe';
}
/** taskkill's exit statuses that count as the agent's end: ended (0), or no such process (128). */
const TASKKILL_ENDED = new Set([0, 128]);
export interface TreeKillDeps {
  /** Runs a command to its end; its exit status, or null when it could not start or did not end within `limitMs` (it is then killed). */
  run: (command: string, args: string[], limitMs: number) => Promise<number | null>;
  kill: (pid: number, signal: NodeJS.Signals | 0) => void;
  wait: (ms: number) => Promise<void>;
  env: NodeJS.ProcessEnv;
  limitMs: number;
}
function runBounded(command: string, args: string[], limitMs: number): Promise<number | null> {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => { child.kill(); resolve(null); }, limitMs);
    child.once('error', () => { clearTimeout(timer); resolve(null); });
    child.once('exit', code => { clearTimeout(timer); resolve(code); });
  });
}
const TREE_KILL: TreeKillDeps = { run: runBounded, kill: (pid, signal) => { process.kill(pid, signal); }, wait: ms => new Promise(resolve => { setTimeout(resolve, ms); }), env: process.env, limitMs: TREE_END_MS };

/**
 * Ends an agent and everything it started, and resolves whether that end is proven. POSIX: the
 * agent leads its own process group (spawned detached), so the signal goes to the group; after
 * SIGKILL the group is probed until no process of it is left, within the bound. Windows has no
 * process groups; `taskkill /T /F` (from the system root) ends the process tree reachable from the
 * agent's process, and the bench waits for it within the bound: a taskkill not awaited is in the
 * bench's own job (libuv ends a parent's children with it), so it would die with a bench that exits
 * next. Only for an agent whose exit the bench has not seen: its process is then still held, so its id
 * names no other process. A child whose parent has already exited is not part of the tree taskkill
 * finds. A SIGTERM on POSIX only asks.
 */
export async function killProcessTree(pid: number | undefined, signal: NodeJS.Signals, platform: NodeJS.Platform = process.platform, deps: Partial<TreeKillDeps> = {}): Promise<boolean> {
  if (pid === undefined) return true;
  const { run, kill, wait, env, limitMs } = { ...TREE_KILL, ...deps };
  if (platform === 'win32') {
    const status = await run(taskkillCommand(env), ['/pid', String(pid), '/T', '/F'], limitMs).catch(() => null);
    return status !== null && TASKKILL_ENDED.has(status);
  }
  const gone = (signalled: NodeJS.Signals | 0): boolean => {
    try { kill(-pid, signalled); return false; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
  };
  if (gone(signal)) return true;
  if (signal !== 'SIGKILL') return false;
  for (let waited = 0; waited < limitMs; waited += 20) {
    await wait(20);
    if (gone(0)) return true;
  }
  return false;
}

async function runExternal(argv: string[], cwd: string, env: NodeJS.ProcessEnv, logs: string, deadlineMs: number, signal?: AbortSignal, onUnproven?: (pid: number) => void): Promise<AgentOutcome> {
  const stdout = await open(join(logs, 'agent.stdout'), 'w', 0o600), stderr = await open(join(logs, 'agent.stderr'), 'w', 0o600);
  try {
    return await new Promise<AgentOutcome>(resolve => {
      if (signal?.aborted) { resolve({ status: 'interrupted', exitCode: null }); return; }
      const posix = process.platform !== 'win32';
      const { command, args, windowsVerbatimArguments } = spawnable(argv, process.platform, env);
      const spawnedAt = Date.now();
      const child = spawn(command, args, { cwd, env, stdio: ['pipe', stdout.fd, stderr.fd], detached: posix, windowsHide: true, ...(windowsVerbatimArguments ? { windowsVerbatimArguments } : {}) });
      const spawnMs = Math.max(0, Date.now() - spawnedAt), pidFile = join(logs, AGENT_PID_FILE);
      if (child.pid !== undefined) runningAgents.set(child.pid, pidFile);
      // Beside the run's logs: `bench --recover` refuses while the agent of a killed bench still runs.
      // The start time lets it tell the agent from a process Windows later gave the same id.
      if (child.pid !== undefined) try { writeFileSync(pidFile, formatAgentRecord({ pid: child.pid, spawnedAt, spawnMs }), { mode: 0o600 }); } catch { /* recovery then cannot tell */ }
      let timedOut = false, interrupted = false, settled = false, exited = false, hardKill: ReturnType<typeof setTimeout> | undefined;
      const stop = (): void => { void killProcessTree(child.pid, 'SIGTERM'); hardKill = setTimeout(() => { void killProcessTree(child.pid, 'SIGKILL'); }, 3_000); hardKill.unref(); };
      const timer = setTimeout(() => { timedOut = true; stop(); }, deadlineMs);
      const onAbort = (): void => { if (settled || exited) return; interrupted = true; stop(); };
      signal?.addEventListener('abort', onAbort, { once: true });
      const finish = (outcome: AgentOutcome): void => { if (settled) return; settled = true; if (child.pid !== undefined) runningAgents.delete(child.pid); clearTimeout(timer); clearTimeout(hardKill); signal?.removeEventListener('abort', onAbort); resolve(outcome); };
      child.once('error', () => finish({ status: 'agent_failed', exitCode: null, note: `agent command could not start: ${argv[0]}` }));
      // The agent's exit does not end what it started. POSIX: the rest of its group goes too, and the
      // run ends once that end is proven or its bound has passed (an unproven end is said). Windows:
      // the exited process's id is free for reuse, so nothing is signalled (settleExitedAgent). The
      // deadline, an interrupt and on Windows a forced stop no longer signal a process whose exit was seen.
      child.once('exit', code => {
        exited = true; clearTimeout(timer); clearTimeout(hardKill);
        if (!posix && child.pid !== undefined) runningAgents.delete(child.pid);
        const outcome: AgentOutcome = interrupted ? { status: 'interrupted', exitCode: code } : timedOut ? { status: 'timeout', exitCode: code } : { status: code === 0 ? 'completed' : 'agent_failed', exitCode: code };
        if (child.pid === undefined) { finish(outcome); return; }
        const pid = child.pid;
        void settleExitedAgent(pid, pidFile).then(ended => {
          if (!ended) onUnproven?.(pid);
          finish(outcome);
        });
      });
      child.stdin!.on('error', () => { /* the agent may not read stdin */ });
      child.stdin!.end(BENCH_PROMPT + '\n');
    });
  } finally { await stdout.close(); await stderr.close(); }
}

async function runBuiltin(spec: Extract<AgentSpec, { kind: 'builtin' }>, entry: McpServerEntry, context: { cwd: string; env: NodeJS.ProcessEnv; world: World; seed: number; oracle: Pick<TaskOracle, 'steps'> | undefined; maxActions: number; deadlineMs: number; randomSeed: number; signal?: AbortSignal; calls: ClientCall[] }): Promise<AgentOutcome> {
  let client: StdioMcpClient | undefined; let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    client = await StdioMcpClient.start(entry, { cwd: context.cwd, env: context.env });
    const baseline = { client, world: context.world, seed: context.seed, oracle: context.oracle, maxActions: context.maxActions, randomSeed: context.randomSeed, deadline: Date.now() + context.deadlineMs };
    const work = spec.name === 'oracle' ? runOracle(baseline) : runRandom(baseline);
    const timeout = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), context.deadlineMs); });
    const interrupted = new Promise<'interrupted'>(resolve => { if (context.signal?.aborted) resolve('interrupted'); context.signal?.addEventListener('abort', () => resolve('interrupted'), { once: true }); });
    const result = await Promise.race([work, timeout, interrupted]);
    if (result === 'timeout') return { status: 'timeout', exitCode: null };
    if (result === 'interrupted') return { status: 'interrupted', exitCode: null };
    return { status: 'completed', exitCode: 0, ...(result.note ? { note: result.note } : {}) };
  } catch (error) {
    return { status: 'agent_failed', exitCode: null, note: (error instanceof Error ? error.message : 'baseline failed').slice(0, 200) };
  } finally { clearTimeout(timer); await client?.close().catch(() => {}); if (client) context.calls.push(...client.calls); }
}


/** The run's evidence beside its judged artifacts (PADR-0039): the normalised call log (with the
 * bench client's round trips for built-in agents) and the mutation log, each bound by hash. */
async function writeRunLogs(home: string, recorder: MutationRecorder, clientCalls: readonly ClientCall[] | undefined): Promise<NonNullable<SessionRunV3['logs']>> {
  const mutations = recorder.text();
  await writeRunArtifact(home, RUN_EVIDENCE.mutations, mutations);
  // The bridge's own file stays as it wrote it; its first MAX_LOG_BYTES are normalised, and every line
  // beyond what is kept is counted (`omitted`).
  const raw = await readLogHead(join(home, RUN_EVIDENCE.bridgeCalls), MAX_LOG_BYTES);
  let calls: NonNullable<SessionRunV3['logs']>['calls'] = null;
  if (raw !== null) {
    const normalised = normaliseCallLog(raw.text, clientCalls, raw.unreadLines);
    await writeRunArtifact(home, RUN_EVIDENCE.calls, normalised.text);
    calls = { sha256: sha256Hex(normalised.text), entries: normalised.records.length, dropped: normalised.dropped, omitted: normalised.omitted, ...(raw.countCapped ? { omittedAtLeast: true as const } : {}), clientTiming: normalised.records.some(record => record.clientMs !== null) };
  }
  return { calls, mutations: { sha256: sha256Hex(mutations), entries: recorder.records.length, omitted: recorder.omitted } };
}

/** The real engine's picture of the final board (mirror only, best effort) and the checker's
 * condition trace of the run (PADR-0039). Neither changes the verdict: a picture that cannot be taken
 * or written is null; a trace that cannot be made is null with its error code, and so is a trace whose
 * mutation log was not written (`log_unwritten`): a trace is only ever bound beside the log it follows. */
async function pictureAndTrace(home: string, world: World, item: { taskId: string; seed: number }, sessionText: string, revision: number, recorder: MutationRecorder, inner: PracticeController, mirror: MirrorMode, logWritten: boolean): Promise<{ trace: string | null; traceError?: string; board: string | null }> {
  let board: string | null = null;
  if (mirror === 'required') {
    const pictured = await inner.export({ expectedRevision: revision }, undefined, { picture: true }).catch(() => undefined);
    if (pictured?.ok && pictured.value.picture) {
      try { await writeRunArtifact(home, RUN_EVIDENCE.board, pictured.value.picture.utf8); board = sha256Hex(pictured.value.picture.utf8); } catch { board = null; }
    }
  }
  if (!logWritten) return { trace: null, traceError: 'log_unwritten', board };
  const timeline = timelineOf(recorder.records, recorder.omitted, recorder.format === 'v3');
  if ('reason' in timeline) return { trace: null, traceError: timeline.reason, board };
  try {
    const text = JSON.stringify(await traceInProcess(world, sessionText, timeline.timeline, { seed: item.seed, taskId: item.taskId })) + '\n';
    await writeRunArtifact(home, RUN_EVIDENCE.trace, text);
    return { trace: sha256Hex(text), board };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { trace: null, traceError: typeof code === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(code) ? code : 'checker_invalid', board };
  }
}

/** What the report's agent fields take from the runs: each from the first run that reports it, on its
 * own (PADR-0044 decision 5). */
interface Reported { model: string | null; apiKeySource: string | null; version: string | null }
function noteReported(reported: Reported, evidence: ClientEvidence): void {
  reported.model ??= evidence.init.model;
  reported.apiKeySource ??= evidence.init.apiKeySource;
  reported.version ??= evidence.init.version;
}
/** The failure of a run the client's own stream marks as an infrastructure error (decision 9). */
const parsedFailure = (failure: NonNullable<ClientEvidence['failure']>): RunFailure => ({ reason: failure.reason, parser: failure.parser, code: failure.code, beforeModelWork: failure.beforeModelWork });

/** Runs the planned task × seed × repeat grid and returns a validated `practonaut.bench/3` report at
 * session level (`null` when it was interrupted before the first run finished). */
export async function runBench(options: BenchOptions, probe?: ScenarioProbe): Promise<{ report: SessionReportV3 | null; directory: string; interrupted: boolean; planned: number; refused?: Error }> {
  if (options.agent.kind === 'preset') {
    const { agent } = options;
    options = { ...options, agent: configurePreset(agent, agent.model, agent.endpoint, options.keepEnv ?? []) };
  }
  const prepared = options.world ?? await libraryBenchWorld();
  const references: ReadonlyMap<string, BenchReference> = options.references ?? (prepared.source === 'library' ? libraryReferences(options.tasks) : new Map());
  for (const task of options.tasks) if (!prepared.world.tasks.some(value => value.id === task)) throw new Error(`unknown task ${task} in world ${prepared.world.id}`);
  for (const taskId of references.keys()) if (!options.tasks.includes(taskId)) throw new Error(`reference for task ${taskId}, which is not benched`);
  if (options.agent.kind === 'builtin' && options.agent.name === 'oracle') for (const task of options.tasks) if (!references.has(task)) throw new Error(`the oracle agent needs a reference for task ${task}`);
  // Refused before the first run: references that `report --verify` would not read back.
  const referencesFile = references.size ? referencesText(references, options.tasks) : null;
  if (referencesFile !== null) assertReferencesFit(referencesFile);
  // The hosts load the world from these bytes. They reach the bench folder after the runs, or, for a
  // scheduled probe, as soon as its agent has ended and before its capture is sealed.
  const { world, bytes: worldBytes, sha256: worldSha256, scenario } = probe
    ? await beginProbe(options, probe, false) : { ...await benchedWorld(prepared), scenario: undefined };
  const paths = await resolvedDataPaths(), id = benchId(), directory = join(paths.home, 'bench', id);
  await ensurePrivateDirectory(join(paths.home, 'bench'));
  await mkdir(directory, { mode: 0o700 });
  const plan = options.tasks.flatMap(taskId => options.seeds.flatMap(seed => Array.from({ length: options.repeats }, (_, index) => ({ taskId, seed, repeat: index + 1 }))));
  const runs: SessionRunV3[] = []; let interrupted = false; let stopped: { run: string; remaining: string[] } | undefined;
  const reported: Reported = { model: null, apiKeySource: null, version: null }, external = options.agent.kind !== 'builtin';
  // The environment every agent of this bench starts with (also what its model variable reads).
  const agentEnv = agentEnvironment(options.agent, process.env, options.keepEnv).env;
  const requested = { requested: requestedBilling(options.agent, options.keepEnv).class, model: requestedModelOf(options.agent, agentEnv).value };
  let refused: Error | undefined;
  const identityOf = identityCache(world);
  const preset = definitionOf(options.agent);
  let installation: Installation | undefined;
  let probeAnchor: string | null = null;
  let completedRevision: number | undefined;
  for (const [index, item] of plan.entries()) {
    if (interrupted || options.signal?.aborted) { interrupted = true; break; }
    const reference = references.get(item.taskId), runId = `${item.taskId}-s${item.seed}-r${item.repeat}`;
    // The guard decides before the client starts and before the run folder exists; a refusal ends the
    // bench here, with the runs that finished (PADR-0042 decision 4: refused before the client starts).
    let handle: number | undefined;
    if (options.guard && external) {
      try { handle = await options.guard.start({ bench: id, run: runId, taskId: item.taskId, seed: item.seed, repeat: item.repeat, agent: options.agent, world: prepared.contentHash, instance: identityOf(item.taskId, item.seed), ...requested }); }
      catch (error) { refused = error instanceof Error ? error : new Error(String(error)); interrupted = true; break; }
    }
    const home = join(directory, runId), agentDirectory = join(home, 'agent');
    await ensurePrivateDirectory(agentDirectory);
    const counters: RunCounters = { observe: 0, act: 0, accepted: 0, rejected: 0, undoCalls: 0, undos: 0, resetCalls: 0, resets: 0, check: 0, mutations: 0 };
    const recorder = new MutationRecorder('v3'), clientCalls: ClientCall[] = [];
    let inner: PracticeController | undefined; let host: RunningHost | undefined;
    const factory: ControllerFactory = async (value, settings) => {
      inner = scenario ? await createScenarioController(scenario.source, (settings ?? {}) as PracticeSessionOptions)
        : options.mirrorFactory ? await createPracticeController(value, (settings ?? {}) as PracticeSessionOptions, options.mirrorFactory) : await createPracticeSession(value, (settings ?? {}) as PracticeSessionOptions);
      return countingController(inner, counters, options.maxActions, recorder);
    };
    let owner: Awaited<ReturnType<typeof startScenarioProbe>> | undefined;
    let ownNative: string | undefined;
    let captured: ReplayedProbe = null, anchor: string | null = null;
    let outcome: AgentOutcome; let checker: SessionRunV3['checker'] = null; let artifacts: SessionRunV3['artifacts']; let wallMs = 0; let finalActions = 0;
    let launch: Launch | undefined, presetRefusal: RuntimeError | undefined;
    let pendingChecker: string | undefined, hostClosed = false;
    let evidence: ClientEvidence | undefined; let logs: SessionRunV3['logs']; let logsTried = false;
    const refusedBefore = processLedger.refusals;
    try {
      // A bench host publishes only the run's own task (and refuses every task or variant change, so
      // the judged session keeps the run's seed, and every hint, which nothing here would count),
      // without task-list facts: no reference length of any task is the agent's to see.
      const settings = { seed: item.seed, taskId: item.taskId, tokenDirectory: join(home, 'host'),
        ...(options.checks !== undefined ? { checks: options.checks } : {}) };
      if (scenario && probe?.ownExport) {
        owner = await startScenarioProbe(scenario.source, settings, session => {
          inner = session;
          return countingController(session, counters, options.maxActions, recorder);
        }, options.mirrorFactory);
        host = owner.host;
      } else {
        host = await startHost(world, { ...settings, mirror: options.mirror, singleTask: true, taskInfo: {}, controllerFactory: factory });
      }
      // The agent gets the attach-mode bridge: origin and token-file path, never the token value.
      // The bridge's call log goes into the run folder, outside the agent's own folder (PADR-0039).
      const entry: McpServerEntry = { command: process.execPath, args: [CLI_ENTRY, 'mcp', '--host', host.origin, '--token-file', host.tokenFile, '--call-log', join(home, RUN_EVIDENCE.bridgeCalls)], env: { PRACTONAUT_HOME: agentDirectory } };
      const configPath = join(agentDirectory, 'mcp.json');
      await writeFile(configPath, JSON.stringify({ mcpServers: { practonaut: { type: 'stdio', ...entry } } }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      // The agent's data folder is its own subdirectory, not the run directory the artifacts go to.
      // A preset gets no provider API keys or billing switches unless kept by name (PADR-0034).
      const env: NodeJS.ProcessEnv = { ...agentEnv, PRACTONAUT_HOME: agentDirectory };
      for (const name of ['PRACTONAUT_HOST', 'PRACTONAUT_TOKEN_FILE', 'PRACTONAUT_SESSION_TOKEN']) delete env[name];
      const started = performance.now(), deadlineMs = options.timeoutSeconds * 1000;
      // The oracle baseline plays the reference through MCP actions; the reference itself never
      // reaches the host, the bridge or the agent's folder.
      if (options.agent.kind === 'builtin') outcome = await runBuiltin(options.agent, entry, { cwd: agentDirectory, env, world, seed: item.seed, oracle: reference, maxActions: options.maxActions, deadlineMs, randomSeed: (item.seed * 1_000_003 + item.repeat * 7919 + index) >>> 0, calls: clientCalls, ...(options.signal ? { signal: options.signal } : {}) });
      else {
        const argv = agentArguments(options.agent.command, { mcpConfig: configPath, prompt: BENCH_PROMPT });
        if (preset) {
          launch = await prepareClient({ agent: options.agent, run: home, data: paths.home, env, entry, tools: BRIDGE_TOOLS, argv, kill: killProcessTree,
            ...(options.signal ? { signal: options.signal } : {}), ...(installation ? { previous: installation } : {}) });
          installation = launch.installation;
        }
        outcome = await runExternal(launch?.argv ?? argv, agentDirectory, env, home, deadlineMs, options.signal,
          pid => options.progress?.(`${runId}: the end of its agent's process group is not proven within ${TREE_END_MS / 1000} s; end what is left with ${agentEndCommand(pid)} (${AGENT_PID_FILE} stays, and --recover checks it)`));
        // The agent has ended: its stdout is bound by hash and read by the preset's parser — the
        // model, apiKeySource and version it reports, its own figures (self-reported, PADR-0039), the
        // tools its client offered (isolation evidence) and its own failure reports (PADR-0044).
        evidence = await readClientEvidence(options.agent, join(home, 'agent.stdout'), BRIDGE_TOOLS);
        // A run that could not show what the model can do is an infrastructure error, not judged
        // (PADR-0040): the client's own stream reports a usage or rate limit or an API error, or the
        // agent ended without completing and without a single tool call.
        if (outcome.status !== 'interrupted' && !options.signal?.aborted) {
          const failure = evidence.failure;
          const calls = counters.observe + counters.act + counters.undoCalls + counters.resetCalls + counters.check;
          if (failure) outcome = { status: 'infra_error', exitCode: outcome.exitCode, note: `the client reported ${CLIENT_FAILURE_WORDS[failure.reason]} (${failure.detail})`, failure: parsedFailure(failure) };
          else if (outcome.status !== 'completed' && calls === 0) outcome = { status: 'infra_error', exitCode: outcome.exitCode, note: outcome.note ? `${outcome.note}; the agent ended without a single tool call` : `the agent ended (${outcome.status}) without a single tool call`, failure: runnerFailure('no_tool_call') };
        }
      }
      wallMs = Math.round(performance.now() - started);
      // An interrupted run is listed, not judged: its folder holds the agent's output, so the report
      // names it (infra_error, "interrupted") and the task can be benched again (PADR-0040).
      if (outcome.status === 'interrupted' || options.signal?.aborted) { interrupted = true; throw new ClientInfraError({ status: 'infra_error', exitCode: outcome.exitCode, note: 'interrupted', failure: runnerFailure('interrupted') }); }
      if (outcome.status === 'infra_error') throw new ClientInfraError(outcome);
      // Judge the host's committed session, independently, in separate checker processes.
      const view = inner!.view(); finalActions = view.log.length;
      // The session names its world by id and version only; the view's adapter id is not session data.
      const session: SessionData = { schema: 'practonaut.session/1', world: { id: view.world.id, version: view.world.version }, seed: view.seed, taskId: view.task.id, toolVersion: PACKAGE_VERSION, log: view.log, state: view.state, hash: view.hash };
      const sessionText = JSON.stringify(session);
      if (scenario) {
        // Seal and independently replay the complete owner/guest history before writing a
        // judgement.
        logsTried = true;
        // The agent has ended. Bind the world beside the run before anything is sealed: a sealed
        // completion is then recovered, or refused, from its own folder whatever fails later.
        await storeWorld(directory, worldBytes, worldSha256);
        const { text: _, fault, ...observed } = transcript(recorder, counters, view);
        const faulted = coActorFaultOf(recorder.records);
        if (!!faulted !== fault) throw new BenchReportError('inconsistent co-actor fault');
        if (owner && !fault) {
          const pair = await owner.finish(view.revision);
          ownNative = nativeOf(pair, view.revision, world, session);
          completedRevision = pair.revision;
        }
        logs = await writeRunLogs(home, recorder, undefined);
        if (!fault) await writeRunArtifact(home, RUN_ARTIFACTS.session, sessionText);
        anchor = await sealCapture(home, { ...observed, binding: scenario.binding, counters, settings: probeSettings(options, options.mirror) },
          fault ? null : sha256Hex(sessionText));
        // The completion is sealed: hand the caller its witness before the first step that can still
        // fail (replay, checker, files, progress), so no later failure discards it for another attempt.
        if (probe) {
          const seen: Reported = { ...reported };
          if (evidence) noteReported(seen, evidence);
          const draft = sessionRun({ runId, item, outcome, finalActions: 0, counters, wallMs, reference: null, checker: null, artifacts: undefined, logs: undefined, evidence, kind: options.agent.kind });
          const context = processContext(reportOf({ options, scenario, ...(installation ? { installation } : {}), mirror: options.mirror, prepared, world, worldSha256, references, referencesFile,
            runs: [draft], reported: seen, requestedModel: requestedModelOf(options.agent, agentEnv), planned: plan.length, partial: false }), draft);
          probe.witness = { anchor, context, status: faulted ? 'infra_error' : outcome.status as SessionRunV3['status'], exit: outcome.exitCode,
            bench: basename(directory), ...(faulted ? { fault: { reason: 'co_actor_fault' as const, ...faulted } } : {}) };
        }
        const replay = await replayBenchCapture(home, anchor, worldBytes, 'verify');
        if (!('proof' in replay) || replay.revision !== view.revision)
          throw new BenchReportError('missing or inconsistent scenario capture');
        captured = replay;
        if (replay.result.status === 'infra_error') throw new ClientInfraError({ status: 'infra_error', exitCode: outcome.exitCode,
          note: 'co_actor_fault', failure: runnerFailure('co_actor_fault') });
      }
      const sessionRaw = await checkRunArtifact('session', world, sessionText, item);
      let nativeText: string | null = null, nativeRaw: CheckerVerdict | null = null;
      if (options.mirror === 'required') {
        if (owner) {
          if (ownNative === undefined) throw new BenchReportError('missing original application export');
          nativeText = ownNative;
        } else {
          const exported = await inner!.export({ expectedRevision: view.revision });
          if (!exported.ok) throw new Error(`native export failed: ${exported.error.code}`);
          nativeText = exported.value.native.utf8;
        }
        // The app's export from this run's own host, equal to the session state (PADR-0049 6.8).
        nativeRaw = await checkRunArtifact('native', world, nativeText, item);
      }
      // The judged artifacts stay in the run directory and the report binds their hashes, so
      // `practonaut report --verify` can re-run the checker on them later.
      const checkerText = JSON.stringify({ session: sessionRaw, native: nativeRaw }) + '\n';
      if (!scenario) await writeRunArtifact(home, RUN_ARTIFACTS.session, sessionText);
      if (nativeText !== null) await writeRunArtifact(home, nativeFile(world.app.adapterId), nativeText);
      const binding = presetExitBinding(options.agent, runId, sessionText, checkerText, evidence);
      await writeRunArtifact(home, PRESET_EXIT, presetExitRecord(binding, outcome.status));
      // Recovery takes the presence of checker.json as a completed judgement. For local
      // clients it must not appear until the provider check has run after host shutdown.
      if (preset?.environment === 'local') pendingChecker = checkerText;
      else await writeRunArtifact(home, RUN_ARTIFACTS.checker, checkerText);
      // The logs first: the trace follows the mutation log and is bound only beside it.
      logsTried = true;
      if (!scenario) logs = await writeRunLogs(home, recorder, options.agent.kind === 'builtin' ? clientCalls : undefined).catch(() => undefined);
      artifacts = { session: sha256Hex(sessionText), native: nativeText === null ? null : sha256Hex(nativeText), checker: sha256Hex(checkerText), ...await pictureAndTrace(home, world, item, sessionText, view.revision, recorder, inner!, owner ? 'off' : options.mirror, logs !== undefined) };
      checker = { session: verdictOf(sessionRaw, item.taskId), native: nativeRaw === null ? null : verdictOf(nativeRaw, item.taskId) };
    } catch (error) {
      if (error instanceof RuntimeError && error.code.startsWith('bench_') && !options.signal?.aborted) presetRefusal = error;
      if (!(error instanceof ClientInfraError) && options.signal?.aborted) interrupted = true;
      outcome = error instanceof ClientInfraError ? error.outcome : interrupted ? { status: 'infra_error', exitCode: null, note: 'interrupted', failure: runnerFailure('interrupted') } : { status: 'infra_error', exitCode: null, note: infraNote(error), failure: runnerFailure('runner') };
      checker = null; artifacts = undefined;
    } finally {
      if (host) hostClosed = await host.close().then(() => true, () => false);
    }
    // The logs explain the run whether or not it was judged; a log that cannot be written is left out.
    if (host && !logsTried) logs = await writeRunLogs(home, recorder, options.agent.kind === 'builtin' ? clientCalls : undefined).catch(() => undefined);
    // Every external run binds its stdout, also one that ended before its agent ran (then null).
    if (external && !evidence) evidence = await readClientEvidence(options.agent, join(home, 'agent.stdout'), BRIDGE_TOOLS);
    if (evidence) noteReported(reported, evidence);
    if (launch && preset?.environment === 'local' && !hostClosed && checker) {
      outcome = { status: 'infra_error', exitCode: outcome.exitCode, note: 'host shutdown failed', failure: runnerFailure('runner') };
      checker = null; artifacts = undefined;
    }
    if (hostClosed && !interrupted && launch && preset?.environment === 'local' && evidence?.session &&
      await collectRecord(launch, evidence.session, home).catch(() => false)) {
      checker = null; artifacts = undefined;
      outcome = { status: 'infra_error', exitCode: outcome.exitCode, note: 'bench_local_provider_mismatch: ' + cliText('bench_local_provider_mismatch'),
        failure: evidence.failure ? parsedFailure(evidence.failure) : runnerFailure('runner') };
    }
    if (pendingChecker && checker) {
      try { await writeRunArtifact(home, RUN_ARTIFACTS.checker, pendingChecker); }
      catch (error) {
        checker = null; artifacts = undefined;
        outcome = { status: 'infra_error', exitCode: outcome.exitCode, note: infraNote(error), failure: runnerFailure('runner') };
      }
    }
    outcome = budgetOutcome(outcome, refusedBefore);
    if (scenario && captured && !hostClosed) throw new BenchReportError('scenario host failed to close');
    if (scenario && !captured) {
      // Never publish partial owner/guest counts or an unverified verdict.
      logs = undefined;
      outcome = { status: 'infra_error', exitCode: outcome.exitCode, note: outcome.note ?? 'evidence_incomplete', failure: runnerFailure('evidence_incomplete') };
      for (const key of Object.keys(counters) as (keyof RunCounters)[]) counters[key] = 0;
    }
    const run = sessionRun({ runId, item, outcome, finalActions, counters, wallMs, reference: reference ? reference.steps.length : null, checker, artifacts, logs, evidence, kind: options.agent.kind });
    if (scenario && probe) {
      if (captured?.result.status === 'replayed' && !run.checker) throw new BenchReportError('incomplete scenario judgement');
      Object.assign(run, attribution(scenario, captured));
      probeAnchor = captured ? anchor : null;
      // The application's own file joins the bound completion as soon as it is judged.
      if (probe.ownExport && run.checker && probe.witness) {
        if (completedRevision === undefined) throw new BenchReportError('missing completion revision');
        probe.witness.native = bindNative(probe.witness, run, completedRevision);
      }
    }
    run.pass = derivedPass(run, options.mirror);
    runs.push(run);
    // The run's end, judged or not, with the hashes its record binds (PADR-0044 decision 8). A run-end
    // that cannot be recorded stops the bench without a report: the folder is recovered through the
    // guard (`--recover`), which records what the folder proves and leaves the rest void.
    if (handle !== undefined) {
      try { await options.guard!.end(handle, run); }
      catch (error) {
        const cause = error instanceof Error ? error : new Error(String(error));
        throw Object.assign(new Error(`the run-end record of ${runId} could not be appended (${cause.message}); the bench stopped without a report. Recover its folder through the same guard: the same command with --recover ${directory.replaceAll(homedir(), '~')}`), { code: (cause as { code?: unknown }).code ?? 'guard_end_failed' });
      }
    }
    if (presetRefusal && runs.length === 1) {
      // A failed preflight still consumed a guarded start. Close it as an infrastructure
      // error before removing this empty bench. A failed append above leaves it recoverable.
      await rm(directory, { recursive: true, force: true });
      throw presetRefusal;
    }
    // A signal during judgement, host shutdown or the guard's last append must still
    // reach the caller. Preserve the verdict that was already obtained.
    if (options.signal?.aborted) interrupted = true;
    if (interrupted) break;
    if (options.progress) {
      // As in the report table, a missing verdict counts as not passed but is not a judged failure.
      const language = getCliLanguage(), words = TEXT[language];
      const result = run.checker === null ? words.statusInfra : run.pass ? 'pass' : 'FAIL';
      const actions = fill(language, words.actionCount, { n: run.actions });
      const position = `${String(index + 1).padStart(String(plan.length).length)}/${plan.length}`;
      const status = run.status === 'completed' ? '' : `  [${run.status}]`;
      options.progress(`${position}  ${runId.padEnd(28)} ${result}  ${actions}  ${(wallMs / 1000).toFixed(1)} s${status}${run.note ? `  ${readableText(run.note)}` : ''}`);
    }
    // --stop-on-infra: a usage limit or an API error affects every later run as well; stop here and
    // write the partial report so the operator can resume with the remaining tasks.
    if ((presetRefusal || options.stopOnInfra || preset?.environment === 'local') && run.status === 'infra_error' && index < plan.length - 1) {
      stopped = { run: runId, remaining: [...new Set(plan.slice(index).map(value => value.taskId))] };
      interrupted = true; break;
    }
  }
  if (!runs.length) {
    // Refused before the first client started: no run, no report, and no empty bench folder left.
    if (refused) { await rm(directory, { recursive: true, force: true }); throw refused; }
    return { report: null, directory, interrupted, planned: plan.length };
  }
  const report = await assembleReport({ options, scenario, ...(installation ? { installation } : {}), mirror: options.mirror, prepared, world, worldBytes, worldSha256, references, referencesFile, directory, runs, reported, requestedModel: requestedModelOf(options.agent, agentEnv), planned: plan.length, partial: interrupted && runs.length < plan.length, ...(stopped ? { stopped } : {}) });
  if (probe) {
    const run = runs[0]!, sealed = probe.witness;
    const ended = { anchor: probeAnchor, context: processContext(report, run), status: run.status, exit: run.agentExitCode, bench: basename(directory) };
    // A completion bound at sealing stays the caller's witness: the run must end as it was bound.
    if (sealed && (sealed.anchor !== ended.anchor || sealed.context !== ended.context || sealed.status !== ended.status
      || sealed.exit !== ended.exit || sealed.bench !== ended.bench)) throw new BenchReportError('the scheduled run ended differently from the completion its witness binds');
    probe.witness = sealed ?? ended;
    if (probe.ownExport) {
      if (run.checker) {
        if (completedRevision === undefined) throw new BenchReportError('missing completion revision');
        const native = bindNative(probe.witness, run, completedRevision);
        if (probe.witness.native && probe.witness.native.digest !== native.digest) throw new BenchReportError('the scheduled run ended differently from the completion its witness binds');
        probe.witness.native = native;
      }
      // Refuse to hand out a report until all persisted files pass the independent reader.
      const { verifyBenchV3 } = await import('./verify.ts');
      await verifyBenchV3(report, directory, libraryWorld, probe);
    }
  }
  return { report, directory, interrupted: interrupted || !!options.signal?.aborted, planned: plan.length, ...(refused ? { refused } : {}) };
}

/** One /3 session run from what the runner counted and read (PADR-0044): the /2 fields, the agent's own
 * actions (overridden by replay for a scheduled probe), the isolation and its evidence, the stdout
 * binding and the client block of an external run, and the failure of a run that was not judged. */
function sessionRun(input: {
  runId: string; item: { taskId: string; seed: number; repeat: number }; outcome: AgentOutcome; finalActions: number; counters: Pick<RunCounters, 'observe' | 'act' | 'accepted' | 'rejected' | 'undoCalls' | 'undos' | 'resetCalls' | 'resets' | 'check'>;
  wallMs: number; reference: number | null; checker: SessionRunV3['checker']; artifacts: SessionRunV3['artifacts']; logs: SessionRunV3['logs']; evidence: ClientEvidence | undefined; kind: AgentSpec['kind'];
}): SessionRunV3 {
  const { outcome, counters, evidence } = input;
  const status = outcome.status as SessionRunV3['status'];
  const isolation = evidence?.isolation ?? { level: 'builtin-baseline' as const, evidence: 'by-kind' as const };
  const failure = status === 'infra_error' ? outcome.failure ?? runnerFailure('runner') : undefined;
  return {
    verdictLevel: 'session', id: input.runId, taskId: input.item.taskId, seed: input.item.seed, repeat: input.item.repeat, status, pass: false,
    actions: input.finalActions, acceptedActions: counters.accepted, rejectedActions: counters.rejected, undos: counters.undos, resets: counters.resets,
    toolCalls: { observe: counters.observe, act: counters.act, undo: counters.undoCalls, reset: counters.resetCalls, check: counters.check, total: counters.observe + counters.act + counters.undoCalls + counters.resetCalls + counters.check },
    wallMs: input.wallMs, referenceActions: input.reference, checker: input.checker, agentExitCode: outcome.exitCode, ...(outcome.note ? { note: scrubPaths(outcome.note.replaceAll(homedir(), '~')).slice(0, 256) } : {}), ...(input.artifacts ? { artifacts: input.artifacts } : {}),
    ...(input.logs ? { logs: input.logs } : {}),
    isolation, ...(input.kind !== 'builtin' ? { stdout: evidence?.stdout ?? null } : {}), ...(failure ? { failure } : {}), ...(evidence?.client ? { client: evidence.client } : {}),
    agentActions: input.finalActions,
  };
}

/** The report of a bench's runs: the world and the references enter the bench folder only now, after
 * the bench has seen every agent's own process end (or, for a recovered bench, after it was killed and
 * recovery found no recorded agent running). What an agent started may outlive it: a POSIX group whose
 * end is not proven within the bound is said in the progress line and keeps its id file; on Windows a
 * grandchild that broke away from libuv's job object is not reached. */
async function assembleReport(input: {
  installation?: Installation;
  scenario: Awaited<ReturnType<typeof readScenario>> | undefined;
  options: Pick<BenchOptions, 'tasks' | 'seeds' | 'repeats' | 'timeoutSeconds' | 'maxActions' | 'mirrorRequested' | 'agent' | 'keepEnv' | 'label' | 'checks'>;
  mirror: MirrorMode; prepared: BenchWorld; world: World; worldBytes: Buffer; worldSha256: string; references: ReadonlyMap<string, BenchReference>; referencesFile: string | null;
  directory: string; runs: SessionRunV3[]; reported: Reported; requestedModel: AgentV3['requestedModel']; planned: number; partial: boolean; stopped?: { run: string; remaining: string[] }; recovered?: true; createdAt?: string;
}): Promise<SessionReportV3> {
  const { worldBytes, worldSha256, referencesFile, directory } = input;
  if (!input.scenario || !input.recovered) await storeWorld(directory, worldBytes, worldSha256);
  if (referencesFile !== null) await writeRunArtifact(directory, BENCH_REFERENCES_FILE, referencesFile);
  // A session-level bench: the validator has checked one level for the report, its runs and its toolchain.
  return validateBenchReportV3(reportOf(input)) as SessionReportV3;
}

/** The report of `assembleReport`'s input, without writing or validating anything. */
function reportOf(input: Omit<Parameters<typeof assembleReport>[0], 'worldBytes' | 'directory'>): BenchReportV3 {
  const { options, prepared, world, worldSha256, references, referencesFile, runs, reported } = input;
  let referencesBinding: BenchReportV3['references'] = null;
  if (referencesFile !== null) {
    // Whether each reference is a proven minimal solution for every planned seed (PADR-0040).
    referencesBinding = { path: BENCH_REFERENCES_FILE, sha256: sha256Hex(referencesFile), tasks: options.tasks.flatMap(taskId => { const value = references.get(taskId); return value ? [{ taskId, source: value.source, actions: value.steps.length, minimal: analyseLengthForSeeds(world, taskId, options.seeds, value.steps.length).kind === 'minimal' }] : []; }) };
  }
  const generated = options.tasks.flatMap(taskId => { const by = world.tasks.find(task => task.id === taskId)?.generatedBy; return by ? [{ taskId, ...by }] : []; });
  const limits = taskLimitsOf(world, options.tasks);
  const spec = options.agent, external = spec.kind !== 'builtin';
  const model = external ? reported.model : null, source = spec.kind === 'preset' ? 'client-attested' as const : 'command-output' as const;
  const probed = input.installation && presetSettings(spec).length ? input.installation : null;
  const clientVersion: AgentV3['clientVersion'] = probed ? { value: probed.version, source: 'preset-requested' } : external && reported.version !== null ? { value: reported.version, source } : { value: null, source: 'none' };
  const ran = new Set(runs.map(run => `${run.taskId}\u0000${run.seed}`));
  const report: BenchReportV3 = {
    schema: BENCH_SCHEMA, createdAt: input.createdAt ?? new Date().toISOString(), ...(options.label !== undefined ? { label: options.label } : {}),
    verdictLevel: 'session',
    environment: {
      practonaut: PACKAGE_VERSION, node: process.version, os: { platform: process.platform, release: release(), arch: arch() },
      // The pinned app version the world names (the world table refuses any other, PADR-0045), not Excalidraw's.
      app: { adapterId: world.app.adapterId, version: world.app.versionRange }, mirror: input.mirror,
      world: { source: prepared.source, worldId: world.id, version: world.version, contentHash: prepared.contentHash, package: { path: BENCH_WORLD_FILE, sha256: worldSha256 }, generated, ...(input.scenario ? { scenarios: input.scenario.binding.scenarios } : {}), ...(limits.length ? { limits } : {}) },
    },
    toolchain: { kind: 'practonaut', id: 'practonaut', tools: [...BRIDGE_TOOLS] },
    instances: input.scenario ? [input.scenario.binding.instance] : instanceIdentities(world, options.tasks, options.seeds, ran),
    agent: {
      kind: spec.kind, name: spec.name, command: displayCommand(probed ? [probed.binary, ...spec.command.slice(1)] : spec.command), isolation: presetIsolation(spec.kind, runs),
      model, modelSource: model === null ? 'none' : source,
      apiKeySource: external ? apiKeySourceValue(reported.apiKeySource) : null, keptEnv: spec.kind === 'preset' ? [...(options.keepEnv ?? [])] : [],
      vendor: vendorOf(spec, model, input.requestedModel), client: clientOf(spec), clientVersion, requestedModel: input.requestedModel,
      settings: presetSettings(spec), billing: requestedBilling(spec, options.keepEnv),
    },
    settings: { tasks: options.tasks, seeds: options.seeds, repeats: options.repeats, timeoutSeconds: options.timeoutSeconds, maxActions: options.maxActions, mirror: options.mirrorRequested, prompt: spec.kind === 'builtin' ? '' : BENCH_PROMPT, ...(options.checks !== undefined ? { checks: options.checks } : {}) },
    references: referencesBinding,
    // A report that holds every planned run (the last one interrupted) is not a partial report.
    runs, ...(input.partial ? { interrupted: { plannedRuns: input.planned, ...(input.stopped ? { stopped: input.stopped } : {}) } } : {}),
    ...(input.recovered ? { recovered: true as const } : {}), summary: summarize(runs, options.repeats, run => run.agentActions),
  };
  return report;
}


/**
 * `bench --recover <bench folder>` (PADR-0040): a bench that was killed (kill -9, power loss, a second
 * Ctrl+C) leaves its run folders but no report. This rebuilds the partial report from them with the
 * bench's own arguments (world, references, agent, settings): in plan order up to the first run
 * without a folder, a run whose folder holds the checker's output is listed as judged, from its
 * judged artifacts and evidence exactly as `report --verify` re-judges them (the caller verifies the
 * report before it is written); a run without it is an infra_error, "interrupted" (or the limit or
 * API error its client reported). Its counters come from the host-side mutation log, its client
 * figures, isolation evidence and failure from the agent's own bound output; the agent's exit status
 * comes from the runner record (PADR-0046). A result line cannot establish it. The report is
 * dated by the last file the bench wrote, so a bench resumed before the recovery still merges after it.
 *
 * It writes bench/3 at session level (PADR-0044 decision 11) and refuses what it cannot rebuild as
 * such: a folder whose mutation log predates /3 (records without an actor), a run with a co-actor
 * record, and an artifact-level run (a proxy log). The requested model is not known afterwards (the
 * environment the client started with is gone), so it is recorded as not known.
 *
 * `recorded` (through a start guard: the run-end records of the bench's runs) keeps the outcome a
 * record states: a run whose record states an infra_error is listed with that record's failure,
 * whatever its folder holds; a run whose record states a judged run is rebuilt from its folder as
 * above, and a folder that no longer holds that verdict is refused by the run's name.
 */
export async function recoverBench(options: BenchOptions, directory: string, recorded?: ReadonlyMap<string, RecordedOutcome>, probe?: ScenarioProbe): Promise<{ report: SessionReportV3; remaining: string[] }> {
  const prepared = options.world ?? await libraryBenchWorld();
  const references: ReadonlyMap<string, BenchReference> = options.references ?? (prepared.source === 'library' ? libraryReferences(options.tasks) : new Map());
  const referencesFile = references.size ? referencesText(references, options.tasks) : null;
  const { world, bytes: worldBytes, sha256: worldSha256, scenario } = probe
    ? await beginProbe(options, probe, true) : { ...await benchedWorld(prepared), scenario: undefined };
  const captured = probe && scenario ? await storedProbe(directory, probe, 'recover', scenario) : null;
  const plan = options.tasks.flatMap(taskId => options.seeds.flatMap(seed => Array.from({ length: options.repeats }, (_, index) => ({ taskId, seed, repeat: index + 1 }))));
  // Every run folder of the bench folder is recovered: one outside these arguments' plan, or after a
  // planned run without a folder, would be left out of the report (and refuse a challenge round).
  const folders = (await readdir(directory, { withFileTypes: true }).catch(() => { throw new BenchReportError('the bench folder cannot be read'); })).filter(entry => entry.isDirectory() && /-s\d+-r\d+$/.test(entry.name)).map(entry => entry.name);
  const planned = new Set(plan.map(entry => `${entry.taskId}-s${entry.seed}-r${entry.repeat}`));
  const foreign = folders.find(name => !planned.has(name));
  if (foreign !== undefined) throw new BenchReportError(`run folder ${foreign} is not in the plan of these arguments; recover with the bench's own arguments (world, tasks, seed list, repeats)`);
  const runs: SessionRunV3[] = [];
  const reported: Reported = { model: null, apiKeySource: null, version: null };
  let native = false, lastActivity = 0;
  const file = async (home: string, name: string): Promise<string | null> => scenario
    ? (await probeFile(home, name))?.toString('utf8') ?? null : readFile(join(home, name), 'utf8').catch(() => null);
  const external = options.agent.kind !== 'builtin', nativeName = nativeFile(world.app.adapterId);
  for (const item of plan) {
    const runId = `${item.taskId}-s${item.seed}-r${item.repeat}`, home = join(directory, runId);
    const started = await stat(home).catch(() => null);
    if (!started?.isDirectory()) break;
    try {
      // The bench was killed after the last file of its folders was written.
      const entries = await readdir(home, { withFileTypes: true });
      for (const entry of entries) if (entry.isFile()) lastActivity = Math.max(lastActivity, (await stat(join(home, entry.name))).mtimeMs);
      if (await stat(join(home, 'proxy.jsonl')).then(() => true, () => false)) throw new BenchReportError(`run ${runId} is an artifact-level run (it holds a proxy log); this Practonaut recovers session-level runs only`);
      const evidence = external ? await readClientEvidence(options.agent, join(home, 'agent.stdout'), BRIDGE_TOOLS) : undefined;
      if (evidence) noteReported(reported, evidence);
      // The host-side mutation log gives the counters, the normalised call log the reads; both are
      // written when a run ends, so a run the kill cut short has neither.
      if (scenario && !captured) {
        const previous = recorded?.get(runId);
        if (previous && previous.status !== 'infra_error') throw new BenchReportError('missing evidence for a recorded judgement');
        const counters = { observe: 0, act: 0, accepted: 0, rejected: 0, undoCalls: 0, undos: 0, resetCalls: 0, resets: 0, check: 0 };
        runs.push(sessionRun({ runId, item, outcome: { status: 'infra_error', exitCode: null, failure: runnerFailure('evidence_incomplete') },
          finalActions: 0, counters, wallMs: 0, reference: null, checker: null, artifacts: undefined, logs: undefined, evidence, kind: options.agent.kind }));
        continue;
      }
      const mutationsText = await file(home, RUN_EVIDENCE.mutations), callsText = await file(home, RUN_EVIDENCE.calls);
      let records: ReturnType<typeof parseMutations> = [];
      if (mutationsText !== null) {
        try { records = parseMutations(mutationsText, 'v3'); }
        catch { throw new BenchReportError(`run ${runId}: its mutation log is not a bench/3 log (written by an earlier Practonaut, or changed); recover it with the Practonaut that ran it`); }
      }
      if (!captured && records.some(record => record.actor === 'co-actor')) throw new BenchReportError(`run ${runId} holds co-actor records; this Practonaut does not recover co-actor runs`);
      const counted = mutationCounts(records);
      const calls = callsText === null ? [] : parseCallLog(callsText);
      const reads = calls.filter(call => call.tool === 'observe' || call.tool === 'list_actions' || call.tool === 'explain_result').length + (calls.length ? 1 : 0);
      const counters = { observe: reads, act: counted.act, accepted: counted.accepted, rejected: counted.rejected, undoCalls: counted.undoCalls, undos: counted.undos, resetCalls: counted.resetCalls, resets: counted.resets, check: counted.checkCalls };
      const bridge = await readLogHead(join(home, RUN_EVIDENCE.bridgeCalls), MAX_LOG_BYTES);
      const normalised = bridge === null ? null : normaliseCallLog(bridge.text, undefined, bridge.unreadLines);
      const logs: SessionRunV3['logs'] | undefined = mutationsText === null ? undefined : {
        calls: callsText === null ? null : { sha256: sha256Hex(callsText), entries: calls.length, dropped: normalised?.dropped ?? 0, omitted: normalised?.omitted ?? 0, clientTiming: calls.some(call => call.clientMs !== null) },
        mutations: { sha256: sha256Hex(mutationsText), entries: records.length, omitted: 0 },
      };
      const sessionText = await file(home, RUN_ARTIFACTS.session), checkerText = await file(home, RUN_ARTIFACTS.checker), nativeText = await file(home, nativeName);
      const ended = (await stat(join(home, external ? 'agent.stdout' : RUN_ARTIFACTS.checker)).catch(() => null))?.mtimeMs ?? started.birthtimeMs;
      const wallMs = Math.max(0, Math.round(ended - started.birthtimeMs)), reference = references.get(item.taskId)?.steps.length ?? null;
      // A run-end record appended as the run ended states how it ended; the folder does not change that.
      const known = recorded?.get(runId);
      if (captured?.result.status === 'infra_error') {
        if (sessionText !== null || checkerText !== null || nativeText !== null || (known && known.failure?.reason !== 'co_actor_fault'))
          throw new BenchReportError('inconsistent scenario fault');
        runs.push(sessionRun({ runId, item, outcome: { status: 'infra_error', exitCode: null, failure: runnerFailure('co_actor_fault') },
          finalActions: 0, counters, wallMs, reference, checker: null, artifacts: undefined, logs, evidence, kind: options.agent.kind }));
        continue;
      }
      if (known?.status === 'infra_error') {
        const failure = known.failure ?? runnerFailure('runner');
        runs.push(sessionRun({ runId, item, outcome: { status: 'infra_error', exitCode: null, note: `${failure.reason} (as its run-end record states)`, failure }, finalActions: 0, counters, wallMs, reference, checker: null, artifacts: undefined, logs, evidence, kind: options.agent.kind }));
        continue;
      }
      if (known && (sessionText === null || checkerText === null)) throw new BenchReportError(`run ${runId}: its run-end record states a judged run (${known.status}), and its folder no longer holds that verdict (${RUN_ARTIFACTS.session}, ${RUN_ARTIFACTS.checker}); restore the folder as it was`);
      if (sessionText === null || checkerText === null) {
        // The world and the references enter the bench folder only once every agent of the bench has
        // ended: an agent the kill left running (its own process group) is ended first.
        const refusal = await agentRecoveryRefusal(runId, await file(home, AGENT_PID_FILE));
        if (refusal !== null) throw new BenchReportError(refusal);
        // Not judged: what the client's own stream reports (a limit, an API error), else interrupted.
        const failure = evidence?.failure ?? null;
        const note = failure ? scrubPaths(`the client reported ${CLIENT_FAILURE_WORDS[failure.reason]} (${failure.detail})`.replaceAll(homedir(), '~')).slice(0, 256) : 'interrupted';
        const outcome: AgentOutcome = { status: 'infra_error', exitCode: null, note, failure: failure ? parsedFailure(failure) : runnerFailure('interrupted') };
        runs.push(sessionRun({ runId, item, outcome, finalActions: 0, counters, wallMs, reference, checker: null, artifacts: undefined, logs, evidence, kind: options.agent.kind }));
        continue;
      }
      const session = JSON.parse(sessionText) as SessionData, raw = JSON.parse(checkerText) as { session: CheckerVerdict; native: CheckerVerdict | null };
      if (!Array.isArray(session?.log)) throw new Error(`${RUN_ARTIFACTS.session} holds no session`);
      if (nativeText !== null) native = true;
      const trace = await file(home, RUN_EVIDENCE.trace), board = await file(home, RUN_EVIDENCE.board);
      const binding = presetExitBinding(options.agent, runId, sessionText, checkerText, evidence);
      const status = await recoverPresetExit(home, runId, binding, known);
      const checker = { session: verdictOf(raw.session, item.taskId), native: raw.native === null ? null : verdictOf(raw.native, item.taskId) };
      const artifacts = { session: sha256Hex(sessionText), native: nativeText === null ? null : sha256Hex(nativeText), checker: sha256Hex(checkerText),
        ...(trace !== null && logs ? { trace: sha256Hex(trace) } : { trace: null, traceError: logs ? 'interrupted' : 'log_unwritten' }), board: board === null ? null : sha256Hex(board) };
      runs.push(sessionRun({ runId, item, outcome: { status, exitCode: null, note: 'recovered from the run folder' }, finalActions: session.log.length, counters, wallMs, reference, checker, artifacts, logs, evidence, kind: options.agent.kind }));
    } catch (error) {
      if (error instanceof BenchReportError) throw error;
      throw new BenchReportError(`run ${runId}: its folder cannot be recovered (${error instanceof Error ? error.message.slice(0, 200) : 'unreadable'})`);
    }
  }
  const unplanned = folders.find(name => !runs.some(run => run.id === name));
  if (unplanned !== undefined) throw new BenchReportError(`run folder ${unplanned} follows a planned run without a folder; recover with the bench's own arguments (world, tasks, seed list, repeats)`);
  if (!runs.length) throw new BenchReportError(`the bench folder holds no run folder of these arguments' plan`);
  // The mirror as run: a judged run with a native export ran with it; none judged, as requested.
  const mirror: MirrorMode = native ? 'required' : runs.some(run => run.checker !== null) || options.mirrorRequested !== 'required' ? 'off' : 'required';
  if (scenario) Object.assign(runs[0]!, attribution(scenario, captured));
  for (const run of runs) run.pass = derivedPass(run, mirror);
  const report = await assembleReport({ options, scenario, mirror, prepared, world, worldBytes, worldSha256, references, referencesFile, directory, runs, reported, requestedModel: { value: null, source: 'none' }, planned: plan.length, partial: runs.length < plan.length, recovered: true, createdAt: new Date(lastActivity || Date.now()).toISOString() });
  if (probe) {
    const { verifyBenchV3 } = await import('./verify.ts');
    await verifyBenchV3(report, directory, libraryWorld, probe);
    if (lostProbeJudgement(probe, report)) return { report, remaining: [] };
  }
  // Tasks without a judged run for every planned seed and repeat: what a resumed bench takes.
  const remaining = options.tasks.filter(task => plan.some(entry => entry.taskId === task && !runs.some(run => run.id === `${entry.taskId}-s${entry.seed}-r${entry.repeat}` && run.status !== 'infra_error')));
  return { report, remaining };
}
