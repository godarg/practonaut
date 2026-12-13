import { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkInProcess } from '../../src/cli/runtime.ts';
import { parseExportPair } from '../../src/host/export-pair.ts';
import { createPracticeMirror, type MirrorFactory } from '../../src/host/mirror.ts';
import { HOST_ROUTES, TOKEN_HEADER, type PracticeController } from '../../src/host/protocol.ts';
import { startScenarioProbe } from '../../src/host/server.ts';
import { v2World } from './world-v2.ts';

export async function exerciseCompletion(t: TestContext, app: 'drawio' | 'excalidraw', factory: MirrorFactory = createPracticeMirror) {
  const actionWorld = v2World(app === 'drawio' ? { app: { adapterId: app, versionRange: '32.4.1' } } : {});
  const world = structuredClone(actionWorld);
  world.tasks[0]!.schedule = [{ after: 1, action: { name: 'rename_step', params: { id: { step: 'Receive' }, label: 'Received' } } }];
  for (const mode of ['steady', 'late', 'http-late', 'divergent'] as const) await t.test(mode, async t => {
    let exported: string | undefined, controller!: PracticeController;
    let requestAfterSeal!: () => Promise<void>;
    const owner = await startScenarioProbe(world, { taskId: 'T1', seed: 39 }, inner => (controller = inner), async (...args) => {
      const actual = await factory(...args);
      return {
        ...actual,
        async exportNative(context) {
          exported = await actual.exportNative!(context);
          if (mode === 'http-late') await requestAfterSeal();
          if (mode === 'late') {
            const reply = await controller.undo({ expectedRevision: 2 });
            assert.ok(!reply.ok && reply.error.code === 'session_busy');
          }
          return mode === 'divergent' ? exported.replaceAll('Received', 'Altered') : exported;
        },
      };
    });
    t.after(() => owner.host.close());
    const post = async (path: string, value: object) => {
      const response = await fetch(owner.host.origin + path, { method: 'POST', headers: {
        [TOKEN_HEADER]: owner.host.token, 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
      return await response.json() as { ok: boolean; error?: { code: string } };
    };
    const acted = await post(HOST_ROUTES.act, { expectedRevision: 0, actor: { kind: 'agent', client: 'fixture' },
      action: { name: 'connect', params: { from: 'b', to: 'c' }, baseStep: 0 } });
    assert.equal(acted.ok, true, acted.error?.code);
    const view = owner.view();
    assert.equal(view.revision, 2);
    const denied = await post(HOST_ROUTES.export, { expectedRevision: 2 });
    assert.ok(!denied.ok && denied.error?.code === 'invalid_request');
    assert.equal(exported, undefined);
    requestAfterSeal = async () => {
      await assert.rejects(post(HOST_ROUTES.undo, { expectedRevision: 2 }));
    };
    const finished = owner.finish(view.revision);
    if (mode !== 'steady') {
      await assert.rejects(finished, { code: mode === 'divergent' ? 'real_tool_disagrees' : 'session_busy' });
      assert.equal(typeof exported, 'string');
      return;
    }
    const pair = await finished;
    assert.equal(pair.native.utf8, exported);
    assert.equal(pair.native.sha256, createHash('sha256').update(pair.native.utf8).digest('hex'));
    const manifest = parseExportPair(pair.session.utf8, actionWorld, pair.native.utf8);
    assert.deepEqual([manifest.revision, manifest.hash, manifest.session.log.length], [2, view.hash, 2]);
    assert.deepEqual(manifest.session.log, view.log);
    assert.equal((await checkInProcess(actionWorld, pair.native.utf8, { taskId: 'T1', seed: 39, reading: 'own-export' })).passed, true);
    assert.equal((await checkInProcess(actionWorld, JSON.stringify(manifest.session), { taskId: 'T1', seed: 39 })).passed, true);
    await assert.rejects(owner.finish(2));
    assert.equal((await controller.undo({ expectedRevision: 2 })).ok, false);
  });
}
