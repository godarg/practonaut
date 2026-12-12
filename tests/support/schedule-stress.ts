/** PADR-0048 D5/D8/D11. Technical stress fixtures, never a gate declaration or a model score. */
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { readBackAgrees, type AdapterRegistry } from '../../src/adapters/registry.ts';
import { MutationRecorder, parseMutations } from '../../src/bench/evidence.ts';
import { countingController, type RunCounters } from '../../src/bench/run.ts';
import { transcript } from '../../src/bench/scenario.ts';
import { stateHash } from '../../src/canonical/index.ts';
import { STRESS_SPLITS, stressState, type ChallengeApp } from '../../src/challenge/build.ts';
import { humanEditDraft } from '../../src/challenge/human-edit.ts';
import { humanEditMetrics } from '../../src/challenge/human-edit-audit.ts';
import { HUMAN_ACTIONS } from '../../src/challenge/human-edit-replay.ts';
import { scheduleRequest } from '../../src/checker/schedule-wire.ts';
import { checkInProcess, replayInProcess } from '../../src/cli/runtime.ts';
import { createProductionMirror, HOST_TRANSACTION_MS, type PracticeMirror } from '../../src/host/mirror.ts';
import type { HostReply, PracticeController } from '../../src/host/protocol.ts';
import { startScenarioProbe } from '../../src/host/server.ts';
import { BRIDGE_DEADLINE_MS } from '../../src/mcp/bridge.ts';
import { nativeMatchesState, parseExportPair } from '../../src/host/export-pair.ts';
import { prepareScenario } from '../../src/world/schedule.ts';
import type { State } from '../../src/world/types.ts';
import { sdkClient } from '../mcp/client-helper.ts';

const LIMIT = 3 * 1024 * 1024;
function accepted<T>(reply: HostReply<T>) {
  if (!reply.ok) assert.fail(reply.error.code);
  return reply.value;
}
function label(state: State) {
  const item = state.objects.s1;
  assert.ok(item?.type === 'step');
  return item.label;
}
function summary(values: number[]) {
  const times = values.map(Math.ceil).sort((a, b) => a - b);
  const at = (p: number) => times[Math.ceil(p * times.length) - 1]!;
  return { n: times.length, median: at(.5), p95: at(.95), max: at(1) };
}

// The historical difficulty-three vector intentionally puts adjacent triggers
// at the end. It is pinned to generator 1.0.0, which selection no longer offers
// (PADR-0048 revision 2026-12-12), so later generator versions cannot move it.
export function stressVector(app: ChallengeApp) {
  const draft = humanEditDraft(41, 3, app, 1, '1.0.0');
  assert.equal(draft.world.tasks[0]!.generatedBy?.version, '1.0.0');
  assert.deepEqual(draft.audit.draws.map(d => d.after), [3, 5, 6]);
  return draft;
}

/** The same inputs drawn by the generator selection uses today, measured on their own.
 * Its triggers are whatever it draws; the revision only fixes the creation on turn one. */
export function currentVector(app: ChallengeApp) {
  const draft = humanEditDraft(41, 3, app, 1);
  assert.notEqual(draft.world.tasks[0]!.generatedBy?.version, '1.0.0');
  assert.equal(draft.audit.draws[0]?.after, 1);
  return draft;
}
type Vector = typeof stressVector;
const version = (draft: ReturnType<Vector>) => draft.world.tasks[0]!.generatedBy!.version;

/** A goal plus 53 additions. Give one goal step its pre-edit label so that the first
 * guest action restores the exact stress population. Two further turns check that the
 * real mirror cannot leak either a divergent write or the state of a closing page. */
