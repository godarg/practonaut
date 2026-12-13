import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { replayCapture } from '../../src/bench/scenario-replay.ts';
import { captureScenario } from '../../src/bench/scenario.ts';
import { verifySchedule, type ScheduleRecord } from '../../src/checker/schedule.ts';
import { packWorldJson } from '../../src/package/packer.ts';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startHost } from '../../src/host/server.ts';
import { TOKEN_HEADER, type HostReply, type HostView } from '../../src/host/protocol.ts';
import { createScenarioController } from '../../src/host/session.ts';
import { createPracticeMirror, HOST_TRANSACTION_MS, type MirrorFactory } from '../../src/host/mirror.ts';
import { BRIDGE_DEADLINE_MS } from '../../src/mcp/bridge.ts';
import { sdkClient } from '../mcp/client-helper.ts';
import { v2World } from './world-v2.ts';
import type { McpToolInputs } from '../../src/mcp/contracts.ts';

function ok<T>(reply: HostReply<T>): T {
  if (!reply.ok) assert.fail(reply.error.code);
  return reply.value;
}
export async function exerciseCoActor(t: TestContext, adapterId: 'excalidraw' | 'drawio', mirror?: MirrorFactory): Promise<void> {
  const world = v2World(adapterId === 'drawio' ? { app: { adapterId, versionRange: '32.4.1' } } : {});
  const scripted = structuredClone(world);
  scripted.tasks[0]!.schedule = [
    { after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } },
    { after: 2, action: { name: 'rename_step', params: { id: { step: 'Check' }, label: 'Inspect' } } },
    { after: 3, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Dispatched' } } },
  ];
  // Inject only at the mirror boundary, after the real browser has accepted the third edit.
  // Recovery, the restored snapshot and the reply all use the production path.
  let recoveryMs = 0, inject = false;
  const instrumented: MirrorFactory = async (...args) => {
    const real = await (mirror ?? createPracticeMirror)(...args);
    return {
      ...real,
      async apply(change, context) {
        const response = await real.apply(change, context);
        inject = response.ok && change.action.params.label === 'Dispatched';
        return response;
      },
      async snapshot(context) {
        const state = await real.snapshot(context);
        if (inject) { inject = false; state.objects.c!.deleted = true; }
        return state;
      },
      async recover(previous, onClose) {
        const started = performance.now();
        await real.recover(previous, onClose);
        recoveryMs = performance.now() - started;
      },
    };
  };
  await mkdir('.local', { recursive: true });
  const dir = await mkdtemp(resolve('.local/co-actor-'));
  try {
    const host = await startHost(world, { tokenDirectory: resolve(dir, 'tokens'), localDirectory: dir, mirror: 'required',
      controllerFactory: (_, options) => createScenarioController(scripted, options, instrumented) });
    try {
      const post = async (route: string, payload: object) => {
        const response = await fetch(host.origin + '/api/' + route, {
          method: 'POST', headers: { [TOKEN_HEADER]: host.token, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        return await response.json() as HostReply<{ view: HostView }>;
      };
      const action = { name: 'move_step' as const, params: { id: 'c', x: 760, y: 370 }, baseStep: 0 };
      const actor = { kind: 'co-actor', entry: 0 };
      for (const [route, body] of [['act', { action }], ['undo', {}], ['reset', { confirmed: true }]] as const) {
        const reply = await post(route, { expectedRevision: 0, ...body, actor });
        assert.equal(reply.ok ? 'accepted' : reply.error.code, 'invalid_request');
      }
      const client = await sdkClient(host);
      try {
        const forged = await client.call('act', { ...action, expectedRevision: 0, actor } as McpToolInputs['act']);
        assert.equal(forged.ok ? 'accepted' : forged.error.code, 'invalid_request');
        const before = ok(await client.call('observe', { lang: 'de' }));
        assert.equal(before.schedule?.changes, 0);
        assert.deepEqual(before.schedule?.entries[0]?.action.params.id, { step: 'Ship' });
        assert.match(String(before.schedule?.entries[0]?.description), /Ship.*Sent/);
        const start = performance.now();
        const moved = ok(await client.call('act', { ...action, expectedRevision: 0 }));
        const elapsed = performance.now() - start;
        assert.equal(moved.revision, 1);
        assert.equal(moved.step, 1);
        assert.equal(JSON.stringify(moved).includes('Sent'), false);
        const stale = await client.call('check_result', { expectedRevision: 1 });
        assert.equal(stale.ok ? 'accepted' : stale.error.code, 'stale_base');
        const full = ok(await client.call('observe', { detail: 'full', lang: 'both' }));
        assert.ok('log' in full);
        assert.equal(full.schedule?.changes, 1);
        assert.equal(full.schedule?.entries[0]?.status, 'done');
        assert.equal(full.revision, 2);
        assert.equal(full.history[0]?.actor.kind, 'agent');
        assert.deepEqual(full.history[1]?.actor, actor);
        assert.ok(full.history.every(row => row.mirrorConfirmed));
        assert.equal(full.practiceEvidence, false);
        const undo = ok(await post('undo', { expectedRevision: 2 }));
        assert.deepEqual(Object.keys(undo).sort(), ['delta', 'latencyMs', 'mirrorConfirmed', 'view']);
        assert.equal(undo.view.revision, 3);
        assert.equal(undo.view.schedule?.entries[1]?.status, 'done');
        const latest = ok(await client.call('observe', {}));
        assert.ok('recent' in latest.history);
        assert.deepEqual(latest.history.recent.at(-1)?.actor, { kind: 'co-actor', entry: 1 });
        assert.equal(latest.revision, 4);
        assert.equal(latest.step, 2);
        for (const [id, label] of [['b', 'Inspect'], ['c', 'Ship']] as const) {
          const o = latest.state.objects[id];
          assert.equal(o?.type === 'step' && o.label, label);
        }
        assert.equal((await post('export', { expectedRevision: 4 })).ok, false);
        t.diagnostic(`${adapterId}: two commits via MCP ${Math.round(elapsed)} ms, transaction pair budget ${2 * HOST_TRANSACTION_MS} ms, bridge deadline ${BRIDGE_DEADLINE_MS} ms`);
        assert.ok(elapsed < BRIDGE_DEADLINE_MS);
        const thirdStart = performance.now();
        const owner = ok(await client.call('undo', { expectedRevision: 4 }));
        const responseMs = performance.now() - thirdStart;
        assert.equal(owner.revision, 5);
        const restored = ok(await client.call('observe', {}));
        assert.equal(restored.revision, 5);
        assert.equal(restored.schedule?.entries[2]?.status, 'refused');
        const step = restored.state.objects.c;
        assert.equal(step?.type === 'step' && step.label, 'Ship');
        const invalid = await client.call('check_result', { expectedRevision: 5 });
        assert.equal(invalid.ok ? 'accepted' : invalid.error.code, 'real_tool_disagrees');
        t.diagnostic(`${adapterId}: rollback ${Math.round(recoveryMs)} ms, full MCP response ${Math.round(responseMs)} ms`);
        assert.ok(recoveryMs > 0);
        // Full reply time includes rollback and bounds the observed transport/serialization overhead.
        assert.ok(2 * HOST_TRANSACTION_MS + responseMs < BRIDGE_DEADLINE_MS);
      } finally { await client.close(); }
    } finally { await host.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function exerciseCapture(t: TestContext, adapterId: 'excalidraw' | 'drawio', mirrorFactory?: MirrorFactory) {
  const world = v2World(adapterId === 'drawio' ? { app: { adapterId, versionRange: '32.4.1' } } : {});
  world.tasks[0]!.schedule = [
    { after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } },
    { after: 3, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Long'.repeat(100) } } },
    { after: 4, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Returned' } } },
  ];
  const original = await packWorldJson(Buffer.from(JSON.stringify(world)));
  await mkdir('.local', { recursive: true });
  const directory = await mkdtemp(resolve('.local/c1-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from(original);
  const result = await captureScenario({ directory, taskId: 'T1', seed: 39, mirror: 'required', maxActions: 5, bytes,
    ...(mirrorFactory ? { mirrorFactory } : {}) }, async owner => {
    bytes.fill(0); // Package captured before the driver started, even if its caller changes the input.
    assert.deepEqual(await readdir(directory), []);
    const edit = ok(await owner.act({ expectedRevision: 0, action: { name: 'rename_step', params: { id: 'b', label: 'Inspect' }, baseStep: 0 } }));
    assert.equal(edit.mirrorConfirmed, true);
    assert.ok(owner.view().history[1]?.mirrorConfirmed);
    ok(await owner.undo({ expectedRevision: 2 }));
    ok(await owner.act({ expectedRevision: 3, action: { name: 'delete_step', params: { id: 'c' }, baseStep: 1 } }));
    ok(await owner.reset({ confirmed: true, expectedRevision: 4 }));
    assert.ok(owner.view().history[0]?.mirrorConfirmed);
    ok(await owner.check({ expectedRevision: 6 }));
  });
  assert.equal(result.status, 'captured');
  const { home, coActor, binding, actions, agentActions, mutations } = result.capture;
  assert.deepEqual(coActor, { planned: 3, fired: 3, accepted: 2, rejected: 1 });
  assert.equal(actions, 1);
  assert.equal(agentActions, 0);
  assert.equal(result.capture.counters.mutations, 4);
  assert.deepEqual(await readFile(resolve(home, 'world.pnworld')), original);
  const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
  assert.equal(binding.package.sha256, hash(original));
  const file = await readFile(resolve(home, 'mutations.jsonl'), 'utf8');
  assert.deepEqual(mutations, { entries: 8, omitted: 0, sha256: hash(file) });
  const records = file.trimEnd().split('\n').map(line => JSON.parse(line) as ScheduleRecord);
  assert.equal(records[4]?.action?.params.label, 'Long'.repeat(100));
  assert.deepEqual(records.map(row => [row.actor, row.revision, row.step]), [
    ['agent', 1, 1], ['co-actor', 2, 2], ['agent', 3, 1], ['agent', 4, 2], ['co-actor', 4, 2],
    ['agent', 5, 0], ['co-actor', 6, 1], ['agent', 6, 1],
  ]);
  const session = await readFile(resolve(home, 'session.json'));
  assert.equal(result.capture.session, hash(session));
  const expected = { coActor, actions, agentActions, scheduleHash: binding.scenarios[0]!.schedule, session, judged: true as const };
  const replay = verifySchedule({ world, taskId: 'T1', seed: 39, expected, records });
  assert.deepEqual(replay.outcomes.map(row => row.kept), [false, false, true]);
  const checked = await replayCapture(home, result.capture.anchor);
  assert.equal(checked.status, 'replayed');
  assert.deepEqual(checked.replay, { actions: 1, agentActions: 0, coActor, hash: replay.hash, outcomes: replay.outcomes });
  assert.deepEqual(await replayCapture(home, result.capture.anchor, 'recover'), checked);
  assert.throws(() => verifySchedule({ world, taskId: 'T1', seed: 39, expected, records: records.slice(0, 6) }));
}
