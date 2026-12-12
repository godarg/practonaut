/** Hand-written resolution vectors. The start object is always a (step), f (frame) or ab
 * (arrow). 'x' is a new object with a different id. No production resolver defines the result. */
import type { State, ScheduleTarget } from '../../src/world/types.ts';
import { stepV2, v2Start } from '../support/world-v2.ts';

interface Vector { name: string; state: State; target: ScheduleTarget; start: string; expected: string }
export function resolutionVectors(): Vector[] {
  const cases: Vector[] = [];
  const step = (name: string, expected: string, change: (objects: State['objects']) => void) => {
    const state = structuredClone(v2Start);
    change(state.objects);
    cases.push({ name, state, target: { step: 'Receive' }, start: 'a', expected });
  };
  step('one matching start step', 'a', () => {});
  step('missing label', 'a', o => { o.a = stepV2('a', 'Else', 1, 2); });
  step('tombstoned fallback', 'a', o => { o.a!.deleted = true; });
  step('unique replacement', 'x', o => { o.a!.deleted = true; o.x = stepV2('x', 'Receive', 3, 4); });
  step('several replacements', 'a', o => {
    o.a!.deleted = true; o.x = stepV2('x', 'Receive', 3, 4); o.y = stepV2('y', 'Receive', 6, 8);
  });
  const frame = structuredClone(v2Start);
  frame.objects.f!.deleted = true;
  frame.objects.x = { type: 'frame', name: 'Intake', id: 'x', deleted: false };
  cases.push({ name: 'unique frame', state: frame, target: { frame: 'Intake' }, start: 'f', expected: 'x' });
  const arrow = structuredClone(v2Start);
  arrow.objects.ab = { type: 'arrow', from: 'a', to: null, frameId: 'f', id: 'ab', deleted: false };
  const target = { arrow: { from: 'Receive', to: 'Check' } };
  cases.push({ name: 'loose arrow falls back', state: structuredClone(arrow), target, start: 'ab', expected: 'ab' });
  arrow.objects.x = { type: 'arrow', from: 'a', to: 'b', frameId: 'f', id: 'x', deleted: false };
  cases.push({ name: 'loose arrow does not count as a second match', state: arrow, target, start: 'ab', expected: 'x' });
  return cases;
}
