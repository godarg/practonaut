import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { captureScenario } from '../../src/bench/scenario.ts';
import { replayCapture } from '../../src/bench/scenario-replay.ts';
import { checkInProcess } from '../../src/cli/runtime.ts';
import { BenchReportError } from '../../src/bench/report.ts';
import { packWorldJson } from '../../src/package/packer.ts';
import { v2World } from '../support/world-v2.ts';

const digest = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const stable = (value: unknown) => JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
const hash = (value: unknown) => digest(stable(value));

function sample() {
  const world = v2World();
  world.tasks[0]!.schedule = [{ after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } }];
  return world;
}
function probe(body: unknown) {
  const child = spawnSync(process.execPath, ['--max-old-space-size=256', 'src/checker/main.ts'], {
    input: JSON.stringify(body), encoding: 'utf8', timeout: 10_000,
  });
  assert.ifError(child.error);
  return { status: child.status, result: JSON.parse(child.stdout) as unknown };
}

test('bounded schedule process replays a hand-built pair without returning a verdict or history', () => {
  const world = sample(), state = structuredClone(world.initialState);
  Object.assign(state.objects.c!, { label: 'Sent' });
  const action = { name: 'rename_step', params: { id: 'c', label: 'Sent' }, baseStep: 0 };
  const records = [
    { actor: 'agent', op: 'reset', seq: 0, client: null, step: 0, revision: 1, outcome: 'accepted' },
    { actor: 'co-actor', op: 'act', seq: 1, client: null, step: 1, revision: 2, outcome: 'accepted', action, entry: 0 },
  ];
  const session = JSON.stringify({ schema: 'practonaut.session/1', world: { id: 'v2-fixture', version: '1.0.0' },
    seed: 39, taskId: 'T1', toolVersion: '0.3.0-dev.1', state, hash: hash(state), log: [{ action, hash: hash(state) }] });
  const coActor = { planned: 1, fired: 1, accepted: 1, rejected: 0 };
  const expected = { scheduleHash: hash(world.tasks[0]!.schedule), actions: 1, agentActions: 0, coActor, judged: true, session };
  const request = { kind: 'schedule', world, taskId: 'T1', seed: 39, records, expected };
  assert.deepEqual(probe(request), { status: 0, result: { ok: true, replay: { actions: 1, agentActions: 0, coActor,
    hash: hash(state), outcomes: [{ entry: 0, changed: true, kept: true }] } } });
  assert.equal(probe({ ...request, records: [records[0]] }).status, 1);
  assert.equal(probe({ ...request, input: session }).status, 1);
});

