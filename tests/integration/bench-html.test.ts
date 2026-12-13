import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const agent = fileURLToPath(new URL('../support/bench-agent.ts', import.meta.url));
const bench = ['bench', '--agent', 'oracle', '--tasks', 'excalidraw/connect', '--mirror', 'off'];

async function workspace(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'pn-first-result-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PRACTONAUT_HOME: join(cwd, 'home') };
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8' });
  const read = (file: string) => readFile(join(cwd, file), 'utf8');
  return { cwd, run, read, env };
}

test('bench --html rechecks a single result even without --verdict and keeps the model-only limit visible', async t => {
  const { run, read } = await workspace(t);
  const first = run(...bench, '--html', 'my result.html', '--json');
  assert.equal(first.status, 0, first.stderr);
  const receipt = JSON.parse(first.stdout);
  assert.equal(receipt.html, 'my result.html');
  assert.equal(receipt.verification.level, 're-verified');
  assert.deepEqual([receipt.verification.reverified, receipt.verification.unjudged, receipt.summary.passed], [1, 0, 1]);
  const html = await read(receipt.html);
  assert.match(html, /re-verified from the artifacts/);
  assert.match(html, /model only \(no mirror\)/);
  assert.match(html, /Goal conditions/);
  assert.match(html, /Trajectory/);
  assert.doesNotMatch(html, /<script\b/i);
  const again = run('report', receipt.report, '--verify', '--html', 'again.html');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(await read('again.html'), html);
});

test('one recheck provides HTML, JUnit and the grader file with a separate report path', async t => {
  const { run, read } = await workspace(t);
  const result = run('--lang', 'de', ...bench, '--html=bild.html', '--out', 'bericht.json', '--junit', 'test.xml', '--verdict', 'grade.json');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^HTML: bild.html$/m);
  assert.match(await read('bild.html'), /aus den Artefakten nachgerechnet/);
  assert.match(await read('test.xml'), /name="practonaut.verification" value="re-verified"/);
  assert.equal(JSON.parse(await read('grade.json')).outcome, 'pass');
  assert.equal(JSON.parse(await read('bericht.json')).summary.passed, 1);
});

test('an infrastructure stop leaves a partial page with no verdict and the original exit code', async t => {
  const { run, read } = await workspace(t);
  // A command agent that never connects or completes cannot be judged.
  const sleeper = [JSON.stringify(process.execPath), JSON.stringify(agent), 'sleep', '{mcp_config}'].join(' ');
  const result = run('bench', '--agent', sleeper, '--tasks', 'connect,restyle-flow', '--mirror', 'off', '--timeout', '1',
    '--stop-on-infra', '--html', 'partial.html', '--json');
  assert.equal(result.status, 75, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.interrupted.plannedRuns, 2);
  assert.deepEqual([receipt.summary.passed, receipt.verification.reverified, receipt.verification.unjudged], [0, 0, 1]);
  assert.deepEqual(receipt.resume, { source: 'library', adapterId: 'excalidraw',
    remaining: ['excalidraw/connect', 'excalidraw/restyle-flow'], partiallyJudged: [] });
  const html = await read('partial.html');
  const again = run('report', receipt.report, '--verify', '--html', 'again.html');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(await read('again.html'), html);
  // The page keeps the planned-run count together with non-breaking spaces.
  assert.match(html, /Interrupted: 1\u00a0of\u00a02\u00a0planned runs/);
  assert.match(html, /0\/1\u00a0passed/);
  assert.match(html, /No verdict/);
  assert.doesNotMatch(html, /class="result pass"/);
});

test('reject existing, missing-parent, recovery and conflicting paths before starting a bench', async t => {
  const { cwd, run, read } = await workspace(t);
  const dir = join(cwd, 'data');
  await mkdir(dir);
  await symlink(dir, join(cwd, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(join(dir, 'old.html'), 'prior run');
  for (const flag of ['--out', '--junit', '--verdict']) {
    for (const other of ['data/result.html', 'alias/result.html']) {
      const result = run(...bench, '--html', 'data/result.html', flag, other);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /separate paths/);
    }
  }
  for (const args of [['--html', 'data/old.html'], ['--html', 'missing/result.html'], ['--html', 'one', '--html', 'two'], ['--html=']]) {
    const result = run(...bench, ...args);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
  }
  const recovery = run(...bench, '--html', 'data/result.html', '--recover', dir);
  assert.equal(recovery.status, 1);
  assert.match(recovery.stderr, /--verify --html/);
  assert.equal(await read('data/old.html'), 'prior run');
  assert.deepEqual(await readdir(dir), ['old.html']);
  assert.equal(existsSync(join(cwd, 'home', 'bench')), false);
});

test('a late write conflict preserves the other file, prints no receipt and never publishes a verdict', async t => {
  const { cwd, run, read } = await workspace(t);
  const script = join(cwd, 'writer.mjs'), output = join(cwd, 'result.html');
  await writeFile(script, "import { writeFileSync } from 'node:fs'; writeFileSync(process.argv[2], 'other writer', { flag: 'wx' });");
  const writer = [process.execPath, script, output].map(arg => JSON.stringify(arg)).join(' ');
  const result = run('bench', '--agent', writer + ' {mcp_config}', '--tasks', 'connect', '--mirror', 'off', '--html', output,
    '--verdict', 'grade.json', '--json');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /EEXIST/);
  assert.equal(result.stdout, '');
  const failure = errorJson(result.stderr);
  assert.equal(failure.ok, false);
  assert.equal(failure.error.code, 'usage');
  assert.deepEqual(failure.recovery.resume.remaining, []);
  assert.equal(JSON.parse(await read(failure.recovery.report)).summary.judged, 1);
  assert.equal(await read('result.html'), 'other writer');
  assert.equal(existsSync(join(cwd, 'grade.json')), false);
});

