import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIBRARIES, loadLibraryOf } from '../../../src/library/index.ts';
import { ADAPTER_REGISTRY, type AdapterRegistry } from '../../../src/adapters/registry.ts';
import { createDrawioAdapter } from '../../../src/adapters/drawio/index.ts';
import { createProductionMirror } from '../../../src/host/mirror.ts';
import { createPracticeController } from '../../../src/host/session.ts';
import { drawioAvailability } from '../../support/drawio.ts';
import { ownBenchWorld, readOracleFile } from '../../../src/bench/world.ts';
import { runOracle } from '../../../src/authoring/from-scenes.ts';
import { checkInProcess } from '../../../src/cli/runtime.ts';
import { buildExportEnvelope, type CurrentSessionExport } from '../../../src/host/export-pair.ts';

test('reuse a draw.io route in its original app and reject even a rebound drawing from a different step', async t => {
  const availability = await drawioAvailability();
  if (!availability.ok) return t.skip(availability.skip);
  const registry: AdapterRegistry = { drawio: {
    ...ADAPTER_REGISTRY.drawio,
    create: (initial, options, probe) => createDrawioAdapter(initial, options, probe, { runtimePath: availability.runtime.runtimePath }),
  } };
  const dir = await mkdtemp(join(process.env.PRACTONAUT_HOME!, 'reuse-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../../../src/cli/main.ts', import.meta.url));
  const source = loadLibraryOf('drawio').world;
  const practice = await createPracticeController(source, { seed: 7, taskId: 'connect', mirror: 'required' },
    (state, world, start) => createProductionMirror(state, undefined, world, registry, start?.signal));
  const demonstrated = [
    { name: 'rename_step', params: { id: 'a', label: 'Private detour' } },
    { name: 'rename_step', params: { id: 'a', label: 'Submit' } },
    { name: 'connect', params: { from: 'a', to: 'b' } },
  ];
  async function snapshot() {
    const reply = await practice.export({ expectedRevision: practice.view().revision });
    assert.ok(reply.ok);
    return reply.value;
  }
  let before: CurrentSessionExport, after: CurrentSessionExport;
  try {
    before = await snapshot();
    for (const action of demonstrated) {
      const { revision, step } = practice.view();
      const reply = await practice.act({ expectedRevision: revision, action: { ...action, baseStep: step } });
      assert.ok(reply.ok);
    }
    after = await snapshot();
  } finally { await practice.close(); }

  const make = async (manifest: string, drawing: string, ...args: string[]) => {
    await writeFile(join(dir, 'session.json'), manifest);
    await writeFile(join(dir, 'drawing.drawio'), drawing);
    return spawnSync(process.execPath, [cli, 'tasks', 'from-session', 'session.json', 'drawing.drawio',
      '--out', 'packs/route', '--json', ...args], { cwd: dir, encoding: 'utf8' });
  };
  const root = join(dir, 'packs', 'route');
  const app = '--app=drawio';
  const rebound = buildExportEnvelope(JSON.parse(after.session.utf8).session, after.revision, before.native.utf8, source.app);
  for (const [manifest, drawing, option, code] of [
    [after.session.utf8, before.native.utf8, app, 'session_pair_invalid'],
    [rebound.session.utf8, before.native.utf8, app, 'session_state_mismatch'],
    [after.session.utf8, after.native.utf8, '--app=excalidraw', 'session_pair_invalid'],
  ] as const) {
    const refused = await make(manifest, drawing, option);
    assert.equal(refused.status, 2, refused.stderr);
    assert.equal(JSON.parse(refused.stderr).error.code, code);
    assert.equal(existsSync(root), false);
  }
  const conflict = await make(after.session.utf8, after.native.utf8, '--world', LIBRARIES.drawio.worldDir, '--app', 'excalidraw');
  assert.equal(conflict.status, 2, conflict.stderr);
  assert.equal(JSON.parse(conflict.stderr).error.code, 'session_world_mismatch');
  assert.equal(existsSync(root), false);
  const made = await make(after.session.utf8, after.native.utf8, app);
  assert.equal(made.status, 0, made.stderr);
  const { world } = await ownBenchWorld(join(root, 'world'));
  assert.deepEqual(world.app, source.app);
  assert.doesNotMatch(JSON.stringify(world) + made.stdout, /Private detour/);
  const oracle = await readOracleFile(join(root, 'oracle.json'));
  assert.deepEqual(oracle.steps, demonstrated);
  assert.ok(oracle.nearMisses.length);
  for (const route of [oracle, ...oracle.nearMisses]) {
    const run = runOracle(world, 5, 'route', route.steps);
    assert.ok(run.ok);
    const verdict = await checkInProcess(world, JSON.stringify(run.session.serialize()));
    assert.equal(verdict.passed, route === oracle);
  }
});
