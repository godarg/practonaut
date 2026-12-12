import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentRecoveryRefusal, agentState, creationTimeQuery, formatAgentRecord, killRunningAgents, parseAgentRecord, parseCreationTime, queryCreationTime, settleExitedAgent, SPAWN_TOLERANCE_MS, type AgentProbe } from '../../src/bench/run.ts';

// A recorded agent id names the agent only while its identity holds: on Windows a process id is
// given to the next process once its holder has ended. Platform and system answers are injected.

const SPAWNED = Date.UTC(2026, 11, 12, 21, 0, 0);
const record = (pid = 4242, spawnMs = 30): string => formatAgentRecord({ pid, spawnedAt: SPAWNED, spawnMs });
/** A system where the process with the id exists (or not) and was created at `created`. */
const system = (alive: boolean, created: number | 'gone' | null | Error): AgentProbe & { asked: number } => {
  const probe = {
    asked: 0,
    alive: () => alive,
    creationTime: async () => { probe.asked += 1; if (created instanceof Error) throw created; return created; },
  };
  return probe;
};

test('the id file records the process id with the start time; an earlier bare process id stays readable', () => {
  assert.deepEqual(parseAgentRecord(record()), { pid: 4242, spawnedAt: SPAWNED, spawnMs: 30 });
  assert.deepEqual(JSON.parse(record()), { pid: 4242, spawnedAt: SPAWNED, spawnMs: 30 }, 'JSON, not a bare id');
  assert.deepEqual(parseAgentRecord('2024\n'), { pid: 2024, spawnedAt: null, spawnMs: null });
  for (const text of [null, '', 'abc', '0', '-5', '{"pid":"7"}', '{"pid":0,"spawnedAt":1}', '[1]', 'null']) assert.equal(parseAgentRecord(text), null, String(text));
  assert.deepEqual(parseAgentRecord('{"pid":7,"spawnedAt":"x"}'), { pid: 7, spawnedAt: null, spawnMs: null }, 'an unreadable time is no time');
});

test('Windows: the agent runs only when the process with its id was created when the bench started it', async () => {
  const at = parseAgentRecord(record())!;
  assert.equal(await agentState(at, 'win32', system(true, SPAWNED + 12)), 'runs', 'created during the start');
  assert.equal(await agentState(at, 'win32', system(true, SPAWNED - SPAWN_TOLERANCE_MS)), 'runs', 'within the clock tolerance before');
  assert.equal(await agentState(at, 'win32', system(true, SPAWNED + 30 + SPAWN_TOLERANCE_MS)), 'runs', 'within the tolerance after the start returned');
  assert.equal(await agentState(at, 'win32', system(true, SPAWNED + 30 + SPAWN_TOLERANCE_MS + 1)), 'ended', 'created later: another process got the id');
  assert.equal(await agentState(at, 'win32', system(true, SPAWNED + 3_600_000)), 'ended', 'an hour later: another process');
  assert.equal(await agentState(at, 'win32', system(true, SPAWNED - SPAWN_TOLERANCE_MS - 1)), 'ended', 'created before the bench started its agent');
  assert.equal(await agentState(at, 'win32', system(true, 'gone')), 'ended', 'the process ended meanwhile');
  assert.equal(await agentState(at, 'win32', system(true, null)), 'unknown', 'the creation time could not be read');
  assert.equal(await agentState(at, 'win32', system(true, new Error('spawn failed'))), 'unknown', 'the query failed');
  const none = system(false, SPAWNED);
  assert.equal(await agentState(at, 'win32', none), 'ended', 'no process has the id');
  assert.equal(none.asked, 0, 'nothing to identify');
});

test('Windows: an id file of an earlier bench (bare id) cannot be identified; POSIX checks the group as before', async () => {
  const bare = parseAgentRecord('2024\n')!;
  const asked = system(true, SPAWNED);
  assert.equal(await agentState(bare, 'win32', asked), 'unknown');
  assert.equal(await agentState(bare, 'win32', system(false, null)), 'ended');
  const posix = system(true, null);
  assert.equal(await agentState(bare, 'linux', posix), 'runs');
  assert.equal(await agentState(parseAgentRecord(record())!, 'darwin', posix), 'runs', 'POSIX: the group, whatever its start time');
  assert.equal(await agentState(bare, 'linux', system(false, null)), 'ended');
  assert.equal(posix.asked, 0, 'POSIX never asks for a creation time');
});

