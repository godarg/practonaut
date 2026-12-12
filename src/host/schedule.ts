import { WorldError } from '../world/preflight.ts';
import { ERROR_CODES } from '../world/types.ts';
import { HOST_ERROR_CODES } from './protocol.ts';
import type { Action, Localized, Scalar, ScheduleTarget, State } from '../world/types.ts';
import type { FixedEntry } from '../world/schedule.ts';
import type { CoActorStage, EntryStatus, HostErrorCode, PublicSchedule } from './protocol.ts';

/** Use a replacement only when it is unique. Zero or several matches mean the original id,
 * including its tombstone. A loose arrow has no pair of step labels. */
function resolveTarget(state: State, target: ScheduleTarget, fallback: string): string {
  const label = (id: string | null) => {
    const end = id === null ? undefined : state.objects[id];
    return end?.type === 'step' && !end.deleted ? end.label : undefined;
  };
  let match: string | undefined;
  for (const object of Object.values(state.objects)) {
    if (object.deleted) continue;
    const matches = 'step' in target ? object.type === 'step' && object.label === target.step
      : 'frame' in target ? object.type === 'frame' && object.name === target.frame
      : object.type === 'arrow' && label(object.from) === target.arrow.from && label(object.to) === target.arrow.to;
    if (!matches) continue;
    if (match !== undefined) return fallback;
    match = object.id;
  }
  return match ?? fallback;
}
export function resolveEntry(entry: FixedEntry, state: State, baseStep: number): Action {
  const params: Record<string, Scalar> = {};
  for (const [key, value] of Object.entries(entry.action.params)) {
    params[key] = value !== null && typeof value === 'object' ? resolveTarget(state, value, entry.startIds[key]!) : value;
  }
  return { name: entry.action.name, params, baseStep };
}

/** The action description uses the fixed preview templates, the instruction form of the history
 * templates: an entry may still be pending or be refused, so it never reads as done. A preview
 * describes the announced labels of the start board, not the board as it happens to be now. */
export function publicEntries(entries: FixedEntry[], start: State, describe: (action: Action, before: State, after: State) => Localized): PublicSchedule['entries'] {
  return entries.map((entry, index) => {
    const { after, action } = entry;
    const resolved = resolveEntry(entry, start, 0);
    const preview = structuredClone(start);
    if (action.name === 'reconnect_end') {
      const arrow = preview.objects[String(resolved.params.id)];
      if (arrow?.type === 'arrow') arrow[resolved.params.end === 'start' ? 'from' : 'to'] = String(resolved.params.target);
    }
    const words = describe(resolved, start, preview);
    const description = {
      en: `Scripted colleague, planned change ${index + 1}, after your change ${after}: ${words.en}`,
      de: `Skriptgesteuerter Kollege, geplante Änderung ${index + 1}, nach deiner Änderung ${after}: ${words.de}`,
    };
    if (description.en.length > 8192 || description.de.length > 8192) throw new WorldError('schedule description exceeds the public view limit');
    return { after, action, description, status: 'pending' };
  });
}
export function setStatus(entries: PublicSchedule['entries'], index: number, status: EntryStatus): PublicSchedule['entries'] {
  return entries.map((entry, i) => i === index ? { after: entry.after, action: entry.action, description: entry.description, ...status } : entry);
}

const allowed: Record<CoActorStage, readonly HostErrorCode[]> = {
  admission: ['mirror_unavailable'],
  core: ['precondition_failed', 'invalid_argument', 'unmodeled', 'limit_exceeded', 'constraint_refused', 'checker_fuel_exhausted', 'checker_invalid'],
  view: ['checker_fuel_exhausted', 'checker_invalid', 'result_too_large'],
  replay: ['replay_mismatch'],
  mirror: ['real_tool_disagrees', 'mirror_timeout', 'mirror_unavailable', 'diagnostic_limit', 'diagnostic_unavailable'],
  deadline: ['mirror_timeout'],
  defect: [],
};
export function refusal(stage: CoActorStage, code: HostErrorCode): { stage: CoActorStage; code: HostErrorCode; infrastructure: boolean } {
  if (!allowed[stage].includes(code)) {
    stage = 'defect';
    // Never reflect an arbitrary exception property into a public schedule status.
    if (![...HOST_ERROR_CODES, ...ERROR_CODES].includes(code)) code = 'replay_mismatch';
  }
  return { stage, code, infrastructure: !['admission', 'core', 'view'].includes(stage) };
}