const rejected = (error: unknown) => error instanceof BenchReportError && error.code === 'bench_report_invalid';
async function capture(t: TestContext, removeTarget = false) {
  await mkdir('.local', { recursive: true });
  const directory = await mkdtemp(resolve('.local/c2-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = await packWorldJson(Buffer.from(JSON.stringify(sample())));
  const result = await captureScenario({ directory, taskId: 'T1', seed: 39, mirror: 'off', maxActions: 3, bytes }, async owner => {
    const reply = removeTarget
      ? await owner.act({ expectedRevision: 0, action: { name: 'delete_step', params: { id: 'c' }, baseStep: 0 } })
      : await owner.reset({ expectedRevision: 0, confirmed: true });
    assert.ok(reply.ok);
  });
  assert.equal(result.status, 'captured');
  const { home, anchor } = result.capture;
  const path = join(home, 'capture.json'), log = join(home, 'mutations.jsonl'), session = join(home, 'session.json');
  const receipt = JSON.parse(await readFile(path, 'utf8')) as {
    settings: { mirror: 'off' | 'required' }; mutations: { sha256: string; entries: number }; session: string | null;
    coActor: { accepted: number; rejected: number }; agentActions: number; actions: number;
    binding: { instance: { identity: string }; package: { sha256: string } }; counters: { mutations: number };
  };
  const rows = (await readFile(log, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
  // Deliberately grant a forged manifest a new outer digest. Semantic replay must still reject it.
  const rebind = async () => {
    const text = rows.map(row => JSON.stringify(row) + '\n').join('');
    await writeFile(log, text);
    receipt.mutations = { ...receipt.mutations, sha256: digest(text), entries: rows.length };
    const body = stable(receipt) + '\n';
    await writeFile(path, body);
    return digest(body);
  };
  return { home, anchor, path, session, receipt, rows, rebind };
}

test('replay requires the external anchor in both modes and never issues a verdict even with a trace', async t => {
  const { home, anchor, path } = await capture(t);
  const bytes = await readFile(path);
  assert.equal(digest(bytes), anchor);
  await assert.rejects(replayCapture(home, '0'.repeat(64)), rejected);
  const first = await replayCapture(home, anchor);
  assert.equal(first.status, 'replayed');
  assert.equal('pass' in first, false);
  assert.equal(first.replay.agentActions, 0);
  assert.deepEqual(first.replay.outcomes, [{ entry: 0, changed: true, kept: true }]);
  await writeFile(join(home, 'trace.json'), '{}');
  assert.deepEqual(await replayCapture(home, anchor, 'recover'), first);
  await writeFile(path, Buffer.concat([bytes, Buffer.from('\n')]));
  await assert.rejects(replayCapture(home, anchor, 'recover'), rejected);
  await assert.rejects(replayCapture(home, digest(await readFile(path))), rejected);
  assert.equal((await readdir(home)).includes('checker.json'), false);
});

test('missing files and interrupted captures never recover as completed', async t => {
  const { home, anchor } = await capture(t);
  for (const name of ['capture.json', 'session.json', 'mutations.jsonl', 'world.pnworld']) {
    const path = join(home, name), temp = path + '.pending';
    await rename(path, temp);
    await assert.rejects(replayCapture(home, anchor), rejected);
    assert.deepEqual(await replayCapture(home, anchor, 'recover'), { status: 'infra_error', reason: 'evidence_incomplete' });
    await rename(temp, path);
  }
});

test('replay refuses another materialised instance, package or action count even under a rebound marker', async t => {
  const { home, receipt, rebind } = await capture(t);
  receipt.counters.mutations++;
  await assert.rejects(replayCapture(home, await rebind()), rejected);
  receipt.counters.mutations--;
  const id = receipt.binding.instance.identity;
  receipt.binding.instance.identity = '0'.repeat(64);
  await assert.rejects(replayCapture(home, await rebind()), rejected);
  receipt.binding.instance.identity = id;
  const world = sample();
  world.tasks[0]!.schedule![0]!.after = 2;
  const bytes = await packWorldJson(Buffer.from(JSON.stringify(world)));
  await writeFile(join(home, 'world.pnworld'), bytes);
  receipt.binding.package.sha256 = digest(bytes);
  await assert.rejects(replayCapture(home, await rebind()), rejected);
});

test('replay rejects altered roles, missing triggers and a valid different history ending on the same board', async t => {
  const { home, rows, session, receipt, rebind } = await capture(t);
  const guest = rows[1]!;
  rows[1] = { ...guest, actor: 'agent' };
  await assert.rejects(replayCapture(home, await rebind()), rejected);
  rows.pop();
  await assert.rejects(replayCapture(home, await rebind()), rejected);
  rows.push({ ...guest, action: { name: 'rename_step', params: { id: 'a', label: 'Sent' }, baseStep: 0 } });
  await assert.rejects(replayCapture(home, await rebind()), rejected);
  rows[1] = guest;
  const state = structuredClone(sample().initialState);
  Object.assign(state.objects.c!, { label: 'Sent' });
  const alternative = { name: 'rename_step', params: { id: 'c', label: 'Sent' } };
  const sameBoard = JSON.stringify({ schema: 'practonaut.session/1', world: { id: 'v2-fixture', version: '1.0.0' },
    seed: 39, taskId: 'T1', toolVersion: '0.3.0-dev.1', state, hash: hash(state), log: [{ action: alternative, hash: hash(state) }] });
  assert.equal((await checkInProcess(v2World(), sameBoard, { taskId: 'T1', seed: 39 })).ok, true);
  await writeFile(session, sameBoard);
  receipt.session = digest(sameBoard);
  await assert.rejects(replayCapture(home, await rebind(), 'recover'), rejected);
});

for (const removed of [false, true]) test('a mirror fault claim cannot contradict the board, target removed ' + removed, async t => {
  const { home, rows, receipt, session, rebind } = await capture(t, removed);
  Object.assign(rows[1]!, { outcome: 'rejected', revision: 1, step: removed ? 1 : 0, stage: 'mirror', code: 'mirror_timeout' });
  receipt.settings.mirror = 'required'; // Test the claim even with an apparently eligible mirror.
  receipt.session = null;
  receipt.coActor.accepted = 0;
  receipt.coActor.rejected = 1;
  receipt.actions = removed ? 1 : 0;
  const changed = await rebind();
  await assert.rejects(replayCapture(home, changed), rejected); // Session still present.
  await rm(session);
  if (removed) await assert.rejects(replayCapture(home, changed), rejected);
  else {
    const result = await replayCapture(home, changed, 'recover');
    assert.equal(result.status, 'infra_error');
    assert.equal(result.reason, 'co_actor_fault');
    assert.equal('pass' in result, false);
  }
});

test('a disabled mirror cannot explain a failed edit', async t => {
  const { home, rows, receipt, session, rebind } = await capture(t);
  Object.assign(rows[1]!, { outcome: 'rejected', revision: 1, step: 0, stage: 'mirror', code: 'mirror_timeout' });
  assert.equal(receipt.settings.mirror, 'off');
  receipt.session = null;
  receipt.coActor.accepted = 0;
  receipt.coActor.rejected = 1;
  receipt.actions = 0;
  await rm(session);
  await assert.rejects(replayCapture(home, await rebind(), 'recover'), rejected);
});
