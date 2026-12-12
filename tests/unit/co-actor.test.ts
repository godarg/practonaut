import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPracticeSession, createScenarioController } from '../../src/host/session.ts';
import { v2Task, v2World } from '../support/world-v2.ts';

import { CO_ACTOR_OUTCOMES, type HostEvent, type HostReply, type HostView, type MutationReply } from '../../src/host/protocol.ts';
import { refusal, resolveEntry } from '../../src/host/schedule.ts';
import { prepareScenario } from '../../src/world/schedule.ts';
import { validateWorld, WorldError, WorldSchemaV2 } from '../../src/world/schema.ts';
import type { Action, Predicate, ScheduleEntry, World, State } from '../../src/world/types.ts';
import { resolutionVectors } from '../oracles/co-actor.ts';
import type { PracticeMirror } from '../../src/host/mirror.ts';
import { verifyBenchV3 } from '../../src/bench/verify.ts';
import { hash, sessionReport } from '../support/bench-v3.ts';
import { validateBenchReportV3 } from '../../src/bench/report.ts';
import { publicViewSchema } from '../../src/mcp/bridge.ts';

test('a caller cannot claim the scripted role on an ordinary session', async () => {
  const host = await createPracticeSession(v2World(), { mirror: 'off' });
  try {
    const reply = await host.act({ expectedRevision: 0, action: { name: 'rename_step', params: { id: 'a', label: 'Spoof' } },
      actor: { kind: 'co-actor', entry: 0 } as never });
    assert.equal(reply.ok ? 'accepted' : reply.error.code, 'invalid_request');
    assert.equal(host.view().revision, 0);
  } finally { await host.close(); }
});

function scripted(...entries: ScheduleEntry[]): World {
  const world = v2World();
  world.tasks[0]!.schedule = entries;
  return world;
}
const rename = (after = 1, label = 'Sent'): ScheduleEntry => ({ after, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label } } });
const move: Action = { name: 'move_step', params: { id: 'a', x: 120, y: 120 } };
const labelOf = (view: HostView, key = 'c') => {
  const object = view.state.objects[key];
  return object?.type === 'step' && object.label;
};
function ok<T>(reply: HostReply<T>): T {
  if (!reply.ok) assert.fail(reply.error.code);
  return reply.value;
}
function failed<T>(reply: HostReply<T>): string {
  if (reply.ok) assert.fail('unexpected success');
  return reply.error.code;
}
const first = (value: MutationReply) => {
  assert.equal(value[CO_ACTOR_OUTCOMES]?.length, 1);
  return value[CO_ACTOR_OUTCOMES]![0]!;
};

test('schedule format exists only in world/2, public consumers refuse it before any entry fires', async () => {
  const world = scripted(rename());
  assert.equal(WorldSchemaV2.safeParse(world).success, true);
  assert.throws(() => validateWorld(world), /Scheduled tasks/);
  await assert.rejects(createPracticeSession(world, { mirror: 'off' }), /Scheduled tasks/);
  assert.equal(Object.hasOwn(validateWorld(v2World()).tasks[0]!, 'schedule'), false);
  for (const entries of [[], [rename(0)], [rename(1001)], [rename(1.5)], [rename(), rename()], [rename(2), rename(1)],
    Array.from({ length: 17 }, (_, i) => rename(i + 1))]) assert.throws(() => prepareScenario(scripted(...entries)), WorldError);
  for (const params of [{ id: 'c', label: 'Sent' }, { id: { frame: 'Intake' }, label: 'Sent' },
    { id: { step: 'Absent' }, label: 'Sent' }, { id: { step: 'Ship' }, label: 10 },
    { id: { step: 'Ship' }, label: 'Sent', extra: 1 }, { id: { step: 'Ship' } }]) {
    const world = scripted(rename());
    Object.assign(world.tasks[0]!.schedule![0]!.action, { params });
    assert.throws(() => prepareScenario(world), WorldError);
  }
  world.actions = world.actions.filter(a => a.name !== 'rename_step');
  assert.throws(() => prepareScenario(world), WorldError);
});

