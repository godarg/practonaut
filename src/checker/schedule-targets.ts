/** Independent PADR-0048 D8 resolver. The wire log never supplies a fallback or a resolved target. */
import { isDisplayText } from '../world/display-text.ts';
import { RUNTIME_LIMITS } from '../world/limits.ts';
import { substituteTokens, variantTokens } from '../world/tokens.ts';
import type { Action, Parameter, Scalar, ScheduleEntry, ScheduleTarget, State, Variant, World } from '../world/types.ts';
import { invalid } from './errors.ts';

function unique(state: State, target: ScheduleTarget): string | undefined {
  const endLabel = (id: string | null) => {
    const end = id === null ? undefined : state.objects[id];
    return end?.type === 'step' && !end.deleted ? end.label : null;
  };
  const ids = Object.keys(state.objects).filter(id => {
    const object = state.objects[id]!;
    if (object.deleted) return false;
    switch (object.type) {
      case 'frame': return 'frame' in target && target.frame === object.name;
      case 'step': return 'step' in target && target.step === object.label;
      case 'arrow': return 'arrow' in target && target.arrow.from === endLabel(object.from) && target.arrow.to === endLabel(object.to);
    }
  });
  return ids.length === 1 ? ids[0] : undefined;
}

export function checkerTarget(state: State, target: ScheduleTarget, original: string): string {
  return unique(state, target) ?? original;
}

function checkLiteral(value: Scalar, parameter: Parameter): void {
  const valid = parameter.type === 'integer' ? Number.isSafeInteger(value)
    : parameter.type === 'nullable-id' ? value === null
    : parameter.type === 'enum' ? typeof value === 'string' && parameter.values?.includes(value)
    : parameter.type === 'end' ? value === 'start' || value === 'end'
    : parameter.type === 'string' && typeof value === 'string';
  const size = typeof value === 'number' ? value : typeof value === 'string' && parameter.type === 'string' ? [...value].length : 0;
  if (!valid || size < (parameter.min ?? -Infinity) || size > (parameter.max ?? Infinity)) invalid('schedule literal outside its contract');
}

/** Compile the selected seed only. Admission of all tasks and all variant cases belongs to
 * world loading. This check is repeated for every record set, even if no entry fires. */
export function checkerEntries(variant: World, selected: Variant, initial: State, schedule: ScheduleEntry[]) {
  const tokens = variantTokens(selected);
  const expand = (value: string) => {
    const text = substituteTokens(value, tokens);
    if (text.length > 2 * RUNTIME_LIMITS.maxText || [...text].length > RUNTIME_LIMITS.maxText || !isDisplayText(text)) invalid('invalid schedule text');
    return text;
  };
  return schedule.map(({ action, after }) => {
    const spec = variant.actions.find(value => value.name === action.name);
    if (!spec || Object.keys(spec.parameters).length !== Object.keys(action.params).length) invalid('schedule action or arity is invalid');
    const resolve = new Map<string, (state: State) => Scalar>();
    for (const [key, raw] of Object.entries(action.params)) {
      if (!Object.hasOwn(spec.parameters, key)) invalid('unknown schedule parameter');
      const p = spec.parameters[key]!;
      if (raw === null || typeof raw !== 'object') {
        let literal = raw;
        if (typeof raw === 'string') literal = expand(raw);
        if (typeof raw === 'number' && (key === 'x' || key === 'y')) literal = raw + selected.layoutOffset[key];
        checkLiteral(literal, p);
        resolve.set(key, () => literal);
        continue;
      }
      if (p.type !== 'id' && p.type !== 'nullable-id') invalid('unexpected schedule target');
      const frame = key === 'frameId' || action.name === 'rename_frame';
      const arrow = key === 'id' && (action.name === 'disconnect' || action.name === 'reconnect_end');
      let target: ScheduleTarget;
      if (frame && 'frame' in raw) target = { frame: expand(raw.frame) };
      else if (arrow && 'arrow' in raw) target = { arrow: { from: expand(raw.arrow.from), to: expand(raw.arrow.to) } };
      else if (!frame && !arrow && 'step' in raw) target = { step: expand(raw.step) };
      else invalid('schedule target has the wrong object type');
      const original = unique(initial, target);
      if (original === undefined) invalid('schedule target has no unique starting identity');
      resolve.set(key, state => checkerTarget(state, target, original));
    }
    return {
      after,
      action(state: State, baseStep: number): Action {
        const params: Record<string, Scalar> = {};
        for (const [key, read] of resolve) params[key] = read(state);
        return { name: action.name, params, baseStep };
      },
    };
  });
}
