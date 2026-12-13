import { test } from 'node:test';
import { ADAPTER_REGISTRY, type AdapterRegistry } from '../../../src/adapters/registry.ts';
import { createDrawioAdapter } from '../../../src/adapters/drawio/index.ts';
import { createProductionMirror } from '../../../src/host/mirror.ts';
import { exerciseCoActor, exerciseCapture } from '../../support/co-actor.ts';
import { drawioAvailability } from '../../support/drawio.ts';

test('only the host edits as a colleague on draw.io: HTTP, stdio and real mirror', async t => {
  const availability = await drawioAvailability();
  if (!availability.ok) return t.skip(availability.skip);
  const registry: AdapterRegistry = { drawio: {
    ...ADAPTER_REGISTRY.drawio,
    create: (initial, options, probe) => createDrawioAdapter(initial, options, probe, { runtimePath: availability.runtime.runtimePath }),
  } };
  await exerciseCoActor(t, 'drawio', (state, world, start) => createProductionMirror(state, undefined, world, registry, start?.signal));
  await t.test('captures original package, session and full mutation log for independent replay', t =>
    exerciseCapture(t, 'drawio', (state, world, start) => createProductionMirror(state, undefined, world, registry, start?.signal)));
});
