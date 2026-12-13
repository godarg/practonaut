import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseBenchArguments } from '../../src/cli/bench.ts';
import { fakeClaude } from '../support/fake-claude.ts';

const CLI = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const AGENT = fileURLToPath(new URL('../support/bench-agent.ts', import.meta.url));
const tasks = ['--tasks', 'drawio/connect,drawio/decision', '--mirror', 'off'];
function checkHint(stdout: string, remaining: string[]): void {
  const hint = /--tasks (\S+)/.exec(stdout);
  assert.ok(hint, stdout);
  const parsed = parseBenchArguments(['--agent', 'oracle', '--tasks', hint[1]!]);
  assert.deepEqual([parsed.library, parsed.tasks], ['drawio', remaining]);
}

for (const mode of ['stop', 'recover', 'complete', 'receipt']) {
  test(`draw.io resume instructions survive parsing after ${mode}`, async () => {
    const home = await mkdtemp(join(realpathSync(tmpdir()), 'pn-resume-'));
    try {
      const bin = join(home, 'bin'); await mkdir(bin); await fakeClaude(bin);
      const pathKey = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
      const env = { ...process.env, PRACTONAUT_HOME: home, [pathKey]: bin + delimiter + (process.env[pathKey] ?? ''), PN_FAKE_MODEL: 'claude-opus-5-5', PN_FAKE_MODE: 'usage-limit' };
      const args = [CLI, 'bench', '--agent', mode === 'complete' ? 'oracle' : 'claude-code', ...tasks];
      const out = join(home, 'separate.json');
      const output = mode === 'receipt' ? ['--json'] : [];
      const stopped = spawnSync(process.execPath, [...args, '--stop-on-infra', '--out', out, ...output], { encoding: 'utf8', env });
      assert.equal(stopped.status, mode === 'complete' ? 0 : 75, stopped.stderr);
      const report = JSON.parse(await readFile(out, 'utf8'));
      assert.deepEqual(report.settings.tasks, ['connect', 'decision']);
      if (mode === 'stop') {
        assert.deepEqual(report.interrupted.stopped.remaining, ['connect', 'decision']);
        checkHint(stopped.stdout, ['connect', 'decision']);
        return;
      }
      const [directory] = await readdir(join(home, 'bench'));
      const folder = join(home, 'bench', directory!);
      const recovered = spawnSync(process.execPath, [...args, '--recover', folder, ...output], { encoding: 'utf8', env });
      assert.equal(recovered.status, 0, recovered.stderr);
      const saved = JSON.parse(await readFile(join(folder, 'report.json'), 'utf8'));
      assert.deepEqual(saved.settings.tasks, ['connect', 'decision']);
      assert.equal(saved.environment.app.adapterId, 'drawio');
      if (mode === 'receipt') {
        const receipt = JSON.parse(stopped.stdout), restored = JSON.parse(recovered.stdout);
        assert.deepEqual(receipt.interrupted.stopped.remaining, ['connect', 'decision']);
        const resume = { source: 'library', adapterId: 'drawio', remaining: ['drawio/connect', 'drawio/decision'], partiallyJudged: [] };
        assert.deepEqual(receipt.resume, resume);
        assert.deepEqual(restored.resume, resume);
        assert.deepEqual(parseBenchArguments(['--agent', 'oracle', '--tasks', receipt.resume.remaining.join(',')]).library, 'drawio');
        assert.equal('resume' in saved || 'resume' in report, false);
        assert.deepEqual([restored.summary, restored.verification.level], [saved.summary, 're-verified']);
        assert.equal(restored.summary.judged, 0);
        return;
      }
      if (mode === 'complete') assert.doesNotMatch(recovered.stdout, /--tasks/);
      else checkHint(recovered.stdout, ['connect', 'decision']);
    } finally { await rm(home, { recursive: true, force: true }); }
  });
}

