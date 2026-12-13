import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHumanEdit, humanEditDraft } from '../../src/challenge/human-edit.ts';
import { humanEditBaseline } from '../../src/challenge/human-edit-audit.ts';
import { playAndJudge } from '../../src/challenge/human-edit-replay.ts';
import { ownCopy, type ReferenceStep } from '../../src/challenge/human-edit-plan.ts';

test('seed 41 passes selection with its first-turn creation, blind controls and scheduled misses', async () => {
  const instance = await generateHumanEdit(41, 3);
  assert.equal(instance.audit.attempt, 0);
  assert.deepEqual(instance.audit.draws.map(d => d.after), [1, 3, 5]);
  assert.equal(instance.oracle.nearMisses.length, 17);
  assert.equal(instance.audit.m, 8);
  assert.equal(instance.audit.referenceLength, 5);
  const real = await humanEditBaseline(instance, 'oracle');
  assert.equal(real.passed, true);
  assert.equal(real.actions, 8);
  assert.equal(real.agentActions, 5);
  assert.deepEqual(real.coActor, { planned: 3, fired: 3, accepted: 3, rejected: 0 });
  assert.equal(real.counters.rejected, 2); // after changes 1 and 3, observe before the check after 5
  assert.ok(real.outcomes.every(item => item.kept && item.changed));
  const random = await humanEditBaseline(instance, 'random');
  assert.equal(random.passed, false);
  assert.equal(random.counters.mutations, 53);
});

// Hand vector for the incident board. The colleague adds Update status page
// after the first style repair. Restore its exact content with a different id.
test('undo removes the turn, deletion keeps it, and both can restore the full goal', async () => {
  const { world, oracle, p0 } = humanEditDraft(41, 1, 'excalidraw', 0, '1.0.0');
  const add: ReferenceStep = { name: 'add_step', params: {
    frameId: null, label: 'Update status page', x: 580, y: 260, width: 202, height: 80, shape: 'rectangle',
  } };
  const repair = (id: string): ReferenceStep => ({ name: 'set_style', params: {
    id, shape: 'rectangle', stroke: 'blue', fill: 'none',
  } });
  for (const [action, kept] of [['undo', false], ['inverse', true]] as const) {
    const revert: ReferenceStep = action === 'undo' ? { name: 'undo', params: {} }
      : { name: 'delete_step', params: { id: { coActorCreated: 0 } } };
    const plan: ReferenceStep[] = [repair('s3'), revert, add,
      { name: 'set_style', params: { id: { created: 2 }, shape: 'rectangle', stroke: 'green', fill: 'green' } },
      repair('s5'), { name: 'connect', params: { from: 's6', to: { created: 2 } } }];
    const result = await playAndJudge(world, plan, kept ? 'reference' : 'blind');
    assert.equal(result.passed, true);
    assert.deepEqual(result.outcomes, [{ entry: 0, changed: true, kept }]);
    assert.equal(result.agentActions, kept ? 6 : 5);
    assert.equal(result.actions, kept ? 7 : 5);
    assert.equal(result.applied, 6);
    if (!kept) assert.equal(result.observations, 0);
  }
  for (const plan of [p0.steps, ownCopy(oracle.steps, 1, p0.steps[0]!)]) {
    const result = await playAndJudge(world, plan, 'blind');
    assert.equal(result.passed, false);
    assert.equal(result.observations, 0);
    assert.equal(result.outcomes[0]?.kept, true);
    assert.equal(result.retries, 1);
  }
  for (const id of ['undo-0', 'inverse-0', 'duplicate-0']) {
    const result = await playAndJudge(world, oracle.nearMisses.find(m => m.id === id)!.steps, 'miss');
    assert.equal(result.passed, false);
    assert.equal(result.outcomes[0]?.kept, id !== 'undo-0');
  }
  const empty = await playAndJudge(world, [], 'miss');
  assert.equal(empty.passed, false);
  assert.equal(empty.coActor.fired, 0);
});

test('removing the rename target before its trigger leads to a judged core refusal', async () => {
  const { world, oracle } = humanEditDraft(41, 2, 'excalidraw', 0, '1.0.0');
  const step = Object.values(world.tasks[0]!.initialState!.objects).find(o => o.type === 'step' && o.label === 'Verify fix')!;
  const result = await playAndJudge(world, [{ name: 'delete_step', params: { id: step.id } }, ...oracle.steps], 'miss');
  assert.equal(result.coActor.fired, 2);
  assert.equal(result.coActor.rejected, 1);
  assert.equal(result.outcomes[1]?.refused?.stage, 'core');
  assert.equal(result.passed, false);
});
