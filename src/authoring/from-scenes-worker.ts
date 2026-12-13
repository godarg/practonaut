/** Worker body for `fromScenesBounded`: runs from-scenes off the caller's event loop. Data only in and out. */
import { parentPort, workerData } from 'node:worker_threads';
import { fromScenes } from './from-scenes.ts';
import { fromSession } from './from-session.ts';
import type { Derivation } from './from-scenes-runner.ts';

const input = workerData as Derivation;
try {
  const result = 'session' in input
    ? fromSession(input.world, input.session, input.native, input.options)
    : fromScenes(input.start, input.goal, input.options);
  parentPort!.postMessage({ ok: true, result });
} catch (error) {
  const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'from_scenes_failed';
  const message = error instanceof Error ? error.message.replace(/^[a-z_]+: /, '') : 'from-scenes failed';
  parentPort!.postMessage({ ok: false, code, message });
}
