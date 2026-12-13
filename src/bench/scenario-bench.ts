/** Internal, single-run probes only. The caller retains the witness separately from
 * the run folder. Nothing in a package, report, argv or environment opts into this path. */
import { lstat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { canonicalJson, sha256Hex } from '../canonical/index.ts';
import { isPrivateDirectory, isPrivateFile } from '../platform/private-fs.ts';
import { LIMITS } from '../package/index.ts';
import { BENCH_WORLD_FILE, BenchReportError, nativeFileName, type BenchReportV3, type SessionReportV3, type SessionRunV3 } from './report.ts';
import type { BenchOptions } from './run.ts';
import { bindNative, requireNative, type Witness } from './scenario-native.ts';
import { readScenario } from './scenario.ts';
import { replayBenchCapture } from './scenario-replay.ts';
import { readRegularFile } from './world.ts';

type Scenario = Awaited<ReturnType<typeof readScenario>>;
export interface ScenarioProbe {
  ownExport?: true;
  witness?: Witness;
}

function invalid(): never { throw new BenchReportError('missing or inconsistent internal scenario evidence'); }

export async function beginProbe(options: BenchOptions, probe: ScenarioProbe, recovery: boolean) {
  const { world, tasks, seeds, agent } = options;
  const mirror = probe.ownExport ? 'required' : 'off';
  if (!world || world.source !== 'own' || tasks.length !== 1 || seeds.length !== 1 || options.repeats !== 1
    || options.mirror !== mirror || options.mirrorRequested !== mirror || (!probe.ownExport && options.mirrorFactory) || options.guard
    || agent.kind !== 'command' || options.references?.size || !!probe.witness !== recovery) invalid();
  if (world.bytes.length > LIMITS.maxArchiveBytes) invalid();
  const bytes = Buffer.from(world.bytes);
  const scenario = await readScenario(bytes, tasks[0]!, seeds[0]!);
  if (scenario.binding.contentHash !== world.contentHash) invalid();
  return { world: scenario.world, bytes, sha256: scenario.binding.package.sha256, scenario };
}

export function probeSettings(options: { checks?: number | undefined; maxActions: number }, mirror: 'required' | 'off') {
  return { mirror, maxActions: options.maxActions, ...(options.checks === undefined ? {} : { checks: options.checks }) };
}

export function processContext(report: BenchReportV3, run: SessionRunV3) {
  return sha256Hex(canonicalJson({ agent: report.agent, settings: report.settings, run: run.id,
    instance: report.instances, world: report.environment.world, stdout: run.stdout ?? null }));
}

// Recovery reads the same private regular files under bounded reads, including on a second
// read after replay. A directory, symlink, growing file or permission error is never a missing file.
export async function probeFile(home: string, name: string, max = 32 * 1024 * 1024): Promise<Buffer | null> {
  const path = join(home, name);
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return null;
  if (!isPrivateFile(info) || info.size > max) invalid();
  const bytes = await readRegularFile(path, info.size);
  if (!bytes || bytes.length !== info.size) invalid();
  return bytes;
}

export async function storedProbe(directory: string, probe: ScenarioProbe, mode: 'verify' | 'recover', scenario: Scenario, held?: Buffer) {
  const witness = probe.witness;
  if (!witness || witness.bench !== basename(directory) || !isPrivateDirectory(await lstat(directory))) invalid();
  const bytes = held ?? await probeFile(directory, BENCH_WORLD_FILE, LIMITS.maxArchiveBytes);
  if (!bytes || sha256Hex(bytes) !== scenario.binding.package.sha256) invalid();
  const native = probe.ownExport && witness.status !== 'infra_error' ? requireNative(witness) : null;
  if (!native && witness.native) invalid();
  // Only a sealed capture can record a fault, and only an unjudged run has one.
  if (witness.fault && (witness.anchor === null || witness.status !== 'infra_error')) invalid();
  if (witness.anchor === null) return null;
  const { taskId, seed } = scenario.binding.instance;
  const home = join(directory, `${taskId}-s${seed}-r1`);
  const result = await replayBenchCapture(home, witness.anchor, bytes, mode);
  if (!('proof' in result)) return null;
  if (!equal(scenario.binding, result.proof.binding)) invalid();
  // The replayed log names the same fault class, stage and code the caller retained, or none.
  const fault = result.result.status === 'infra_error' && result.fault ? { reason: 'co_actor_fault', ...result.fault } : null;
  if (!equal(witness.fault ?? null, fault)) invalid();
  if (native) {
    if (native.revision !== result.revision || native.session !== result.proof.session) invalid();
    const file = await probeFile(home, nativeFileName(scenario.world.app.adapterId));
    if (file === null && mode === 'recover') return null;
    if (!file || sha256Hex(file) !== native.native) invalid();
  }
  return result;
}

export type ReplayedProbe = Awaited<ReturnType<typeof storedProbe>>;

export function attribution(scenario: Scenario, result: ReplayedProbe) {
  if (result) {
    const { actions, agentActions, coActor } = result.result.replay;
    return { actions, agentActions, coActor };
  }
  const task = scenario.source.tasks.find(t => t.id === scenario.binding.instance.taskId)!;
  return { actions: 0, agentActions: 0, coActor: { planned: task.schedule!.length, fired: 0, accepted: 0, rejected: 0 } };
}

/**
 * After verification the only permitted loss of a prior judgement is a diagnostic
 * evidence_incomplete report (D10). It cannot replace the attempt or permit a retry.
 * The caller-held witness survives even when every file proving the verdict is gone.
 */
export function lostProbeJudgement(probe: ScenarioProbe, report: SessionReportV3): boolean {
  const prior = probe.witness;
  if (!prior || report.runs.length !== 1) invalid();
  return prior.status !== 'infra_error' && report.runs[0]!.status === 'infra_error';
}

/** Re-evaluate the package and log even on readback of a recovered report. Missing evidence
 * cannot demote a judged run via an edited report or substitute a different failure. */
export async function verifyProbe(report: BenchReportV3, directory: string, probe: ScenarioProbe, bytes: Buffer) {
  const mirror = probe.ownExport ? 'required' : 'off';
  const run = report.runs[0] as SessionRunV3, bound = report.environment.world;
  const witness = probe.witness;
  if (!witness || report.runs.length !== 1 || bound.source !== 'own' || report.references
    || report.environment.mirror !== mirror || report.settings.mirror !== mirror || report.agent.kind !== 'command'
    || witness.context !== processContext(report, run) || run.agentExitCode !== (report.recovered ? null : witness.exit)) invalid();
  const scenario = await readScenario(bytes, run.taskId, run.seed);
  const incomplete = run.failure?.reason === 'evidence_incomplete';
  const result = await storedProbe(directory, probe, incomplete && report.recovered ? 'recover' : 'verify', scenario, bytes);
  const { actions, agentActions, coActor } = attribution(scenario, result);
  if (!equal(bound.scenarios, scenario.binding.scenarios) || !equal(report.instances, [scenario.binding.instance])
    || actions !== run.actions || agentActions !== run.agentActions || !equal(coActor, run.coActor)) invalid();
  if (!result) {
    // A retained co-actor fault is an outcome: lost files cannot turn it into evidence_incomplete.
    if (witness.fault) throw new BenchReportError('the retained witness records a co_actor_fault whose evidence is missing; restore the original files');
    if (run.status !== 'infra_error' || !incomplete || run.checker || run.logs || run.toolCalls.total !== 0 || run.artifacts
      || run.acceptedActions || run.rejectedActions || run.undos || run.resets) invalid();
  } else {
    const { proof } = result;
    if (probe.ownExport && run.checker && !equal(bindNative(witness, run, result.revision), witness.native)) invalid();
    if (incomplete || witness.status !== run.status || !equal(proof.settings, probeSettings(report.settings, mirror))
      || !equal(proof.mutations, run.logs?.mutations) || proof.session !== (run.artifacts?.session ?? null)
      || (result.result.status === 'infra_error' ? run.failure?.reason !== 'co_actor_fault' : run.checker === null)) invalid();
  }
  return scenario;
}
