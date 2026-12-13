// Named packs (PADR-0051) work without an installation or an author-side conversion.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const drawings = fileURLToPath(new URL('../../tasks/excalidraw/sources/connect/', import.meta.url));

async function authoredPack(t: TestContext, inProfile = false) {
  const dir = await mkdtemp(join(process.env.PRACTONAUT_HOME!, 'pack-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = join(dir, 'home'), packs = join(dir, 'shared tasks'), source = join(packs, 'release');
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8', env: { ...process.env, ...(inProfile ? { HOME: dir, USERPROFILE: dir } : {}), PRACTONAUT_HOME: home },
  });
  // The local alias differs from the identity that must survive in the report.
  const made = cli('tasks', 'from-scenes', join(drawings, 'start.excalidraw'), join(drawings, 'goal.excalidraw'),
    '--task', 'link-steps', '--out', source);
  assert.equal(made.status, 0, made.stderr);
  return { cli, dir, packs, source, benches: join(home, 'bench') };
}

test('a named external pack runs in the real app and re-verifies after the source is gone', { timeout: 180_000 }, async t => {
  const { cli, dir, packs, benches } = await authoredPack(t);
  const check = cli('tasks', 'validate-pack', 'release', '--packs-dir', packs, '--seed-list', '2,5', '--json');
  assert.equal(check.status, 0, check.stderr);
  const validated = JSON.parse(check.stdout);
  assert.deepEqual([validated.ok, validated.pack, validated.world.id, validated.tasks, validated.seeds],
    [true, 'release', 'link-steps', ['link-steps'], [2, 5]]);
  assert.equal(existsSync(benches), false, 'validation alone starts no bench');

  const bench = cli('bench', '--pack=release', '--packs-dir', packs, '--agent', 'oracle', '--mirror', 'required', '--seed-list', '5');
  assert.equal(bench.status, 0, bench.stderr);
  const folders = await readdir(benches);
  assert.equal(folders.length, 1);
  const moved = join(dir, 'moved');
  await rename(join(benches, folders[0]!), moved);
  await rm(packs, { recursive: true });

  const path = join(moved, 'report.json');
  const report = JSON.parse(await readFile(path, 'utf8'));
  const world = report.environment.world;
  assert.deepEqual([world.source, world.worldId, world.contentHash], ['own', 'link-steps', validated.world.contentHash]);
  assert.equal(report.runs.length, 1);
  // Only the missing arrow needs to be drawn.
  const run = report.runs[0];
  assert.deepEqual([run.id, run.pass, run.checker.native.passed, run.referenceActions], ['link-steps-s5-r1', true, true, 1]);
  const verify = cli('report', path, '--verify', '--json');
  assert.equal(verify.status, 0, verify.stderr);
  const result = JSON.parse(verify.stdout).verification;
  assert.deepEqual([result.level, result.reverified, result.unjudged, result.references], ['re-verified', 1, 0, 1]);
});

test('bench --json warns once before starting an external agent, not when recovering a bench', async t => {
  const { cli, packs, benches } = await authoredPack(t);
  const script = fileURLToPath(new URL('../support/bench-agent.ts', import.meta.url));
  const command = `${JSON.stringify(process.execPath)} ${JSON.stringify(script)} solve {mcp_config}`;
  const args = ['--lang', 'de', 'bench', '--agent', command, '--pack', 'release', '--packs-dir', packs, '--repeats', '2', '--mirror', 'off', '--json'];
  const result = cli(...args);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.deepEqual([receipt.summary.passed, receipt.agentFailures], [2, 0]);
  assert.doesNotMatch(result.stdout, /bench_unsealed/);
  const warnings = result.stderr.split('\n').filter(line => line.includes('bench_unsealed'));
  assert.equal(warnings.length, 1, result.stderr);
  assert.match(warnings[0]!, /Benutzerkonto.*Referenzlösungen.*MCP/);
  assert.doesNotMatch(warnings[0]!, /[/\\]|release|link-steps/);
  assert.ok(result.stderr.indexOf(warnings[0]!) < result.stderr.indexOf('practonaut bench: 2 Läufe'), result.stderr);

  // A complete bench needs no recovery. Its JSON diagnostic must stand alone.
  const [folder] = await readdir(benches);
  const recover = cli(...args, '--recover', join(benches, folder!));
  assert.equal(recover.status, 1, recover.stderr);
  assert.equal(JSON.parse(recover.stderr).error.code, 'usage');
});

test('unexpected code in a pack stops validation and bench before any run is created', async t => {
  const { cli, packs, source, benches } = await authoredPack(t);
  await writeFile(join(source, 'setup.js'), 'throw new Error("never execute pack content")');
  for (const result of [
    cli('tasks', 'validate-pack', 'release', '--packs-dir', packs, '--json'),
    cli('bench', '--pack', 'release', '--packs-dir', packs, '--agent', 'oracle', '--mirror', 'off', '--json'),
  ]) {
    assert.equal(result.status, 2, result.stderr);
    assert.equal(JSON.parse(result.stderr).error.code, 'task_pack_invalid');
  }
  assert.equal(existsSync(benches), false);
});

for (const inProfile of [false, true]) test(`bench --json separates progress and rechecks the evidence (${inProfile ? 'under ~/' : 'default profile'})`, async t => {
  const { cli, dir, packs } = await authoredPack(t, inProfile);
  const out = join(dir, 'saved report.json');
  const result = cli('--lang', 'de', 'bench', '--pack', 'release', '--packs-dir', packs, '--agent', 'oracle',
    '--out', out, '--mirror', 'off', '--json');
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /bench_unsealed/);
  const receipt = JSON.parse(result.stdout);
  const saved = JSON.parse(await readFile(out, 'utf8'));
  assert.equal(receipt.schema, saved.schema);
  assert.deepEqual(receipt.summary, saved.summary);
  assert.deepEqual([receipt.verdictLevel, receipt.verification.level, receipt.mirror, receipt.interrupted],
    ['session', 'consistency-checked', 'off', null]);
  assert.equal(receipt.report.endsWith('saved report.json'), true);
  assert.equal(result.stdout.includes('oracle.json'), false);
  // The CLI hides the account name even in JSON. Windows temp folders often live under ~.
  const profile = inProfile ? dir : homedir();
  const expand = (path: string) => path.startsWith('~/') ? join(profile, path.slice(2)) : path;
  if (inProfile) {
    assert.equal(receipt.report, '~/saved report.json');
    assert.match(receipt.runsDirectory, /^~\/home\/bench\//);
  }
  assert.equal(await realpath(expand(receipt.report)), await realpath(out));
  const rechecked = cli('report', expand(receipt.report), '--verify', '--runs', expand(receipt.runsDirectory), '--json');
  assert.equal(rechecked.status, 0, rechecked.stderr);
  assert.equal(JSON.parse(rechecked.stdout).verification.reverified, 1);
});
