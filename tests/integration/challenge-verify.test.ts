// Challenge verification must obtain a checker verdict for every counted near miss (PADR-0040,
// PADR-0047). A rejected move and an expired process are both missing evidence.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateSet } from '../../src/challenge/build.ts';
import { judgeNearMisses, verifySet, writeSet } from '../../src/challenge/files.ts';
import { GateInputError } from '../../src/challenge/gate.ts';

const tool = fileURLToPath(new URL('../../tools/challenge.ts', import.meta.url));
const hook = new URL('../support/stall-checker.ts', import.meta.url).href;
const fixture = generateSet('repair', [1], 1, 'dev');

async function example(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'pn-verify-set-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'set');
  const set = structuredClone(fixture);
  const files = await writeSet(set, dir, { family: 'repair', set: 'dev', difficulty: '1', seeds: [1] });
  const oracle = set.oracles[0]!;
  const save = () => writeFile(files.oracles[0]!, JSON.stringify(oracle));
  async function verify(stalled: number[] = []) {
    const starts = await mkdtemp(join(root, 'starts-'));
    const result = spawnSync(process.execPath, [tool, 'verify', dir], { encoding: 'utf8', env: {
      ...process.env, PN_STALL_DIR: starts, PN_STALL_AT: stalled.join(','),
      NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + hook].filter(Boolean).join(' '),
    } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, starts: (await readdir(starts)).length };
  }
  return { dir, oracle, set, save, verify };
}

test('a core refusal never earns a negative checker verdict in verify or the gate', async t => {
  const { oracle, set, save, verify } = await example(t);
  const miss = oracle.nearMisses[0]!;
  // A well-typed reference to a step that cannot exist before the first action.
  miss.steps = [{ name: 'delete_step', params: { id: { created: 0 } } }];
  await save();
  const result = await verify();
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /near_miss_unplayable/);
  assert.ok(result.stderr.includes(oracle.taskId) && result.stderr.includes(miss.id));
  assert.match(result.stderr, /invalid_reference/);
  assert.equal(result.stdout, '');
  await assert.rejects(judgeNearMisses(set.world, set.oracles, [1]),
    (e: unknown) => e instanceof GateInputError && e.code === 'near_miss_unplayable');
});

test('each task needs a matching sidecar with counterexamples', async t => {
  const { dir, oracle, save } = await example(t);
  await assert.rejects(verifySet(dir, []), (e: unknown) => e instanceof GateInputError && e.code === 'set_mismatch');
  for (const change of [{ taskId: 'repair-2' }, { worldId: 'another-world' }, { nearMisses: [] }]) {
    const original = structuredClone(oracle);
    Object.assign(oracle, change);
    await save();
    await assert.rejects(verifySet(dir), (e: unknown) => e instanceof GateInputError && e.code === 'set_mismatch');
    Object.assign(oracle, original);
  }
});

test('an unplayable reference fails before the checker starts', async t => {
  const { oracle, save, verify } = await example(t);
  oracle.steps = [{ name: 'delete_step', params: { id: { created: 0 } } }];
  await save();
  const result = await verify();
  assert.equal(result.status, 2);
  assert.equal(result.starts, 0);
  assert.match(result.stderr, /reference_unplayable.*step 1.*invalid_reference/);
  assert.equal(result.stdout, '');
});

test('a passing counterexample is still reported, with no second opinion', async t => {
  const { oracle, save, verify } = await example(t);
  oracle.nearMisses[0]!.steps = oracle.steps;
  await save();
  const result = await verify();
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stdout.includes('near miss passed: ' + oracle.taskId));
  assert.equal(result.starts, 1 + oracle.nearMisses.length);
});

test('a stalled reference and a stalled near miss retry only their checker process', async t => {
  const { oracle, verify } = await example(t);
  // Starts 1 and 2 are the reference, starts 3 and 4 the first counterexample.
  const result = await verify([1, 3]);
  assert.equal(result.status, 0, result.stderr);
  const n = oracle.nearMisses.length;
  assert.ok(result.stdout.includes('references passed 1/1; near misses failed ' + n + '/' + n));
  assert.equal(result.starts, 1 + n + 2);
});

test('three timed-out attempts stop verification without a partial success count', async t => {
  const { oracle, verify } = await example(t);
  const result = await verify([2, 3, 4]);
  assert.equal(result.status, 2);
  assert.equal(result.starts, 4);
  assert.match(result.stderr, /checker_timeout/);
  assert.ok(result.stderr.includes(oracle.taskId) && result.stderr.includes(oracle.nearMisses[0]!.id));
  assert.match(result.stderr, /seed 1/);
  assert.equal(result.stdout, '');
});
