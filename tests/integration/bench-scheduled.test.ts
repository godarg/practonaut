import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../../src/canonical/index.ts';
import type { ScenarioProbe } from '../../src/bench/scenario-bench.ts';
import { spawnSync } from 'node:child_process';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAgent } from '../../src/bench/agents.ts';
import { BENCH_WORLD_FILE } from '../../src/bench/report.ts';
import { libraryWorld, recoverBench, runBench, type BenchOptions } from '../../src/bench/run.ts';
import { verifyBenchV3 } from '../../src/bench/verify.ts';
import { worldContentHash } from '../../src/bench/world.ts';
import { readGateReport } from '../../src/challenge/files.ts';
import { createPracticeMirror, MirrorFault } from '../../src/host/mirror.ts';
import { packWorldJson } from '../../src/package/packer.ts';
import { resolvedDataPaths } from '../../src/platform/paths.ts';
import { v2World } from '../support/world-v2.ts';

const agent = fileURLToPath(new URL('../support/bench-agent.ts', import.meta.url));
const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
async function prepare(mode: string, extra: Partial<BenchOptions> = {}) {
  // The stand-in connects a to b. The goal needs Check -> Ship and two arrows.
  const world = v2World();
  for (const [id, label] of Object.entries({ a: 'Check', b: 'Ship', c: 'Receive' }))
    Object.assign(world.initialState.objects[id]!, { label });
  Object.assign(world.initialState.objects.ab!, { to: 'c', frameId: null });
  world.tasks[0]!.schedule = [{ after: 1, action: { name: 'rename_step', params: { id: { step: 'Receive' }, label: 'Received' } } }];
  const bytes = await packWorldJson(Buffer.from(JSON.stringify(world)));
  const options: BenchOptions = { agent: resolveAgent([JSON.stringify(process.execPath), JSON.stringify(agent), mode, '{mcp_config}'].join(' ')),
    tasks: ['T1'], seeds: [1], repeats: 1, timeoutSeconds: 30, maxActions: 5, mirrorRequested: 'off', mirror: 'off',
    world: { source: 'own', bytes, world, contentHash: worldContentHash(world) }, ...extra };
  return { options, bytes };
}
async function exercise(mode = 'result-crash') {
  const { options } = await prepare(mode);
  const probe: ScenarioProbe = {};
  const { directory, report } = await runBench(options, probe);
  assert.ok(report);
  const run = report.runs[0]!;
  const path = join(directory, 'report.json'), home = join(directory, run.id);
  await writeFile(path, JSON.stringify(report));
  return { directory, report, options, probe, run, path, home };
}

test('internal bench uses the same scheduled evidence for verification, recovery and gate', async () => {
  const { directory, report, options, probe, run, path } = await exercise();
  assert.deepEqual([run.pass, run.status, run.agentExitCode, run.actions, run.agentActions], [true, 'agent_failed', 7, 2, 1], run.note);
  assert.deepEqual(run.coActor, { planned: 1, fired: 1, accepted: 1, rejected: 0 });
  assert.equal(report.environment.mirror, 'off');
  assert.equal((await verifyBenchV3(report, directory, libraryWorld, probe)).reverified, 1);
  const log = (await readGateReport(path, true, probe)).sessions?.get(run.id)?.log;
  assert.ok(Array.isArray(log));
  assert.equal(log.length, 2);
  const restored = await recoverBench(options, directory, undefined, probe);
  const after = restored.report.runs[0]!;
  assert.deepEqual(after.coActor, run.coActor);
  assert.deepEqual([after.actions, after.agentActions, after.status, after.pass], [2, 1, 'agent_failed', true]);
  await assert.rejects(verifyBenchV3(report, directory, libraryWorld));
  await assert.rejects(readGateReport(path));
  await assert.rejects(recoverBench(options, directory));
  const check = spawnSync(process.execPath, [cli, 'report', path, '--verify', '--json'], { encoding: 'utf8' });
  assert.notEqual(check.status, 0);
  assert.match(check.stdout + check.stderr, /bench_report_invalid/);
});

