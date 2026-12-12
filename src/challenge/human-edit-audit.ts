/** Internal technical probes for PADR-0048 D9/D12. No measurement declaration or gate verdict. */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRandom } from '../bench/baselines.ts';
import { MutationRecorder, parseMutations } from '../bench/evidence.ts';
import { StdioMcpClient } from '../bench/mcp-client.ts';
import { countingController, type RunCounters } from '../bench/run.ts';
import { transcript } from '../bench/scenario.ts';
import { nativeOf } from '../bench/scenario-native.ts';
import { stateHash } from '../canonical/index.ts';
import { scheduleRequest } from '../checker/schedule-wire.ts';
import { checkInProcess, replayInProcess } from '../cli/runtime.ts';
import { nativeMatchesState } from '../host/export-pair.ts';
import type { MirrorFactory } from '../host/mirror.ts';
import { startScenarioProbe } from '../host/server.ts';
import { PACKAGE_VERSION } from '../version.ts';
import { prepareScenario } from '../world/schedule.ts';
import type { SessionData } from '../world/types.ts';
import { GATE, GATE_SEEDS } from './gate.ts';
import type { humanEditDraft } from './human-edit.ts';
import { HUMAN_ACTIONS, mcpOwner, playHumanEdit } from './human-edit-replay.ts';

/** Use a fresh real host. The bridge gets a token path and the public host origin,
 * no plan or world. Only the trusted reference driver holds R. */
