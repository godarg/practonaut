import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkerSuccessor } from '../../src/checker/replay.ts';
import { CheckerError } from '../../src/checker/errors.ts';
import { v2World } from '../support/world-v2.ts';

import { createHash } from 'node:crypto';
import { verifySchedule, type ScheduleEvidence, type ScheduleRecord } from '../../src/checker/schedule.ts';
import { checkerTarget } from '../../src/checker/schedule-targets.ts';
import { resolutionVectors } from '../oracles/co-actor.ts';
import type { Action, Predicate, ScheduleEntry, State, World } from '../../src/world/types.ts';
import { v2Start } from '../support/world-v2.ts';

test('a refused action keeps the independent transition cause without changing its artifact error', () => {
  const world = v2World();
  const invalid = { name: 'ungroup', params: { id: 'a' }, baseStep: 0 };
  assert.throws(() => checkerSuccessor(world, world.initialState, invalid, 0, []),
    error => error instanceof CheckerError && error.code === 'artifact_invalid' && error.details.transition === 'precondition_failed');
});

// ASCII fixture keys, sorted by a separate JSON writer. No production materializer, transition,
// serializer, digest or trace builds any of the boards or histories below.
function digest(value: unknown): string {
  const text = JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
  return createHash('sha256').update(text).digest('hex');
}
for (const vector of resolutionVectors()) test('checker target: ' + vector.name, () => {
  assert.equal(checkerTarget(vector.state, vector.target, vector.start), vector.expected);
});
const plan = (): ScheduleEntry => ({ after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } });
const action = (): Action => ({ name: 'rename_step', params: { id: 'c', label: 'Sent' }, baseStep: 0 });
const owner = (): ScheduleRecord => ({ actor: 'agent', op: 'undo', seq: 0, client: null, step: 0, revision: 1, outcome: 'accepted' });
const edit = (): ScheduleRecord => ({ actor: 'co-actor', op: 'act', seq: 1, entry: 0, client: null, step: 1, revision: 2, outcome: 'accepted', action: action() });
const board = (): State => {
  const result = structuredClone(v2Start);
  Object.assign(result.objects.c!, { label: 'Sent' });
  return result;
};
function submitted(state: State, log: Array<{ action: Action; hash: string }> = []) {
  return JSON.stringify({ schema: 'practonaut.session/1', world: { id: 'v2-fixture', version: '1.0.0' },
    seed: 0, taskId: 'T1', toolVersion: '0.3.0-dev.1', state, hash: digest(state), log });
}
function fixture(world: World = v2World(), entry = plan()) {
  world.tasks[0]!.schedule = [entry];
  return { world, taskId: 'T1', seed: 0, records: [owner(), edit()],
    expected: { scheduleHash: digest([entry]), actions: 1, agentActions: 0, judged: true as const,
      coActor: { planned: 1, fired: 1, accepted: 1, rejected: 0 }, session: submitted(board(), [{ action: action(), hash: digest(board()) }]) } };
}
function refusal(stage: string, code: string, world?: World, entry?: ScheduleEntry) {
  const value = fixture(world, entry);
  Object.assign(value.records[1]!, { outcome: 'rejected', step: 0, revision: 1, stage, code });
  Object.assign(value.expected, { actions: 0, session: submitted(v2Start) });
  Object.assign(value.expected.coActor, { accepted: 0, rejected: 1 });
  return value;
}
function asInfra(value: ReturnType<typeof fixture>, reason = 'co_actor_fault'): ScheduleEvidence {
  const { session: _session, ...counts } = value.expected;
  return { ...value, expected: { ...counts, judged: false, failureReason: reason } };
}
const reject = (input: ScheduleEvidence) => assert.throws(() => verifySchedule(input),
  error => error instanceof CheckerError && error.code === 'artifact_invalid');

test('bind every action and step hash to a judged session, even with no trace', () => {
  const input = fixture();
  const result = verifySchedule(input);
  assert.deepEqual(result.history, [{ action: action(), hash: digest(board()), actor: 'co-actor', entry: 0 }]);
  assert.deepEqual(result.outcomes, [{ entry: 0, changed: true, kept: true }]);
  // Another independently valid history, same state and step hash but no baseStep.
  input.expected.session = submitted(board(), [{ action: { name: action().name, params: action().params }, hash: digest(board()) }]);
  reject(input);
  input.expected.session = submitted(v2Start);
  reject(input);
});

