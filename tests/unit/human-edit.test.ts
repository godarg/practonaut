import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertStep } from '../../src/challenge/human-edit-plan.ts';

import { TaskOracleSchema } from '../../src/bench/world.ts';
import { stateHash } from '../../src/canonical/index.ts';
import { generateHumanEdit, humanEditDraft } from '../../src/challenge/human-edit.ts';
import { humanEditMetrics } from '../../src/challenge/human-edit-audit.ts';
import { planHumanEdit } from '../../src/challenge/human-edit-plan.ts';
import { playHumanEdit } from '../../src/challenge/human-edit-replay.ts';
import { createRandom } from '../../src/challenge/random.ts';
import { checkUnit } from '../../src/challenge/units.ts';
import { readWorldPackage } from '../../src/package/index.ts';
import { packWorldJson } from '../../src/package/packer.ts';
import { validateWorld } from '../../src/world/schema.ts';

test('insertion renumbers only owner references at or beyond the split', () => {
  const params = { a: { created: 0 }, b: { created: 1 }, c: { coActorCreated: 1 } };
  const out = insertStep([{ name: 'add_step', params: {} }, { name: 'add_step', params: {} },
    { name: 'connect', params }], 1, { name: 'undo', params: {} });
  assert.deepEqual(out[3]!.params, { a: { created: 0 }, b: { created: 2 }, c: { coActorCreated: 1 } });
  assert.equal(params.b.created, 1);
});

test('versioned P0 is distinct from R, which depends on observing the guest id', async () => {
  const draft = humanEditDraft(41, 3, 'excalidraw', 1, '1.0.0');
  const { world, oracle, p0, audit } = draft;
  assert.equal(stateHash(world), 'e845227ffa32ca094e83a5e3bdda57d33ba479c78e97cd6bca14f1e550062b2a');
  assert.equal(stateHash(oracle), 'fb0cc69b875f3e2db3159be16a915100f70b3531875a1d34ce5ea261bd900a29');
  assert.equal(world.tasks[0]!.generatedBy?.version, '1.0.0');
  // Four owner repairs, three guest edits, colour the new step and connect it.
  assert.equal(p0.steps.length, 9);
  assert.equal(oracle.steps.length, 6);
  assert.deepEqual(oracle.steps[5], { name: 'connect', params: { from: 's5', to: { coActorCreated: 0 } } });
  assert.deepEqual(audit.draws, [
    { low: 1, high: 4, available: 4, after: 3 },
    { low: 4, high: 6, available: 6, after: 5 },
    { low: 6, high: 6, available: 6, after: 6 },
  ]);
  assert.throws(() => humanEditDraft(41, 3, 'excalidraw', 0, '1.0.0'), /empty trigger range/);
  assert.equal(TaskOracleSchema.safeParse(oracle).success, false);
  assert.equal(TaskOracleSchema.safeParse(p0).success, true);
  const pkg = await readWorldPackage(await packWorldJson(Buffer.from(JSON.stringify(world))));
  assert.doesNotMatch(JSON.stringify(pkg.entry), /coActorCreated|oracle|nearMisses|referenceLength|referenceSolution/);
  assert.throws(() => validateWorld(pkg.entry));
  assert.throws(() => checkUnit('human-edit.practonaut', false), /public gate are not integrated/);
  assert.throws(() => checkUnit('human-edit.excalidraw-mcp-0.3.2', false), /host enforces/);
  assert.ok(audit.viewBound < 3 * 1024 * 1024);
});

test('draws have a witness on every difficulty and the last trigger needs no padding', () => {
  for (const difficulty of [1, 2, 3] as const) {
    for (const seed of [1, 7, 41, 999]) {
      let instance: ReturnType<typeof humanEditDraft> | undefined;
      for (let attempt = 0; attempt < 25; attempt++) {
        try { instance = humanEditDraft(seed, difficulty, 'excalidraw', attempt); break; }
        catch (error) { assert.match(String(error), /empty trigger range/); }
      }
      assert.ok(instance);
      const { world, audit, oracle } = instance;
      assert.equal(audit.draws.length, difficulty);
      let previous = 0;
      for (const [e, d] of audit.draws.entries()) {
        assert.equal(d.low, previous + 1);
        assert.equal(d.high, Math.min(audit.m - e - 1, d.available, e === 0 ? 1 : Infinity));
        assert.ok(d.low <= d.after && d.after <= d.high && d.after <= oracle.steps.length);
        assert.equal(world.tasks[0]!.schedule![e]!.after, d.after);
        previous = d.after;
      }
      assert.equal(audit.m, oracle.steps.length + difficulty);
      assert.equal(oracle.nearMisses.length, 2 * oracle.steps.length + 2 * difficulty + 1);
    }
  }
});