async function split(app: ChallengeApp, steps: number, registry: AdapterRegistry, vector: Vector) {
  const { world, goal, taskId } = vector(app);
  const task = world.tasks[0]!, arrows = HUMAN_ACTIONS - steps;
  delete task.generatedBy; // synthetic stress state, not the generated challenge
  const board = stressState(goal, steps, arrows);
  const first = board.objects.s1;
  assert.ok(first?.type === 'step');
  first.label = 'Before the edit';
  task.initialState = board;
  task.schedule = [label(goal), 'Discard on mismatch', 'Discard on replacement'].map((value, i) => ({
    after: i + 1, action: { name: 'rename_step', params: { id: { step: first.label }, label: value } },
  }));
  const counters: RunCounters = { observe: 0, act: 0, accepted: 0, rejected: 0, undoCalls: 0, undos: 0,
    resetCalls: 0, resets: 0, check: 0, mutations: 0 };
  const recorder = new MutationRecorder('v3');
  const pages: Page[] = [], browsers: Browser[] = [];
  const cleanups: number[] = [], busy: string[] = [], beforeRestore: string[] = [], physical: string[] = [];
  const deadlines: number[] = [], spans: number[] = [], responses: number[] = [];
  let mirror!: PracticeMirror, inner!: PracticeController, corrupt = false;
  const owner = await startScenarioProbe(world, { seed: 1, taskId }, host => {
    inner = host;
    return countingController(host, counters, HUMAN_ACTIONS, recorder);
  }, async (initial, world, start) => {
    mirror = await createProductionMirror(initial, { ready(browser, page) { browsers.push(browser); pages.push(page); } },
      world, registry, start?.signal);
    return {
      ...mirror,
      async apply(change, context) {
        const deadline = context!.deadline;
        deadlines.push(deadline);
        const result = await mirror.apply(change, context);
        if (result.ok && change.action.name === 'rename_step') {
          physical.push(label(await mirror.snapshot(context)));
          if (physical.length === 2) corrupt = true;
          // Close only our application page. The production recovery disposes the
          // browser, accounts for its close and starts its own replacement.
          if (physical.length === 3) await pages[0]!.close();
        }
        return result;
      },
      async snapshot(context) {
        const state = await mirror.snapshot(context);
        if (corrupt) { corrupt = false; state.objects.s1!.deleted = true; }
        return state;
      },
      async recover(previous, closed) {
        const since = performance.now();
        beforeRestore.push(label(previous));
        const locked = await inner.check({ expectedRevision: inner.view().revision });
        busy.push(locked.ok ? 'accepted' : locked.error.code);
        await mirror.recover(previous, closed);
        cleanups.push(performance.now() - since);
      },
    };
  });
  let maxBytes = 0;
  try {
    const client = await sdkClient(owner.host);
    try {
      // The unmodified production host and its bridge own the clocks. At the end
      // of each request observe both the owner revision in the reply and the
      // committed board. A post-recovery write checks the replacement is usable.
      for (let i = 0; i < 4; i++) {
        const before = owner.view(), since = performance.now();
        const moved = accepted(await client.call('act', { name: 'move_step', params: { id: 's2', x: 510 + i, y: 120 },
          baseStep: before.step, expectedRevision: before.revision }));
        responses.push(performance.now() - since);
        const view = owner.view();
        maxBytes = Math.max(maxBytes, Buffer.byteLength(JSON.stringify(view)));
        assert.equal(moved.revision, before.revision + 1);
        assert.equal(view.revision, i + 2);
        assert.equal(view.schedule!.changes, i + 1);
        assert.equal(label(view.state), label(goal));
        assert.equal(view.mirrorHealth.recoveries, Math.min(i, 2));
        assert.ok(readBackAgrees(mirror.readBack ?? 'full', await mirror.snapshot(), view.state));
        assert.ok(view.history.every(h => h.mirrorConfirmed));
        if (i < 3) {
          const ownerDeadline = deadlines[2 * i]!, guestDeadline = deadlines[2 * i + 1]!;
          assert.ok(guestDeadline > ownerDeadline, 'guest needs its own fresh deadline');
          spans.push(guestDeadline - ownerDeadline);
          assert.equal(view.schedule!.entries[i]?.status, i ? 'refused' : 'done');
        }
      }
      const invalid = await client.call('check_result', { expectedRevision: 5 });
      assert.equal(invalid.ok ? 'scored' : invalid.error.code, 'real_tool_disagrees');
    } finally { await client.close(); }
    assert.deepEqual(physical, [label(goal), 'Discard on mismatch', 'Discard on replacement']);
    assert.deepEqual(beforeRestore, [label(goal), label(goal)]);
    assert.deepEqual(busy, ['session_busy', 'session_busy']);
    assert.equal(browsers.length, 2);
    assert.notEqual(browsers[0], browsers[1]);
    assert.deepEqual(browsers.map(b => b.isConnected()), [false, true]);
    assert.equal(cleanups.length, 2);
    assert.ok(maxBytes < LIMIT);
    const view = owner.view();
    const recorded = transcript(recorder, counters, view);
    assert.equal(recorded.fault, true);
    const replay = await replayInProcess(scheduleRequest({ kind: 'schedule', world, taskId, seed: 1,
      records: parseMutations(recorded.text, 'v3'), expected: {
        judged: false, failureReason: 'co_actor_fault', actions: 5, agentActions: 4,
        coActor: { planned: 3, fired: 3, accepted: 1, rejected: 2 }, scheduleHash: stateHash(task.schedule),
      } }));
    assert.equal(replay.hash, view.hash);
    assert.deepEqual(replay.outcomes.map(o => o.refused?.code), [undefined, 'real_tool_disagrees', 'mirror_unavailable']);
    await assert.rejects(owner.finish(view.revision), { code: 'real_tool_disagrees' });
    const statistics = humanEditMetrics([app + '-' + steps], [{ run: app + '-' + steps, status: 'co_actor_fault', replay }]);
    // One run with two machinery failures: counted once, both diagnoses kept (D12).
    assert.equal(statistics.infrastructure, 1);
    assert.equal(statistics.affectedRuns, 1);
    assert.deepEqual(statistics.faults.map(f => f.code), ['real_tool_disagrees', 'mirror_unavailable']);
    return { steps, arrows, objects: Object.keys(board.objects).length, maxBytes, cleanups, responses,
      guestMs: view.history[1]!.latencyMs, ownerMs: view.history.filter(h => h.actor.kind === 'agent').map(h => h.latencyMs), spans };
  } finally {
    await owner.host.close();
    assert.ok(browsers.every(b => !b.isConnected()));
  }
}