for (const scenario of [
  { title: 'SIGINT leaves a draw.io task list that selects the same library', flags: tasks, signal: 'SIGINT' },
  { title: 'SIGINT --json keeps the last unjudged task even when the report has every run', flags: [...tasks, '--json'], signal: 'SIGINT' },
  { title: 'SIGTERM --json distinguishes a partial task from a missing task', flags: ['--tasks', 'connect,decision', '--mirror', 'off', '--repeats', '2', '--json'], signal: 'SIGTERM' },
] as const) test(scenario.title, { skip: process.platform === 'win32' && 'Windows cannot send POSIX signals to another process' }, async () => {
  const home = await mkdtemp(join(realpathSync(tmpdir()), 'pn-signal-'));
  const child = spawn(process.execPath, [CLI, 'bench', '--agent', `${JSON.stringify(process.execPath)} ${JSON.stringify(AGENT)} family {mcp_config}`, ...scenario.flags],
    { env: { ...process.env, PRACTONAUT_HOME: home, PN_TEST_AGENT_STATE: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const ready = join(home, 'pids.json'), deadline = Date.now() + 60_000;
    while (!existsSync(ready) && child.exitCode === null && Date.now() < deadline) await delay(50);
    assert.ok(existsSync(ready), stderr);
    child.kill(scenario.signal);
    assert.equal((await closed)[0], 130, stderr);
    if (!scenario.flags.includes('--json')) checkHint(stdout, ['decision']);
    else {
      const receipt = JSON.parse(stdout);
      // The first attempt was judged, even though its agent only claimed success.
      assert.deepEqual([receipt.summary.judged, receipt.summary.passed, receipt.summary.infraErrors], [1, 0, 1]);
      if (scenario.signal === 'SIGINT') {
        assert.equal(receipt.interrupted, null);
        assert.deepEqual(receipt.resume, { source: 'library', adapterId: 'drawio', remaining: ['drawio/decision'], partiallyJudged: [] });
      } else {
        assert.deepEqual(receipt.interrupted, { plannedRuns: 4 });
        assert.deepEqual(receipt.resume, { source: 'library', adapterId: 'excalidraw', remaining: ['excalidraw/connect', 'excalidraw/decision'], partiallyJudged: ['excalidraw/connect'] });
      }
    }
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await closed;
    await rm(home, { recursive: true, force: true });
  }
});

for (const json of [true, false]) {
  test(`an infra stop within a task calls for review of seeds before repeating work (json=${json})`, async t => {
    const home = await mkdtemp(join(realpathSync(tmpdir()), 'pn-seed-stop-'));
    t.after(() => rm(home, { recursive: true, force: true }));
    const bin = join(home, 'bin'); await mkdir(bin); await fakeClaude(bin);
    const pathKey = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
    const env = { ...process.env, PRACTONAUT_HOME: home, [pathKey]: bin + delimiter + (process.env[pathKey] ?? ''),
      PN_FAKE_MODEL: 'claude-opus-5-5', PN_FAKE_LIMIT_AFTER: '1', PN_FAKE_STATE: home };
    const args = [CLI, 'bench', '--agent', 'claude-code', ...tasks, '--seed-list', '2,5', ...(json ? ['--json'] : [])];
    const stopped = spawnSync(process.execPath, [...args, '--stop-on-infra', '--out', join(home, 'outside.json')], { encoding: 'utf8', env });
    assert.equal(stopped.status, 75, stopped.stderr);
    const [directory] = await readdir(join(home, 'bench'));
    const recovered = spawnSync(process.execPath, [...args, '--recover', join(home, 'bench', directory!)], { encoding: 'utf8', env });
    assert.equal(recovered.status, 0, recovered.stderr);
    for (const result of [stopped, recovered]) {
      if (json) {
        const receipt = JSON.parse(result.stdout);
        assert.deepEqual([receipt.summary.judged, receipt.summary.passed], [1, 0]);
        assert.deepEqual(receipt.resume, { source: 'library', adapterId: 'drawio', remaining: ['drawio/connect', 'drawio/decision'], partiallyJudged: ['drawio/connect'] });
      } else {
        assert.match(result.stdout, /drawio\/connect,drawio\/decision/);
        assert.match(result.stdout, /Some runs of drawio\/connect have already been judged/);
        assert.doesNotMatch(result.stdout, /--tasks/);
      }
    }
    assert.equal(await readFile(join(home, 'starts'), 'utf8'), '2', 'recovery never starts an agent');
  });
}

test('a pack and an own world keep their local ID even when a library has the same task', async t => {
  const home = await mkdtemp(join(realpathSync(tmpdir()), 'pn-own-resume-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, encoding: 'utf8', env: { ...process.env, PRACTONAUT_HOME: join(home, 'data') } });
  const drawings = fileURLToPath(new URL('../../tasks/excalidraw/sources/connect/', import.meta.url));
  const made = cli('tasks', 'from-scenes', join(drawings, 'start.excalidraw'), join(drawings, 'goal.excalidraw'), '--task', 'connect', '--out', 'packs/custom');
  assert.equal(made.status, 0, made.stderr);
  const sleeper = [JSON.stringify(process.execPath), JSON.stringify(AGENT), 'sleep', '{mcp_config}'].join(' ');
  for (const source of ['pack', 'world']) {
    const input = source === 'pack' ? ['--pack', 'custom'] : ['--world', 'packs/custom/world'];
    const args = ['bench', ...input, '--agent', sleeper, '--timeout', '1', '--repeats', '2', '--mirror', 'off', '--json'];
    const stopped = cli(...args, '--stop-on-infra', '--out', source + '.json');
    assert.equal(stopped.status, 75, stopped.stderr);
    const receipt = JSON.parse(stopped.stdout);
    assert.deepEqual(receipt.resume, { source, adapterId: 'excalidraw', remaining: ['connect'], partiallyJudged: [] });
    assert.deepEqual(receipt.interrupted.stopped.remaining, ['connect']);
    const restored = cli(...args, '--recover', receipt.runsDirectory);
    assert.equal(restored.status, 0, restored.stderr);
    assert.deepEqual(JSON.parse(restored.stdout).resume, receipt.resume);
  }
  const done = cli('bench', '--pack', 'custom', '--agent', 'oracle', '--mirror', 'off', '--out', 'graded.json', '--json');
  assert.equal(done.status, 0, done.stderr);
  const receipt = JSON.parse(done.stdout);
  assert.deepEqual(receipt.resume, { source: 'pack', adapterId: 'excalidraw', remaining: [], partiallyJudged: [] });
  const recovered = cli('bench', '--pack', 'custom', '--agent', 'oracle', '--mirror', 'off', '--recover', receipt.runsDirectory, '--json');
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.deepEqual(JSON.parse(recovered.stdout).resume, receipt.resume);
});