test('unqualified drafts and out-of-range generator inputs are refused', async () => {
  const draft = humanEditDraft(41, 1, 'excalidraw', 0, '1.0.0');
  const start = draft.world.tasks[0]!.initialState!;
  const plan = draft.p0.steps;
  for (const name of ['rename_step', 'delete_step', 'connect'] as const)
    assert.throws(() => planHumanEdit([{ name, params: {} }], start, 1, createRandom(1)), /one creation/);
  assert.throws(() => planHumanEdit(plan.slice(0, -1), start, 1, createRandom(1)), /no arrow/);
  assert.throws(() => planHumanEdit([{ ...plan[0]!, params: { ...plan[0]!.params, frameId: 's3' } }, ...plan.slice(1)],
    start, 1, createRandom(1)), /start frame/);
  for (const seed of [0, -1, 0.5, 1_000_000_000, Infinity, NaN]) await assert.rejects(generateHumanEdit(seed, 1), /invalid/);
});

test('a blind plan cannot look up a guest id, and a second stale refusal ends the oracle', async () => {
  let observations = 0, calls = 0;
  const owner: Parameters<typeof playHumanEdit>[0] = {
    observe: async () => {
      observations++;
      return { step: 0, revision: 0, state: { objects: {} } } as Awaited<ReturnType<typeof owner.observe>>;
    },
    change: async () => { calls++; return { ok: false, error: { code: 'stale_base', message: 'stale' } }; },
    check: async () => assert.fail('no check after repeated refusal'),
  };
  await assert.rejects(playHumanEdit(owner, [{ name: 'delete_step', params: { id: { coActorCreated: 0 } } }], 'blind'), /cannot observe/);
  assert.equal(observations, 0);
  await assert.rejects(playHumanEdit(owner, [{ name: 'undo', params: {} }], 'reference'), /stale_base/);
  assert.equal(calls, 2);
  assert.equal(observations, 2);
});

/** Metrics over exactly the entries given, every one a declared slot. */
const metricsOf = (runs: Parameters<typeof humanEditMetrics>[1]) => humanEditMetrics(runs.map(r => r.run), runs);

test('one machinery fault in 78 runs is flagged but does not void the round', () => {
  const kept = { actions: 2, agentActions: 1, hash: '0'.repeat(64),
    coActor: { planned: 1, fired: 1, accepted: 1, rejected: 0 }, outcomes: [{ entry: 0, kept: true, changed: true }] };
  const lost = { ...kept, actions: 1, outcomes: [{ entry: 0, changed: true, kept: false }] };
  const passed = (n: number) => Array.from({ length: n }, (_, i) =>
    ({ run: String(i), status: 'judged' as const, passed: true, replay: i === 0 ? lost : kept }));
  const fault = { run: 'failure', status: 'co_actor_fault' as const, replay: {
    ...lost, coActor: { planned: 1, fired: 1, accepted: 0, rejected: 1 },
    outcomes: [{ entry: 0, changed: false, kept: false, refused: { stage: 'deadline', code: 'mirror_timeout' } }],
  } };
  const metrics = metricsOf([...passed(77), fault]);
  assert.deepEqual(metrics.faults, [{ run: 'failure', stage: 'deadline', code: 'mirror_timeout' }]);
  assert.equal(metrics.aboveOnePercent, true);
  assert.equal(metrics.voidForInfrastructure, false);
  assert.equal(metrics.passedWithoutAll, 1);
  assert.equal(metricsOf([...passed(99), fault]).aboveOnePercent, false);
  assert.equal(metricsOf([...passed(19), fault]).voidForInfrastructure, false);
  assert.equal(metricsOf([...passed(18), fault, { status: 'other-infrastructure', run: 'missing' }]).voidForInfrastructure, true);
  assert.equal(metricsOf(passed(10)).reconsiderLimit, false);
  assert.equal(metricsOf(passed(9)).reconsiderLimit, true);
  assert.throws(() => metricsOf([]), /empty/);
  assert.throws(() => metricsOf([fault, fault]), /duplicate/);
  assert.throws(() => metricsOf([{ ...fault, replay: lost }]), /fault/);
  assert.throws(() => metricsOf([{ ...passed(1)[0]!, replay: { ...lost, actions: 2 } }]), /attribution/);
});

