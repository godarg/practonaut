import { test } from 'node:test';
import { ADAPTER_REGISTRY, type AdapterRegistry } from '../../../src/adapters/registry.ts';
import { createDrawioAdapter } from '../../../src/adapters/drawio/index.ts';
import { drawioAvailability } from '../../support/drawio.ts';
import { currentVector, fullHistory, scheduleStress } from '../../support/schedule-stress.ts';

test('scheduled stress splits, verified rollback and browser replacement in draw.io', async t => {
  const availability = await drawioAvailability();
  if (!availability.ok) return t.skip(availability.skip);
  const registry: AdapterRegistry = { drawio: {
    ...ADAPTER_REGISTRY.drawio,
    create: (initial, options, probe) => createDrawioAdapter(initial, options, probe, { runtimePath: availability.runtime.runtimePath }),
  } };
  await scheduleStress(t, 'drawio', registry);
  await fullHistory(t, 'drawio', registry);
  // The generator selection uses today, measured on its own.
  await scheduleStress(t, 'drawio', registry, currentVector);
  await fullHistory(t, 'drawio', registry, currentVector);
});