const tampering: Record<string, (input: ReturnType<typeof fixture>) => void> = {
  missing: x => { x.records.pop(); },
  repeated: x => { x.records.push({ ...edit(), seq: 2 }); },
  premature: x => { x.records.reverse().forEach((item, index) => { item.seq = index; }); },
  gap: x => { x.records[1]!.seq = 2; },
  entry: x => { x.records[1]!.entry = 1; },
  op: x => { x.records[1]!.op = 'check'; },
  client: x => { x.records[1]!.client = 'forged'; },
  step: x => { x.records[1]!.step = 0; },
  revision: x => { x.records[0]!.revision = 2; },
  wrongTarget: x => { x.records[1]!.action!.params.id = 'b'; },
  wrongStep: x => { delete x.records[1]!.action!.baseStep; },
  agentStage: x => { x.records[0]!.stage = 'view'; },
  acceptedStage: x => { x.records[1]!.stage = 'deadline'; },
  claimedOwner: x => { x.expected.agentActions = 1; },
  counters: x => { x.expected.coActor.fired = 0; },
  otherPlan: x => { x.world.tasks[0]!.schedule![0]!.after = 2; },
  noTrigger: x => { x.records[0] = { ...owner(), op: 'check', revision: 0 }; },
  seed: x => { x.seed = 1; },
  otherTask: x => { x.taskId = 'T2'; },
  interruptedPair: x => { x.records[1]!.seq++; x.records.splice(1, 0, { ...owner(), op: 'check', seq: 1 }); },
};
for (const [name, mutate] of Object.entries(tampering)) test('reject schedule tampering: ' + name, () => { const input = fixture(); mutate(input); reject(input); });