// Progress precedes one error object on stderr. No stdout receipt exists on an export error.
function errorJson(stderr: string) {
  return JSON.parse(stderr.slice(stderr.lastIndexOf('\n{') + 1));
}

for (const conflict of [false, true]) {
  test(`SIGINT in the final run with --html (${conflict ? 'late conflict' : 'fresh file'}) keeps the missing judgment discoverable`,
    { skip: process.platform === 'win32' ? 'SIGINT to another process requires POSIX' : false }, async t => {
      const { cwd, run, read, env } = await workspace(t);
      const family = [JSON.stringify(process.execPath), JSON.stringify(agent), 'family', '{mcp_config}'].join(' ');
      const child = spawn(process.execPath, [cli, 'bench', '--agent', family, '--tasks', 'drawio/connect,drawio/decision',
        '--mirror', 'off', '--html', 'result.html', '--verdict', 'grade.json', '--json'],
      { cwd, env: { ...env, PN_TEST_AGENT_STATE: cwd }, stdio: ['ignore', 'pipe', 'pipe'] });
      const closed = once(child, 'close');
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      try {
        const ready = join(cwd, 'pids.json'), until = Date.now() + 60_000;
        while (!existsSync(ready) && child.exitCode === null && Date.now() < until) await delay(50);
        assert.ok(existsSync(ready), stderr);
        if (conflict) await writeFile(join(cwd, 'result.html'), 'other writer', { flag: 'wx' });
        child.kill('SIGINT');
        const [code] = await closed;
        assert.equal(code, conflict ? 1 : 130, stderr);
        if (conflict) {
          assert.equal(stdout, '');
          assert.equal(await read('result.html'), 'other writer');
          assert.equal(existsSync(join(cwd, 'grade.json')), false);
          const failure = errorJson(stderr);
          assert.equal(failure.ok, false);
          assert.deepEqual(failure.error, { code: 'usage', message: 'cannot write result.html (EEXIST)' });
          assert.deepEqual(Object.keys(failure.recovery).sort(), ['report', 'resume', 'runsDirectory']);
        }
        const saved = conflict ? errorJson(stderr).recovery : JSON.parse(stdout);
        assert.deepEqual(saved.resume, { source: 'library', adapterId: 'drawio', remaining: ['drawio/decision'], partiallyJudged: [] });
        const report = JSON.parse(await read(saved.report));
        assert.deepEqual(report.runs.map((r: { status: string }) => r.status), ['completed', 'infra_error']);
        const check = run('report', saved.report, '--runs', saved.runsDirectory, '--verify', '--html', 'again.html', '--json');
        assert.equal(check.status, 0, check.stderr);
        assert.equal(JSON.parse(check.stdout).verification.unjudged, 1);
        if (!conflict) {
          assert.equal(await read('again.html'), await read('result.html'));
          assert.equal(JSON.parse(await read('grade.json')).outcome, 'unjudged');
        }
      } finally {
        if (child.exitCode === null && child.signalCode === null) { child.kill('SIGINT'); await closed; }
      }
    });
}

test('German text on a late HTML failure names the custom report and the unfinished task without printing a receipt', async t => {
  const { cwd, run, read } = await workspace(t);
  const script = join(cwd, 'race.mjs'), output = join(cwd, 'late.html');
  await writeFile(script, "import { writeFileSync } from 'node:fs'; writeFileSync(process.argv[2], 'prior', { flag: 'wx' }); process.exitCode = 1;");
  const writer = [process.execPath, script, output].map(arg => JSON.stringify(arg)).join(' ');
  const result = run('--lang', 'de', 'bench', '--agent', writer + ' {mcp_config}', '--tasks', 'drawio/connect',
    '--mirror', 'off', '--html', output, '--out', 'mein Bericht.json');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /EEXIST/);
  assert.match(result.stderr, /mein Bericht\.json/);
  assert.match(result.stderr, /--verify --runs/);
  assert.match(result.stderr, /drawio\/connect/);
  assert.equal(JSON.parse(await read('mein Bericht.json')).summary.judged, 0);
  assert.equal(await read('late.html'), 'prior');
});

test('a report write failure has no recovery claim or HTML file', async t => {
  const { cwd, run } = await workspace(t);
  const result = run(...bench, '--out', 'missing/report.json', '--html', 'absent.html', '--json');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(errorJson(result.stderr).recovery, undefined);
  assert.equal(existsSync(join(cwd, 'absent.html')), false);
});
