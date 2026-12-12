import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { exemptEnd } from '../../src/challenge/ledger.ts';
import { parseMutations } from '../../src/bench/evidence.ts';
import { validateBenchReportV3 } from '../../src/bench/report.ts';
import { artifactReport, hash, sessionReport } from '../support/bench-v3.ts';

const row = { seq: 0, op: 'act', actor: 'co-actor', client: null, entry: 0, step: 1, revision: 1,
  action: { name: 'rename_step', params: { id: 'a', label: 'Send' }, baseStep: 1 },
  outcome: 'rejected', code: 'mirror_timeout', stage: 'deadline' };
const read = (input: unknown) => parseMutations(JSON.stringify(input) + '\n', 'v3');

test('a refused scheduled edit retains its stage and the complete resolved action', () => {
  assert.deepEqual(read(row), [row]);
});

function faultReport() {
  const report = sessionReport({ T: { 1: [null] } });
  const run = report.runs[0]!;
  report.environment.world.scenarios = [{ taskId: 'T', schedule: hash('5') }];
  Object.assign(run, {
    coActor: { planned: 1, fired: 1, accepted: 0, rejected: 1 },
    logs: { calls: null, mutations: { sha256: hash('e'), entries: 2, omitted: 0 } },
    failure: { reason: 'co_actor_fault', parser: null, code: null, beforeModelWork: null },
  });
  return report;
}

test('a scheduled infrastructure fault is a runner failure and earns no pass', () => {
  const report = validateBenchReportV3(faultReport());
  assert.equal(report.runs[0]!.failure?.reason, 'co_actor_fault');
  assert.equal(report.runs[0]!.pass, false);
  assert.equal(report.summary.infraErrors, 1);
  assert.equal(report.summary.judged, 0);
  assert.equal(exemptEnd({ status: 'infra_error', failure: report.runs[0]!.failure!, hostCalls: 0, reads: 0, tokens: 0 }), false);
});

test('only scheduled refusals can carry a stage, with the original step and an allowed code', () => {
  for (const [stage, code] of [
    ['admission', 'mirror_unavailable'], ['core', 'constraint_refused'], ['core', 'checker_invalid'],
    ['view', 'checker_invalid'], ['view', 'checker_fuel_exhausted'], ['view', 'result_too_large'],
    ['replay', 'replay_mismatch'], ['mirror', 'real_tool_disagrees'], ['mirror', 'diagnostic_unavailable'],
    ['mirror', 'mirror_timeout'], ['deadline', 'mirror_timeout'], ['defect', 'replay_mismatch'],
  ]) {
    const input = { ...row, stage, code };
    assert.deepEqual(read(input), [input]);
  }
  for (const changed of [
    { actor: 'agent', entry: undefined }, { outcome: 'accepted', code: undefined },
    { action: undefined }, { action: { ...row.action, baseStep: undefined } }, { step: 0 },
    { op: 'reset' }, { entry: 16 }, { client: 'cli' }, { code: undefined }, { stage: 'other' },
    { stage: 'core' }, { stage: 'view' }, { stage: 'mirror', code: 'precondition_failed' },
    { stage: 'defect', code: 'arbitrary_exception' },
    ...['view', 'admission', 'replay', 'deadline', 'defect', 'mirror'].map(stage => ({ stage, code: 'constraint_refused' })),
  ]) assert.throws(() => read({ ...row, ...changed }), /not a mutation record/);
});

test('older mutation records keep their shape and a stage cannot enter a /2 log', () => {
  const { stage: _stage, ...legacy } = row;
  assert.deepEqual(read(legacy), [legacy]);
  const { actor: _actor, entry: _entry, ...v2 } = legacy;
  assert.deepEqual(parseMutations(JSON.stringify(v2)), [v2]);
  assert.throws(() => parseMutations(JSON.stringify({ ...v2, stage: 'deadline' })), /not a mutation record/);
  const agent = { ...v2, actor: 'agent' };
  assert.deepEqual(read(agent), [agent]);
});

test('a runner cannot claim a scheduled fault without evidence, a triggering change and a refusal', () => {
  for (const change of [
    { coActor: undefined }, { logs: undefined },
    { logs: { calls: null, mutations: { sha256: hash('e'), entries: 1, omitted: 1 } } },
    { coActor: { planned: 1, fired: 1, accepted: 1, rejected: 0 } },
    { coActor: { planned: 1, fired: 0, accepted: 0, rejected: 0 } },
    { coActor: { planned: 17, fired: 1, accepted: 0, rejected: 1 } },
    { actions: 0, agentActions: 0, acceptedActions: 0, rejectedActions: 1 },
    { undos: 1 }, { resets: 1 }, { status: 'completed' }, { pass: true },
  ]) {
    const report = faultReport();
    Object.assign(report.runs[0]!, change);
    assert.throws(() => validateBenchReportV3(report));
  }
  for (const change of [{ beforeModelWork: false }, { beforeModelWork: true }, { code: '429' }, { parser: 'claimed' }]) {
    const report = faultReport();
    Object.assign(report.runs[0]!.failure!, change);
    assert.throws(() => validateBenchReportV3(report));
  }
  for (const report of [sessionReport({ T: { 1: [null] } }), artifactReport({ T: { 1: [null] } })]) {
    Object.assign(report.runs[0]!.failure!, { reason: 'co_actor_fault' });
    assert.throws(() => validateBenchReportV3(report));
  }
});

test('report --json checks consistency only and refuses an unscheduled co-actor fault', t => {
  mkdirSync('.local', { recursive: true });
  const dir = mkdtempSync(join('.local', 'schema-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'report.json');
  const cli = () => spawnSync(process.execPath, ['src/cli/main.ts', 'report', file, '--json'], { encoding: 'utf8', timeout: 15_000 });
  const value = faultReport();
  writeFileSync(file, JSON.stringify(value));
  const ok = cli();
  assert.ifError(ok.error);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { ok: true, schema: 'practonaut.bench/3', verdictLevel: 'session',
    verification: { level: 'consistency-checked' }, summary: value.summary });
  delete value.environment.world.scenarios;
  writeFileSync(file, JSON.stringify(value));
  const refused = cli();
  assert.ifError(refused.error);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /bench_report_invalid/);
});