export async function scheduleStress(t: TestContext, app: ChallengeApp, registry: AdapterRegistry, vector: Vector = stressVector) {
  const rows = [], generator = version(vector(app));
  for (const share of STRESS_SPLITS) {
    const row = await split(app, Math.round(share * HUMAN_ACTIONS), registry, vector);
    t.diagnostic(JSON.stringify({ app, generator, ...row }));
    rows.push(row);
  }
  assert.equal(rows.length, 5);
  const owner = summary(rows.flatMap(r => r.ownerMs)), guest = summary(rows.map(r => r.guestMs));
  const restore = summary(rows.map(r => r.cleanups[0]!)), replace = summary(rows.map(r => r.cleanups[1]!));
  // Conservatively count all non-cleanup response time as margin, including
  // both transactions themselves. Maxima may come from different requests.
  const margin = summary(rows.flatMap(r => r.responses.map((ms, i) => ms - (r.cleanups[i - 1] ?? 0))));
  const required = 2 * HOST_TRANSACTION_MS + Math.max(restore.max, replace.max) + margin.max;
  t.diagnostic(JSON.stringify({ app, generator, owner, guest, restore, replace, margin, required, bridge: BRIDGE_DEADLINE_MS }));
  assert.ok(owner.max < HOST_TRANSACTION_MS && guest.max < HOST_TRANSACTION_MS);
  assert.ok(required < BRIDGE_DEADLINE_MS);
}

/** Unlike the prefilled splits, this is exactly the original world and a real
 * history of all 53 owner changes. Supply a maximum-length label before each
 * possible guest turn, then the family bound. Never ask the owner to wait or
 * absorb stale calls outside the budget. The excess content must be scored false. */
