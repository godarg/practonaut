/**
 * Internal one-run capture (PADR-0048 D10). No CLI, client launch, public export or verdict.
 * Only the trusted host has the schedule controller. A driver sees ordinary owner operations.
 */
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { canonicalJson, sha256Hex, stateHash } from '../canonical/index.ts';
import type { MirrorFactory } from '../host/mirror.ts';
import { CO_ACTOR_OUTCOMES, type HostView, type HostReply, type MutationReply, type MirrorMode, type PracticeController } from '../host/protocol.ts';
import { createScenarioController } from '../host/session.ts';
import { decodeUtf8 } from '../package/json.ts';
import { LIMITS, readWorldPackage } from '../package/index.ts';
import { ensurePrivateDirectory, isPrivateFile } from '../platform/private-fs.ts';
import { PACKAGE_VERSION } from '../version.ts';
import { loadWorldPackage, RUNTIME_LIMITS, TASK_LIMITS, type SessionData } from '../world/index.ts';
import { prepareScenario } from '../world/schedule.ts';
import { MAX_LOG_BYTES, MAX_LOG_LINES, MutationRecorder, mutationCounts, parseMutations, RUN_EVIDENCE } from './evidence.ts';
import { scenarioIdentity } from './identity.ts';
import { BENCH_WORLD_FILE } from './report.ts';
import type { RunCounters } from './run.ts';
import { readRegularFile, worldContentHash } from './world.ts';

/** Read all JSON entries and enforce package identity and asset rights, as for an ordinary world.
 * The detached action world is only for the engine. Bind the original schedule to the evidence. */
export async function readScenario(bytes: Uint8Array, taskId: string, seed: number) {
  const pkg = await readWorldPackage(bytes);
  const { world, source, scheduleFor } = prepareScenario(pkg.entry);
  loadWorldPackage({ ...pkg, entry: { ...world } });
  const schedule = source.tasks.find(task => task.id === taskId)?.schedule;
  if (!schedule) throw new Error('expected a scheduled task');
  const binding = {
    contentHash: worldContentHash(source), package: { path: BENCH_WORLD_FILE, sha256: pkg.archiveSha256 },
    scenarios: [{ taskId, schedule: stateHash(schedule) }],
    instance: { taskId, seed, identity: scenarioIdentity(world, scheduleFor, taskId, seed) },
  };
  return { source, binding, world };
}

interface CaptureOptions {
  bytes: Uint8Array; taskId: string; seed: number; directory: string;
  mirror: MirrorMode; mirrorFactory?: MirrorFactory; maxActions: number; checks?: number;
}
type Driver = Pick<PracticeController, 'view' | 'act' | 'undo' | 'reset' | 'check'>;

/** Refuse a partial transcript, even if a prefix would end on the same board. This checks
 * collection against the live host. The independent replayer alone can attest its meaning. */
export function transcript(recorder: MutationRecorder, counters: RunCounters, view: HostView) {
  const plan = view.schedule;
  if (!plan || recorder.omitted || recorder.records.length > MAX_LOG_LINES) throw new Error('missing schedule evidence');
  const text = recorder.text();
  if (Buffer.byteLength(text) > MAX_LOG_BYTES) throw new Error('oversize mutation log');
  const records = parseMutations(text, 'v3');
  const own = mutationCounts(records);
  if (own.act !== counters.act || own.accepted !== counters.accepted || own.rejected !== counters.rejected
    || own.undoCalls !== counters.undoCalls || own.undos !== counters.undos || own.resetCalls !== counters.resetCalls
    || own.resets !== counters.resets || own.checkCalls !== counters.check
    || plan.changes !== own.accepted + own.undos + own.resets) throw new Error('owner count mismatch');
  const guests = records.filter(record => record.actor === 'co-actor');
  const fired = plan.entries.filter(entry => entry.status !== 'pending');
  if (guests.length !== fired.length || records.length !== recorder.records.length) throw new Error('scheduled count mismatch');
  let fault = false;
  for (const [index, row] of guests.entries()) {
    const status = plan.entries[index], owner = records[row.seq - 1], accepted = row.outcome === 'accepted';
    if (!status || row.entry !== index || row.op !== 'act' || owner?.actor !== 'agent' || owner.outcome !== 'accepted'
      || owner.op === 'check' || row.action?.baseStep !== owner.step || row.step !== owner.step + Number(accepted)
      || row.revision !== owner.revision + Number(accepted)
      || (accepted ? status.status !== 'done' || status.step !== row.step
        : status.status !== 'refused' || status.code !== row.code || !row.stage)) throw new Error('scheduled outcome mismatch');
    if (row.stage && ['replay', 'mirror', 'deadline', 'defect'].includes(row.stage)) fault = true;
  }
  const accepted = guests.filter(item => item.outcome === 'accepted').length;
  const coActor = { planned: plan.entries.length, fired: guests.length, accepted, rejected: guests.length - accepted };
  const last = records.at(-1), actions = view.log.length;
  if ((last?.revision ?? 0) !== view.revision || (last?.step ?? 0) !== actions
    || view.history.length !== actions || view.history.some(item => item.actor.kind !== 'agent' && item.actor.kind !== 'co-actor'))
    throw new Error('history mismatch');
  return { text, fault, coActor, actions, agentActions: view.history.filter(item => item.actor.kind === 'agent').length,
    mutations: { sha256: sha256Hex(text), entries: records.length, omitted: 0 } };
}

