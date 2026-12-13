/** Internal admission and materialisation for PADR-0048. No runtime decisions or action execution. */
import { isDisplayText } from './display-text.ts';
import { preflightJson, WorldError } from './preflight.ts';
import { ScheduleSchema, validateWorld } from './schema.ts';
import { substituteTokens, variantTokens } from './tokens.ts';
import type { Parameter, Scalar, ScheduleEntry, ScheduleTarget, State, Variant, World } from './types.ts';

export interface FixedEntry extends ScheduleEntry { startIds: Record<string, string> }
export type ScheduleFor = (taskId: string, variant: Variant) => FixedEntry[];

function scalar(value: Scalar, parameter: Parameter): Scalar {
  const size = typeof value === 'string' && parameter.type === 'string' ? [...value].length : typeof value === 'number' ? value : 0;
  if (parameter.min !== undefined && size < parameter.min || parameter.max !== undefined && size > parameter.max)
    throw new WorldError('schedule parameter outside action bounds');
  switch (parameter.type) {
    case 'string': if (typeof value === 'string' && size <= 4096 && isDisplayText(value)) return value; break;
    case 'integer': if (Number.isSafeInteger(value)) return value; break;
    case 'end': if (value === 'start' || value === 'end') return value; break;
    case 'enum': if (typeof value === 'string' && parameter.values?.includes(value)) return value; break;
    case 'nullable-id': if (value === null) return null; break;
  }
  throw new WorldError('invalid schedule parameter');
}

/** Match a target on the *start* board. Do not retain a state or put fallback ids in the public action. */
function startId(start: State, target: ScheduleTarget, text: (value: string) => string): string {
  const label = (id: string | null): string | undefined => {
    const step = id === null ? undefined : start.objects[id];
    return step?.type === 'step' && !step.deleted ? text(step.label) : undefined;
  };
  const ids = Object.values(start.objects).filter(o => !o.deleted && (
    'step' in target ? o.type === 'step' && text(o.label) === target.step
    : 'frame' in target ? o.type === 'frame' && text(o.name) === target.frame
    : o.type === 'arrow' && label(o.from) === target.arrow.from && label(o.to) === target.arrow.to
  ));
  if (ids.length !== 1) throw new WorldError('a schedule target must name exactly one live start object in each variant');
  return ids[0]!.id;
}

function materialize(world: World, start: State, entries: ScheduleEntry[], variant: Variant): FixedEntry[] {
  const tokens = variantTokens(variant);
  const text = (value: string): string => {
    const result = substituteTokens(value, tokens);
    if (result.length > 8192 || [...result].length > 4096 || !isDisplayText(result)) throw new WorldError('invalid substituted schedule text');
    return result;
  };
  return entries.map(({ after, action }) => {
    const contract = world.actions.find(a => a.name === action.name)?.parameters;
    if (!contract || Object.keys(contract).length !== Object.keys(action.params).length)
      throw new WorldError('unknown scheduled action or parameter set');
    const params: ScheduleEntry['action']['params'] = {}, startIds: Record<string, string> = {};
    for (const [key, parameter] of Object.entries(contract)) {
      if (!Object.hasOwn(action.params, key)) throw new WorldError('missing schedule parameter');
      const value = action.params[key]!;
      if (value !== null && typeof value === 'object') {
        const kind = key === 'frameId' || action.name === 'rename_frame' ? 'frame'
          : key === 'id' && (action.name === 'disconnect' || action.name === 'reconnect_end') ? 'arrow' : 'step';
        if (!['id', 'nullable-id'].includes(parameter.type) || !Object.hasOwn(value, kind))
          throw new WorldError('wrong schedule target type');
        const target = 'step' in value ? { step: text(value.step) } : 'frame' in value ? { frame: text(value.frame) }
          : { arrow: { from: text(value.arrow.from), to: text(value.arrow.to) } };
        params[key] = target;
        startIds[key] = startId(start, target, text);
      } else {
        const offset = key === 'x' || key === 'y' ? variant.layoutOffset[key] : 0;
        params[key] = scalar(typeof value === 'string' ? text(value) : typeof value === 'number' ? value + offset : value, parameter);
      }
    }
    return { after, action: { name: action.name, params }, startIds };
  });
}

/** Only the internal controller and recorder handle this split. The core receives the action world, never a new
 * authority. Keep the original schedule separately for the next variant. Public paths use
 * validateWorld directly and refuse the field even when an entry would never fire. */
export function prepareScenario(input: World | Record<string, unknown>): { world: World; source: World; scheduleFor: ScheduleFor } {
  preflightJson(input, true);
  const raw = structuredClone(input), templates = new Map<string, ScheduleEntry[]>();
  if (raw?.schema !== 'practonaut.world/2' || !Array.isArray(raw.tasks)) throw new WorldError('schedules require world/2');
  for (const task of raw.tasks) {
    if (!task || typeof task !== 'object' || typeof task.id !== 'string') throw new WorldError('invalid scenario task');
    if (task.schedule === undefined) continue;
    const parsed = ScheduleSchema.safeParse(task.schedule);
    if (!parsed.success) throw new WorldError('invalid schedule shape or trigger order');
    templates.set(task.id, parsed.data);
    delete task.schedule;
  }
  const world = validateWorld(raw);
  if (!templates.size) throw new WorldError('missing schedule');
  const scheduleFor: ScheduleFor = (id, variant) => {
    const task = world.tasks.find(t => t.id === id);
    if (!task) throw new WorldError('unknown scheduled task');
    return materialize(world, task.initialState ?? world.initialState, templates.get(id) ?? [], variant);
  };
  for (const id of templates.keys()) for (const variant of world.variants.cases) scheduleFor(id, variant);
  // The package and the checker need the validated world with its original, unexpanded templates.
  const source = structuredClone(world);
  for (const task of source.tasks) {
    const schedule = templates.get(task.id);
    if (schedule) task.schedule = structuredClone(schedule);
  }
  return { world, source, scheduleFor };
}
