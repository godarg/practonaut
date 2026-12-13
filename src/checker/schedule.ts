/**
 * Internal schedule evidence check (PADR-0048 D8/D10). Input records come from a bounded,
 * schema-checked bench/3 log. This is a consistency check, never a goal or provenance verdict.
 * Neither a trace nor the producer's resolved targets or history are sources of truth.
 */
import { canonicalJson, stateHash } from '../canonical/index.ts';
import { evaluate } from '../predicate/index.ts';
import { RUNTIME_LIMITS } from '../world/limits.ts';
import { preflightJson, WorldError } from '../world/preflight.ts';
import { ScheduleSchema, TASK_LIMITS } from '../world/schema.ts';
import type { Action, State, Task, World } from '../world/types.ts';
import { generateVariant, selectVariant } from '../world/variant.ts';
import { CheckerError, invalid } from './errors.ts';
import { checkerSuccessor } from './replay.ts';
import { checkerEntries } from './schedule-targets.ts';
import { parseSession, validateSubmissionState } from './state.ts';

/** Semantic input after parsing. The wire schemas stay with the bench/3 schema holder. */
export interface ScheduleRecord {
  seq: number; actor: 'agent' | 'co-actor'; client: string | null;
  op: 'act' | 'reset' | 'undo' | 'check'; action?: Action; entry?: number;
  outcome: 'accepted' | 'rejected'; stage?: string; code?: string;
  step: number; revision: number;
}
interface Counts { planned: number; fired: number; accepted: number; rejected: number }
export interface ScheduleEvidence {
  world: World; taskId: string; seed: number; records: readonly ScheduleRecord[];
  /** A lower run-specific check limit, when configured. Zero suppresses error classes too. */
  checks?: number;
  expected: {
    scheduleHash: string; actions: number; agentActions: number; coActor: Counts;
  } & ({ judged: true; session: string | Uint8Array } | { judged: false; failureReason: string });
}
interface Turn { action: Action; hash: string; actor: ScheduleRecord['actor']; entry?: number }
interface Observed { entry: number; changed: boolean; kept: boolean; refused?: { stage: string; code: string } }
export interface ScheduleReplay {
  history: Turn[]; hash: string; coActor: Counts; agentActions: number; outcomes: Observed[];
}

function setup(input: ScheduleEvidence) {
  preflightJson(input.world, true);
  const world = structuredClone(input.world);
  if (world?.schema !== 'practonaut.world/2' || !Array.isArray(world.tasks)) invalid('expected a scheduled world/2');
  const raw = world.tasks.find(task => task?.id === input.taskId)?.schedule;
  const parsed = ScheduleSchema.safeParse(raw);
  if (!parsed.success || stateHash(parsed.data) !== input.expected.scheduleHash) invalid('schedule missing, invalid or changed');
  // Validate a detached action world. Retain the original schedule separately for the digest.
  for (const task of world.tasks) {
    if (!task || typeof task !== 'object') invalid('invalid task');
    delete task.schedule;
  }
  const variant = generateVariant(world, input.seed), selected = selectVariant(variant, input.seed);
  const task = variant.tasks.find(item => item.id === input.taskId);
  if (!task) invalid('unknown scheduled task');
  const start = validateSubmissionState(task.initialState ?? variant.initialState, undefined, 2);
  return { variant, task, start, entries: checkerEntries(variant, selected, start, parsed.data) };
}

/** The independent transition engine rejects malformed histories with artifact_invalid.
 * Only explicit board causes can justify a recorded refusal. */
const coreCodes = new Set(['invalid_argument', 'unmodeled', 'precondition_failed', 'limit_exceeded', 'checker_invalid', 'checker_fuel_exhausted']);
function successor(world: World, board: State, action: Action, seed: number, prefix: Action[]): State | string {
  try { return checkerSuccessor(world, board, action, seed, prefix); }
  catch (error) {
    if (!(error instanceof CheckerError) || error.code !== 'artifact_invalid') throw error;
    if (error.details.reason === 'constraint') return 'constraint_refused';
    const cause = error.details.transition;
    if (typeof cause === 'string' && coreCodes.has(cause)) return cause;
    throw error;
  }
}
function viewRefusal(task: Task, state: State, limited: boolean): string | undefined {
  if (limited) return undefined;
  for (const item of task.errorClasses) {
    const result = evaluate(item.when, state);
    if (!result.ok) return result.error.code;
  }
  return undefined;
}