test('a report cannot change the external witness, schedule, status, attribution or mutation binding', async () => {
  const { directory, report, options, probe, path, home } = await exercise('solve');
  const verify = (data = report, pin = probe) => verifyBenchV3(data, directory, libraryWorld, pin);
  const invalid = { code: 'bench_report_invalid' };
  await assert.rejects(verify(report, {}), invalid);
  assert.ok(probe.witness);
  await assert.rejects(verify(report, { witness: { ...probe.witness, anchor: '9'.repeat(64) } }), invalid);
  await assert.rejects(runBench(options, probe), invalid);
  await assert.rejects(runBench({ ...options, mirror: 'required' }, {}), invalid);
  await assert.rejects(runBench({ ...options, repeats: 2 }, {}), invalid);
  await assert.rejects(recoverBench(options, directory, undefined, {}), invalid);
  for (const edit of [
    (value: typeof report) => { value.runs[0]!.coActor!.planned++; },
    (value: typeof report) => { value.runs[0]!.status = 'agent_failed'; },
    (value: typeof report) => { value.environment.world.scenarios![0]!.schedule = '0'.repeat(64); },
    (value: typeof report) => { value.instances[0]!.identity = '0'.repeat(64); },
    (value: typeof report) => { value.settings.maxActions++; },
    (value: typeof report) => { value.runs[0]!.logs!.mutations.omitted++; },
  ]) {
    const changed = structuredClone(report);
    edit(changed);
    await assert.rejects(verify(changed), invalid);
  }
  const changed = structuredClone(report);
  changed.runs[0]!.coActor!.planned++;
  await writeFile(path, JSON.stringify(changed));
  await assert.rejects(readGateReport(path, true, probe), invalid);
  const log = join(home, 'mutations.jsonl'), original = await readFile(log);
  await writeFile(log, Buffer.concat([original, Buffer.from('\n')]));
  await assert.rejects(verify(), invalid);
  await assert.rejects(recoverBench(options, directory, undefined, probe), invalid);
  await writeFile(log, original);
  await rm(join(home, 'preset-exit'));
  await assert.rejects(recoverBench(options, directory, undefined, probe), /preset-exit/);
});

test('lost log after a judgement leaves evidence incomplete and blocks a replacement run', async () => {
  const { home, directory, options, probe, path, report } = await exercise('solve');
  assert.equal(report.runs[0]!.pass, true);
  await rm(join(home, 'mutations.jsonl'));
  await assert.rejects(readGateReport(path, false, probe), { code: 'bench_report_invalid' });
  const result = await recoverBench(options, directory, undefined, probe);
  const after = result.report.runs[0]!;
  assert.deepEqual([after.status, after.failure?.reason, after.pass, after.checker, after.artifacts],
    ['infra_error', 'evidence_incomplete', false, null, undefined]);
  assert.deepEqual(result.remaining, []);
  await writeFile(path, JSON.stringify(result.report));
  await assert.rejects(readGateReport(path, false, probe), { code: 'report_invalid' });
});

test('lost log after a failed attempt blocks gate input even when the caller ignores remaining', async () => {
  const { home, directory, options, probe, path, run } = await exercise('claim');
  assert.deepEqual([run.pass, run.status], [false, 'completed']);
  const log = join(home, 'mutations.jsonl'), original = await readFile(log);
  await rm(log);
  const result = await recoverBench(options, directory, undefined, probe);
  assert.equal(result.report.runs[0]!.failure?.reason, 'evidence_incomplete');
  await writeFile(path, JSON.stringify(result.report));
  await assert.rejects(readGateReport(path, true, probe), { code: 'report_invalid' });
  assert.deepEqual(result.remaining, []);
  // Restoring the original evidence brings back the original failure, never an extra try.
  await writeFile(log, original, { mode: 0o600 });
  const restored = await recoverBench(options, directory, undefined, probe);
  assert.deepEqual(restored.remaining, []);
  await writeFile(path, JSON.stringify(restored.report));
  const checked = (await readGateReport(path, false, probe)).report.runs[0]!;
  assert.deepEqual([checked.pass, checked.status], [false, 'completed']);
});

test('lost log after an agent process error cannot clear the attempt', async () => {
  const { home, options, directory, probe, run } = await exercise();
  assert.equal(run.status, 'agent_failed');
  await rm(join(home, 'mutations.jsonl'));
  const result = await recoverBench(options, directory, undefined, probe);
  assert.deepEqual(result.remaining, []);
  assert.equal(result.report.runs[0]!.failure?.reason, 'evidence_incomplete');
});

test('an unfinished capture is unjudged and a pending trigger still requires a witness', async () => {
  const missing = await exercise('plant-log');
  assert.equal(missing.run.failure?.reason, 'evidence_incomplete');
  assert.equal(missing.run.checker, null);
  const interrupted = await recoverBench(missing.options, missing.directory, undefined, missing.probe);
  assert.equal(interrupted.report.runs[0]!.failure?.reason, 'evidence_incomplete');
  assert.deepEqual(interrupted.remaining, ['T1']);
  const { directory, report, run, probe } = await exercise('claim');
  assert.deepEqual([run.pass, run.actions, run.coActor], [false, 0, { planned: 1, fired: 0, accepted: 0, rejected: 0 }]);
  assert.equal((await verifyBenchV3(report, directory, libraryWorld, probe)).reverified, 1);
  await assert.rejects(verifyBenchV3(report, directory, libraryWorld));
});