test('each finite case must have exactly one start object and in-range materialized parameters', () => {
  const world = scripted({ after: 1, action: { name: 'move_step', params: { id: { step: '{{label}}' }, x: 54, y: 27 } } });
  world.variants.cases = [
    { id: 'good', labels: { label: 'Ship' }, layoutOffset: { x: 11, y: -3 } },
    { id: 'other', labels: { label: 'Check' }, layoutOffset: { x: 0, y: 0 } },
  ];
  const scenario = prepareScenario(world);
  assert.deepEqual(scenario.scheduleFor('T1', world.variants.cases[0]!), [
    { after: 1, action: { name: 'move_step', params: { id: { step: 'Ship' }, x: 65, y: 24 } }, startIds: { id: 'c' } },
  ]);
  assert.equal(scenario.scheduleFor('T1', world.variants.cases[1]!)[0]!.startIds.id, 'b');
  world.variants.cases[1]!.layoutOffset.x = 100000;
  assert.throws(() => prepareScenario(world), /bounds/);
  world.variants.cases[1]!.layoutOffset.x = 0;
  const step = world.initialState.objects.a!;
  if (step.type !== 'step') assert.fail();
  step.label = 'Check';
  assert.throws(() => prepareScenario(world), /exactly one/);
});

for (const vector of resolutionVectors()) test('resolve by label or fixed start id: ' + vector.name, () => {
  const resolved = resolveEntry({ after: 1, action: { name: 'frame' in vector.target ? 'rename_frame' : 'step' in vector.target ? 'delete_step' : 'disconnect', params: { id: vector.target } }, startIds: { id: vector.start } }, vector.state, 7);
  assert.deepEqual([resolved.params, resolved.baseStep], [{ id: vector.expected }, 7]);
});

test('refusals, hints, checks and colleagues never count; no-op, undo and reset count once', async t => {
  const world = scripted(rename(), rename(2, 'Ship'), rename(3, 'Again'));
  world.tasks[0]!.limits = { actions: 4 };
  const host = await createScenarioController(world, { mirror: 'off' });
  t.after(() => host.close());
  assert.equal(failed(await host.act({ expectedRevision: 0, action: { ...move, baseStep: 5 } })), 'stale_base');
  ok(await host.hint({ expectedRevision: 0 }));
  ok(await host.check({ expectedRevision: 1 }));
  assert.equal(host.view().schedule?.changes, 0);
  const owner = ok(await host.act({ expectedRevision: 1, action: { name: 'rename_step', params: { id: 'a', label: 'Receive' } } }));
  assert.deepEqual([owner.view.step, owner.view.revision, labelOf(owner.view), owner.delta.revision], [1, 2, 'Ship', 2]);
  assert.deepEqual(first(owner), { accepted: true, changed: true, entry: 0, action: { name: 'rename_step', params: { id: 'c', label: 'Sent' }, baseStep: 1 }, step: 2, revision: 3 });
  assert.equal(host.view().schedule?.changes, 1);
  assert.deepEqual(owner.view.schedule?.entries.map(e => e.status), ['done', 'pending', 'pending']);
  assert.equal(labelOf(host.view()), 'Sent');
  assert.equal(failed(await host.check({ expectedRevision: 2 })), 'stale_base');
  const second = first(ok(await host.undo({ expectedRevision: 3 })));
  assert.ok(second.accepted && !second.changed);
  assert.equal(labelOf(host.view()), 'Ship');
  assert.deepEqual(host.view().history.map(h => h.actor), [{ kind: 'human' }, { kind: 'co-actor', entry: 1 }]);
  assert.equal(first(ok(await host.reset({ expectedRevision: 5, confirmed: true }))).entry, 2);
  assert.equal(labelOf(host.view()), 'Again');
  ok(await host.reset({ expectedRevision: 7, confirmed: true }));
  assert.deepEqual([host.view().revision, host.view().step, host.view().limits?.actions?.used], [8, 0, 4]);
  assert.equal(failed(await host.undo({ expectedRevision: 8 })), 'action_budget_exhausted');
  assert.equal(failed(await host.export({ expectedRevision: 8 })), 'invalid_request');
  assert.equal(labelOf(host.view()), 'Ship');
  assert.ok(publicViewSchema.safeParse(host.view()).success);
});