test('two machinery failures in one run count once and retain both diagnoses', () => {
  const sample = { run: 'affected', status: 'co_actor_fault' as const, replay: {
    actions: 4, agentActions: 3, hash: '0'.repeat(64), coActor: { planned: 3, fired: 3, accepted: 1, rejected: 2 },
    outcomes: [
      { entry: 0, changed: true, kept: true },
      { entry: 1, changed: false, kept: false, refused: { stage: 'mirror', code: 'real_tool_disagrees' } },
      { entry: 2, changed: false, kept: false, refused: { stage: 'mirror', code: 'mirror_unavailable' } },
    ],
  } };
  const clean = Array.from({ length: 99 }, (_, i) => ({
    run: String(i), status: 'judged' as const, passed: false, replay: { actions: 0, agentActions: 0, hash: '1'.repeat(64),
      coActor: { planned: 3, fired: 0, accepted: 0, rejected: 0 }, outcomes: [] },
  }));
  const result = metricsOf([sample, ...clean]);
  assert.equal(result.infrastructure, 1);
  assert.equal(result.affectedRuns, 1);
  assert.deepEqual(result.faults.map(item => item.code), ['real_tool_disagrees', 'mirror_unavailable']);
  assert.equal(result.aboveOnePercent, false); // 1 / 100, not 2 / 100
  assert.equal(result.voidForInfrastructure, false);
  assert.throws(() => metricsOf([{ ...sample, status: 'judged', passed: true }]), /inconsistent fault/);
});

test('every declared ladder slot stays in the denominators: a slot without an entry is missing infrastructure', () => {
  // Three declared models on 26 held-out instances of a scheduled family (PADR-0048 decision 12):
  // 78 slots. A slot has no entry when its model has no report, or when the reader refused the
  // report because a judged completion lost its evidence (D12); neither may shrink the round.
  const models = ['opus', 'sonnet', 'haiku'], instances = Array.from({ length: 26 }, (_, i) => `human-edit-${i}`);
  const declared = models.flatMap(model => instances.map(task => `${model}/${task}`));
  const replay = { actions: 2, agentActions: 1, hash: '0'.repeat(64), coActor: { planned: 1, fired: 1, accepted: 1, rejected: 0 }, outcomes: [{ entry: 0, kept: true, changed: true }] };
  const judged = (run: string) => ({ run, status: 'judged' as const, passed: true, replay });
  const fault = (run: string) => ({ run, status: 'co_actor_fault' as const, replay: { ...replay, actions: 1,
    coActor: { planned: 1, fired: 1, accepted: 0, rejected: 1 },
    outcomes: [{ entry: 0, changed: false, kept: false, refused: { stage: 'mirror', code: 'mirror_unavailable' } }] } });
  const complete = [fault(declared[0]!), ...declared.slice(1).map(judged)];
  const whole = humanEditMetrics(declared, complete);
  assert.deepEqual([whole.runs, whole.missing, whole.infrastructure, whole.voidForInfrastructure, whole.aboveOnePercent], [78, [], 1, false, true]);
  // Three slots without an entry: 4 of 78 (5.1 %) is void; counted over the 75 entries it would not be.
  const holes = humanEditMetrics(declared, complete.filter(r => !['sonnet/human-edit-3', 'sonnet/human-edit-4', 'haiku/human-edit-9'].includes(r.run)));
  assert.deepEqual([holes.runs, holes.missing, holes.infrastructure, holes.passing, holes.voidForInfrastructure],
    [78, ['sonnet/human-edit-3', 'sonnet/human-edit-4', 'haiku/human-edit-9'], 4, 74, true]);
  // A declared model without any report: all 26 of its slots are missing, never a two-model round.
  const noHaiku = humanEditMetrics(declared, complete.filter(r => !r.run.startsWith('haiku/')));
  assert.deepEqual([noHaiku.runs, noHaiku.missing.length, noHaiku.infrastructure, noHaiku.voidForInfrastructure], [78, 26, 27, true]);
  // The co-actor threshold is 1 % of the declared ladder runs: one fault in 100 declared slots is not
  // above it, even with a slot missing (1 of 99 entries would be).
  const hundred = Array.from({ length: 100 }, (_, i) => `slot-${i}`);
  const one = humanEditMetrics(hundred, [fault('slot-0'), ...hundred.slice(1, 99).map(judged)]);
  assert.deepEqual([one.runs, one.missing, one.aboveOnePercent], [100, ['slot-99'], false]);
  // An entry outside the declaration, a duplicate entry or an empty declaration refuses.
  assert.throws(() => humanEditMetrics(declared, [...complete, judged('opus/human-edit-26')]), /not a declared slot/);
  assert.throws(() => humanEditMetrics(declared, [...complete, judged(declared[1]!)]), /duplicate/);
  assert.throws(() => humanEditMetrics([], []), /empty/);
});
