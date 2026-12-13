import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameTitles } from '../../src/player/ui/frame-labels.ts';
import { schematicBounds, schematicSvg, schematicText } from '../../src/bench/schematic.ts';
import { board, box, frame } from '../support/layout-board.ts';

const style = { inset: 14, baseline: 32, size: 20 };
const lane = { name: 'Lane A', box: { x: 0, y: 0, width: 400, height: 200 } };

test('a frame keeps its usual title unless a step, label or painted frame would cover it', () => {
  const preferred = frameTitles([lane], [], style)[0]!;
  assert.deepEqual([preferred.x, preferred.y], [14, 32]);
  const step = { x: 10, y: 10, width: 120, height: 60 };
  const label = { x: 20, y: 70, width: 100, height: 40 };
  const shifted = frameTitles([lane], [label, step], style)[0]!;
  assert.equal(shifted.x, preferred.x);
  assert.ok(shifted.area.y > 110 && shifted.area.y + shifted.area.height < 200);
  assert.deepEqual(frameTitles([lane], [step, label], style)[0], shifted, 'obstacle order is irrelevant');
  const right = frameTitles([lane], [{ ...step, height: 200 }], style)[0]!;
  assert.ok(right.area.x > 130 && right.area.x + right.area.width < 400 && right.y === 32);
  const [first, second] = frameTitles([lane, { ...lane, name: 'Lane B' }], [], style);
  assert.ok(first!.area.y > 200, 'a later opaque frame cannot paint over the earlier title');
  assert.deepEqual(second, preferred);
});

test('overlapping frames keep names clear of earlier borders and already placed fallback names', () => {
  const above = { name: 'Top', box: { x: 0, y: -100, width: 400, height: 130 } };
  const title = frameTitles([above, lane], [], style)[1]!;
  assert.ok(title.area.y > 30 && title.area.y + title.area.height < 200);
  const dense = frameTitles([lane, lane, lane], [lane.box], style);
  assert.ok(dense[0]!.area.y > 200);
  for (let i = 1; i < dense.length; i++) assert.ok(dense[i]!.area.y > dense[i - 1]!.area.y + dense[i - 1]!.area.height);
});

test('a fallback row is inside the schematic viewBox, reserved for the clip and absent from native export overlays', () => {
  const state = board(frame('fA', 'Lane A'), frame('fB', 'Lane B'), box('a', 100, 100, 160, 80, 'fA'), box('b', 100, 100, 160, 80, 'fB'));
  const original = structuredClone(state);
  const bounds = schematicBounds(state);
  const context = schematicText(state, { frames: true, groups: true, groupWord: 'Group' });
  const a = context.texts[2]!;
  assert.ok(a.y > 208 && a.y + a.height < bounds.y + bounds.height);
  const svg = schematicSvg(state, { prefix: 'dense', label: 'Final', words: { group: 'Group', loose: 'Loose' } });
  assert.ok(svg.includes(`<text x="${a.x + 2}" y="${a.y + 20}" class="sch-frame-label">Lane A</text>`));
  assert.deepEqual(schematicText(state, { frames: false, groups: true, groupWord: 'Group' }), { texts: [], outlines: [] });
  assert.deepEqual(state, original);
});