type MutationBinding = { entries: number; omitted: number; sha256: string };

/** A scheduled run requires every line, including refusals. The ordinary bounded head
 * reader alone cannot distinguish a complete transcript from a parseable prefix. */
export async function readCapturedMutations(path: string, binding: MutationBinding) {
  const stat = await lstat(path);
  if (!isPrivateFile(stat) || stat.size > MAX_LOG_BYTES || binding.omitted !== 0 || binding.entries > MAX_LOG_LINES)
    throw new Error('incomplete scenario evidence');
  const bytes = await readRegularFile(path, stat.size);
  if (!bytes || bytes.length !== stat.size || sha256Hex(bytes) !== binding.sha256) throw new Error('scenario log changed');
  let lines = 0;
  for (const byte of bytes) if (byte === 10 && ++lines > MAX_LOG_LINES) throw new Error('too many scenario records');
  if (lines !== binding.entries || bytes.length && bytes.at(-1) !== 10) throw new Error('scenario line count mismatch');
  const text = decodeUtf8(bytes, RUN_EVIDENCE.mutations);
  const records = parseMutations(text, 'v3');
  if (records.length !== lines) throw new Error('empty scenario record');
  return records;
}

export const CAPTURE_MARKER = 'capture.json';
export const CAPTURE_FORMAT = 'practonaut.internal-capture/1';

type CaptureMetadata = Omit<ReturnType<typeof transcript>, 'text' | 'fault'> & {
  binding: Awaited<ReturnType<typeof readScenario>>['binding']; counters: RunCounters;
  settings: Pick<CaptureOptions, 'maxActions' | 'mirror' | 'checks'>;
};

export async function sealCapture(home: string, metadata: CaptureMetadata, session: string | null) {
  const { writeRunArtifact } = await import('./run.ts');
  const marker = Buffer.from(canonicalJson({ format: CAPTURE_FORMAT, run: basename(home), ...metadata, session }) + '\n');
  await writeRunArtifact(home, CAPTURE_MARKER, marker);
  if (!(await readRegularFile(join(home, CAPTURE_MARKER), marker.length))?.equals(marker)) throw new Error('incomplete capture marker');
  return sha256Hex(marker);
}

/** A fresh private directory for this capture only. Check the actual files after the last write.
 * Mark completeness last. Never create a checker.json, a bench recovery marker or a report. */