test('an entry can fire on reset, be a no-op, then disappear from history without ever repeating', () => {
  const value = fixture(v2World(), { after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Ship' } } });
  value.records[0]!.op = 'reset';
  value.records[1]!.action!.params.label = 'Ship';
  value.records.push({ ...owner(), seq: 2, revision: 3 }, { ...owner(), seq: 3, revision: 4, op: 'reset' });
  value.expected.actions = 0;
  value.expected.session = submitted(v2Start);
  assert.deepEqual(verifySchedule(value).outcomes, [{ entry: 0, changed: false, kept: false }]);
});

test('early stop and a rejected owner change do not reach the trigger', () => {
  const value = fixture();
  value.records = [{ ...owner(), outcome: 'rejected', revision: 0, code: 'stale_base' }];
  value.expected.actions = 0;
  value.expected.session = submitted(v2Start);
  Object.assign(value.expected.coActor, { fired: 0, accepted: 0 });
  assert.deepEqual(verifySchedule(value).outcomes, []);
  value.world.tasks[0]!.schedule![0]!.action.params.id = { step: 'Unknown' };
  value.expected.scheduleHash = digest(value.world.tasks[0]!.schedule);
  reject(value);
});

test('an intervening label change does not prevent fallback to the original object', () => {
  const input = fixture();
  const renamed = board();
  Object.assign(renamed.objects.c!, { label: 'Draft' });
  const a = { ...action(), params: { id: 'c', label: 'Draft' } }, b = { ...action(), baseStep: 1 };
  input.records = [{ ...owner(), op: 'act', action: a, step: 1 }, { ...edit(), action: b, step: 2 }];
  Object.assign(input.expected, { actions: 2, agentActions: 1 });
  const log = [{ action: a, hash: digest(renamed) }, { action: b, hash: digest(board()) }];
  input.expected.session = submitted(board(), log);
  assert.equal(verifySchedule(input).agentActions, 1);
  log[0]!.hash = digest(board());
  input.expected.session = submitted(board(), log);
  reject(input);
});

test('deleting the original object produces an ordinary core refusal and never an infrastructure fault', () => {
  const value = refusal('core', 'precondition_failed');
  const removed = structuredClone(v2Start);
  removed.objects.c!.deleted = true;
  const deletion = { name: 'delete_step', params: { id: 'c' }, baseStep: 0 };
  value.records[0] = { ...owner(), op: 'act', action: deletion, step: 1 };
  value.records[1]!.step = 1;
  value.records[1]!.action!.baseStep = 1;
  Object.assign(value.expected, { actions: 1, agentActions: 1, session: submitted(removed, [{ action: deletion, hash: digest(removed) }]) });
  assert.equal(verifySchedule(value).coActor.rejected, 1);
  Object.assign(value.records[1]!, { stage: 'deadline', code: 'mirror_timeout' });
  reject(asInfra(value));
});

test('independent draw.io constraint refusal is classified at core only', () => {
  const value = refusal('core', 'constraint_refused', v2World({ app: { adapterId: 'drawio', versionRange: '32.4.1' } }),
    { after: 1, action: { name: 'group_steps', params: { id: { step: 'Ship' }, with: { step: 'Check' } } } });
  value.records[1]!.action = { name: 'group_steps', params: { id: 'c', with: 'b' }, baseStep: 0 };
  assert.equal(verifySchedule(value).coActor.rejected, 1);
  value.records[1]!.stage = 'view';
  reject(value);
});

for (const stage of ['view','core']) for (const code of ['checker_invalid', 'checker_fuel_exhausted']) test(stage + ' re-derives ' + code, () => {
  const value = refusal(stage, code);
  let predicate: Predicate = { op: 'lt', left: { kind: 'literal', value: 'Ship' }, right: { kind: 'literal', value: 1 } };
  if (code === 'checker_fuel_exhausted') {
    predicate = { op: 'true' };
    for (let i = 0; i < 13; i++) predicate = { op: 'every', type: 'step', as: 's' + i, where: predicate };
  }
  if (stage === 'core') value.world.actions.find(a => a.name === 'rename_step')!.preconditions = [predicate];
  else value.world.tasks[0]!.errorClasses = [{
    id: 'cost', category: 'suboptimal', explanation: { en: 'Check.', de: 'Prüfen.' },
    when: { op: 'all', args: [
      { op: 'exists', type: 'step', as: 's', where: { op: 'eq', left: { kind: 'field', variable: 's', field: 'label' }, right: { kind: 'literal', value: 'Sent' } } },
      predicate,
    ] },
  }];
  assert.equal(verifySchedule(value).coActor.rejected, 1);
  if (stage === 'view') {
    reject({ ...value, checks: 0 });
    assert.equal(verifySchedule({ ...fixture(value.world), checks: 1 }).coActor.accepted, 1);
  }
  Object.assign(value.records[1]!, { stage: 'mirror', code: 'mirror_timeout' });
  reject(asInfra(value));
});

test('a clock or mirror fault is a host statement with closed stage and code pairs, never a judged run', () => {
  for (const [stage, code] of [['deadline', 'mirror_timeout'], ['replay', 'replay_mismatch'], ['mirror', 'real_tool_disagrees']] as const) {
    const input = refusal(stage, code);
    assert.deepEqual(verifySchedule(asInfra(input)).outcomes[0]?.refused, { stage, code });
    reject(input);
    reject(asInfra(input, 'runner'));
  }
  reject(asInfra(fixture()));
  reject(asInfra(refusal('mirror', 'constraint_refused')));
  reject(asInfra(refusal('defect', 'replay_mismatch')));
  reject(refusal('core', 'precondition_failed'));
  reject(refusal('view', 'checker_invalid'));
  for (const input of [refusal('view', 'result_too_large'), refusal('admission', 'mirror_unavailable')]) {
    assert.equal(verifySchedule(input).coActor.rejected, 1);
    reject(asInfra(input));
  }
});

test('checks and owner action limits survive reset and undo independently of scheduled actions', () => {
  const x = fixture();
  x.world.tasks[0]!.limits = { actions: 1, checks: 1 };
  x.records.push({ ...owner(), seq: 2, op: 'check', step: 1, revision: 2 });
  assert.equal(verifySchedule(x).agentActions, 0);
  x.records.push({ ...owner(), seq: 3, op: 'check', step: 1, revision: 2 });
  reject(x);
  x.records[3] = { ...owner(), seq: 3, op: 'reset', step: 0, revision: 3 };
  x.expected.session = submitted(v2Start);
  x.expected.actions = 0;
  reject(x);
  x.world.tasks[0]!.limits.actions = 2;
  assert.equal(verifySchedule(x).outcomes[0]?.kept, false);
});

test('a recorded infrastructure fault cannot be hidden behind a later accepted check', () => {
  const x = refusal('mirror', 'mirror_timeout');
  x.records.push({ ...owner(), seq: 2, op: 'check' });
  reject(asInfra(x));
});

test('evidence must bind a judged session and a scheduler must never masquerade as an agent', () => {
  const x = fixture();
  x.expected.session = '';
  reject(x);
  const y = fixture();
  y.records[1]!.actor = 'agent';
  delete y.records[1]!.entry;
  reject(y);
});
