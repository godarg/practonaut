import { deriveBounded } from '../authoring/from-scenes-runner.ts';
import type { FromSessionOptions } from '../authoring/from-session.ts';
import type { FromScenesResult } from '../authoring/from-scenes.ts';
import { AuthoringError } from '../authoring/project.ts';
import { parseExportPair } from '../host/export-pair.ts';
import type { World } from '../world/types.ts';

/** Accept only the two bound artifacts of a single export. Keep the private result local. */
export async function fromSessionBounded(world: World, manifest: string | Uint8Array, native: string | Uint8Array,
  options: FromSessionOptions = {}, deadlineMs?: number): Promise<FromScenesResult> {
  let pair;
  try { pair = parseExportPair(manifest, world, native); }
  catch { throw new AuthoringError('session_pair_invalid', 'use both files from one export and the original source world'); }
  // Every active edit advances the revision. Undo, reset and hints can advance it further.
  if (pair.revision < pair.session.log.length)
    throw new AuthoringError('session_pair_invalid', 'the revision predates the retained actions');
  return deriveBounded({ world, session: pair.session, native, options }, deadlineMs);
}