export async function humanEditBaseline(draft: ReturnType<typeof humanEditDraft>, baseline: 'oracle' | 'random', factory?: MirrorFactory) {
  const { taskId } = draft, seed = GATE_SEEDS[0]!;
  const { source, world } = prepareScenario(draft.world);
  const counters: RunCounters = { observe: 0, act: 0, accepted: 0, rejected: 0, undoCalls: 0, undos: 0,
    resetCalls: 0, resets: 0, check: 0, mutations: 0 };
  const recorder = new MutationRecorder('v3');
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'pn-human-edit-client-'));
  try {
    const owner = await startScenarioProbe(source, { seed, taskId, tokenDirectory: join(directory, 'host') },
      host => countingController(host, counters, HUMAN_ACTIONS, recorder), factory);
    const { host } = owner;
    try {
      const cli = fileURLToPath(new URL('../cli/main.' + (import.meta.url.endsWith('.ts') ? 'ts' : 'js'), import.meta.url));
      const client = await StdioMcpClient.start({ command: process.execPath, args: [cli, 'mcp', '--host', host.origin,
        '--token-file', host.tokenFile] }, { cwd: directory, env: { PRACTONAUT_HOME: join(directory, 'client') } });
      try {
        if (baseline === 'oracle') {
          const result = await playHumanEdit(mcpOwner(client), draft.oracle.steps, 'reference');
          if (!result.check?.passed || result.check.mode !== 'real-engine') throw new Error('oracle did not pass the mirror');
        } else {
          const result = await runRandom({ client, world, seed, maxActions: HUMAN_ACTIONS,
            randomSeed: source.tasks[0]!.generatedBy!.seed, deadline: Date.now() + 600_000 });
          if (result.note || counters.mutations !== HUMAN_ACTIONS) throw new Error('incomplete random baseline');
        }
      } finally { await client.close(); }
      const view = owner.view();
      const { fault, text, actions, agentActions, coActor } = transcript(recorder, counters, view);
      if (fault) throw new Error('co_actor_fault');
      const session: SessionData = { schema: 'practonaut.session/1', world: { id: world.id, version: world.version },
        seed, taskId, toolVersion: PACKAGE_VERSION, log: view.log, state: view.state, hash: view.hash };
      const pair = await owner.finish(view.revision);
      const native = nativeOf(pair, view.revision, world, session);
      if (!nativeMatchesState(world, native, session.state, 'own-export')) throw new Error('native state mismatch');
      const records = parseMutations(text, 'v3');
      const input = JSON.stringify(session);
      const replay = await replayInProcess(scheduleRequest({ kind: 'schedule', world: source, seed, taskId, records, expected: {
        judged: true, session: input, actions, agentActions, coActor, scheduleHash: stateHash(source.tasks[0]!.schedule!),
      } }));
      const judged = await checkInProcess(world, input, { seed, taskId });
      const actual = await checkInProcess(world, native, { seed, taskId, reading: 'own-export' });
      if (judged.ok !== true || actual.ok !== true || typeof actual.passed !== 'boolean' || actual.passed !== judged.passed
        || baseline === 'oracle' && (!actual.passed || replay.coActor.accepted !== replay.coActor.planned
          || replay.outcomes.some(o => !o.kept || !o.changed) || replay.agentActions !== draft.audit.referenceLength))
        throw new Error('baseline evidence mismatch');
      return { ...replay, taskId, passed: actual.passed, baseline, counters, native: pair.native.sha256 };
    } finally { await host.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
}

type Replay = Awaited<ReturnType<typeof replayInProcess>>;
type LadderEntry = { run: string } & (
  { status: 'judged'; passed: boolean; replay: Replay } |
  { status: 'co_actor_fault'; replay: Replay } |
  { status: 'other-infrastructure' }
);

/** Descriptive arithmetic over an already independently verified ladder. `declared` names every
 * slot of the declared ladder (each declared model on each held-out instance), so the denominators
 * come from the declaration, never from the entries a caller happened to read: a declared slot
 * without an entry (no report, or a report whose judged completion lost its evidence and was
 * refused) counts as missing infrastructure, and an entry outside the declaration refuses. A
 * retained entry means a turn in the final history, even if a later deletion removed its object.
 * Never infer retention from the board. */
export function humanEditMetrics(declared: readonly string[], runs: readonly LadderEntry[]) {
  const slots = new Set(declared);
  if (!declared.length || slots.size !== declared.length) throw new Error('empty or duplicate declared ladder');
  if (new Set(runs.map(r => r.run)).size !== runs.length) throw new Error('duplicate ladder entry');
  const undeclared = runs.find(r => !slots.has(r.run));
  if (undeclared) throw new Error(`ladder entry ${undeclared.run} is not a declared slot`);
  const given = new Set(runs.map(r => r.run)), missing = declared.filter(slot => !given.has(slot));
  const faults: Array<{ run: string; stage: string; code: string }> = [];
  let infrastructure = missing.length, affectedRuns = 0, passing = 0, passedWithoutAll = 0;
  for (const row of runs) {
    if (row.status !== 'judged') infrastructure++;
    if (row.status === 'other-infrastructure') continue;
    const { actions, agentActions, coActor, outcomes } = row.replay;
    const kept = outcomes.filter(o => o.kept).length;
    if (kept !== actions - agentActions || kept > coActor.accepted || outcomes.length !== coActor.fired
      || coActor.accepted !== outcomes.filter(o => !o.refused).length) throw new Error('inconsistent attribution');
    const failures = outcomes.flatMap(o => o.refused && ['replay', 'mirror', 'deadline'].includes(o.refused.stage) ? [o.refused] : []);
    if (outcomes.some(o => o.refused?.stage === 'defect') || (failures.length > 0) !== (row.status === 'co_actor_fault'))
      throw new Error('inconsistent fault');
    if (row.status === 'co_actor_fault') {
      // More edits can be scheduled after a verified rollback. Keep every
      // diagnostic, but the denominator and numerator are both runs (D12).
      affectedRuns++;
      for (const failure of failures) faults.push({ run: row.run, ...failure });
    } else if (row.passed) {
      passing++;
      if (kept < coActor.accepted) passedWithoutAll++;
    }
  }
  return { runs: declared.length, missing, passing, passedWithoutAll, reconsiderLimit: passing > 0 && passedWithoutAll * 10 > passing,
    infrastructure, affectedRuns, faults, aboveOnePercent: affectedRuns * 100 > declared.length,
    voidForInfrastructure: infrastructure / declared.length > GATE.maxInfraShare };
}
