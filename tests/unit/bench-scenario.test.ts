import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { canonicalJson } from '../../src/canonical/index.ts';
import { captureScenario, readCapturedMutations, readScenario } from '../../src/bench/scenario.ts';
import { taskIdentity } from '../../src/bench/identity.ts';
import { verifySchedule, type ScheduleRecord } from '../../src/checker/schedule.ts';
import { CO_ACTOR_OUTCOMES } from '../../src/host/protocol.ts';
import type { MirrorFactory } from '../../src/host/mirror.ts';
import { packWorldJson } from '../../src/package/packer.ts';
import { MAX_LOG_BYTES, MAX_LOG_LINES, MAX_RECORDED_REFUSALS, MutationRecorder, parseMutations } from '../../src/bench/evidence.ts';
import { countingController, type RunCounters } from '../../src/bench/run.ts';
import { createScenarioController } from '../../src/host/session.ts';
import { v2World } from '../support/world-v2.ts';

const actor = { kind: 'agent' as const, client: 'fixture' };
const counter = (): RunCounters => ({ observe: 0, act: 0, accepted: 0, rejected: 0, undoCalls: 0, undos: 0, resetCalls: 0, resets: 0, check: 0, mutations: 0 });
const worldWithSchedule = () => {
  const world = v2World();
  world.tasks[0]!.schedule = [
    { after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } },
    { after: 3, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Gone' } } },
  ];
  return world;
};

test('complete /3 record of owner and scheduled actions, including undone and refused changes', async t => {
  const host = await createScenarioController(worldWithSchedule(), { mirror: 'off', singleTask: true });
  t.after(() => host.close());
  const recorder = new MutationRecorder('v3'), counters = counter();
  const controller = countingController(host, counters, 3, recorder);
  const rename = { name: 'rename_step', params: { id: 'b', label: 'Verify' }, baseStep: 0 };
  const remove = { name: 'delete_step', params: { id: 'c' }, baseStep: 1 };
  assert.ok((await controller.act({ actor, expectedRevision: 0, action: rename })).ok);
  assert.ok((await controller.undo({ actor, expectedRevision: 2 })).ok);
  assert.ok((await controller.act({ actor, expectedRevision: 3, action: remove })).ok);
  assert.equal(counters.accepted, 2);
  assert.equal(counters.mutations, 3);
  const rows = parseMutations(recorder.text(), 'v3');
  assert.deepEqual(rows.map(r => [r.actor, r.step, r.revision, r.outcome]), [
    ['agent', 1, 1, 'accepted'], ['co-actor', 2, 2, 'accepted'],
    ['agent', 1, 3, 'accepted'], ['agent', 2, 4, 'accepted'], ['co-actor', 2, 4, 'rejected'],
  ]);
  assert.deepEqual(rows[4], { actor: 'co-actor', client: null, entry: 1, op: 'act', seq: 4, step: 2, revision: 4,
    outcome: 'rejected', stage: 'core', code: 'precondition_failed',
    action: { name: 'rename_step', params: { id: 'c', label: 'Gone' }, baseStep: 2 } });
});

