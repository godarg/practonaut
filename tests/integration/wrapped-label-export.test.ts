import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packWorld, readWorldPackage } from '../../src/package/index.ts';
import { loadWorldPackage } from '../../src/world/index.ts';
import { createProductionMirror } from '../../src/host/mirror.ts';
import { nativeMatchesState } from '../../src/host/export-pair.ts';
import { parseExcalidraw, parseScene } from '../../src/checker/index.ts';
import type { State } from '../../src/world/types.ts';

// The real engine wraps a bound label to its step and stores the wrapped form as `text` beside
// `originalText`. At the 4,096-character label limit that form is longer than the label. The
// host's own export of a board the actions allow must still read back as that board, in both
// Excalidraw readers. Labels without spaces wrap by inserting line feeds, CJK text as well.
const labels = { latin: 'x'.repeat(4096), cjk: '中'.repeat(4096) };
const codePoints = (value: string) => [...value].length;

for (const source of ['tasks/excalidraw/world', 'examples/worlds/flow-diagram']) {
  test(`own Excalidraw export of a maximum-length label reads back in ${source}`, { timeout: 240_000 }, async t => {
    const world = loadWorldPackage(await readWorldPackage(await packWorld(source)));
    const task = world.tasks.find(item => Object.values(item.initialState?.objects ?? world.initialState.objects).some(o => o.type === 'step'))!;
    for (const [name, label] of Object.entries(labels)) {
      const state: State = structuredClone(task.initialState ?? world.initialState);
      const step = Object.values(state.objects).find(o => o.type === 'step' && !o.deleted);
      assert.ok(step?.type === 'step');
      step.label = label;
      const mirror = await createProductionMirror(state, undefined, world);
      try {
        assert.equal(((await mirror.snapshot()).objects[step.id] as { label: string }).label, label);
        assert.ok(mirror.exportNative);
        const native = await mirror.exportNative();
        const text = JSON.parse(native).elements.find((e: { type: string; containerId?: string }) => e.type === 'text' && e.containerId === step.id);
        // Precondition from the real app: the wrapped text exceeds the label limit, the label does not.
        assert.equal(text.originalText, label);
        assert.ok(codePoints(text.text) > 4096, `${name}: the engine did not wrap (${codePoints(text.text)})`);
        assert.equal(text.text.replaceAll('\n', ''), label);
        const read = world.schema === 'practonaut.world/2' ? parseScene(native).state : parseExcalidraw(native);
        assert.equal((read.objects[step.id] as { label: string }).label, label);
        assert.ok(nativeMatchesState(world, native, state, 'own-export'));
        t.diagnostic(JSON.stringify({ source, name, text: codePoints(text.text), lineFeeds: text.text.split('\n').length - 1 }));
      } finally { await mirror.close(); }
    }
  });
}