test('same-task variants preserve the count without limits, other tasks start fresh', async t => {
  const world = scripted(rename(1, '{{word}}'));
  world.tasks.push(v2Task({ id: 'T2' }));
  world.variants.cases = ['Blue', 'Red'].map(word => ({ id: word, labels: { word }, layoutOffset: { x: 0, y: 0 } }));
  const host = await createScenarioController(world, { mirror: 'off' });
  t.after(() => host.close());
  const old = host.view().variantId;
  ok(await host.variant({ expectedRevision: 0, confirmed: true }));
  assert.notEqual(host.view().variantId, old);
  assert.equal(labelOf(host.view()), host.view().variantId);
  ok(await host.variant({ expectedRevision: 2, confirmed: true }));
  assert.equal(host.view().schedule?.entries[0]?.status, 'done');
  assert.equal(host.view().schedule?.changes, 2);
  assert.equal(labelOf(host.view()), 'Ship');
  ok(await host.variant({ expectedRevision: 3, confirmed: true, taskId: 'T2' }));
  assert.equal(host.view().schedule, undefined);
  ok(await host.variant({ expectedRevision: 4, confirmed: true, taskId: 'T1' }));
  assert.equal(host.view().schedule?.changes, 0);
  assert.equal(host.view().schedule?.entries[0]?.status, 'pending');
});

test('each entry is described as a plan in both languages, for the agent and the Player, and keeps that wording when refused', async t => {
  const host = await createScenarioController(scripted(rename(), { after: 2, action: { name: 'move_step', params: { id: { step: 'Ship' }, x: 300, y: 200 } } }), { mirror: 'off' });
  t.after(() => host.close());
  const expected = [
    { en: 'Scripted colleague, planned change 1, after your change 1: Rename step “Ship” to “Sent”.',
      de: 'Skriptgesteuerter Kollege, geplante Änderung 1, nach deiner Änderung 1: Schritt „Ship“ in „Sent“ umbenennen.' },
    { en: 'Scripted colleague, planned change 2, after your change 2: Move step “Ship” to 300, 200.',
      de: 'Skriptgesteuerter Kollege, geplante Änderung 2, nach deiner Änderung 2: Schritt „Ship“ nach 300, 200 verschieben.' },
  ];
  assert.deepEqual(host.view().schedule?.entries.map(entry => entry.description), expected);
  ok(await host.act({ expectedRevision: 0, action: { name: 'delete_step', params: { id: 'c' } } }));
  const view = host.view();
  assert.deepEqual(view.schedule?.entries.map(entry => entry.status), ['refused', 'pending']);
  assert.deepEqual(view.schedule?.entries.map(entry => entry.description), expected);
  assert.ok(publicViewSchema.safeParse(view).success);
});

test('deleting the target refuses only the entry, once, at the same revision and without a rejection event', async t => {
  const host = await createScenarioController(scripted(rename()), { mirror: 'off' });
  t.after(() => host.close());
  const events: HostEvent[] = [];
  host.subscribe(event => events.push(event));
  const owner = ok(await host.act({ expectedRevision: 0, action: { name: 'delete_step', params: { id: 'c' } } }));
  assert.deepEqual(first(owner), { entry: 0, accepted: false, stage: 'core', code: 'precondition_failed', infrastructure: false,
    action: { name: 'rename_step', params: { id: 'c', label: 'Sent' }, baseStep: 1 }, revision: 1, step: 1 });
  assert.deepEqual(events.flatMap(e => e.type === 'changed' ? [[e.view.revision, e.view.schedule?.entries[0]?.status]] : []), [[1, 'pending'], [1, 'refused']]);
  assert.ok(!events.some(e => e.type === 'rejected'));
  assert.equal(owner.view.schedule?.entries[0]?.status, 'refused');
  ok(await host.undo({ expectedRevision: 1 }));
  assert.equal(host.view().schedule?.entries[0]?.status, 'refused');
  assert.equal(labelOf(host.view()), 'Ship');
});

test('an accepted editor gesture triggers the colleague through the same writer', async t => {
  const host = await createScenarioController(scripted(rename()), { mirror: 'off' });
  t.after(() => host.close());
  const before = host.scene!(), after = structuredClone(before);
  for (const element of after) if (element.id === 'a' || element.containerId === 'a') { element.x += 20; element.y += 15; }
  const reply = ok(await host.editor!({ expectedRevision: 0, before, after, boundary: 'pointerup' }));
  assert.equal(first(reply).accepted, true);
  assert.equal(labelOf(host.view()), 'Sent');
});