// Hand-constructed negative/positive controls on a real run. A deadline is a host claim,
// so the checker can validate where it occurred, not attest that time actually ran out.
test('only a replay-compatible fault can be recovered as co_actor_fault', async () => {
  const { directory, home, options, probe, path } = await exercise('solve');
  const log = join(home, 'mutations.jsonl'), marker = join(home, 'capture.json');
  const rows = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const proof = JSON.parse(await readFile(marker, 'utf8'));
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  assert.ok(probe.witness);
  Object.assign(rows[1], { outcome: 'rejected', step: 1, revision: 1, code: 'mirror_timeout' });
  Object.assign(proof, { session: null, actions: 1, coActor: { planned: 1, fired: 1, accepted: 0, rejected: 1 } });
  for (const file of ['session.json', 'checker.json', 'preset-exit', 'trace.json']) await rm(join(home, file), { force: true });
  for (const stage of ['mirror', 'core', 'deadline'] as const) {
    rows[1].stage = stage;
    const text = rows.map(row => JSON.stringify(row) + '\n').join('');
    await writeFile(log, text);
    proof.mutations.sha256 = hash(text);
    const sealed = canonicalJson(proof) + '\n';
    await writeFile(marker, sealed);
    // The caller retains the fault's class, stage and code with the anchor.
    const pin: ScenarioProbe = { witness: { ...probe.witness, status: 'infra_error', anchor: hash(sealed),
      fault: { reason: 'co_actor_fault', stage, code: 'mirror_timeout' } } };
    const recovery = recoverBench(options, directory, undefined, pin);
    if (stage !== 'deadline') { await assert.rejects(recovery, { code: 'bench_report_invalid' }); continue; }
    const { report } = await recovery;
    const run = report.runs[0]!;
    assert.deepEqual([run.pass, run.checker, run.failure?.reason, run.agentActions], [false, null, 'co_actor_fault', 1]);
    await writeFile(path, JSON.stringify(report));
    assert.equal((await readGateReport(path, true, pin)).sessions?.size, 0);
  }
});

/** The one bench folder a call creates, found without the runner's return value or its witness. */
async function newFolder(call: () => Promise<unknown>): Promise<{ directory: string; error: unknown }> {
  const root = join((await resolvedDataPaths()).home, 'bench');
  const before = new Set(await readdir(root).catch(() => []));
  const error = await call().then(() => undefined, (value: unknown) => value);
  const created = (await readdir(root)).filter(name => !before.has(name));
  assert.equal(created.length, 1);
  return { directory: join(root, created[0]!), error };
}
const stored = (directory: string) => stat(join(directory, BENCH_WORLD_FILE)).then(info => info.isFile(), () => false);

test('a judgement whose progress line throws keeps its world and witness and earns no second attempt', async () => {
  const { options } = await prepare('solve', { progress: () => { throw new Error('progress sink failed'); } });
  const probe: ScenarioProbe = {};
  const { directory, error } = await newFolder(() => runBench(options, probe));
  assert.match(String(error), /progress sink failed/);
  assert.equal(await stored(directory), true, 'the world is bound before the judgement is reported');
  assert.equal(probe.witness?.status, 'completed');
  assert.match(probe.witness?.anchor ?? '', /^[0-9a-f]{64}$/);
  assert.equal(probe.witness?.bench, basename(directory));
  // The retained witness refuses another attempt and recovers the original judgement.
  const quiet = { ...options };
  delete quiet.progress;
  await assert.rejects(runBench(quiet, probe), { code: 'bench_report_invalid' });
  const recovered = await recoverBench(quiet, directory, undefined, probe);
  const run = recovered.report.runs[0]!;
  assert.deepEqual([run.status, run.pass, run.checker?.session.passed], ['completed', true, true]);
  assert.deepEqual(recovered.remaining, []);
  const path = join(directory, 'report.json');
  await writeFile(path, JSON.stringify(recovered.report));
  assert.equal((await readGateReport(path, true, probe)).sessions?.size, 1);
});

test('an application-bound judgement whose progress line throws keeps its native binding', async () => {
  const { options } = await prepare('solve', { mirror: 'required', mirrorRequested: 'required', mirrorFactory: createPracticeMirror,
    progress: () => { throw new Error('progress sink failed'); } });
  const probe: ScenarioProbe = { ownExport: true };
  const { directory, error } = await newFolder(() => runBench(options, probe));
  assert.match(String(error), /progress sink failed/);
  assert.equal(probe.witness?.status, 'completed');
  assert.match(probe.witness?.native?.digest ?? '', /^[0-9a-f]{64}$/);
  const quiet = { ...options };
  delete quiet.progress;
  await assert.rejects(runBench(quiet, probe), { code: 'bench_report_invalid' });
  const recovered = await recoverBench(quiet, directory, undefined, probe);
  const run = recovered.report.runs[0]!;
  assert.deepEqual([run.status, run.pass, run.checker?.native?.passed], ['completed', true, true]);
  assert.deepEqual(recovered.remaining, []);
});

