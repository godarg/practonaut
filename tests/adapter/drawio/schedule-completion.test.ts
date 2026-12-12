import { test } from 'node:test';
import { ADAPTER_REGISTRY, type AdapterRegistry } from '../../../src/adapters/registry.ts';
import { createDrawioAdapter } from '../../../src/adapters/drawio/index.ts';
import { createProductionMirror } from '../../../src/host/mirror.ts';
import { exerciseCompletion } from '../../support/schedule-completion.ts';
import { drawioAvailability } from '../../support/drawio.ts';

test('draw.io host owner closes on one revision', async t => {
  const availability = await drawioAvailability();
  if (!availability.ok) return t.skip(availability.skip);
  const registry: AdapterRegistry = { drawio: {
    ...ADAPTER_REGISTRY.drawio,
    create: (initial, options, probe) => createDrawioAdapter(initial, options, probe, { runtimePath: availability.runtime.runtimePath }),
  } };
  await exerciseCompletion(t, 'drawio', (state, world, start) => createProductionMirror(state, undefined, world, registry, start?.signal));
});
