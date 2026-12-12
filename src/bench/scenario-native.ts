/** The host has ended input and exported once. Bind that exact revision and those exact
 * application bytes to the separately held witness, without adding a public report field. */
import { canonicalJson, sha256Hex } from '../canonical/index.ts';
import { parseExportPair, type CurrentSessionExport } from '../host/export-pair.ts';
import type { SessionData, World } from '../world/types.ts';
import type { CoActorStage } from './evidence.ts';
import { BenchReportError, type SessionRunV3 } from './report.ts';

export interface Witness {
  anchor: string | null;
  context: string;
  status: SessionRunV3['status'];
  exit: number | null;
  bench: string;
  native?: { revision: number; session: string; native: string; checker: string; digest: string };
  /** A sealed co-actor fault: its failure class with the stage and code of the refused scheduled edit.
   * Kept with the caller, so losing the mutation log can neither clear nor reclassify it. */
  fault?: { reason: 'co_actor_fault'; stage: CoActorStage; code: string };
}

function invalid(): never { throw new BenchReportError('invalid native completion evidence'); }

export function nativeOf(pair: CurrentSessionExport, revision: number, world: World, session: SessionData): string {
  const manifest = parseExportPair(pair.session.utf8, world, pair.native.utf8);
  if (pair.revision !== revision || manifest.revision !== revision
    || pair.native.sha256 !== manifest.nativeSha256 || pair.session.sha256 !== sha256Hex(pair.session.utf8)
    || canonicalJson(manifest.session) !== canonicalJson(session)) invalid();
  return pair.native.utf8;
}

function binding(witness: Witness, revision: number, session: string, native: string, checker: string) {
  const { anchor, context, status, exit, bench } = witness;
  if (!anchor || !Number.isSafeInteger(revision) || revision < 0 || !session || !native || !checker) invalid();
  const digest = sha256Hex(canonicalJson({ domain: 'practonaut.internal-native/1', anchor, context, status, exit, bench,
    revision, session, native, checker }));
  return { revision, session, native, checker, digest };
}

export function bindNative(witness: Witness, run: SessionRunV3, revision: number) {
  const files = run.artifacts;
  if (!files?.native || !run.checker?.native) invalid();
  return binding(witness, revision, files.session, files.native, files.checker);
}

export function requireNative(witness: Witness) {
  const value = witness.native;
  if (!value || witness.status === 'infra_error'
    || binding(witness, value.revision, value.session, value.native, value.checker).digest !== value.digest) invalid();
  return value;
}