test('a sealed capture whose checker output cannot be written earns no second attempt', async () => {
  const { options } = await prepare('plant-dir');
  const probe: ScenarioProbe = {};
  const { directory, error } = await newFolder(() => runBench(options, probe));
  assert.equal((error as { code?: string }).code, 'bench_report_invalid');
  assert.equal(await stored(directory), true);
  assert.match(probe.witness?.anchor ?? '', /^[0-9a-f]{64}$/);
  assert.equal(probe.witness?.status, 'completed');
  await assert.rejects(runBench(options, probe), { code: 'bench_report_invalid' });
  // The planted folder is no missing file: recovery refuses instead of offering the task again.
  await assert.rejects(recoverBench(options, directory, undefined, probe), { code: 'bench_report_invalid' });
  await rm(join(directory, 'T1-s1-r1', 'checker.json'), { recursive: true });
  // Without the verdict file the witnessed judgement is lost, never replaced.
  const lost = await recoverBench(options, directory, undefined, probe).catch((value: Error & { code?: string }) => value);
  if (lost instanceof Error) assert.equal(lost.code, 'bench_report_invalid');
  else {
    assert.deepEqual(lost.remaining, []);
    const path = join(directory, 'report.json');
    await writeFile(path, JSON.stringify(lost.report));
    await assert.rejects(readGateReport(path, true, probe), { code: 'report_invalid' });
  }
});

/** A real co-actor fault: the scripted colleague's rename reaches a mirror that fails like a lost browser. */
async function coActorFault() {
  const options: BenchOptions = { ...(await prepare('solve')).options, mirror: 'required', mirrorRequested: 'required',
    mirrorFactory: async (...args) => {
      const actual = await createPracticeMirror(...args);
      return { ...actual, async apply(transition, context) {
        if (transition.action.name === 'rename_step') throw new MirrorFault('mirror_unavailable', 'test mirror lost');
        return actual.apply(transition, context);
      } };
    } };
  const probe: ScenarioProbe = { ownExport: true };
  const { directory, report } = await runBench(options, probe);
  assert.ok(report);
  const run = report.runs[0]!;
  assert.deepEqual([run.status, run.failure?.reason, run.coActor], ['infra_error', 'co_actor_fault', { planned: 1, fired: 1, accepted: 0, rejected: 1 }], run.note);
  const path = join(directory, 'report.json');
  await writeFile(path, JSON.stringify(report));
  return { options, probe, directory, path, log: join(directory, run.id, 'mutations.jsonl') };
}

test('the witness of a co-actor fault binds its class, stage and code', async () => {
  const { options, probe, directory, path } = await coActorFault();
  assert.deepEqual(probe.witness?.fault, { reason: 'co_actor_fault', stage: 'mirror', code: 'mirror_unavailable' });
  const otherStage: ScenarioProbe = { ...probe, witness: { ...probe.witness!, fault: { reason: 'co_actor_fault', stage: 'deadline', code: 'mirror_timeout' } } };
  await assert.rejects(recoverBench(options, directory, undefined, otherStage), { code: 'bench_report_invalid' });
  await assert.rejects(readGateReport(path, false, otherStage), { code: 'bench_report_invalid' });
  const unbound: ScenarioProbe = { ...probe, witness: { ...probe.witness! } };
  delete unbound.witness!.fault;
  await assert.rejects(recoverBench(options, directory, undefined, unbound), { code: 'bench_report_invalid' });
  assert.equal((await recoverBench(options, directory, undefined, probe)).report.runs[0]!.failure?.reason, 'co_actor_fault');
});

test('a co-actor fault whose mutation log is lost is neither replaced nor reclassified', async () => {
  const { options, probe, directory, path, log } = await coActorFault();
  const original = await readFile(log);
  await rm(log);
  const lost = await recoverBench(options, directory, undefined, probe).then(
    value => ({ reason: value.report.runs[0]!.failure?.reason, remaining: value.remaining }), (error: Error & { code?: string }) => error.code);
  assert.equal(lost, 'bench_report_invalid');
  await assert.rejects(readGateReport(path, false, probe), { code: 'bench_report_invalid' });
  await assert.rejects(runBench(options, probe), { code: 'bench_report_invalid' });
  // Restoring the original log brings back the recorded fault, never another attempt.
  await writeFile(log, original, { mode: 0o600 });
  assert.equal((await recoverBench(options, directory, undefined, probe)).report.runs[0]!.failure?.reason, 'co_actor_fault');
});
