import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseScene, CheckerError } from '../../src/checker/index.ts';
import { evaluate } from '../../src/predicate/index.ts';
import type { StepV2 } from '../../src/world/types.ts';
import { everything, noOverlap } from '../support/layout-board.ts';

// Fixtures are written by hand in Excalidraw's own field names; no Practonaut serializer is used.
const file = (elements: unknown[], extra: Record<string, unknown> = {}): string => JSON.stringify({ type: 'excalidraw', version: 2, source: 'https://excalidraw.com', elements, appState: { viewBackgroundColor: '#ffffff' }, files: {}, ...extra });
const shape = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, x: 10.4, y: 20.6, width: 150.2, height: 79.5, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, roughness: 1, opacity: 100, groupIds: [], frameId: null, boundElements: null, isDeleted: false, seed: 1, version: 3, versionNonce: 4, ...extra });
const text = (id: string, containerId: string | null, value: string, extra: Record<string, unknown> = {}) => ({ id, type: 'text', x: 0, y: 0, width: 50, height: 25, angle: 0, isDeleted: false, frameId: null, groupIds: [], containerId, text: value, originalText: value, fontFamily: 5, fontSize: 20, ...extra });
const arrow = (id: string, from: string | null, to: string | null, extra: Record<string, unknown> = {}) => ({ id, type: 'arrow', x: 0, y: 0, width: 100, height: 0, angle: 0, isDeleted: false, frameId: null, groupIds: [], points: [[0, 0], [100, 0]], startBinding: from ? { elementId: from, focus: 0, gap: 1 } : null, endBinding: to ? { elementId: to, focus: 0, gap: 1 } : null, startArrowhead: null, endArrowhead: 'arrow', ...extra });
const step = (state: ReturnType<typeof parseScene>['state'], id: string): StepV2 => state.objects[id] as StepV2;

