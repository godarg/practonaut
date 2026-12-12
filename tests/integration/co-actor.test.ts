import { test } from 'node:test';
import { exerciseCoActor } from '../support/co-actor.ts';

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { v2World } from '../support/world-v2.ts';

test('only the host edits as a colleague on Excalidraw: HTTP, stdio and real mirror', t => exerciseCoActor(t, 'excalidraw'));

test('a scheduled world cannot enter the public CLI, Player or benchmark', async t => {
  const world = v2World();
  world.tasks[0]!.schedule = [{ after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } }];
  await mkdir('.local', { recursive: true });
  const dir = await mkdtemp(resolve('.local/scheduled-world-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(resolve(dir, 'world.json'), JSON.stringify(world));
  const out = resolve(dir, 'unexpected.json');
  for (const command of [
    ['bench', '--agent', 'random', '--world', dir, '--mirror', 'off', '--max-actions', '1', '--out', out],
    ['play', dir, '--mirror', 'off', '--no-open'],
  ]) {
    const probe = spawnSync(process.execPath, ['src/cli/main.ts', '--lang', 'en', ...command], { encoding: 'utf8', timeout: 15_000 });
    assert.ifError(probe.error);
    assert.notEqual(probe.status, 0);
    assert.match(probe.stderr, /Scheduled tasks|E_WORLD_INVALID/);
    assert.equal(existsSync(out), false);
  }
});
