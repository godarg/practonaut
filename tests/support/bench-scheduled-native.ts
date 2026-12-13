import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAgent } from '../../src/bench/agents.ts';
import { libraryWorld, recoverBench, runBench, type BenchOptions } from '../../src/bench/run.ts';
import type { ScenarioProbe } from '../../src/bench/scenario-bench.ts';
import { verifyBenchV3 } from '../../src/bench/verify.ts';
import { worldContentHash } from '../../src/bench/world.ts';
import { readGateReport } from '../../src/challenge/files.ts';
import { createPracticeMirror, type MirrorFactory } from '../../src/host/mirror.ts';
import { packWorldJson } from '../../src/package/packer.ts';
import { v2World } from './world-v2.ts';

const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const agent = fileURLToPath(new URL('./bench-agent.ts', import.meta.url));

async function run(app: 'drawio' | 'excalidraw', factory: MirrorFactory, wrong = false) {
  const world = v2World(app === 'drawio' ? { app: { adapterId: app, versionRange: '32.4.1' } } : {});
  for (const [id, label] of Object.entries({ a: 'Check', b: 'Ship', c: 'Receive' }))
    Object.assign(world.initialState.objects[id]!, { label });
  Object.assign(world.initialState.objects.ab!, { to: 'c', frameId: null });
  world.tasks[0]!.schedule = [{ after: 1, action: { name: 'rename_step', params: { id: { step: 'Receive' }, label: 'Received' } } }];
  const bytes = await packWorldJson(Buffer.from(JSON.stringify(world)));
  let original: string | undefined, exports = 0;
  const options: BenchOptions = { agent: resolveAgent([JSON.stringify(process.execPath), JSON.stringify(agent), 'result-crash', '{mcp_config}'].join(' ')),
    tasks: ['T1'], seeds: [1], repeats: 1, timeoutSeconds: 30, maxActions: 5, mirrorRequested: 'required', mirror: 'required',
    world: { source: 'own', bytes, world, contentHash: worldContentHash(world) },
    mirrorFactory: async (...args) => {
      const actual = await factory(...args);
      return { ...actual, async exportNative(context) {
        exports++;
        original = await actual.exportNative!(context);
        return wrong ? original.replaceAll('Received', 'Altered') : original;
      } };
    } };
  const probe: ScenarioProbe = { ownExport: true };
  const { directory, report } = await runBench(options, probe);
  assert.ok(report);
  const run = report.runs[0]!;
  assert.equal(exports, 1, run.note);
  assert.ok(original);
  const path = join(directory, 'report.json'), home = join(directory, run.id);
  await writeFile(path, JSON.stringify(report));
  return { directory, report, options, probe, run, path, home, original, bytes };
}

export async function nativeBench(app: 'drawio' | 'excalidraw', factory: MirrorFactory = createPracticeMirror) {
  const { directory, report, options, probe, run: first, path, home, original, bytes } = await run(app, factory);
  assert.deepEqual([first.pass, first.status, first.agentExitCode, first.actions, first.agentActions], [true, 'agent_failed', 7, 2, 1], first.note);
  assert.equal(first.checker?.native?.passed, true);
  assert.deepEqual(first.coActor, { planned: 1, fired: 1, accepted: 1, rejected: 0 });
  assert.equal(report.environment.mirror, 'required');
  assert.equal(report.environment.world.package.sha256, digest(bytes));
  assert.equal(first.artifacts?.native, digest(original));
  const nativePath = join(home, 'native.' + app);
  assert.deepEqual(await readFile(nativePath), Buffer.from(original));
  assert.equal(probe.witness?.native?.revision, 2);
  assert.equal((await verifyBenchV3(report, directory, libraryWorld, probe)).reverified, 1);
  assert.equal((await readGateReport(path, true, probe)).sessions?.size, 1);
  const restored = await recoverBench(options, directory, undefined, probe);
  const after = restored.report.runs[0]!;
  assert.deepEqual([after.pass, after.status, after.checker, after.coActor], [true, 'agent_failed', first.checker, first.coActor]);
  await assert.rejects(verifyBenchV3(report, directory, libraryWorld));
  await assert.rejects(readGateReport(path));
  await assert.rejects(recoverBench(options, directory));
}

export async function rejectNative(app: 'drawio' | 'excalidraw', factory: MirrorFactory = createPracticeMirror) {
  const { directory, report, options, probe, path, home, original } = await run(app, factory);
  const invalid = { code: 'bench_report_invalid' };
  const witness = probe.witness!;
  assert.ok(witness.native);
  const wrongRevision = { ...probe, witness: { ...witness, native: { ...witness.native, revision: 1 } } };
  await assert.rejects(verifyBenchV3(report, directory, libraryWorld, wrongRevision), invalid);
  await assert.rejects(recoverBench(options, directory, undefined, wrongRevision), invalid);
  await assert.rejects(readGateReport(path, true, wrongRevision), invalid);
  const incomplete = structuredClone(probe);
  delete incomplete.witness!.native;
  await assert.rejects(verifyBenchV3(report, directory, libraryWorld, incomplete), invalid);
  const nativePath = join(home, 'native.' + app);
  // A whitespace-only change still describes the same drawing. Even a re-hashed
  // report must fail the separate witness of the bytes the app originally produced.
  await writeFile(nativePath, original + '\n');
  report.runs[0]!.artifacts!.native = digest(original + '\n');
  await writeFile(path, JSON.stringify(report));
  await assert.rejects(readGateReport(path, false, probe), invalid);
  await assert.rejects(recoverBench(options, directory, undefined, probe), invalid);
  await rm(nativePath);
  const corrupt = { ...probe, witness: { ...witness, native: { ...witness.native, digest: '0'.repeat(64) } } };
  await assert.rejects(recoverBench(options, directory, undefined, corrupt), invalid);
  const lost = await recoverBench(options, directory, undefined, probe);
  assert.deepEqual([lost.report.runs[0]!.failure?.reason, lost.report.runs[0]!.pass, lost.remaining], ['evidence_incomplete', false, []]);
  await writeFile(path, JSON.stringify(lost.report));
  await assert.rejects(readGateReport(path, false, probe), { code: 'report_invalid' });
  const broken = await run(app, factory, true);
  assert.equal(broken.run.pass, false);
  assert.equal(broken.run.checker, null);
  assert.equal(broken.run.status, 'infra_error');
}
