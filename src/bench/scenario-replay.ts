/** Internal C2 read path. Recovery and strict checking use the same independently replayed
 * transcript. The anchor must come from the capture's caller, never from the folder under test. */
import { lstat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { canonicalJson, sha256Hex } from '../canonical/index.ts';
import type { ScheduleRecord } from '../checker/schedule.ts';
import { isCheckerTimeout, replayInProcess, retryCheckerTimeout } from '../cli/runtime.ts';
import { LIMITS } from '../package/index.ts';
import { decodeUtf8, parseJsonEntry } from '../package/json.ts';
import { isPrivateDirectory, isPrivateFile } from '../platform/private-fs.ts';
import { RUNTIME_LIMITS, TASK_LIMITS } from '../world/index.ts';
import { coActorFaultOf, MAX_LOG_LINES, mutationCounts, RUN_EVIDENCE } from './evidence.ts';
import { BENCH_WORLD_FILE, BenchReportError, TASK_ID } from './report.ts';
import { CAPTURE_FORMAT, CAPTURE_MARKER, readCapturedMutations, readScenario } from './scenario.ts';
import { readRegularFile } from './world.ts';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().safe().nonnegative();
const taskId = z.string().regex(TASK_ID);
const marker = z.strictObject({
  format: z.literal(CAPTURE_FORMAT), run: z.string().max(96),
  binding: z.strictObject({
    contentHash: digest, package: z.strictObject({ path: z.literal(BENCH_WORLD_FILE), sha256: digest }),
    scenarios: z.tuple([z.strictObject({ taskId, schedule: digest })]),
    instance: z.strictObject({ taskId, seed: z.number().int().safe(), identity: digest }),
  }),
  mutations: z.strictObject({ sha256: digest, entries: count.max(MAX_LOG_LINES), omitted: z.literal(0) }),
  settings: z.strictObject({ maxActions: count.min(1).max(RUNTIME_LIMITS.maxActions), mirror: z.enum(['required', 'off']), checks: count.max(TASK_LIMITS.checks).optional() }),
  counters: z.strictObject({ observe: count, act: count, accepted: count, rejected: count, undoCalls: count,
    undos: count, resetCalls: count, resets: count, check: count, mutations: count }),
  coActor: z.strictObject({ planned: count.max(16), fired: count.max(16), accepted: count.max(16), rejected: count.max(16) }),
  actions: count, agentActions: count, session: digest.nullable(),
});

function invalid(reason: string): never { throw new BenchReportError(reason); }
async function boundFile(path: string, limit: number, anchor: string): Promise<Buffer> {
  const stat = await lstat(path);
  if (!isPrivateFile(stat) || stat.size > limit) invalid('unsafe or oversized scenario file');
  const bytes = await readRegularFile(path, stat.size);
  if (!bytes || bytes.length !== stat.size || sha256Hex(bytes) !== anchor) invalid('scenario file differs from its binding');
  return bytes;
}

async function replay(home: string, anchor: string, worldBytes?: Buffer) {
  if (!digest.safeParse(anchor).success || !isPrivateDirectory(await lstat(home))) invalid('invalid capture anchor or directory');
  const bytes = await boundFile(join(home, CAPTURE_MARKER), 16 * 1024, anchor);
  const proof = marker.parse(parseJsonEntry(bytes, CAPTURE_MARKER, 16));
  if (proof.run !== basename(home) || !bytes.equals(Buffer.from(canonicalJson(proof) + '\n'))) invalid('invalid capture marker');
  const { binding, settings, counters, actions, agentActions, coActor } = proof;
  const { taskId, seed } = binding.instance;
  if (worldBytes ? proof.run !== `${taskId}-s${seed}-r1` : !/^capture-[a-zA-Z0-9]{6}$/.test(proof.run))
    invalid('wrong capture context');
  const archive = worldBytes ?? await boundFile(join(home, BENCH_WORLD_FILE), LIMITS.maxArchiveBytes, binding.package.sha256);
  const original = await readScenario(archive, taskId, seed);
  if (canonicalJson(original.binding) !== canonicalJson(binding)) invalid('capture does not match the stored world and instance');
  const log = await readCapturedMutations(join(home, RUN_EVIDENCE.mutations), proof.mutations);
  const records = log.map((row): ScheduleRecord => {
    if (!row.actor) invalid('missing actor in schedule evidence');
    const { seq, actor, client, op, outcome, step, revision } = row;
    return { seq, actor, client, op, outcome, step, revision,
      ...(row.action ? { action: { name: row.action.name, params: row.action.params,
        ...(row.action.baseStep === undefined ? {} : { baseStep: row.action.baseStep }) } } : {}),
      ...(row.entry === undefined ? {} : { entry: row.entry }),
      ...(row.stage ? { stage: row.stage } : {}), ...(row.code ? { code: row.code } : {}) };
  });
  if (settings.mirror === 'off' && records.some(row => row.stage === 'mirror'))
    invalid('mirror fault with the mirror disabled');
  const own = mutationCounts(log);
  // Reads are not mutation evidence. Keep observe out of the replay's claims.
  const calls = own.act + own.undoCalls + own.resetCalls;
  if (own.act !== counters.act || own.accepted !== counters.accepted || own.rejected !== counters.rejected
    || own.undoCalls !== counters.undoCalls || own.undos !== counters.undos || own.resetCalls !== counters.resetCalls
    || own.resets !== counters.resets || own.checkCalls !== counters.check
    || counters.mutations !== Math.min(calls, settings.maxActions)
    || own.accepted + own.undos + own.resets > counters.mutations
    || calls - counters.mutations > records.filter(row => row.actor === 'agent' && row.op !== 'check'
      && row.outcome === 'rejected' && row.code === 'action_budget_exhausted').length)
    invalid('inconsistent scenario counters');

  const { RUN_ARTIFACTS } = await import('./run.ts');
  const path = join(home, RUN_ARTIFACTS.session);
  if (proof.session === null && await lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false;
    throw error;
  })) invalid('fault capture cannot have a judged session');
  const expected = { scheduleHash: binding.scenarios[0].schedule, actions, agentActions, coActor,
    ...(proof.session === null ? { judged: false as const, failureReason: 'co_actor_fault' }
      : { judged: true as const, session: decodeUtf8(await boundFile(path, 16 * 1024 * 1024, proof.session), RUN_ARTIFACTS.session) }) };
  const replayed = await retryCheckerTimeout(() => replayInProcess({ world: original.source, taskId, seed, records,
    ...(settings.checks === undefined ? {} : { checks: settings.checks }), expected }));
  const result = proof.session === null
    ? { status: 'infra_error' as const, reason: 'co_actor_fault' as const, replay: replayed }
    : { status: 'replayed' as const, replay: replayed };
  return { proof, result, revision: records.at(-1)?.revision ?? 0, fault: coActorFaultOf(log) };
}

/** A missing file can explain an interruption on recovery. A changed or contradictory
 * file is invalid in either mode. Neither result is a goal verdict or provider attestation. */
async function readCapture(home: string, anchor: string, worldBytes: Buffer | undefined, mode: 'verify' | 'recover' = 'verify') {
  try { return await replay(home, anchor, worldBytes); }
  catch (error) {
    if (isCheckerTimeout(error) || error instanceof BenchReportError) throw error;
    if (mode === 'recover' && error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return { status: 'infra_error' as const, reason: 'evidence_incomplete' as const };
    throw new BenchReportError('invalid scenario evidence or schedule replay');
  }
}

export async function replayCapture(home: string, anchor: string, mode: 'verify' | 'recover' = 'verify') {
  const value = await readCapture(home, anchor, undefined, mode);
  return 'result' in value ? value.result : value;
}

/** Bench folders have one package beside the run, held in memory until the agent has exited. */
export function replayBenchCapture(home: string, anchor: string, worldBytes: Buffer, mode: 'verify' | 'recover') {
  return readCapture(home, anchor, worldBytes, mode);
}