test('the core, not the browser, refuses an impossible group in draw.io', async t => {
  const world = v2World({ app: { adapterId: 'drawio', versionRange: '32.4.1' } });
  world.tasks[0]!.schedule = [{ after: 1, action: { name: 'group_steps', params: { id: { step: 'Ship' }, with: { step: 'Check' } } } }];
  const host = await createScenarioController(world, { mirror: 'off' });
  t.after(() => host.close());
  const info = first(ok(await host.undo({ expectedRevision: 0 })));
  assert.ok(!info.accepted && !info.infrastructure && info.stage === 'core' && info.code === 'constraint_refused');
  assert.equal(refusal('mirror', 'constraint_refused').stage, 'defect');
});

const invalid: Predicate = { op: 'lt', left: { kind: 'literal', value: 'Ship' }, right: { kind: 'literal', value: 1 } };
function expensive(): Predicate {
  let where: Predicate = { op: 'true' };
  for (let i = 0; i < 13; i++) where = { op: 'every', type: 'step', as: 's' + i, where };
  return where;
}
for (const stage of ['core', 'view'] as const) for (const [code, predicate] of [
  ['checker_invalid', invalid], ['checker_fuel_exhausted', expensive()],
] as const) test(`a ${stage} predicate refusal retains ${code}, even before any mirror call`, async t => {
  const world = scripted(rename());
  if (stage === 'core') world.actions.find(a => a.name === 'rename_step')!.preconditions = [predicate];
  else world.tasks[0]!.errorClasses = [{
    id: 'check', category: 'suboptimal', explanation: { en: 'Check.', de: 'Prüfen.' },
    when: { op: 'all', args: [
      { op: 'exists', type: 'step', as: 's', where: { op: 'eq', left: { kind: 'field', variable: 's', field: 'label' }, right: { kind: 'literal', value: 'Sent' } } },
      predicate,
    ] },
  }];
  const host = await createScenarioController(world, { mirror: 'off' });
  t.after(() => host.close());
  const info = first(ok(await host.act({ expectedRevision: 0, action: move })));
  assert.ok(!info.accepted);
  assert.deepEqual([info.code, info.stage, info.infrastructure], [code, stage, false]);
  assert.equal(host.view().revision, 1);
  assert.equal(labelOf(host.view()), 'Ship');
  assert.equal(failed(await host.act({ expectedRevision: 1, action: { name: 'rename_step', params: { id: 'c', label: 'Sent' } } })), code);
  if (stage === 'view') {
    const limited = await createScenarioController(world, { mirror: 'off', checks: 2 });
    t.after(() => limited.close());
    assert.equal(first(ok(await limited.act({ expectedRevision: 0, action: move }))).accepted, true);
    assert.deepEqual(limited.view().errors, []);
  }
});

test('a size refusal stays a view refusal; an unexpected exception is a defect', async t => {
  for (const reason of [{ code: 'result_too_large' }, new Error('test admission fault')]) {
    const host = await createScenarioController(scripted(rename()), { mirror: 'off', admitView(view) {
      if (view.revision === 2) throw reason;
    } });
    t.after(() => host.close());
    const info = first(ok(await host.undo({ expectedRevision: 0 })));
    assert.ok(!info.accepted);
    assert.equal(info.stage, reason instanceof Error ? 'defect' : 'view');
    assert.equal(info.infrastructure, reason instanceof Error);
    assert.equal((await host.check({ expectedRevision: 1 })).ok, !(reason instanceof Error));
  }
  assert.equal(refusal('replay', 'replay_mismatch').infrastructure, true);
  assert.equal(refusal('core', 'mirror_timeout').stage, 'defect');
  assert.deepEqual(refusal('view', 'private diagnostic' as never), { stage: 'defect', code: 'replay_mismatch', infrastructure: true });
});

test('closing after the owner commit refuses the entry at admission without losing the owner reply', async () => {
  const host = await createScenarioController(scripted(rename()), { mirror: 'off' });
  host.subscribe(event => { if (event.type === 'changed' && event.view.revision === 1) void host.close(); });
  const result = ok(await host.act({ expectedRevision: 0, action: move }));
  assert.equal(result.view.revision, 1);
  const info = first(result);
  assert.ok(!info.accepted && !info.infrastructure && info.stage === 'admission' && info.code === 'mirror_unavailable');
});