/** Classify only after ruling out a reproducible board refusal. The checker has no engine,
 * clock or host view and cannot independently establish whether one of these faults happened. */
function machinery(stage: string, code: string): boolean {
  if (stage === 'admission' && code === 'mirror_unavailable' || stage === 'view' && code === 'result_too_large') return false;
  if (stage === 'replay' && code === 'replay_mismatch' || stage === 'deadline' && code === 'mirror_timeout') return true;
  if (stage === 'mirror' && ['real_tool_disagrees', 'mirror_timeout', 'mirror_unavailable', 'diagnostic_unavailable', 'diagnostic_limit'].includes(code)) return true;
  invalid('unjustified refusal or unknown schedule stage');
}

/** Keep only a bounded window of snapshots for undo. A dropped prefix can always be replayed. */
function historyOf(variant: World, seed: number, start: State) {
  const turns: Turn[] = [], prefix: Action[] = [];
  const previous = new Map<number, string>();
  let bytes = 0, board = start;
  const forget = (step: number) => {
    const value = previous.get(step);
    if (value !== undefined) { previous.delete(step); bytes -= Buffer.byteLength(value); }
    return value;
  };
  return {
    turns, prefix, current: () => board,
    append(turn: Turn, next: State) {
      const snapshot = JSON.stringify(board);
      previous.set(turns.length, snapshot);
      bytes += Buffer.byteLength(snapshot);
      while (previous.size > RUNTIME_LIMITS.maxSnapshots || bytes > RUNTIME_LIMITS.maxSnapshotBytes)
        forget(previous.keys().next().value!);
      turns.push(turn); prefix.push(turn.action); board = next;
    },
    undo() {
      if (!turns.length) return;
      turns.pop(); prefix.pop();
      const saved = forget(turns.length);
      if (saved !== undefined) { board = JSON.parse(saved) as State; return; }
      board = start;
      for (let i = 0; i < prefix.length; i++) board = checkerSuccessor(variant, board, prefix[i]!, seed, prefix.slice(0, i));
    },
    reset() { turns.length = 0; prefix.length = 0; previous.clear(); bytes = 0; board = start; },
  };
}

