/** Trusted D11 selection probes. No agent process, task reader, HTTP route or CLI sees a sidecar. */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StdioMcpClient } from '../bench/mcp-client.ts';
import { captureScenario } from '../bench/scenario.ts';
import { replayCapture } from '../bench/scenario-replay.ts';
import { readRegularFile } from '../bench/world.ts';
import { sha256Hex } from '../canonical/index.ts';
import { checkInProcess } from '../cli/runtime.ts';
import type { MirrorFactory } from '../host/mirror.ts';
import type { HostReply, PracticeController, PublicCheck } from '../host/protocol.ts';
import { compactView, mutationResult, type CompactView, type MutationResult } from '../mcp/replies.ts';
import { packWorldJson } from '../package/packer.ts';
import { prepareScenario } from '../world/schedule.ts';
import type { Action, Scalar, World } from '../world/types.ts';
import { GATE_SEEDS } from './gate.ts';
import type { ReferenceStep } from './human-edit-plan.ts';

export const HUMAN_ACTIONS = 50 + 3;
type Route = 'reference' | 'miss' | 'blind';
interface Owner {
  observe(): Promise<CompactView>;
  change(action: Action | null, revision: number): Promise<HostReply<MutationResult>>;
  check(revision: number): Promise<HostReply<PublicCheck>>;
}

/** The trusted oracle gets ids from observations and replies only. A blind probe starts
 * at (0,0), never observes, and can correct stale positions only from the refusal. */
export async function playHumanEdit(owner: Owner, steps: readonly ReferenceStep[], route: Route) {
  let revision = 0, step = 0, retries = 0, applied = 0, observations = 0;
  const known = new Set<string>(), created = new Map<number, string>(), guests = new Map<number, string>();
  async function observe() {
    if (route === 'blind') throw new Error('a blind plan cannot observe');
    const view = await owner.observe();
    step = view.step; revision = view.revision;
    const fresh = Object.keys(view.state.objects).filter(id => !known.has(id));
    // The generator guarantees exactly one creation. Never guess its id by its label,
    // hash or position; the duplicate clobber has the very same label and position.
    if (observations++ && fresh.length) {
      if (fresh.length !== 1 || guests.size || view.schedule?.entries[0]?.status !== 'done'
        || view.state.objects[fresh[0]!]!.type !== 'step') throw new Error('ambiguous colleague id');
      guests.set(0, fresh[0]!);
    }
    for (const id of fresh) known.add(id);
  }
  if (route !== 'blind') await observe();
  for (const [i, command] of steps.entries()) {
    const params: Record<string, Scalar> = {};
    let resolved = true;
    for (const [key, p] of Object.entries(command.params)) {
      if (!p || typeof p !== 'object') { params[key] = p; continue; }
      if ('coActorCreated' in p && !guests.has(p.coActorCreated)) await observe();
      const id = 'created' in p ? created.get(p.created) : guests.get(p.coActorCreated);
      if (!id) { resolved = false; break; }
      params[key] = id;
    }
    if (!resolved) {
      if (route === 'miss') continue;
      throw new Error('unresolved reference');
    }
    const change = () => owner.change(command.name === 'undo' ? null : { name: command.name, params, baseStep: step }, revision);
    let result = await change();
    if (!result.ok && result.error.code === 'stale_base') {
      retries++;
      if (route === 'blind') {
        const d = result.error.details;
        if (typeof d?.step !== 'number' || typeof d.revision !== 'number') throw new Error('missing stale position');
        step = d.step; revision = d.revision;
      } else await observe();
      result = await change();
    }
    if (!result.ok) {
      const code = result.error.code;
      if (route !== 'reference' && ['invalid_argument', 'precondition_failed', 'constraint_refused'].includes(code)) continue;
      throw new Error('probe change ' + i + ' failed: ' + code);
    }
    applied++;
    const reply = result.value;
    step = reply.step; revision = reply.revision;
    for (const removed of reply.removed) {
      for (const [e, id] of guests) if (id === removed) guests.delete(e);
      // A blind client can remember ids across undo. Model that ability even
      // when the removed object is no longer live.
      if (route !== 'blind') for (const [k, id] of created) if (id === removed) created.delete(k);
    }
    if (reply.created.length === 1) created.set(i, reply.created[0]!);
    for (const id of reply.created) known.add(id);
  }
  let check: PublicCheck | undefined;
  if (route === 'reference') {
    await observe();
    const result = await owner.check(revision);
    if (!result.ok) throw new Error('reference check failed: ' + result.error.code);
    check = result.value;
  }
  return { applied, retries, observations, check };
}

