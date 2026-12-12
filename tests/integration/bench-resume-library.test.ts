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
        assert.deepEqual([restored.summary, restored.verification.level], [saved.summary, 're-verified']);
        assert.equal(restored.summary.judged, 0);
        return;
      }
      if (mode === 'complete') assert.doesNotMatch(recovered.stdout, /--tasks/);
      else checkHint(recovered.stdout, ['connect', 'decision']);
    } finally { await rm(home, { recursive: true, force: true }); }
  });
}

test('SIGINT leaves a draw.io task list that selects the same library', { skip: process.platform === 'win32' && 'Windows cannot send POSIX signals to another process' }, async () => {
  const home = await mkdtemp(join(realpathSync(tmpdir()), 'pn-signal-'));
  const child = spawn(process.execPath, [CLI, 'bench', '--agent', `${JSON.stringify(process.execPath)} ${JSON.stringify(AGENT)} family {mcp_config}`, ...tasks],
    { env: { ...process.env, PRACTONAUT_HOME: home, PN_TEST_AGENT_STATE: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const ready = join(home, 'pids.json'), deadline = Date.now() + 60_000;
    while (!existsSync(ready) && child.exitCode === null && Date.now() < deadline) await delay(50);
    assert.ok(existsSync(ready), stderr);
    child.kill('SIGINT');
    assert.equal((await closed)[0], 130, stderr);
    checkHint(stdout, ['decision']);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await closed;
    await rm(home, { recursive: true, force: true });
  }
});
