// What `bench --recover` checks of a killed bench's agent, against the real system: the run folder's
// agent.pid as a real bench writes it while its agent runs, and recovery's real check of it (POSIX:
// the process group; Windows: the creation time read through Windows PowerShell). The unit tests
// (tests/unit/bench-agent-identity.test.ts) inject the system's answers; these do not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, realpathSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentEndCommand, agentRecoveryRefusal, agentStillRuns, creationTimeQuery, formatAgentRecord, parseAgentRecord, queryCreationTime, SPAWN_TOLERANCE_MS } from '../../src/bench/run.ts';

const CLI = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const AGENT = fileURLToPath(new URL('../support/bench-agent.ts', import.meta.url));

test('a real bench writes agent.pid as its JSON record of the running agent, and recovery refuses with the command that ends it', { timeout: 120_000 }, async () => {
  const state = await mkdtemp(join(realpathSync(tmpdir()), 'pn-agent-record-')), home = await mkdtemp(join(realpathSync(tmpdir()), 'pn-agent-record-home-'));
  try {
    const before = Date.now();
    const bench = spawn(process.execPath, [CLI, 'bench', '--agent', `${JSON.stringify(process.execPath)} ${JSON.stringify(AGENT)} record {mcp_config}`, '--tasks', 'connect', '--mirror', 'off', '--out', join(state, 'report.json')],
      { env: { ...process.env, PRACTONAUT_HOME: home, PN_TEST_AGENT_STATE: state }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = ''; bench.stderr.on('data', chunk => { stderr += chunk; }); bench.stdout.resume();
    await once(bench, 'exit');
    assert.ok(existsSync(join(state, 'record.json')), `the agent did not record: ${stderr}`);
    const seen = JSON.parse(await readFile(join(state, 'record.json'), 'utf8')) as { pid: number; startedBy: number; text: string | null; refusal: string | null };
    assert.ok(seen.text !== null, 'agent.pid exists in the run folder while the agent runs');
    // The exact format: one JSON line with the agent's own process id and the bench's start window.
    const match = /^\{"pid":(\d+),"spawnedAt":(\d+),"spawnMs":(\d+)\}\n$/.exec(seen.text);
    assert.ok(match, `agent.pid holds the JSON record, not a bare id: ${JSON.stringify(seen.text)}`);
    const [pid, spawnedAt, spawnMs] = [Number(match[1]), Number(match[2]), Number(match[3])];
    assert.equal(pid, seen.pid, 'the agent\'s own process id');
    assert.ok(spawnedAt >= before && spawnedAt <= seen.startedBy, 'the bench\'s clock just before it started the agent');
    assert.ok(spawnMs <= seen.startedBy - spawnedAt, 'the start took no longer than until the agent ran');
    assert.deepEqual(parseAgentRecord(seen.text), { pid, spawnedAt, spawnMs });
    // Recovery's real check while the agent ran: it is the agent, and the refusal names the command.
    assert.equal(seen.refusal, agentStillRuns('record-s1-r1', pid));
    assert.ok(seen.refusal!.includes(agentEndCommand(pid)));
    // The bench saw the agent end: its id left the run folder.
    const benches = await readdir(join(home, 'bench'));
    const runs = (await readdir(join(home, 'bench', benches[0]!), { recursive: true })).map(String);
    assert.deepEqual(runs.filter(name => name.endsWith('agent.pid')), [], 'no agent.pid is left once the bench has seen the agent end');
  } finally { await rm(state, { recursive: true, force: true }); await rm(home, { recursive: true, force: true }); }
});

const WINDOWS_ONLY: string | false = process.platform === 'win32' ? false : 'the identity query runs Windows PowerShell; POSIX recovery checks the process group (test above)';

test('Windows: recovery identifies a real running process by its creation time, refuses with taskkill, and recovers once it has ended', { timeout: 120_000, skip: WINDOWS_ONLY }, async () => {
  const spawnedAt = Date.now();
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  const spawnMs = Date.now() - spawnedAt;
  const exited = once(child, 'exit');
  try {
    const pid = child.pid!;
    const text = formatAgentRecord({ pid, spawnedAt, spawnMs });
    // The real query answers with the process's creation time, within the bench's start window.
    const created = await queryCreationTime(creationTimeQuery(pid));
    assert.equal(typeof created, 'number', `the creation time of a running process is read: ${String(created)}`);
    assert.ok((created as number) >= spawnedAt - SPAWN_TOLERANCE_MS && (created as number) <= spawnedAt + spawnMs + SPAWN_TOLERANCE_MS, `created ${String(created)} within ${spawnedAt}+${spawnMs}`);
    assert.equal(await agentRecoveryRefusal('w-s1-r1', text), agentStillRuns('w-s1-r1', pid, 'win32'));
    assert.match((await agentRecoveryRefusal('w-s1-r1', text))!, new RegExp(`taskkill /F /T /PID ${pid}`));
    // A record of a start an hour earlier names another process: not the agent, the run is recovered.
    assert.equal(await agentRecoveryRefusal('w-s1-r1', formatAgentRecord({ pid, spawnedAt: spawnedAt - 3_600_000, spawnMs })), null);
    child.kill(); await exited;
    // Ended: no process has the id, or Windows gave it to a process created later. Either way no refusal.
    assert.equal(await agentRecoveryRefusal('w-s1-r1', text), null);
  } finally { child.kill(); }
});

test('Windows: the real query answers gone only for an id no process has', { timeout: 60_000, skip: WINDOWS_ONLY }, async () => {
  // Windows process ids are multiples of 4 well below 2^31; this one is in GetProcessById's range.
  assert.equal(await queryCreationTime(creationTimeQuery(2_147_483_644)), 'gone');
  assert.equal(typeof await queryCreationTime(creationTimeQuery(process.pid)), 'number', 'this test\'s own process');
});
