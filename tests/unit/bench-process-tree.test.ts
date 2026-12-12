import assert from 'node:assert/strict';
import test from 'node:test';
import { agentStillRuns, keepsAgentId, killProcessTree } from '../../src/bench/run.ts';

// An agent's end is proven, or said not to be: Windows waits for taskkill from the system root,
// POSIX probes the group after SIGKILL. Platform, environment and processes are injected.

const noWait = async (): Promise<void> => {};

test('Windows: taskkill comes from the system root (any case of its name), not from PATH', async () => {
  const commands: string[] = [];
  const run = async (command: string): Promise<number> => { commands.push(command); return 0; };
  await killProcessTree(7, 'SIGKILL', 'win32', { run, env: { SystemRoot: 'C:\\Windows', Path: 'C:\\evil' } });
  await killProcessTree(7, 'SIGKILL', 'win32', { run, env: { SYSTEMROOT: 'D:\\WINNT', PATH: 'C:\\evil' } });
  await killProcessTree(7, 'SIGKILL', 'win32', { run, env: { PATH: 'C:\\evil' } });
  assert.deepEqual(commands, ['C:\\Windows\\System32\\taskkill.exe', 'D:\\WINNT\\System32\\taskkill.exe', 'taskkill.exe']);
});

test('Windows: the end resolves only once taskkill has ended, and says whether nothing of the tree is left', async () => {
  let release!: (status: number | null) => void, limit = 0;
  const run = (_command: string, _args: string[], limitMs: number): Promise<number | null> => { limit = limitMs; return new Promise(resolve => { release = resolve; }); };
  let settled = false;
  const ending = killProcessTree(7, 'SIGKILL', 'win32', { run, env: {}, limitMs: 1234 }).then(value => { settled = true; return value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'the bench waits for taskkill');
  assert.equal(limit, 1234, 'taskkill runs under the bound');
  release(0);
  assert.equal(await ending, true, 'taskkill ended the tree');
  const status = async (value: number | null): Promise<boolean> => killProcessTree(7, 'SIGKILL', 'win32', { run: async () => value, env: {} });
  assert.equal(await status(128), true, 'no such process: nothing is left');
  assert.equal(await status(1), false, 'taskkill failed');
  assert.equal(await status(null), false, 'taskkill did not end within the bound or could not start');
});

test('POSIX: after SIGKILL the group is probed until no process of it is left, within the bound', async () => {
  const esrch = Object.assign(new Error('no such process'), { code: 'ESRCH' });
  let probes = 0;
  const signals: Array<[number, NodeJS.Signals | 0]> = [];
  const kill = (pid: number, signal: NodeJS.Signals | 0): void => { signals.push([pid, signal]); if (signal === 0 && ++probes >= 3) throw esrch; };
  assert.equal(await killProcessTree(9, 'SIGKILL', 'linux', { kill, wait: noWait, limitMs: 1_000 }), true);
  assert.deepEqual(signals, [[-9, 'SIGKILL'], [-9, 0], [-9, 0], [-9, 0]]);
  const stays = (pid: number, signal: NodeJS.Signals | 0): void => { void pid; void signal; };
  assert.equal(await killProcessTree(9, 'SIGKILL', 'darwin', { kill: stays, wait: noWait, limitMs: 100 }), false, 'a group left at the bound is not proven ended');
  const denied = (): void => { throw Object.assign(new Error('not permitted'), { code: 'EPERM' }); };
  assert.equal(await killProcessTree(9, 'SIGKILL', 'linux', { kill: denied, wait: noWait, limitMs: 100 }), false, 'a group that refuses the signal is not proven ended');
  assert.equal(await killProcessTree(9, 'SIGTERM', 'linux', { kill: stays, wait: noWait }), false, 'SIGTERM only asks');
});

test('recovery names the command that ends the agent on its platform', () => {
  assert.equal(agentStillRuns('a-s1-r1', 2024, 'win32'), 'run a-s1-r1: its agent (process 2024) still runs; end it and its process tree (taskkill /F /T /PID 2024) and recover again');
  assert.equal(agentStillRuns('a-s1-r1', 2024, 'linux'), 'run a-s1-r1: its agent (process 2024) still runs; end it and its process group (kill -9 -2024) and recover again');
});

test('an exited agent leaves its id only where recovery can still check what may run', () => {
  assert.equal(keepsAgentId(true, 'linux'), false, 'POSIX: the group is proven gone');
  assert.equal(keepsAgentId(false, 'darwin'), true, 'POSIX: a group left at the bound stays checkable (its id is not reused while it has a process)');
  assert.equal(keepsAgentId(true, 'win32'), false);
  assert.equal(keepsAgentId(false, 'win32'), false, 'Windows: recovery checks only the exited process, whose id Windows reuses');
});
