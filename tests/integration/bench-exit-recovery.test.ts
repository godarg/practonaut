import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolveAgent } from '../../src/bench/agents.ts';
import { runBench } from '../../src/bench/run.ts';
import { validateJunit } from '../support/junit-xsd.ts';

const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const agent = fileURLToPath(new URL('../support/bench-agent.ts', import.meta.url));
const command = (mode: string) => [JSON.stringify(process.execPath), JSON.stringify(agent), mode, '{mcp_config}'].join(' ');
const bench = (mode: string) => ['bench', '--agent', command(mode), '--tasks', 'connect', '--mirror', 'off', '--json'];

async function fixture(home: string, mode: string) {
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, PRACTONAUT_HOME: home } });
  const first = run(...bench(mode));
  assert.equal(first.status, 0, first.stderr);
  const root = join(home, 'bench'), folder = join(root, (await readdir(root))[0]!);
  const report = join(folder, 'report.json');
  const original = JSON.parse(await readFile(report, 'utf8')).runs[0];
  await rm(report);
  return { folder, original, report, run };
}

for (const [mode, status, verdict] of [['result-crash', 'agent_failed', 'agent_failed'], ['solve', 'completed', 'pass']] as const) {
  test('recover keeps the actual process outcome after solving with ' + mode, async t => {
    const home = await mkdtemp(join(tmpdir(), 'pn-exit-'));
    t.after(() => rm(home, { recursive: true, force: true }));
    const { folder, original, report, run } = await fixture(home, mode);
    assert.deepEqual([original.pass, original.status], [true, status]);
    const recovered = run(...bench(mode), '--recover', folder);
    assert.equal(recovered.status, 0, recovered.stderr);
    const file = join(home, 'grade.json');
    const checked = run('report', report, '--verify', '--verdict', file);
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).outcome, verdict);
    assert.equal(JSON.parse(await readFile(report, 'utf8')).runs[0].status, status);
  });
}

test('recovery requires the original command and its private exit record', async t => {
  const home = await mkdtemp(join(tmpdir(), 'pn-claim-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const { folder, original, report, run } = await fixture(home, 'result-crash');
  const changed = run(...bench('solve'), '--recover', folder);
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /preset-exit/);
  await rm(join(folder, original.id, 'preset-exit'));
  const missing = run(...bench('result-crash'), '--recover', folder);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /preset-exit/);
  assert.ok(!existsSync(report));
});

test('a late abort during the last run-end keeps the verdict and signals interruption', async () => {
  const stop = new AbortController();
  const result = await runBench({
    agent: resolveAgent(command('solve')), tasks: ['connect'], seeds: [1], repeats: 1,
    timeoutSeconds: 60, maxActions: 50, mirrorRequested: 'off', mirror: 'off', signal: stop.signal,
    guard: { start: async () => 1, end: async () => { stop.abort(); } },
  });
  assert.equal(result.report?.runs[0]?.pass, true);
  assert.equal(result.report?.runs[0]?.status, 'completed');
  assert.equal(result.interrupted, true);
});

test('recover writes the requested JUnit outside the evidence directory', async t => {
  const home = await mkdtemp(join(tmpdir(), 'pn-recover-junit-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const { folder, run } = await fixture(home, 'solve');
  const xml = join(home, 'result.xml');
  const result = run(...bench('solve'), '--recover', folder, '--junit', xml);
  assert.equal(result.status, 0, result.stderr);
  const text = await readFile(xml, 'utf8');
  assert.deepEqual(validateJunit(text), []);
  assert.match(text, /name="practonaut.verification" value="re-verified"/);
});

test('the recovery JUnit must never replace a report or run evidence', async t => {
  const home = await mkdtemp(join(tmpdir(), 'pn-recover-alias-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const { folder, original, report, run } = await fixture(home, 'solve');
  const checker = join(folder, original.id, 'checker.json'), before = await readFile(checker);
  for (const xml of [report, checker]) {
    const result = run(...bench('solve'), '--recover', folder, '--junit', xml);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--junit/);
    assert.ok(!existsSync(report));
    assert.deepEqual(await readFile(checker), before);
  }
});

test('recover keeps --fail-on-agent-error after the board passed', async t => {
  const home = await mkdtemp(join(tmpdir(), 'pn-recover-failure-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const { folder, run } = await fixture(home, 'result-crash');
  const result = run(...bench('result-crash'), '--recover', folder, '--fail-on-agent-error');
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /agent_failed/);
  assert.equal(JSON.parse(result.stdout).agentFailures, 1);
});