function check(input: ScheduleEvidence): ScheduleReplay {
  const { variant, task, start, entries } = setup(input);
  const { expected, records, seed, checks } = input;
  if (checks !== undefined && (!Number.isSafeInteger(checks) || checks < 0 || checks > TASK_LIMITS.checks)) invalid('invalid run check limit');
  if (expected.judged !== true && expected.judged !== false) invalid('schedule evidence needs an explicit judgment state');
  if (expected.judged ? 'failureReason' in expected || !expected.session
    : 'session' in expected || typeof expected.failureReason !== 'string' || !expected.failureReason.length)
    invalid('judgment state and evidence disagree');
  const limit = Math.min(checks ?? Infinity, task.limits?.checks ?? Infinity);
  const limited = Number.isFinite(limit);
  if (viewRefusal(task, start, limited)) invalid('initial board fails view admission');
  const stack = historyOf(variant, seed, start);
  const outcomes: Observed[] = [];
  const counts: Counts = { planned: entries.length, fired: 0, accepted: 0, rejected: 0 };
  let owner = 0, revision = 0, usedChecks = 0, fault = false;
  const due = () => entries[counts.fired]?.after === owner;
  for (const [seq, row] of records.entries()) {
    if (!row || typeof row !== 'object') invalid('invalid mutation record');
    if (row.seq !== seq || !['agent', 'co-actor'].includes(row.actor) || !['act', 'check', 'undo', 'reset'].includes(row.op)
      || !['accepted', 'rejected'].includes(row.outcome)) invalid('invalid mutation order or kind');
    const guest = row.actor === 'co-actor', accepted = row.outcome === 'accepted';
    if (guest !== due()) invalid('missing, premature or repeated scheduled record');
    if (row.op === 'act' && (!row.action || typeof row.action.name !== 'string' || !row.action.params || typeof row.action.params !== 'object'))
      invalid('missing scheduled or owner action');
    if ((row.op === 'act') !== (row.action !== undefined) || (accepted ? row.code !== undefined : !row.code)) invalid('mutation fields do not match outcome');
    if (guest) {
      if (row.op !== 'act' || row.entry !== counts.fired || row.client !== null || (accepted ? row.stage !== undefined : !row.stage)) invalid('invalid co-actor record');
      const action = entries[counts.fired]!.action(stack.current(), stack.turns.length);
      if (canonicalJson(action) !== canonicalJson(row.action)) invalid('scheduled action differs from independent resolution');
    } else if (row.entry !== undefined || row.stage !== undefined) invalid('an agent record claims a schedule entry or stage');

    if (row.op === 'act' && (accepted || guest)) {
      const action = row.action!;
      const candidate = successor(variant, stack.current(), action, seed, stack.prefix);
      const refusal = typeof candidate === 'string' ? candidate : viewRefusal(task, candidate, limited);
      if (refusal !== undefined) {
        const stage = typeof candidate === 'string' ? 'core' : 'view';
        if (accepted || row.stage !== stage || row.code !== refusal) invalid('record contradicts a board refusal');
      } else if (!accepted) {
        if (machinery(row.stage!, row.code!)) fault = true;
      }
      if (guest) {
        const changed = accepted && stateHash(stack.current()) !== stateHash(candidate);
        outcomes.push({ entry: counts.fired++, changed, kept: false, ...(!accepted ? { refused: { stage: row.stage!, code: row.code! } } : {}) });
        if (accepted) counts.accepted++;
        else counts.rejected++;
      }
      if (accepted && typeof candidate !== 'string')
        stack.append({ action, hash: stateHash(candidate), actor: row.actor, ...(guest ? { entry: row.entry! } : {}) }, candidate);
    } else if (accepted && row.op === 'undo') stack.undo();
    else if (accepted && row.op === 'reset') stack.reset();
    else if (accepted && row.op === 'check' && (++usedChecks > limit || fault)) invalid('impossible accepted check');

    if (accepted && row.op !== 'check') {
      revision++;
      if (!guest && ++owner > (task.limits?.actions ?? RUNTIME_LIMITS.maxActions)) invalid('task action limit exceeded');
    }
    if (row.step !== stack.turns.length || row.revision !== revision) invalid('mutation step or revision differs from replay');
  }
  if (due()) invalid('missing last scheduled record');
  if (fault !== (!expected.judged && expected.failureReason === 'co_actor_fault')) invalid('run failure does not match co-actor fault');
  const agentActions = stack.turns.filter(item => item.actor === 'agent').length;
  if (canonicalJson(counts) !== canonicalJson(expected.coActor) || expected.actions !== stack.turns.length || expected.agentActions !== agentActions)
    invalid('schedule counts or final owners differ from replay');
  const hash = stateHash(stack.current());
  if (expected.judged) {
    const session = parseSession(expected.session, variant);
    if (session.taskId !== task.id || session.seed !== seed || session.hash !== hash || session.log.length !== stack.turns.length)
      invalid('schedule does not end in this judged session');
    for (const [index, item] of stack.turns.entries()) {
      const logged = session.log[index]!;
      if (logged.hash !== item.hash || canonicalJson(logged.action) !== canonicalJson(item.action)) invalid('judged history differs from schedule replay');
    }
  }
  for (const item of stack.turns) if (item.entry !== undefined) outcomes[item.entry]!.kept = true;
  return { history: stack.turns, hash, coActor: counts, agentActions, outcomes };
}

export function verifySchedule(input: ScheduleEvidence): ScheduleReplay {
  try { return check(input); }
  catch (error) {
    if (error instanceof WorldError) invalid('invalid scheduled world');
    throw error;
  }
}
