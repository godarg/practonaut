import { test } from 'node:test';
import { ADAPTER_REGISTRY, type AdapterRegistry } from '../../../src/adapters/registry.ts';
import { createDrawioAdapter } from '../../../src/adapters/drawio/index.ts';
import { createProductionMirror, type MirrorFactory } from '../../../src/host/mirror.ts';
import { nativeBench, rejectNative } from '../../support/bench-scheduled-native.ts';
import { drawioAvailability } from '../../support/drawio.ts';

test('required native evidence survives scheduled draw.io recovery and gate input', async t => {
  const availability = await drawioAvailability();
  if (!availability.ok) return t.skip(availability.skip);
  const registry: AdapterRegistry = { drawio: {
    ...ADAPTER_REGISTRY.drawio,
    create: (initial, options, probe) => createDrawioAdapter(initial, options, probe, { runtimePath: availability.runtime.runtimePath }),
  } };
  const mirror: MirrorFactory = (state, world, start) => createProductionMirror(state, undefined, world, registry, start?.signal);
  await nativeBench('drawio', mirror);
  await t.test('missing or altered draw.io evidence never attests a scheduled result', () => rejectNative('drawio', mirror));
});