/** Internal mirror/preflight client. Only the next ordinary call goes over MCP. */
export function mcpOwner(client: StdioMcpClient): Owner {
  return {
    async observe() {
      const response = await client.call<CompactView>('observe', {});
      if (!response.ok) throw new Error('observe failed: ' + response.error.code);
      return response.value;
    },
    change: (action, expectedRevision) => client.call<MutationResult>(action ? 'act' : 'undo',
      action ? { ...action, expectedRevision } : { expectedRevision }),
    check: expectedRevision => client.call<PublicCheck>('check_result', { expectedRevision }),
  };
}

function localOwner(controller: Pick<PracticeController, 'view' | 'act' | 'undo' | 'check'>): Owner {
  return {
    observe: async () => compactView(controller.view(), 'en'),
    async change(action, expectedRevision) {
      const response = await (action ? controller.act({ action, expectedRevision }) : controller.undo({ expectedRevision }));
      return response.ok ? { ok: true, value: mutationResult(response.value, 'en') } : response;
    },
    check: expectedRevision => controller.check({ expectedRevision }),
  };
}

/** Internal model-only selection. Schedule and goal are independently replayed across
 * the checker boundary. A fault, incomplete recording or malformed verdict is never
 * counted as a rejected near miss. A required mirror can be supplied for technical probes. */
export async function playAndJudge(world: World, steps: readonly ReferenceStep[], route: Route, mirrorFactory?: MirrorFactory) {
  const { world: actionWorld, source } = prepareScenario(world);
  const task = source.tasks[0]!, taskId = task.id, seed = GATE_SEEDS[0]!;
  const bytes = await packWorldJson(Buffer.from(JSON.stringify(source)));
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'pn-human-edit-'));
  let driver: Awaited<ReturnType<typeof playHumanEdit>> | undefined;
  let problem: unknown;
  try {
    const outcome = await captureScenario({ directory, taskId, seed, bytes, maxActions: HUMAN_ACTIONS,
      ...(mirrorFactory ? { mirror: 'required', mirrorFactory } : { mirror: 'off' }) }, async owner => {
      try { driver = await playHumanEdit(localOwner(owner), steps, route); }
      catch (error) { problem = error; throw error; }
    });
    if (problem) throw problem;
    if (outcome.status !== 'captured' || !driver) throw new Error('probe capture failed: ' + (outcome.status === 'infra_error' ? outcome.reason : 'no execution'));
    const { capture } = outcome;
    const evidence = await replayCapture(capture.home, capture.anchor);
    if (evidence.status !== 'replayed') throw new Error('probe replay failed');
    const { RUN_ARTIFACTS } = await import('../bench/run.ts');
    const session = await readRegularFile(join(capture.home, RUN_ARTIFACTS.session), 16 * 1024 * 1024);
    if (!session || sha256Hex(session) !== capture.session) throw new Error('probe session changed');
    const verdict = await checkInProcess(actionWorld, session.toString('utf8'), { taskId, seed });
    if (verdict.ok !== true || typeof verdict.passed !== 'boolean'
      || driver.check && (driver.check.hash !== evidence.replay.hash || driver.check.passed !== verdict.passed))
      throw new Error('inconsistent probe verdict');
    return { ...driver, passed: verdict.passed, ...evidence.replay };
  } finally { await rm(directory, { recursive: true, force: true }); }
}
