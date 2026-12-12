import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandReport } from '../../src/cli/bench.ts';

const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
const fixture = new URL('../fixtures/bench/v2/report.json', import.meta.url);

test('reject duplicate report paths before creating any files, including implicit card outputs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-outputs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, 'report.json'), output = join(dir, 'extra.xml');
  await copyFile(fixture, input);
  const original = await readFile(input);
  const cards = join(dir, 'cards');
  await mkdir(cards);
  for (const options of [
    ['--html', input],
    ['--badge', output],
    ['--badge', join(cards, 'card-light.svg'), '--card', cards],
    ['--card', join(dir, 'summary.png'), '--html', join(dir, 'summary-dark.png')],
    ['--card', cards, '--verify', '--verdict', join(cards, 'card-dark.svg')],
  ]) {
    const result = run('report', input, '--junit', output, ...options);
    assert.deepEqual(await readFile(input), original, 'input report must remain byte-identical');
    assert.equal(existsSync(output), false, 'no partial JUnit output');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /separate paths|getrennte Pfade/i);
  }
  const ok = run('report', input, '--junit', output, '--html', join(dir, 'view.html'), '--json');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(await readFile(output, 'utf8'), /<testsuites/);
  assert.deepEqual(await readFile(input), original);
});

test('refuse colliding --out and --junit before the first run, even with two paths to one directory', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-alias-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = join(dir, 'data'), alias = join(dir, 'alias');
  await mkdir(data);
  await symlink(data, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const out = join(data, 'same.json');
  for (const other of [out, join(alias, 'same.json')]) {
    const result = run('bench', '--agent', 'oracle', '--tasks', 'excalidraw/connect', '--mirror', 'off',
      '--seed-list', '1', '--out', out, '--junit', other, '--json');
    assert.equal(existsSync(out), false, 'the second writer must not replace the first report');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /separate paths|getrennte Pfade/i);
  }
});

test('an existing sibling file is never removed after failed exclusive creation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-sibling-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, 'summary.xml'), sibling = out + '.tmp-' + process.pid;
  await writeFile(sibling, 'not owned by the exporter');
  await assert.rejects(commandReport([fileURLToPath(fixture), '--junit', out, '--json']), /EEXIST/);
  assert.equal(existsSync(out), false);
  assert.equal(await readFile(sibling, 'utf8'), 'not owned by the exporter');
});
