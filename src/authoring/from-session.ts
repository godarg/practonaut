/** A session describes a route, not its author. The caller has bound the two exported files.
 * Recheck the session independently of the transition engine before translating any ids. */
import { canonicalJson } from '../canonical/index.ts';
import { parseScene, parseSession } from '../checker/index.ts';
import { nativeFormat } from '../checker/formats.ts';
import { verifySessionHistory } from '../checker/replay.ts';
import { Session } from '../core/index.ts';
import { validateWorld } from '../world/schema.ts';
import type { SessionData, World } from '../world/types.ts';
import { DEMONSTRATION_ACTION_LIMIT, fromStates, type FromScenesOptions, type FromScenesResult, type OracleStep } from './from-scenes.ts';
import { AuthoringError } from './project.ts';

export type FromSessionOptions = Pick<FromScenesOptions, 'taskId' | 'worldId' | 'title' | 'prompt'>;

export function fromSession(source: World, input: SessionData, native: string | Uint8Array, options: FromSessionOptions = {}): FromScenesResult {
  const world = validateWorld(source);
  if (world.schema !== 'practonaut.world/2' || (world.app.adapterId !== 'excalidraw' && world.app.adapterId !== 'drawio') || world.rights.license !== 'CC0-1.0')
    throw new AuthoringError('session_world_unsupported', 'choose a CC0 world/2 practice export from Excalidraw or draw.io');
  const data = parseSession(canonicalJson(input), world);
  if (!data.log.length) throw new AuthoringError('session_empty', 'make a change before exporting the session');
  if (data.log.length > DEMONSTRATION_ACTION_LIMIT) throw new AuthoringError('session_too_long', `split the demonstration into tasks of at most ${DEMONSTRATION_ACTION_LIMIT} actions`);
  const session = new Session(world, data.seed, data.taskId);
  const start = session.state;
  const task = session.world.tasks.find(t => t.id === data.taskId)!;
  verifySessionHistory(session.world, task, data);
  if (world.app.adapterId === 'excalidraw') {
    const scene = parseScene(native);
    if (scene.unmodeled.length)
      throw new AuthoringError('session_unmodeled', 'the drawing contains unsupported elements. Export only the supported drawing');
    const live = Object.fromEntries(Object.entries(data.state.objects).filter(([, object]) => !object.deleted));
    if (canonicalJson(scene.state.objects) !== canonicalJson(live))
      throw new AuthoringError('session_state_mismatch', 'the native drawing differs from the replayed end state');
  } else if (!nativeFormat(world.app).matches(world.schema, native, data.state, 'own-export')) {
    throw new AuthoringError('session_state_mismatch', 'the native drawing differs from the replayed end state');
  }

  const created = new Map<string, number>();
  const demonstration: OracleStep[] = [];
  for (const [index, { action, hash }] of data.log.entries()) {
    const definition = session.world.actions.find(item => item.name === action.name);
    const before = new Set(Object.keys(session.state.objects));
    const result = session.act(action);
    if (!definition || !result.ok || session.hash !== hash)
      throw new AuthoringError('session_replay_mismatch', `the exported session diverges at action ${index + 1}`);
    const params: OracleStep['params'] = {};
    for (const [key, value] of Object.entries(action.params)) {
      // A label can happen to be an id. Only id parameters are relative references.
      const type = definition.parameters[key]?.type;
      const at = typeof value === 'string' && (type === 'id' || type === 'nullable-id') ? created.get(value) : undefined;
      params[key] = at === undefined ? value : { created: at };
    }
    demonstration.push({ name: definition.name, params });
    for (const id of Object.keys(result.state.objects)) if (!before.has(id)) created.set(id, index);
  }
  return fromStates(start, session.state, {
    taskId: options.taskId ?? 'demonstration', worldId: options.worldId ?? 'demonstration',
    authors: world.provenance.authors, tolerance: 0, demonstration, sourceApp: world.app,
    title: options.title ?? { en: 'Recreate the result', de: 'Stelle das Ergebnis nach' },
    prompt: options.prompt ?? {
      en: 'Edit the diagram until all goal conditions hold. Choose your own sequence of actions.',
      de: 'Bearbeite das Diagramm, bis alle Zielbedingungen erfüllt sind. Wähle deinen eigenen Weg.',
    },
  });
}