function testMirror(initial: State, onApply: (number: number, board: State, deadline: number) => Promise<void>): PracticeMirror {
  let count = 0, state = structuredClone(initial);
  return {
    async apply(change, context) {
      state = structuredClone(change.after);
      await onApply(++count, state, context!.deadline);
      return { ok: true, state, warnings: [] };
    },
    async snapshot() { return structuredClone(state); },
    async recover(previous) { state = structuredClone(previous); },
    async replace(board) { state = structuredClone(board); return { ok: true, state, warnings: [] }; },
    async png() { throw new Error('unused'); },
    async close() {},
  };
}
test('the writer stays locked across a slow owner and the colleague, whose deadline starts afresh', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const deadlines: number[] = [];
  let entered!: () => void, finish!: () => void;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  const released = new Promise<void>(resolve => { finish = resolve; });
  const host = await createScenarioController(scripted(rename()), {}, async start => testMirror(start, async (n, _board, deadline) => {
    deadlines.push(deadline);
    now += 4500;
    if (n === 2) { entered(); await released; }
  }));
  t.after(() => host.close());
  const writing = host.act({ expectedRevision: 0, action: move });
  try {
    await Promise.race([waiting, writing.then(() => assert.fail('second transaction was not reached'))]);
    assert.deepEqual(deadlines, [5000, 9500]);
    assert.equal(host.view().revision, 1);
    assert.equal(failed(await host.undo({ expectedRevision: 1 })), 'session_busy');
    assert.equal(failed(await host.check({ expectedRevision: 1 })), 'session_busy');
  } finally { finish(); }
  assert.equal(first(ok(await writing)).accepted, true);
  assert.equal(host.view().revision, 2);
});

for (const stage of ['mirror', 'deadline'] as const) test(`a ${stage} failure restores the owner's committed mirror`, async t => {
  let now = 0, mirror!: PracticeMirror;
  t.mock.method(performance, 'now', () => now);
  const host = await createScenarioController(scripted(rename()), {}, async start => mirror = testMirror(start, async (n, board) => {
    if (n === 2) {
      if (stage === 'deadline') now += 5001;
      else board.objects.c!.deleted = true;
    }
  }));
  t.after(() => host.close());
  const result = ok(await host.act({ expectedRevision: 0, action: move }));
  assert.equal(result.mirrorConfirmed, true);
  const info = first(result);
  assert.ok(!info.accepted && info.infrastructure);
  assert.deepEqual([info.stage, info.code], [stage, stage === 'mirror' ? 'real_tool_disagrees' : 'mirror_timeout']);
  assert.deepEqual(await mirror.snapshot(), result.view.state);
  assert.equal(host.view().revision, 1);
  assert.equal(host.view().mirrorHealth.recoveries, 1);
  assert.equal(failed(await host.check({ expectedRevision: 1 })), info.code);
  ok(await host.reset({ expectedRevision: 1, confirmed: true }));
  assert.equal(failed(await host.check({ expectedRevision: 2 })), info.code);
  assert.equal(result.view.schedule?.entries[0]?.status, 'refused');
});

test('expiry at view admission stops the scheduled change before its mirror write', async t => {
  let now = 0, writes = 0;
  t.mock.method(performance, 'now', () => now);
  const host = await createScenarioController(scripted(rename()), {
    admitView(view) { if (view.revision === 2) now += 5001; },
  }, async start => testMirror(start, async () => { writes++; }));
  t.after(() => host.close());
  const info = first(ok(await host.act({ expectedRevision: 0, action: move })));
  assert.ok(!info.accepted && info.infrastructure && info.stage === 'deadline' && info.code === 'mirror_timeout');
  assert.equal(writes, 1);
  assert.equal(host.view().revision, 1);
});

test('verification refuses even a well-shaped, never-fired schedule before reading any stored files', async () => {
  const report = sessionReport({ T: { 1: [true] } }, { change: value => {
    value.environment.world.scenarios = [{ taskId: 'T', schedule: hash('5') }];
    Object.assign(value.runs[0]!, { coActor: { planned: 1, fired: 0, accepted: 0, rejected: 0 } });
  } });
  const parsed = validateBenchReportV3(report);
  await assert.rejects(verifyBenchV3(parsed, 'missing-scheduled-run', async () => assert.fail('unexpected library access')), /co-actor|Mitspieler/);
});