async function save(directory: string, bytes: Buffer, session: SessionData | null, log: string,
  metadata: CaptureMetadata) {
  const { writeRunArtifact, RUN_ARTIFACTS } = await import('./run.ts');
  await ensurePrivateDirectory(directory);
  const home = await mkdtemp(join(directory, 'capture-'));
  const envelope = session && Buffer.from(JSON.stringify(session));
  try {
    await writeRunArtifact(home, BENCH_WORLD_FILE, bytes);
    if (envelope) await writeRunArtifact(home, RUN_ARTIFACTS.session, envelope);
    await writeRunArtifact(home, RUN_EVIDENCE.mutations, log);
    await readCapturedMutations(join(home, RUN_EVIDENCE.mutations), metadata.mutations);
    if (!(await readRegularFile(join(home, BENCH_WORLD_FILE), bytes.length))?.equals(bytes)
      || envelope && !(await readRegularFile(join(home, RUN_ARTIFACTS.session), envelope.length))?.equals(envelope))
      throw new Error('incomplete scenario capture');
    const sessionHash = envelope && sha256Hex(envelope);
    // Keep this digest outside the captured directory. The marker cannot vouch for itself.
    return { home, session: sessionHash, anchor: await sealCapture(home, metadata, sessionHash) };
  } catch (error) {
    await rm(home, { recursive: true, force: true });
    throw error;
  }
}

// A host-only symbol is never part of a driver's reply, even for an in-process probe.
async function ownerReply(result: Promise<HostReply<MutationReply>>): Promise<HostReply<MutationReply>> {
  const reply = await result;
  if (!reply.ok) return reply;
  const { [CO_ACTOR_OUTCOMES]: _, ...value } = reply.value;
  return { ok: true, value };
}

const failed = (reason: 'evidence_incomplete' | 'runner') => ({ status: 'infra_error' as const, reason });

/** Only controlled local probes call this function. A captured run remains unjudged. */
export async function captureScenario(options: CaptureOptions, drive: (owner: Driver) => Promise<void>) {
  const { countingController } = await import('./run.ts');
  const { directory, taskId, seed, mirror, maxActions, checks, mirrorFactory } = options;
  if (options.bytes.length > LIMITS.maxArchiveBytes || !Number.isSafeInteger(maxActions) || maxActions < 1
    || maxActions > RUNTIME_LIMITS.maxActions || checks !== undefined && (!Number.isSafeInteger(checks) || checks < 0 || checks > TASK_LIMITS.checks))
    throw new Error('invalid scenario limits');
  const bytes = Buffer.from(options.bytes);
  const { source, binding } = await readScenario(bytes, taskId, seed);
  const recorder = new MutationRecorder('v3');
  const counters: RunCounters = { observe: 0, act: 0, accepted: 0, rejected: 0, undoCalls: 0, undos: 0, resetCalls: 0, resets: 0, check: 0, mutations: 0 };
  let view: HostView;
  try {
    const host = await createScenarioController(source, { taskId, seed, mirror, singleTask: true, ...(checks === undefined ? {} : { checks }) }, mirrorFactory);
    try {
      const owned = countingController(host, counters, maxActions, recorder);
      const actor = { kind: 'agent' as const, client: 'internal' };
      await drive({ view: owned.view, check: request => owned.check({ expectedRevision: request.expectedRevision }),
        act: request => ownerReply(owned.act({ expectedRevision: request.expectedRevision, action: structuredClone(request.action), actor })),
        undo: request => ownerReply(owned.undo({ expectedRevision: request.expectedRevision, actor })),
        reset: request => ownerReply(owned.reset({ expectedRevision: request.expectedRevision, confirmed: request.confirmed, actor })) });
      view = host.view();
    } finally {
      const closed = await host.close();
      if (closed && closed.outcome !== 'closed') throw new Error('scenario host failed to close');
    }
  } catch { return failed('runner'); }
  try {
    const { text, fault, ...observed } = transcript(recorder, counters, view);
    const metadata = { ...observed, binding, counters: { ...counters }, settings: { maxActions, mirror, ...(checks === undefined ? {} : { checks }) } };
    const saved = await save(directory, bytes, fault ? null : {
      schema: 'practonaut.session/1', world: { id: source.id, version: source.version }, seed, taskId,
      toolVersion: PACKAGE_VERSION, log: view.log, state: view.state, hash: view.hash,
    }, text, metadata);
    const capture = { ...saved, ...metadata };
    return fault ? { status: 'infra_error' as const, reason: 'co_actor_fault' as const, capture }
      : { status: 'captured' as const, capture };
  } catch { return failed('evidence_incomplete'); }
}