test('recovery names taskkill only for an agent whose identity is confirmed', async () => {
  assert.equal(await agentRecoveryRefusal('a-s1-r1', record(2024), 'win32', system(true, SPAWNED + 5)),
    'run a-s1-r1: its agent (process 2024) still runs; end it and its process tree (taskkill /F /T /PID 2024) and recover again');
  assert.equal(await agentRecoveryRefusal('a-s1-r1', record(2024), 'win32', system(true, SPAWNED + 60_000)), null, 'refuted: the run is recovered');
  assert.equal(await agentRecoveryRefusal('a-s1-r1', record(2024), 'win32', system(false, null)), null);
  const unknown = await agentRecoveryRefusal('a-s1-r1', record(2024), 'win32', system(true, null));
  assert.ok(unknown !== null, 'an unknown identity still refuses');
  assert.doesNotMatch(unknown, /taskkill|kill -9/, 'no command that would end another program');
  assert.match(unknown, /process 2024/); assert.match(unknown, /Task Manager/); assert.match(unknown, /agent\.pid/);
  assert.match(unknown, new RegExp(new Date(SPAWNED).toISOString().replace(/[.]/g, '\\.')), 'says when the bench started its agent');
  const bare = await agentRecoveryRefusal('a-s1-r1', '2024\n', 'win32', system(true, SPAWNED));
  assert.ok(bare !== null); assert.doesNotMatch(bare, /taskkill/); assert.match(bare, /earlier Practonaut/);
  assert.equal(await agentRecoveryRefusal('a-s1-r1', '2024\n', 'linux', system(true, null)),
    'run a-s1-r1: its agent (process 2024) still runs; end it and its process group (kill -9 -2024) and recover again', 'POSIX unchanged');
  assert.equal(await agentRecoveryRefusal('a-s1-r1', null, 'win32', system(true, SPAWNED)), null, 'no id file');
});

