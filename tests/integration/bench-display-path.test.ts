import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { displayPath, reportInput } from '../../src/cli/output.ts';

const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));

test('copying the printed report and run folder works without a shell, including paths with spaces', async t => {
  const parent = await mkdtemp(join(realpathSync(tmpdir()), 'pn-paste-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const cwd = join(parent, 'project'), home = join(parent, 'local profile');
  await mkdir(cwd); await mkdir(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, PRACTONAUT_HOME: join(home, 'my runs') };
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args, '--json'], { cwd, env, encoding: 'utf8' });
  const result = run('bench', '--agent', 'oracle', '--tasks', 'connect', '--mirror', 'off');
  assert.equal(result.status, 0, result.stderr);
  const { report, runsDirectory } = JSON.parse(result.stdout);
  assert.match(report, /^~\/my runs\//);
  assert.equal(report, runsDirectory + '/report.json');
  const actual = join(home, report.slice(2)), contents = await readFile(actual);
  await t.test('the first score in the quickstart can be rechecked', async () => {
    const checked = run('report', report, '--verify', '--html', 'result.html');
    assert.equal(checked.status, 0, checked.stderr);
    assert.ok((await readFile(join(cwd, 'result.html'))).length > 0);
    assert.equal(JSON.parse(checked.stdout).verification.level, 're-verified');
  });
  await t.test('a relocated report also accepts the printed --runs value', async () => {
    await writeFile(join(cwd, 'moved.json'), contents);
    for (const folder of [runsDirectory, runsDirectory + '/']) {
      const checked = run('report', 'moved.json', '--runs', folder, '--verify');
      assert.equal(checked.status, 0, checked.stderr);
      assert.equal(JSON.parse(checked.stdout).verification.level, 're-verified');
    }
  });
  await t.test('the same file on both sides is a valid comparison', async () => {
    const checked = run('compare', report, report, '--verify', '--html', 'comparison.html');
    assert.equal(checked.status, 0, checked.stderr);
    assert.ok((await readFile(join(cwd, 'comparison.html'))).length > 0);
    const { baseline, candidate } = JSON.parse(checked.stdout);
    assert.deepEqual([baseline.verification, candidate.verification], ['re-verified', 're-verified']);
  });
  await t.test('a failed HTML write never emits a successful comparison', () => {
    const failed = run('compare', actual, actual, '--html', 'absent/comparison.html');
    assert.equal(failed.status, 1, failed.stderr);
    assert.equal(failed.stdout, '');
    assert.equal(JSON.parse(failed.stderr).ok, false);
  });
  await t.test('explicit relative paths still name a literal tilde directory', async () => {
    await mkdir(join(cwd, '~'));
    await writeFile(join(cwd, '~', 'result.json'), contents);
    const check = run('report', './~/result.json');
    assert.equal(check.status, 0, check.stderr);
  });
  await t.test('comparison cannot replace either source with HTML', async () => {
    for (const pair of [[actual, 'moved.json'], ['moved.json', actual], [report, report]]) {
      const wrong = run('compare', ...pair, '--html', actual);
      assert.equal(wrong.status, 1, wrong.stderr);
      assert.equal(JSON.parse(wrong.stderr).error.code, 'usage');
      assert.deepEqual(await readFile(actual), contents);
    }
    const wrong = run('report', report, '--html', actual);
    assert.equal(wrong.status, 1, wrong.stderr);
    assert.deepEqual(await readFile(actual), contents);
  });
});

test('literal tilde directories never turn into home paths when copied back', () => {
  for (const file of ['./~/my report.json', join(process.cwd(), '~', 'my report.json')]) {
    const printed = displayPath(file);
    assert.equal(printed, './~/my report.json');
    assert.equal(reportInput(printed), printed);
  }
  for (const file of ['~user/file', '~/../other', '~//x', '~/', '~/./file', '~/D:/file', '~/a\\b', '$HOME/file']) {
    assert.equal(reportInput(file), file);
  }
});
