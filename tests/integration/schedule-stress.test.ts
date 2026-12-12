import { test } from 'node:test';
import { ADAPTER_REGISTRY } from '../../src/adapters/registry.ts';
import { currentVector, fullHistory, scheduleStress, stressVector } from '../support/schedule-stress.ts';

import assert from 'node:assert/strict';
import { stressState } from '../../src/challenge/build.ts';
import { CO_ACTOR_OUTCOMES } from '../../src/host/protocol.ts';
import { createScenarioController } from '../../src/host/session.ts';

test('scheduled stress splits, verified rollback and browser replacement in Excalidraw', t =>
  scheduleStress(t, 'excalidraw', ADAPTER_REGISTRY));

// A control outside the family. Fill with strings costing exactly six JSON
// bytes per character, calibrating against this view's actual metadata. No
// injected host refusal, no larger limit, no simulation of a mirror fault.
test('a guest crossing 3 MiB is refused at view while the owner commit stands', async t => {
  const { world, taskId, goal } = stressVector('excalidraw');
  const task = world.tasks[0]!, limit = 3 * 1024 * 1024;
  delete task.generatedBy;
  const start = stressState(goal, 128, 0), target = start.objects.s1!;
  assert.ok(target.type === 'step');
  const code = String.fromCharCode(1);
  task.schedule = [{ after: 1, action: { name: 'rename_step', params: {
    id: { step: target.label }, label: code.repeat(4096),
  } } }];
  task.initialState = start;
  const filler = Object.values(start.objects).filter(item => item.id.startsWith('stress-s'));
  for (const item of filler) { assert.ok(item.type === 'step'); item.label = ''; }
  const open = () => createScenarioController(world, { seed: 1, taskId, mirror: 'off' });
  const control = await open();
  let base;
  try { base = Buffer.byteLength(JSON.stringify(control.view())); }
  finally { await control.close(); }
  for (const headroom of [256 * 1024, 32 * 1024]) {
    let count = Math.floor((limit - headroom - base) / 6);
    for (const item of filler) {
      assert.ok(item.type === 'step');
      item.label = code.repeat(Math.min(4096, count));
      count -= item.label.length;
    }
    assert.equal(count, 0);
    const owner = await open();
    try {
      const before = Buffer.byteLength(JSON.stringify(owner.view()));
      assert.ok(before <= limit - headroom && before > limit - headroom - 6);
      const reply = await owner.act({ expectedRevision: 0, action: {
        name: 'move_step', params: { id: 's2', x: 512, y: 112 }, baseStep: 0,
      } });
      assert.ok(reply.ok);
      assert.equal(reply.value.view.revision, 1);
      const guest = reply.value[CO_ACTOR_OUTCOMES]![0]!;
      const end = owner.view(), after = Buffer.byteLength(JSON.stringify(end));
      assert.ok(after < limit);
      const s2 = end.state.objects.s2!;
      assert.ok(s2.type === 'step' && s2.x === 512);
      if (headroom === 32 * 1024) {
        assert.ok(!guest.accepted);
        assert.equal(guest.stage, 'view');
        assert.equal(guest.code, 'result_too_large');
        assert.equal(guest.infrastructure, false);
        assert.equal(end.revision, 1);
        assert.deepEqual(end.state.objects.s1, target);
        assert.equal((await owner.check({ expectedRevision: 1 })).ok, true);
      } else {
        assert.ok(guest.accepted && guest.changed);
        assert.equal(end.revision, 2);
      }
      t.diagnostic(JSON.stringify({ mirror: 'off', before, after, headroom, accepted: guest.accepted }));
    } finally { await owner.close(); }
  }
});

test('all 53 owner actions and three guest changes in real Excalidraw', t => fullHistory(t, 'excalidraw', ADAPTER_REGISTRY));

// The generator selection uses today draws other triggers from the same inputs.
test('current generator: stress splits and the full history in real Excalidraw', async t => {
  await scheduleStress(t, 'excalidraw', ADAPTER_REGISTRY, currentVector);
  await fullHistory(t, 'excalidraw', ADAPTER_REGISTRY, currentVector);
});