const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const pack = (input: unknown) => packWorldJson(Buffer.from(JSON.stringify(input)));
async function setup(t: TestContext) {
  await mkdir('.local', { recursive: true });
  const directory = await mkdtemp(resolve('.local/c1-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, bytes: await pack(worldWithSchedule()), taskId: 'T1', seed: 39, mirror: 'off' as const, maxActions: 5 };
}

test('the package, source world, original schedule and materialised task have separate identities', async () => {
  const world = worldWithSchedule();
  const task = world.tasks[0]!;
  task.schedule = [{ after: 1, action: { name: 'rename_step', params: { id: { step: '{{label}}' }, label: 'Sent' } } }];
  world.variants.cases = [{ id: 'translated', params: {}, labels: { label: 'Ship' }, layoutOffset: { x: 0, y: 0 } }];
  const bytes = await pack(world);
  const { binding, source } = await readScenario(bytes, 'T1', 39);
  assert.deepEqual(source, world);
  assert.equal(binding.package.sha256, sha(bytes));
  assert.equal(binding.contentHash, sha(canonicalJson(world)));
  assert.equal(binding.scenarios[0]?.schedule, sha(canonicalJson(task.schedule)));
  // Hand projection: only the goal, start, error predicates and resolved entry. No runtime fallback id.
  const projected = { goal: task.goal, initialState: world.initialState, errorClasses: [],
    schedule: [{ after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } }] };
  assert.equal(binding.instance.identity, sha(canonicalJson({ identity: 'practonaut.task-identity/1', task: projected })));
  const other = structuredClone(world);
  other.variants.cases[0]!.labels.label = 'Check';
  const changed = await readScenario(await pack(other), 'T1', 39);
  assert.deepEqual(changed.binding.scenarios, binding.scenarios);
  assert.notEqual(changed.binding.instance.identity, binding.instance.identity);
  delete task.schedule;
  assert.notEqual(binding.contentHash, sha(canonicalJson(world)));
  assert.notEqual(binding.instance.identity, taskIdentity(world, 'T1', 39));
});

test('rejects invalid package contents and a missing target in an unplayed variant before starting', async t => {
  const options = await setup(t);
  const world = worldWithSchedule();
  world.variants.cases = [
    { id: 'first', labels: { target: 'Ship' }, layoutOffset: { x: 0, y: 0 } },
    { id: 'second', labels: { target: 'Missing' }, layoutOffset: { x: 0, y: 0 } },
  ];
  world.tasks[0]!.schedule![0]!.action.params.id = { step: '{{target}}' };
  let starts = 0;
  const drive = async () => { starts++; };
  await assert.rejects(captureScenario({ ...options, bytes: await pack(world) }, drive), /exactly one/);
  await assert.rejects(captureScenario({ ...options, taskId: 'T2' }, drive), /scheduled task/);
  await assert.rejects(captureScenario({ ...options, bytes: options.bytes.subarray(0, 100) }, drive));
  await assert.rejects(captureScenario({ ...options, bytes: await pack({ ...worldWithSchedule(), referenceSolution: [] }) }, drive));
  assert.equal(starts, 0);
  assert.deepEqual(await readdir(options.directory), []);
});

test('even a never-fired schedule has a bound empty log, distinct from a missing log', async t => {
  const options = await setup(t);
  const result = await captureScenario(options, async () => {});
  assert.equal(result.status, 'captured');
  const { home, coActor, mutations } = result.capture;
  assert.deepEqual(coActor, { planned: 2, fired: 0, accepted: 0, rejected: 0 });
  const path = join(home, 'mutations.jsonl');
  assert.deepEqual(await readCapturedMutations(path, mutations), []);
  await rm(path);
  await assert.rejects(readCapturedMutations(path, mutations));
});

test('a complete recorded log is required even if a truncated prefix would parse', async t => {
  const options = await setup(t);
  const result = await captureScenario(options, async owner => { await owner.reset({ expectedRevision: 0, confirmed: true }); });
  assert.equal(result.status, 'captured');
  const { home, mutations } = result.capture;
  const path = join(home, 'mutations.jsonl'), text = await readFile(path, 'utf8');
  assert.equal((await readCapturedMutations(path, mutations)).length, 2);
  await assert.rejects(readCapturedMutations(path, { ...mutations, omitted: 1 }));
  const prefix = text.slice(0, text.indexOf('\n') + 1);
  await writeFile(path, prefix);
  await assert.rejects(readCapturedMutations(path, mutations));
  await assert.rejects(readCapturedMutations(path, { ...mutations, sha256: sha(prefix) }));
  for (const bad of [text.trimEnd(), text + '\n', '\n'.repeat(MAX_LOG_LINES + 1)]) {
    await writeFile(path, bad);
    await assert.rejects(readCapturedMutations(path, { ...mutations, sha256: sha(bad) }));
  }
  await truncate(path, MAX_LOG_BYTES + 1);
  await assert.rejects(readCapturedMutations(path, mutations), /incomplete/);
});

test('an omitted budget refusal or an unsafe destination prevents even an unjudged capture', async t => {
  const options = await setup(t);
  const result = await captureScenario({ ...options, maxActions: 1 }, async owner => {
    await owner.reset({ expectedRevision: 0, confirmed: true });
    for (let i = 0; i <= MAX_RECORDED_REFUSALS; i++) await owner.undo({ expectedRevision: 2 });
  });
  assert.deepEqual(result, { status: 'infra_error', reason: 'evidence_incomplete' });
  assert.deepEqual(await readdir(options.directory), []);
  const path = join(options.directory, 'existing');
  await writeFile(path, 'keep');
  const unsafe = await captureScenario({ ...options, directory: path }, async () => {});
  assert.deepEqual(unsafe, result);
  assert.equal(await readFile(path, 'utf8'), 'keep');
});

// Simulate a clock expiry exactly inside the second mirror transaction. The host, transaction
// guard, recorder, file writer and independent replay are real.
for (const timeout of [false, true]) test('parallel refusals never split the pair, guest timeout ' + timeout, async t => {
  const options = await setup(t);
  let now = 0, recovered = 0, closed = 0, calls = 0;
  t.mock.method(performance, 'now', () => now);
  let entered!: () => void, release!: () => void;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  const finish = new Promise<void>(resolve => { release = resolve; });
  const mirrorFactory: MirrorFactory = async initial => {
    let board = structuredClone(initial);
    return {
      async apply(change, context) {
        board = structuredClone(change.after);
        if (++calls === 2) {
          entered();
          await finish;
          if (timeout) now = context!.deadline;
        }
        return { ok: true, state: board, warnings: [] };
      },
      async snapshot() { return structuredClone(board); },
      async recover(previous) { recovered++; board = structuredClone(previous); },
      async replace() { throw new Error('unexpected replace'); },
      async png() { throw new Error('unexpected image'); },
      async close() { closed++; },
    };
  };
  const result = await captureScenario({ ...options, mirror: 'required', mirrorFactory }, async owner => {
    const write = owner.act({ expectedRevision: 0, action: { name: 'rename_step', params: { id: 'a', label: 'New' }, baseStep: 0 } });
    try {
      await Promise.race([waiting, write.then(() => assert.fail('guest was not reached'))]);
      assert.equal(owner.view().revision, 1);
      const refused = await owner.check({ expectedRevision: 1 });
      assert.ok(!refused.ok && refused.error.code === 'session_busy');
    } finally { release(); }
    const reply = await write;
    assert.ok(reply.ok && !(CO_ACTOR_OUTCOMES in reply.value));
  });
  assert.equal(closed, 1);
  assert.equal(recovered, timeout ? 1 : 0);
  if (!('capture' in result)) assert.fail(result.reason);
  const { home, coActor, binding, actions, agentActions } = result.capture;
  const records = (await readFile(join(home, 'mutations.jsonl'), 'utf8')).trimEnd().split('\n').map(s => JSON.parse(s) as ScheduleRecord);
  assert.deepEqual(records.map(row => [row.actor, row.revision, row.code]), [
    ['agent', 0, 'session_busy'], ['agent', 1, undefined], ['co-actor', timeout ? 1 : 2, timeout ? 'mirror_timeout' : undefined],
  ]);
  assert.equal(records[2]?.stage, timeout ? 'deadline' : undefined);
  assert.equal(result.status, timeout ? 'infra_error' : 'captured');
  assert.equal(agentActions, 1);
  assert.equal(actions, timeout ? 1 : 2);
  if (result.status === 'infra_error') {
    assert.equal(result.reason, 'co_actor_fault');
    assert.equal(result.capture.session, null);
  }
  const expected = { coActor, actions, agentActions, scheduleHash: binding.scenarios[0]!.schedule,
    ...(timeout ? { judged: false as const, failureReason: 'co_actor_fault' }
      : { judged: true as const, session: await readFile(join(home, 'session.json')) }) };
  verifySchedule({ world: worldWithSchedule(), taskId: 'T1', seed: 39, expected, records });
});