export async function fullHistory(t: TestContext, app: ChallengeApp, registry: AdapterRegistry, vector: Vector = stressVector) {
  const draft = vector(app), { world, taskId, audit } = draft, generator = version(draft);
  const triggers = audit.draws.map(d => d.after), longest = Math.max(...triggers);
  assert.equal(triggers.length, 3);
  const counters: RunCounters = { observe: 0, act: 0, accepted: 0, rejected: 0, undoCalls: 0, undos: 0,
    resetCalls: 0, resets: 0, check: 0, mutations: 0 };
  const recorder = new MutationRecorder('v3');
  const owner = await startScenarioProbe(world, { seed: 1, taskId },
    session => countingController(session, counters, HUMAN_ACTIONS, recorder),
    (initial, app, start) => createProductionMirror(initial, undefined, app, registry, start?.signal));
  const responses: number[] = [];
  let maxAtTrigger = 0;
  try {
    const client = await sdkClient(owner.host);
    try {
      for (let i = 0; i <= HUMAN_ACTIONS; i++) {
        // Each guest change fired before this owner action adds one revision.
        const revision = i + triggers.filter(after => i >= after).length;
        const since = performance.now();
        const result = await client.call('act', { name: 'add_step', baseStep: revision, expectedRevision: revision,
          params: { x: 200 + i * 30, y: 680, width: 180, height: 80, shape: 'rectangle', frameId: null,
            label: i < longest ? '中'.repeat(4096) : ('Extra ' + i).padEnd(64, '.') } });
        responses.push(performance.now() - since);
        if (i === HUMAN_ACTIONS) {
          assert.equal(result.ok ? 'accepted' : result.error.code, 'action_budget_exhausted');
        } else {
          const value = accepted(result);
          assert.equal(value.revision, revision + 1);
          assert.ok(value.mirrorConfirmed);
          if (triggers.includes(i + 1))
            maxAtTrigger = Math.max(maxAtTrigger, Buffer.byteLength(JSON.stringify(owner.view())));
        }
      }
    } finally { await client.close(); }
    const view = owner.view(), text = transcript(recorder, counters, view);
    assert.equal(view.revision, 56);
    assert.equal(view.history.length, 56);
    assert.equal(counters.accepted, HUMAN_ACTIONS);
    assert.equal(counters.mutations, HUMAN_ACTIONS);
    assert.equal(view.mirrorHealth.recoveries, 0);
    assert.equal(text.fault, false);
    assert.ok(maxAtTrigger > 0 && maxAtTrigger < audit.viewBound);
    const bytes = Buffer.byteLength(JSON.stringify(view));
    assert.ok(bytes < LIMIT);
    const pair = await owner.finish(56);
    const actionWorld = prepareScenario(world).world;
    const { session } = parseExportPair(pair.session.utf8, actionWorld, pair.native.utf8);
    assert.ok(nativeMatchesState(actionWorld, pair.native.utf8, view.state, 'own-export'));
    const sessionText = JSON.stringify(session);
    const replay = await replayInProcess(scheduleRequest({ kind: 'schedule', world, taskId, seed: 1,
      records: parseMutations(text.text, 'v3'), expected: {
        judged: true, session: sessionText, actions: 56, agentActions: 53,
        coActor: { planned: 3, fired: 3, accepted: 3, rejected: 0 }, scheduleHash: stateHash(world.tasks[0]!.schedule!),
      } }));
    assert.equal(replay.hash, view.hash);
    assert.ok(replay.outcomes.every(o => o.changed && o.kept));
    const judged = await checkInProcess(actionWorld, sessionText, { taskId, seed: 1 });
    const native = await checkInProcess(actionWorld, pair.native.utf8, { taskId, seed: 1, reading: 'own-export' });
    assert.equal(judged.passed, false);
    assert.equal(native.passed, false);
    const mcp = summary(responses);
    assert.ok(mcp.max < BRIDGE_DEADLINE_MS);
    t.diagnostic(JSON.stringify({ app, generator, triggers, actions: 56, bytes, maxAtTrigger, mcp, nativeBytes: Buffer.byteLength(pair.native.utf8) }));
  } finally { await owner.host.close(); }
}
