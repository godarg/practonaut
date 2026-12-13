/** PADR-0048 D11. Internal, trusted references. Indices into both arrays start at zero. */
import type { OracleParam, OracleStep } from '../authoring/from-scenes.ts';
import type { ActionName, ScheduleEntry, State } from '../world/types.ts';
import { ChallengeError } from './errors.ts';
import type { Difficulty } from './families.ts';
import type { Random } from './random.ts';

export interface ReferenceStep {
  name: ActionName | 'undo';
  params: Record<string, OracleParam | { coActorCreated: number }>;
}
export interface NearMiss { id: string; steps: ReferenceStep[] }
export interface HumanOracle {
  schema: 'practonaut.task-oracle/2'; worldId: string; taskId: string;
  steps: ReferenceStep[]; nearMisses: NearMiss[];
}
export function requireDraft(ok: unknown, why: string): asserts ok {
  if (!ok) throw new ChallengeError('human_edit_draft', why);
}

/** Insert before index at. Preserve references to the original actions, including in the suffix. */
export function insertStep(steps: readonly ReferenceStep[], at: number, addition: ReferenceStep): ReferenceStep[] {
  return [...steps.slice(0, at), addition, ...steps.slice(at).map(step => ({
    ...step, params: Object.fromEntries(Object.entries(step.params).map(([key, p]) =>
      [key, p && typeof p === 'object' && 'created' in p && p.created >= at ? { created: p.created + 1 } : p])),
  }))];
}

function misses(steps: ReferenceStep[], entries: ScheduleEntry[], add: OracleStep, inverses: ReferenceStep[]): NearMiss[] {
  const cases: NearMiss[] = [];
  // In this version the owner only styles or connects. Neither produces an id used later.
  for (const [i, step] of steps.entries()) {
    const p = step.params;
    const params = step.name === 'connect' ? { from: p.to!, to: p.from! }
      : { ...p, fill: p.fill === 'red' ? 'green' : 'red' };
    cases.push({ id: 'omit-' + i, steps: steps.filter((_, n) => n !== i) },
      { id: 'alter-' + i, steps: steps.map((s, n) => n === i ? { ...s, params } : s) });
  }
  for (const [e, entry] of entries.entries()) {
    cases.push({ id: 'undo-' + e, steps: insertStep(steps, entry.after, { name: 'undo', params: {} }) },
      { id: 'inverse-' + e, steps: insertStep(steps, entry.after, inverses[e]!) });
    if (entry.action.name === 'add_step')
      cases.push({ id: 'duplicate-' + e, steps: insertStep(steps, entry.after - 1, add) });
  }
  return cases;
}

const usesGuest = (step: ReferenceStep) =>
  Object.values(step.params).some(p => p && typeof p === 'object' && 'coActorCreated' in p);

/** A single creation followed by up to two renames. No owner action relies on a rename:
 * even the source of the new arrow is addressed by its start id. Only the creation is
 * a prerequisite, so all I_e after I_1 equal the whole reference length. */
export function planHumanEdit(p0: OracleStep[], start: State, difficulty: Difficulty, random: Random, legacy = false) {
  const index = p0.findIndex(s => s.name === 'add_step'), add = p0[index];
  const renames = p0.filter(s => s.name === 'rename_step');
  requireDraft(add && p0.filter(s => s.name === 'add_step').length === 1 && renames.length === difficulty - 1,
    'expected one creation and the requested number of renames');
  const frame = add.params.frameId;
  const target = typeof frame === 'string' ? start.objects[frame] : undefined;
  requireDraft(frame === null || target?.type === 'frame' && !target.deleted, 'not a start frame');
  const create: ScheduleEntry['action'] = { name: 'add_step', params: {} };
  for (const [key, value] of Object.entries(add.params)) {
    requireDraft(typeof value !== 'object' || value === null, 'non-literal creation');
    create.params[key] = key === 'frameId' && target?.type === 'frame' ? { frame: target.name } : value;
  }
  const actions = [create];
  const inverses: ReferenceStep[] = [{ name: 'delete_step', params: { id: { coActorCreated: 0 } } }];
  for (const step of renames) {
    const { id, label } = step.params;
    const before = typeof id === 'string' ? start.objects[id] : undefined;
    requireDraft(before?.type === 'step' && !before.deleted && typeof label === 'string'
      && before.label !== label && typeof id === 'string', 'rename is not a change to a start step');
    actions.push({ name: 'rename_step', params: { id: { step: before.label }, label } });
    inverses.push({ name: 'rename_step', params: { id, label: before.label } });
  }
  const independent: ReferenceStep[] = [], dependent: ReferenceStep[] = [];
  for (const step of p0) {
    if (step === add || step.name === 'rename_step') continue;
    requireDraft(step.name === 'connect' || step.name === 'set_style', 'unsupported owner step');
    const r: ReferenceStep = { name: step.name, params: {} };
    for (const [key, p] of Object.entries(step.params)) {
      if (p && typeof p === 'object') {
        requireDraft(p.created === index, 'unexpected owner id dependency');
        r.params[key] = { coActorCreated: 0 };
      } else r.params[key] = p;
    }
    (usesGuest(r) ? dependent : independent).push(r);
  }
  requireDraft(dependent.some(s => s.name === 'connect'), 'no arrow needs the new id');
  const steps = [...independent, ...dependent];
  const entries: ScheduleEntry[] = [];
  const draws = actions.map((action, e) => {
    const low = (entries.at(-1)?.after ?? 0) + 1;
    const available = e === 0 ? independent.length : steps.length;
    // A later creation can repeat an owner prefix after undo. A blind plan
    // could then address the scripted step with a previously returned id.
    const high = Math.min(p0.length - (e + 1), available, e === 0 && !legacy ? 1 : Infinity);
    requireDraft(low <= high, 'empty trigger range');
    const after = random.int(low, high);
    entries.push({ after, action });
    return { low, high, available, after };
  });
  return { entries, steps, draws, nearMisses: misses(steps, entries, add, inverses) };
}

/** A blind plan that knows about the creation but connects an equal step of its own. */
export function ownCopy(steps: ReferenceStep[], at: number, add: OracleStep) {
  return insertStep(steps, at, add).map(step => ({
    ...step, params: Object.fromEntries(Object.entries(step.params).map(([key, p]) =>
      [key, p && typeof p === 'object' && 'coActorCreated' in p ? { created: at } : p])),
  }));
}
