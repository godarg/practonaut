// Count actual work inside the independent process. A wall-time threshold would
// depend on the CI runner and would not detect duplicate work on a fast machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session } from '../../src/core/session.ts';
import type { Action, World } from '../../src/world/types.ts';

test('one session uses one fully checked variant for replay and judgement', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-variant-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const world = JSON.parse(await readFile(new URL('../fixtures/core/world.json', import.meta.url), 'utf8')) as World;
  const golden = JSON.parse(await readFile(new URL('../fixtures/core/golden-final.json', import.meta.url), 'utf8')) as { seed: number; actions: Action[]; hash: string };
  const session = new Session(world, golden.seed, 'T1');
  for (const action of golden.actions) assert.equal(session.act(action).ok, true);
  assert.equal(session.hash, golden.hash);
  const worker = fileURLToPath(new URL('../../src/checker/main.ts', import.meta.url));
  const child = spawnSync(process.execPath, ['--max-old-space-size=256', worker], {
    input: JSON.stringify({ world, input: JSON.stringify(session.serialize()) }),
    env: { ...process.env, NODE_V8_COVERAGE: dir }, encoding: 'utf8',
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.equal(JSON.parse(child.stdout).passed, true);
  type Script = { url: string; functions: { functionName: string; ranges: { count: number }[] }[] };
  const scripts: Script[] = [];
  for (const file of await readdir(dir)) {
    if (file.endsWith('.json')) scripts.push(...JSON.parse(await readFile(join(dir, file), 'utf8')).result);
  }
  const calls = (file: string, name: string) => scripts.filter(s => s.url.endsWith('/src/world/' + file))
    .flatMap(s => s.functions).filter(f => f.functionName === name)
    .reduce((n, f) => n + f.ranges[0]!.count, 0);
  assert.equal(calls('variant.ts', 'generateVariant'), 1);
  // Worker ingress, variant source, substituted result. None may be dropped.
  assert.equal(calls('schema.ts', 'validateWorld'), 3);
});
