/** Live evidence at the host boundary, before the bench/3 writer exists. The internal host
 * cannot export. Only this fixture assembles a session envelope from its real committed view. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateHash } from '../../src/canonical/index.ts';
import { verifySchedule, type ScheduleRecord } from '../../src/checker/schedule.ts';
import { CO_ACTOR_OUTCOMES, type HostReply, type MutationReply } from '../../src/host/protocol.ts';
import { createScenarioController } from '../../src/host/session.ts';
import { PACKAGE_VERSION } from '../../src/version.ts';
import type { Action } from '../../src/world/types.ts';
import { v2World } from '../support/world-v2.ts';

test('independent schedule replay binds the real mirrored history through undo and a refused colleague edit', async t => {
  const world = v2World();
  world.variants.cases = [{ id: 'translated', labels: { label: 'Ship' }, layoutOffset: { x: 20, y: -10 } }];
  const task = world.tasks[0]!;
  task.schedule = [
    { after: 1, action: { name: 'move_step', params: { id: { step: '{{label}}' }, x: 600, y: 200 } } },
    { after: 3, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Departed' } } },
  ];
  const host = await createScenarioController(world, { mirror: 'required', singleTask: true, seed: 39 });
  t.after(() => host.close());
  const records: ScheduleRecord[] = [];
  function record(reply: HostReply<MutationReply>, action?: Action) {
    if (!reply.ok) assert.fail(reply.error.code);
    const { view, mirrorConfirmed } = reply.value;
    assert.equal(mirrorConfirmed, true);
    records.push({ seq: records.length, actor: 'agent', client: 'fixture', outcome: 'accepted', revision: view.revision,
      step: view.step, ...(action ? { op: 'act', action } : { op: 'undo' }) });
    for (const value of reply.value[CO_ACTOR_OUTCOMES] ?? []) {
      records.push({ seq: records.length, actor: 'co-actor', client: null, entry: value.entry, op: 'act',
        action: value.action, revision: value.revision, step: value.step,
        ...(value.accepted ? { outcome: 'accepted' } : { outcome: 'rejected', stage: value.stage, code: value.code }) });
    }
  }
  const actor = { kind: 'agent' as const, client: 'fixture' };
  const rename = { name: 'rename_step', params: { id: 'b', label: 'Inspect' }, baseStep: 0 };
  record(await host.act({ actor, expectedRevision: 0, action: rename }), rename);
  assert.deepEqual(records[1]?.action, { name: 'move_step', params: { id: 'c', x: 620, y: 190 }, baseStep: 1 });
  assert.equal(host.view().history[1]?.mirrorConfirmed, true);
  record(await host.undo({ actor, expectedRevision: 2 }));
  const remove = { name: 'delete_step', params: { id: 'c' }, baseStep: 1 };
  record(await host.act({ actor, expectedRevision: 3, action: remove }), remove);
  const { task: selected, seed, state, log, hash, revision } = host.view();
  assert.equal(revision, 4);
  assert.equal((await host.export({ expectedRevision: revision })).ok, false);
  const session = JSON.stringify({ schema: 'practonaut.session/1', toolVersion: PACKAGE_VERSION,
    world: { id: world.id, version: world.version }, taskId: selected.id, seed, state, log, hash });
  const input = {
    world, taskId: selected.id, seed, records,
    expected: { actions: 2, agentActions: 2, scheduleHash: stateHash(task.schedule), judged: true as const, session,
      coActor: { planned: 2, fired: 2, accepted: 1, rejected: 1 } },
  };
  const result = verifySchedule(input);
  assert.equal(result.hash, hash);
  assert.deepEqual(result.history.map(row => row.actor), ['agent', 'agent']);
  assert.deepEqual(result.outcomes, [
    { entry: 0, changed: true, kept: false },
    { entry: 1, changed: false, kept: false, refused: { stage: 'core', code: 'precondition_failed' } },
  ]);
  assert.equal(records.length, 5);
  // An altered, subsequently undone action is not visible in session.json alone.
  records[1]!.action!.params.x = 600;
  assert.throws(() => verifySchedule(input), /independent resolution/);
});
