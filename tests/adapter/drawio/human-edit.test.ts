import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADAPTER_REGISTRY, type AdapterRegistry } from '../../../src/adapters/registry.ts';
import { createDrawioAdapter } from '../../../src/adapters/drawio/index.ts';
import { humanEditDraft } from '../../../src/challenge/human-edit.ts';
import { humanEditBaseline } from '../../../src/challenge/human-edit-audit.ts';
import { createProductionMirror } from '../../../src/host/mirror.ts';
import { drawioAvailability } from '../../support/drawio.ts';

test('the oracle observes a new step inside a frame and completes the draw.io native pair', async t => {
  const availability = await drawioAvailability();
  if (!availability.ok) return t.skip(availability.skip);
  const registry: AdapterRegistry = { drawio: {
    ...ADAPTER_REGISTRY.drawio,
    create: (initial, options, probe) => createDrawioAdapter(initial, options, probe, { runtimePath: availability.runtime.runtimePath }),
  } };
  const draft = humanEditDraft(41, 2, 'drawio', 0);
  assert.deepEqual(draft.world.tasks[0]!.schedule![0]!.action.params.frameId, { frame: 'On-call' });
  const result = await humanEditBaseline(draft, 'oracle',
    (state, world, start) => createProductionMirror(state, undefined, world, registry, start?.signal));
  assert.equal(result.passed, true);
  assert.equal(result.agentActions, 5);
  assert.equal(result.actions, 7);
  assert.deepEqual(result.coActor, { planned: 2, fired: 2, accepted: 2, rejected: 0 });
});