describe('tolerant world/2 scene parser', () => {
  it('reads shapes, labels, any font, rotation, palette colours, groups and frames', () => {
    const { state, unmodeled } = parseScene(file([
      { id: 'frm', type: 'frame', x: 0, y: 0, width: 800, height: 400, angle: 0, isDeleted: false, frameId: null, name: null },
      shape('r1', 'rectangle', { frameId: 'frm', angle: 1.2, groupIds: ['inner', 'outer'], backgroundColor: '#ffec99' }), text('t1', 'r1', 'Review\norder', { fontFamily: 1 }),
      shape('e1', 'ellipse', { strokeColor: '#e03131', backgroundColor: '#a5d8ff', groupIds: ['outer'] }), text('t2', 'e1', 'Ship'),
      shape('d1', 'diamond', { strokeColor: '#c2255c', backgroundColor: '#ff8787' }),
    ]));
    // The box by its rounded edges (PADR-0047 decision 10): x 10.4 → 10 and 10.4 + 150.2 = 160.6 → 161;
    // y 20.6 → 21 and 20.6 + 79.5 = 100.1 → 100.
    assert.deepEqual(step(state, 'r1'), { id: 'r1', type: 'step', deleted: false, frameId: 'frm', label: 'Review\norder', x: 10, y: 21, width: 151, height: 79, shape: 'rectangle', groupId: 'outer', stroke: 'black', fill: 'yellow' });
    assert.deepEqual([step(state, 'e1').shape, step(state, 'e1').stroke, step(state, 'e1').fill, step(state, 'e1').groupId, step(state, 'e1').frameId], ['ellipse', 'red', 'blue', 'outer', null]);
    // Off-palette colours fall to the nearest named one; a shape without text is an unlabelled step.
    assert.deepEqual([step(state, 'd1').shape, step(state, 'd1').stroke, step(state, 'd1').fill, step(state, 'd1').label], ['diamond', 'red', 'red', '']);
    assert.deepEqual(state.objects.frm, { id: 'frm', type: 'frame', deleted: false, name: '' });
    assert.deepEqual(unmodeled, []);
  });
  it('lists free text, arrow labels and unknown element kinds as unmodeled instead of failing', () => {
    const { state, unmodeled } = parseScene(file([
      shape('a', 'rectangle'), text('ta', 'a', 'A'), shape('b', 'rectangle'), text('tb', 'b', 'B'),
      arrow('ab', 'a', 'b'), text('lab', 'ab', 'yes'), text('free', null, 'Note'),
      { id: 'img', type: 'image', x: 0, y: 0, width: 10, height: 10, isDeleted: false, frameId: null, fileId: 'x' },
      { id: 'ln', type: 'line', x: 0, y: 0, width: 10, height: 10, isDeleted: false, frameId: null },
      { id: 'hand', type: 'freedraw', x: 0, y: 0, width: 10, height: 10, isDeleted: false, frameId: null },
    ]));
    assert.equal(Object.keys(state.objects).length, 3);
    assert.deepEqual(unmodeled.map(u => [u.id, u.reason]), [['lab', 'arrow_label'], ['free', 'free_text'], ['img', 'unsupported_type'], ['ln', 'unsupported_type'], ['hand', 'unsupported_type']]);
  });
  it('arrow ends follow bindings, loose ends are null, and a single head at the start reverses direction', () => {
    const { state } = parseScene(file([
      shape('a', 'rectangle'), shape('b', 'rectangle'), shape('gone', 'rectangle', { isDeleted: true }),
      arrow('ab', 'a', 'b'), arrow('back', 'a', 'b', { startArrowhead: 'arrow', endArrowhead: null }), arrow('loose', 'a', 'gone'), arrow('free', null, null),
    ]));
    assert.deepEqual([state.objects.ab, state.objects.back, state.objects.loose, state.objects.free].map(o => o && o.type === 'arrow' ? [o.from, o.to] : null), [['a', 'b'], ['b', 'a'], ['a', null], [null, null]]);
    assert.equal(state.objects.gone, undefined);
  });
  it('arrow frames are derived from their ends like world/2 transitions', () => {
    const { state } = parseScene(file([
      { id: 'f1', type: 'frame', x: 0, y: 0, width: 10, height: 10, isDeleted: false, frameId: null, name: 'One' },
      shape('a', 'rectangle', { frameId: 'f1' }), shape('b', 'rectangle', { frameId: 'f1' }), shape('c', 'rectangle'),
      arrow('ab', 'a', 'b'), arrow('ac', 'a', 'c', { frameId: 'f1' }),
    ]));
    assert.equal(state.objects.ab!.type === 'arrow' && state.objects.ab!.frameId, 'f1');
    assert.equal(state.objects.ac!.type === 'arrow' && state.objects.ac!.frameId, null);
  });
  it('unsafe or ambiguous input is artifact_invalid, never a crash or a silent fix', () => {
    const reject = (input: string, pattern: RegExp): void => assert.throws(() => parseScene(input), (error: unknown) => error instanceof CheckerError && error.code === 'artifact_invalid' && pattern.test(error.message));
    reject('{"type":"excalidraw","elements":[', /bounded valid JSON/);
    reject(JSON.stringify({ type: 'other', elements: [] }), /not an Excalidraw scene/);
    reject(file([shape('a', 'rectangle'), shape('a', 'ellipse')]), /duplicate native id/);
    reject(file([shape('a', 'rectangle', { x: Number.MAX_SAFE_INTEGER })]), /invalid x/);
    reject(file([shape('a', 'rectangle'), text('t', 'a', 'A​B')]), /invisible format/);
    reject(file([shape('a', 'rectangle', { customData: { practonautId: 'b' } }), shape('b', 'rectangle')]), /duplicate semantic id/);
    assert.throws(() => parseScene(Buffer.alloc(10 * 1024 * 1024 + 1, 32)), /10 MiB/);
  });
  it('rounds each box by its edges: shared edges stay shared, negative sizes keep the box where it is drawn, a collapse is widened and reported (PADR-0047 decision 10)', () => {
    // Expected edges by hand: round(v) = ⌊v + 0.5⌋ (half up), applied to the left and the right edge.
    const span = (state: ReturnType<typeof parseScene>['state'], id: string): [number, number, number, number] => { const s = step(state, id); return [s.x, s.x + s.width, s.y, s.y + s.height]; };
    const touching = parseScene(file([shape('A', 'rectangle', { x: 0.5, y: 0, width: 10.5, height: 10 }), shape('B', 'rectangle', { x: 11, y: 0, width: 10, height: 10 })]));
    assert.deepEqual([span(touching.state, 'A'), span(touching.state, 'B')], [[1, 11, 0, 10], [11, 21, 0, 10]], 'A from 0.5 to 11.0 and B from 11 touch');
    assert.equal(evaluate(noOverlap(everything('step', 2)), touching.state).ok && (evaluate(noOverlap(everything('step', 2)), touching.state) as { value: boolean }).value, true, 'and are judged touching, not overlapping');
    const halves = parseScene(file([shape('P', 'rectangle', { x: 2.5, y: -0.5, width: 1, height: 1 }), shape('N', 'rectangle', { x: -1.5, y: -2.5, width: 1, height: 1 })]));
    assert.deepEqual([span(halves.state, 'P'), span(halves.state, 'N')], [[3, 4, 0, 1], [-1, 0, -2, -1]], 'half values round up, also below zero');
    assert.equal(Object.is(step(halves.state, 'P').y, 0), true, 'y −0.5 rounds to 0, never to −0');
    const negative = parseScene(file([shape('W', 'rectangle', { x: 100, y: 50, width: -40, height: -20 })]));
    assert.deepEqual(span(negative.state, 'W'), [60, 100, 30, 50], 'a negative size keeps the box where it is drawn');
    const collapse = parseScene(file([shape('A', 'rectangle', { x: 0, y: 0, width: 0.25, height: 10 }), shape('B', 'rectangle', { x: 0.25, y: 0, width: 0.25, height: 10 })]));
    assert.deepEqual([span(collapse.state, 'A'), span(collapse.state, 'B')], [[0, 1, 0, 10], [0, 1, 0, 10]], 'A collapses to 0–0 and is widened to 0–1; B rounds to 0–1');
    assert.deepEqual(collapse.geometry, { collapsed: ['A'], rotated: [] }, 'the collapse is reported for a layout unit\'s reading rules');
    assert.deepEqual(parseScene(file([shape('r', 'rectangle', { angle: 0.3 }), shape('s', 'rectangle', { y: 200 }), shape('t', 'ellipse', { y: 400, angle: null })])).geometry, { collapsed: [], rotated: ['r'] }, 'a rotation is reported, the judged box stays unrotated');
  });
  it('non-semantic native ids get a stable derived identity', () => {
    const one = parseScene(file([shape('x.y:z', 'rectangle')])), two = parseScene(file([shape('x.y:z', 'rectangle')]));
    const [id] = Object.keys(one.state.objects);
    assert.match(id!, /^s-[0-9a-f]{40}$/);
    assert.deepEqual(one, two);
  });
  // Measured on the pinned engine: a 180 px step wraps 4,096 × "中" five to a line, 4,915
  // characters with 819 line feeds, while originalText keeps the 4,096 characters.
  const wrap = (value: string, width: number): string => value.match(new RegExp(`.{1,${width}}`, 'gsu'))!.join('\n');
  it('reads a label at the limit whose wrapped rendering is longer, and keeps every bound', () => {
    const label = '中'.repeat(4096), wrapped = wrap(label, 5);
    assert.deepEqual([[...wrapped].length, wrapped.split('\n').length - 1], [4915, 819]);
    const read = (value: string, original: string | undefined) => {
      const t: Record<string, unknown> = text('t', 'r', value);
      if (original === undefined) delete t.originalText; else t.originalText = original;
      return parseScene(file([shape('r', 'rectangle'), t]));
    };
    assert.equal(step(read(wrapped, label).state, 'r').label, label);
    // Spaces a wrap turns into line feeds, hard line breaks in the label, and the same at 64 characters.
    const words = 'word '.repeat(819) + 'w';
    assert.equal(step(read(words.replaceAll(' ', '\n'), words).state, 'r').label, words);
    assert.equal(step(read(wrap('中'.repeat(64), 5), '中'.repeat(64)).state, 'r').label, '中'.repeat(64));
    const reject = (value: string, original: string | undefined, key: string) => assert.throws(() => read(value, original),
      (error: unknown) => error instanceof CheckerError && error.code === 'artifact_invalid' && error.message.endsWith(`invalid ${key}`));
    // The content stays at 4,096: one more character is refused in either field, wrapped or not.
    reject(wrap('中'.repeat(4097), 5), label, 'text');
    reject(wrapped, '中'.repeat(4097), 'originalText');
    // Line feeds are bounded on their own: 4,097 of them are refused even around a short label.
    reject('a' + '\n'.repeat(4097), 'a', 'text');
    assert.equal(step(read('a' + '\n'.repeat(4096), 'a').state, 'r').label, 'a');
    // Without originalText the text is the label, and its line feeds count towards the label bound.
    reject(wrapped, undefined, 'text');
    assert.equal(step(read(wrap('中'.repeat(3414), 5), undefined).state, 'r').label, wrap('中'.repeat(3414), 5));
  });
});
