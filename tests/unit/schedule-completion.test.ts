import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as server from '../../src/host/server.ts';
import { HOST_ROUTES, TOKEN_HEADER, type PracticeController } from '../../src/host/protocol.ts';
import type { MirrorFactory, PracticeMirror } from '../../src/host/mirror.ts';
import { v2World } from '../support/world-v2.ts';

function world() {
  const value = v2World();
  value.tasks[0]!.schedule = [{ after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } }];
  return value;
}

/** Player assets the probe's host serves. The unit layer does not build the Player, and the
 * content of these files does not matter to completion. */
function stubAssets(): string {
  const directory = mkdtempSync(join(tmpdir(), 'pn-completion-assets-'));
  for (const name of ['index.html', 'player.js', 'player.css', 'tokens.css']) writeFileSync(join(directory, name), '');
  return directory;
}
/** One folder serves every fixture of this file and is removed when the file's tests end. */
const assets = stubAssets();
after(() => rmSync(assets, { recursive: true, force: true }));

async function fixture(changes: Partial<PracticeMirror> = {}) {
  let exported = 0, closed = 0;
  let controller!: PracticeController;
  const factory: MirrorFactory = async initial => ({
    async apply() { throw new Error('test mirror refuses writes'); },
    async replace() { throw new Error('test mirror refuses writes'); },
    async snapshot() { return structuredClone(initial); },
    async png() { throw new Error('unexpected picture'); },
    async exportNative() { exported++; return 'not a native document'; },
    async recover() {},
    async close() { closed++; return { outcome: 'closed' }; },
    ...changes,
  });
  const owner = await server.startScenarioProbe(world(), { taskId: 'T1', seed: 1, assetDirectory: assets }, inner => (controller = inner), factory);
  return { owner, controller, counts: () => ({ exported, closed }) };
}

test('an admitted request still reading its body prevents completion', async t => {
  const { owner, counts } = await fixture();
  const { host } = owner;
  t.after(() => host.close());
  // 100 Continue proves admission while the body and its act are still outstanding.
  const req = request(host.origin + HOST_ROUTES.act, { method: 'POST', headers: {
    [TOKEN_HEADER]: host.token, Expect: '100-continue', 'Content-Type': 'application/json', 'Content-Length': 100,
  } });
  t.after(() => { req.destroy(); });
  await new Promise<void>((resolve, reject) => {
    req.once('continue', resolve);
    req.once('error', reject);
    req.flushHeaders();
  });
  await assert.rejects(owner.finish(0));
  await assert.rejects(owner.finish(0));
  assert.deepEqual(counts(), { exported: 0, closed: 1 });
});

test('only the owner can consume completion and never after a stale revision or deadline', async () => {
  for (const [revision, by, code] of [[1, undefined, 'stale_base'], [0, 0, 'mirror_timeout'], [0, Infinity, 'mirror_timeout']] as const) {
    const { owner, controller, counts } = await fixture();
    assert.equal('finish' in owner.host, false);
    assert.equal('finish' in controller, false);
    const ordinary = await controller.export({ expectedRevision: 0 });
    assert.ok(!ordinary.ok && ordinary.error.code === 'invalid_request');
    await assert.rejects(owner.finish(revision, by), { code });
    await assert.rejects(owner.finish(0), { code: 'session_busy' });
    assert.deepEqual(counts(), { exported: 0, closed: 1 });
  }
});

test('wrong snapshot, broken native and lost mirror never produce a pair', async () => {
  const cases: Partial<PracticeMirror>[] = [
    { async snapshot() { return { objects: {} }; } }, {},
    { async snapshot() { throw new Error('mirror lost'); } },
  ];
  for (const change of cases) {
    const { owner, counts } = await fixture(change);
    await assert.rejects(owner.finish(0));
    await assert.rejects(owner.finish(0));
    assert.deepEqual(counts(), { exported: change.snapshot ? 0 : 1, closed: 1 });
  }
});

test('a permanently stalled snapshot cannot overrun the owner deadline and still publish', async () => {
  const { owner, counts } = await fixture({ snapshot: () => new Promise(() => {}) });
  await assert.rejects(owner.finish(0, performance.now() + 50), { code: 'mirror_timeout' });
  assert.deepEqual(counts(), { exported: 0, closed: 1 });
});

test('a committed mirror rollback stays visible even when the real state has recovered', async () => {
  let recoveries = 0;
  const { owner, controller, counts } = await fixture({ async recover() { recoveries++; } });
  const reply = await controller.act({ expectedRevision: 0, action: { name: 'rename_step', params: { id: 'a', label: 'Move' } } });
  assert.equal(reply.ok, false);
  assert.equal(recoveries, 1);
  assert.equal(controller.view().revision, 0);
  await assert.rejects(owner.finish(0), { code: 'mirror_unavailable' });
  assert.deepEqual(counts(), { exported: 0, closed: 1 });
});
