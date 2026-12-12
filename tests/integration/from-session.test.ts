import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIBRARY_WORLD_DIR, loadLibrary } from '../../src/library/index.ts';
import { createPracticeSession } from '../../src/host/session.ts';
import { runOracle } from '../../src/authoring/from-scenes.ts';
import { checkInProcess } from '../../src/cli/runtime.ts';
import { ownBenchWorld, readOracleFile } from '../../src/bench/world.ts';

const CLI = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));

test('one library practice export becomes a pack with the demonstrated route and independently rejected near misses', { timeout: 180_000 }, async t => {
  const dir = await mkdtemp(join(process.env.PRACTONAUT_HOME!, 'session-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = join(dir, 'home');
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, PRACTONAUT_HOME: home } });
  const practice = await createPracticeSession(loadLibrary().world, { seed: 7, taskId: 'connect', mirror: 'required' });
  const demonstrated = [
    { name: 'rename_step', params: { id: 'a', label: 'Private detour' } },
    { name: 'rename_step', params: { id: 'a', label: 'Submit' } },
    { name: 'connect', params: { from: 'a', to: 'b' } },
  ];
  try {
    for (const action of [...demonstrated, { name: 'rename_step', params: { id: 'b', label: 'Undone' } }]) {
      const { revision, step } = practice.view();
      const reply = await practice.act({ expectedRevision: revision, action: { ...action, baseStep: step } });
      assert.ok(reply.ok);
    }
    assert.ok((await practice.undo({ expectedRevision: practice.view().revision })).ok);
    const exported = await practice.export({ expectedRevision: practice.view().revision });
    assert.ok(exported.ok);
    for (const file of [exported.value.session, exported.value.native]) await writeFile(join(dir, file.file), file.utf8);
  } finally { await practice.close(); }

  const args = ['tasks', 'from-session', 'practonaut-session.json', 'practonaut.excalidraw', '--out=packs/route', '--task', 'link', '--json'];
  const made = cli(...args);
  assert.equal(made.status, 0, made.stderr);
  assert.equal(JSON.parse(made.stdout).summary.oracleActions, 3);
  assert.doesNotMatch(made.stdout, /Private detour/);
  const root = join(dir, 'packs', 'route'), path = join(root, 'oracle.json');
  const { world } = await ownBenchWorld(join(root, 'world'));
  assert.doesNotMatch(JSON.stringify(world), /Private detour|Undone|nearMisses/);
  const oracle = await readOracleFile(path);
  assert.deepEqual(oracle.steps, demonstrated);
  assert.ok(oracle.nearMisses.length > 0);
  for (const route of [oracle, ...oracle.nearMisses]) {
    const run = runOracle(world, 5, 'link', route.steps);
    assert.ok(run.ok);
    const verdict = await checkInProcess(world, JSON.stringify(run.session.serialize()));
    assert.equal(verdict.passed, route === oracle);
  }

  assert.equal(cli(...args).status, 1);
  assert.deepEqual(await readOracleFile(path), oracle);
  const validation = cli('tasks', 'validate-pack', 'route', '--seed-list', '2,5', '--json');
  assert.equal(validation.status, 0, validation.stderr);
  const bench = cli('bench', '--pack', 'route', '--agent', 'oracle', '--mirror', 'required', '--seed-list', '5');
  assert.equal(bench.status, 0, bench.stderr);
  const folders = await readdir(join(home, 'bench'));
  assert.equal(folders.length, 1);
  const report = join(home, 'bench', folders[0]!, 'report.json');
  const [run] = JSON.parse(await readFile(report, 'utf8')).runs;
  assert.deepEqual([run.pass, run.checker.native.passed, run.referenceActions], [true, true, 3]);
  const checked = cli('report', report, '--verify', '--json');
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(JSON.parse(checked.stdout).verification.reverified, 1);

  const files = ['tasks', 'from-session', 'practonaut-session.json', 'practonaut.excalidraw'];
  const spaced = cli(...files, '--out', 'my packs/route');
  assert.equal(spaced.status, 0, spaced.stderr);
  assert.match(spaced.stdout, / play "my packs\/route\/world"/);
  const unusual = cli(...files, '--out', 'my $folder/route');
  assert.equal(unusual.status, 0, unusual.stderr);
  assert.doesNotMatch(unusual.stdout, / play .*\$folder/);
  const own = cli(...files, '--out', 'packs/own', '--world', LIBRARY_WORLD_DIR, '--json');
  assert.equal(own.status, 0, own.stderr);
  assert.deepEqual((await readOracleFile(join(dir, 'packs', 'own', 'oracle.json'))).steps, demonstrated);
  for (const extra of [['--out', 'packs/bad'], ['--force'], ['--task='], ['--json', '--json']]) {
    const refused = cli(...files, '--out', 'packs/bad', ...extra);
    assert.equal(refused.status, 1, refused.stderr);
    assert.equal(existsSync(join(dir, 'packs', 'bad')), false);
  }
  const mismatch = cli('--lang', 'de', ...args.filter(a => !a.startsWith('--out')), '--out', 'packs/bad', '--world', 'packs/route/world');
  assert.equal(mismatch.status, 2);
  assert.equal(JSON.parse(mismatch.stderr).error.code, 'session_pair_invalid');
  assert.match(JSON.parse(mismatch.stderr).error.message, /Ausgangswelt/);
  assert.equal(existsSync(join(dir, 'packs', 'bad')), false);
});