test('Windows: the creation time is asked from the system root only, with the id as a number', () => {
  const query = creationTimeQuery(2024, { SYSTEMROOT: 'C:\\Windows', Path: 'C:\\evil' })!;
  assert.equal(query.command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.ok(query.args.includes('-NoProfile') && query.args.includes('-NonInteractive'));
  assert.match(query.args.at(-1)!, /GetProcessById\(2024\)/);
  assert.equal(creationTimeQuery(2024, { Path: 'C:\\Windows\\System32' }), null, 'never a PowerShell found on PATH');
  assert.equal(creationTimeQuery(Number.NaN, { SystemRoot: 'C:\\Windows' }), null);
  assert.equal(creationTimeQuery(2 ** 31, { SystemRoot: 'C:\\Windows' }), null, 'beyond a Windows process id');
});

// FILETIME counts 100 ns from 1601-01-01 UTC. 1601 to 1970 is 369 years with 89 leap days
// (92 divisible by 4, minus 1700, 1800 and 1900): 134774 days × 86400 s = 11644473600 s.
const FILETIME_1970 = 11_644_473_600n * 10_000_000n;
const filetime = (ms: number): string => String(FILETIME_1970 + BigInt(ms) * 10_000n);

test('Windows: the identity answer is one line with its fixed prefix, a UTC FILETIME or gone; anything else is not known', () => {
  assert.equal(parseCreationTime(`practonaut-identity start ${filetime(SPAWNED + 123)}\r\n`), SPAWNED + 123);
  assert.equal(parseCreationTime(`practonaut-identity start ${String(FILETIME_1970 + BigInt(SPAWNED) * 10_000n + 9_999n)}\r\n`), SPAWNED, 'sub-millisecond ticks are cut, not rounded up');
  assert.equal(parseCreationTime('practonaut-identity start 116444736000000000\n'), 0, 'the Unix epoch');
  assert.equal(parseCreationTime('practonaut-identity gone\r\n'), 'gone');
  assert.equal(parseCreationTime('\uFEFFpractonaut-identity gone\r\n'), 'gone', 'a byte-order mark is no content');
  for (const text of [null, '', 'gone\r\n', '1797109200123\r\n', `start ${filetime(SPAWNED)}`, 'practonaut-identity\r\n', 'practonaut-identity unknown\r\n',
    'practonaut-identity start \r\n', 'practonaut-identity start -1\r\n', 'practonaut-identity start 12.5\r\n', 'practonaut-identity start 116444735999999999\r\n',
    `practonaut-identity start ${filetime(SPAWNED)}\r\npractonaut-identity gone\r\n`, `Get-CimInstance : Access denied\r\npractonaut-identity gone\r\n`, 'practonaut-identity gone\r\nextra',
    ' practonaut-identity gone', 'practonaut-identity  gone', 'PRACTONAUT-IDENTITY gone', `practonaut-identity start ${'9'.repeat(21)}`]) {
    assert.equal(parseCreationTime(text), null, JSON.stringify(text));
  }
});

// The real query runs only on Windows (tests/integration/bench-agent-identity-windows.test.ts); here
// a stand-in query (node) shows how its run is read: only exit 0 with one well-formed line answers.
test('the identity query answers only when it exits 0 with its answer line; an error, a timeout or other output is not known', async () => {
  const node = (code: string): { command: string; args: string[] } => ({ command: process.execPath, args: ['-e', code] });
  const line = `practonaut-identity start ${filetime(SPAWNED)}`;
  assert.equal(await queryCreationTime(node(`process.stdout.write(${JSON.stringify(line + '\r\n')})`)), SPAWNED);
  assert.equal(await queryCreationTime(node(`process.stdout.write('practonaut-identity gone\\r\\n')`)), 'gone');
  assert.equal(await queryCreationTime(node(`process.stdout.write('practonaut-identity gone\\r\\n'); process.exitCode = 1`)), null, 'gone with an error status is no answer');
  assert.equal(await queryCreationTime(node(`process.stdout.write(${JSON.stringify(line)}); process.exit(3)`)), null, 'a time with an error status is no answer');
  assert.equal(await queryCreationTime(node(`process.stderr.write('Access denied'); process.exit(3)`)), null);
  assert.equal(await queryCreationTime(node(`process.stdout.write('')`)), null, 'no output is not gone');
  assert.equal(await queryCreationTime(node(`setTimeout(() => process.stdout.write('practonaut-identity gone'), 5000)`), 300), null, 'past its bound');
  assert.equal(await queryCreationTime({ command: join(tmpdir(), 'pn-no-such-shell'), args: [] }), null, 'a shell that does not start');
  assert.equal(await queryCreationTime(null), null, 'no query (no system root)');
  // Wired into recovery: a probe whose query errs refuses without a command, never recovers.
  const failing: AgentProbe = { alive: () => true, creationTime: () => queryCreationTime(node(`process.stdout.write('practonaut-identity gone'); process.exit(1)`)) };
  assert.equal(await agentState(parseAgentRecord(record())!, 'win32', failing), 'unknown');
  const refusal = await agentRecoveryRefusal('a-s1-r1', record(2024), 'win32', failing);
  assert.ok(refusal !== null); assert.doesNotMatch(refusal, /taskkill/);
});

test('after the agent exits, Windows signals nothing and clears its id; POSIX keeps it until the group end is proven', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-agent-id-'));
  try {
    const file = join(dir, 'agent.pid');
    const calls: Array<[number, string, string]> = [];
    const killTree = (ended: boolean) => async (pid: number, signal: NodeJS.Signals, platform: NodeJS.Platform): Promise<boolean> => { calls.push([pid, signal, platform]); return ended; };
    await writeFile(file, record());
    assert.equal(await settleExitedAgent(4242, file, 'win32', { killTree: killTree(false) }), true);
    assert.deepEqual(calls, [], 'no taskkill on an exited process id');
    assert.equal(existsSync(file), false, 'the id leaves the run folder');
    await writeFile(file, record());
    assert.equal(await settleExitedAgent(4242, file, 'linux', { killTree: killTree(false) }), false, 'a group left at the bound is not proven ended');
    assert.deepEqual(calls, [[4242, 'SIGKILL', 'linux']]);
    assert.equal(await readFile(file, 'utf8'), record(), 'the group stays checkable by --recover');
    assert.equal(await settleExitedAgent(4242, file, 'darwin', { killTree: killTree(true) }), true);
    assert.equal(existsSync(file), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a forced stop removes the id file of each agent whose end it proves, before it resolves', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-agent-force-'));
  try {
    const ended = join(dir, 'a.pid'), left = join(dir, 'b.pid');
    await writeFile(ended, record(1)); await writeFile(left, record(2));
    const signals: Array<[number, string, string]> = [];
    const result = await killRunningAgents(new Map([[1, ended], [2, left]]), 'win32', { killTree: async (pid, signal, platform) => { signals.push([pid, signal, platform]); return pid === 1; } });
    assert.equal(result, false, 'one end is not proven');
    assert.deepEqual(signals, [[1, 'SIGKILL', 'win32'], [2, 'SIGKILL', 'win32']]);
    assert.equal(existsSync(ended), false, 'a proven end leaves no id behind once the stop resolves');
    assert.equal(existsSync(left), true, 'an unproven end stays for --recover');
    assert.equal(await killRunningAgents(new Map(), 'linux'), true, 'nothing running');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
