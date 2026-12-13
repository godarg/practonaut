// The real generator is free to choose a tuning app. A declared set has exactly one source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const family of ['repair', 'layout']) test(`challenge generate ${family} takes an app for tuning only and refuses unknown apps`, () => {
  const dir = mkdtempSync(join(tmpdir(), 'pn-tuning-app-'));
  try {
    const run = (set: string, app: string, ...args: string[]) =>
      spawnSync(process.execPath, ['tools/challenge.ts', 'generate', family, '--app', app,
        '--set', set, '--out', join(dir, set), ...args], { encoding: 'utf8' });
    for (const [set, source] of [['probe', 'plan'], ['heldout', 'declaration']] as const) {
      const rejected = run(set, 'drawio');
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, new RegExp('--app is fixed by the ' + source));
      assert.equal(existsSync(join(dir, set)), false);
    }
    const invalid = run('dev', 'other');
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /--app must be/);
    assert.equal(existsSync(join(dir, 'dev')), false);
    for (const [set, app] of [['dev', 'drawio'], ['check', 'excalidraw']] as const) {
      const result = run(set, app, '--count', '1');
      assert.equal(result.status, 0, result.stderr);
      const world = JSON.parse(readFileSync(join(dir, set, 'world', 'world.json'), 'utf8'));
      assert.equal(world.app.adapterId, app);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
