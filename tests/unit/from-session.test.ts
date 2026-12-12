import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../../src/core/session.ts';
import { checkSubmission } from '../../src/checker/index.ts';
import { fromSession } from '../../src/authoring/from-session.ts';
import { runOracle } from '../../src/authoring/from-scenes.ts';
import { fromSessionBounded } from '../../src/cli/from-session-runner.ts';
import { buildExportEnvelope } from '../../src/host/export-pair.ts';
import { freshMemory, modelXml, writeCells } from '../../src/adapters/drawio/writer.ts';
import { loadLibraryOf, loadLibrary } from '../../src/library/index.ts';
import { arrow, box, scene } from '../support/scenes.ts';

const { world } = loadLibrary();
function setup() {
  const session = new Session(world, 7, 'connect');
  const label = (id: string) => {
    const object = session.state.objects[id];
    assert.ok(object?.type === 'step');
    return object.label;
  };
  return { session, start: [box('a', label('a'), 100, 200), box('b', label('b'), 400, 200)] };
}

test('replays created objects across seeds without translating a literal label equal to the old id', () => {
  const { session, start } = setup();
  const add = { name: 'add_step', params: { x: 700, y: 200, width: 180, height: 90, frameId: null, shape: 'rectangle', label: 'Temporary' } };
  assert.ok(session.act(add).ok);
  const id = Object.keys(session.state.objects).find(key => key !== 'a' && key !== 'b')!;
  assert.ok(session.act({ name: 'rename_step', params: { id, label: id } }).ok);
  assert.ok(session.act({ name: 'connect', params: { from: 'b', to: id } }).ok);
  const link = Object.values(session.state.objects).find(o => o.type === 'arrow')!;
  const drawing = scene([start, box(id, id, 700, 200), arrow(link.id, 'b', id)]);
  const result = fromSession(world, session.serialize(), drawing);
  assert.deepEqual(result.oracle.steps, [add,
    { name: 'rename_step', params: { id: { created: 0 }, label: id } },
    { name: 'connect', params: { from: 'b', to: { created: 0 } } }]);
  assert.doesNotMatch(JSON.stringify(result.world), /Temporary/);
  for (const seed of [0, 7, 42]) {
    const run = runOracle(result.world, seed, result.task.id, result.oracle.steps);
    assert.ok(run.ok);
    assert.ok(checkSubmission(result.world, JSON.stringify(run.session.serialize())).passed);
  }
});

test('a move alone requires the exact demonstrated destination and rejects nearby mistakes', () => {
  const { session, start } = setup();
  const a = session.state.objects.a;
  assert.ok(a?.type === 'step');
  assert.ok(session.act({ name: 'move_step', params: { id: 'a', x: 102, y: 205 } }).ok);
  const result = fromSession(world, session.serialize(), scene([box('a', a.label, 102, 205), start[1]!]));
  const replay = new Session(result.world, 43, result.task.id);
  assert.equal(checkSubmission(result.world, JSON.stringify(replay.serialize())).passed, false);
  assert.ok(replay.act({ name: 'move_step', params: { id: 'a', x: 103, y: 205 } }).ok);
  assert.equal(checkSubmission(result.world, JSON.stringify(replay.serialize())).passed, false);
});

test('rejects empty demonstrations, unmodeled content, changed native state, broken history and substituted files', async () => {
  const { session, start } = setup();
  assert.throws(() => fromSession(world, session.serialize(), scene(start)), { code: 'session_empty' });
  assert.ok(session.act({ name: 'rename_step', params: { id: 'b', label: 'First' } }).ok);
  assert.ok(session.act({ name: 'rename_step', params: { id: 'b', label: 'Final' } }).ok);
  const data = session.serialize(), goal = [start[0]!, box('b', 'Final', 400, 200)];
  const native = scene(goal);
  assert.throws(() => fromSession(world, data, scene(start)), { code: 'session_state_mismatch' });
  assert.throws(() => fromSession(world, data, scene([goal, { ...box('extra', '', 700, 200)[0], type: 'image' }])), { code: 'session_unmodeled' });
  const pair = buildExportEnvelope(data, 2, native, world.app);
  await assert.rejects(fromSessionBounded(world, pair.session.utf8, native + ' '), { code: 'session_pair_invalid' });
  await assert.rejects(fromSessionBounded(world, pair.session.utf8, native, {}, 1), { code: 'from_scenes_timeout' });
  data.log[0]!.action.params.label = 'Forged';
  const forged = buildExportEnvelope(data, 2, native, world.app);
  await assert.rejects(fromSessionBounded(world, forged.session.utf8, native), { code: 'artifact_invalid' });
});

test('a demonstrated detour that returns to the start cannot produce a passing exercise', () => {
  const { session, start } = setup();
  const a = session.state.objects.a;
  assert.ok(a?.type === 'step');
  assert.ok(session.act({ name: 'rename_step', params: { id: 'a', label: 'Temporary' } }).ok);
  assert.ok(session.act({ name: 'rename_step', params: { id: 'a', label: a.label } }).ok);
  assert.throws(() => fromSession(world, session.serialize(), scene(start)), { code: 'start_accepted' });
});

test('grouping the only two steps still produces a checkable negative example', () => {
  const { session } = setup();
  assert.ok(session.act({ name: 'group_steps', params: { id: 'a', with: 'b' } }).ok);
  const a = session.state.objects.a, b = session.state.objects.b;
  assert.ok(a?.type === 'step' && 'groupId' in a && a.groupId && b?.type === 'step');
  const groupIds = [a.groupId];
  const result = fromSession(world, session.serialize(), scene([
    box('a', a.label, 100, 200, { groupIds }), box('b', b.label, 400, 200, { groupIds }),
  ]));
  assert.ok(result.oracle.nearMisses.length);
  for (const miss of result.oracle.nearMisses) {
    const replay = runOracle(result.world, 42, result.task.id, miss.steps);
    assert.ok(replay.ok);
    assert.equal(checkSubmission(result.world, JSON.stringify(replay.session.serialize())).passed, false);
  }
});

test('a session keeps draw.io constraints and checks the content even after the manifest has been rebuilt', async () => {
  const source = loadLibraryOf('drawio').world;
  const session = new Session(source, 7, 'connect');
  assert.ok(session.act({ name: 'connect', params: { from: 'a', to: 'b' } }).ok);
  const native = `<mxfile><diagram id="p">${modelXml(writeCells(session.state, freshMemory()))}</diagram></mxfile>`;
  const data = session.serialize();
  const result = fromSession(source, data, native);
  assert.deepEqual(result.world.app, source.app);
  const start = new Session(source, 7, 'connect');
  const earlier = `<mxfile><diagram id="p">${modelXml(writeCells(start.state, freshMemory()))}</diagram></mxfile>`;
  const rebound = buildExportEnvelope(data, 1, earlier, source.app);
  await assert.rejects(fromSessionBounded(source, rebound.session.utf8, earlier), { code: 'session_state_mismatch' });
  const corrupt = native.slice(0, -9);
  const pair = buildExportEnvelope(data, 1, corrupt, source.app);
  await assert.rejects(fromSessionBounded(source, pair.session.utf8, corrupt), { code: 'artifact_invalid' });
  const privateWorld = structuredClone(source);
  privateWorld.rights.license = 'LicenseRef-Private';
  privateWorld.provenance.privateSource = {
    owner: 'Example owner', reconstructionAuthor: source.provenance.authors[0]!,
    authorization: { reference: 'test grant', sha256: '9'.repeat(64), scope: 'test' },
    sources: [{ reference: 'test source', sha256: '8'.repeat(64) }],
  };
  assert.throws(() => fromSession(privateWorld, data, native), { code: 'session_world_unsupported' });
});

test('the revision covers at least the retained route and may include other operations', async () => {
  const { session, start } = setup();
  assert.ok(session.act({ name: 'connect', params: { from: 'a', to: 'b' } }).ok);
  const link = Object.values(session.state.objects).find(o => o.type === 'arrow')!;
  const drawing = scene([start, arrow(link.id, 'a', 'b')]);
  const envelope = (revision: number) => buildExportEnvelope(session.serialize(), revision, drawing, world.app).session.utf8;
  await assert.rejects(fromSessionBounded(world, envelope(0), drawing), { code: 'session_pair_invalid' });
  assert.equal((await fromSessionBounded(world, envelope(4), drawing)).oracle.steps.length, 1);
});

test('refuse a goal that would also accept the arrow in the opposite direction', () => {
  const source = loadLibraryOf('drawio').world;
  const session = new Session(source, 7, 'connect');
  const a = session.state.objects.a;
  assert.ok(a?.type === 'step');
  assert.ok(session.act({ name: 'rename_step', params: { id: 'b', label: a.label } }).ok);
  assert.ok(session.act({ name: 'connect', params: { from: 'a', to: 'b' } }).ok);
  const drawing = `<mxfile><diagram id="p">${modelXml(writeCells(session.state, freshMemory()))}</diagram></mxfile>`;
  assert.throws(() => fromSession(source, session.serialize(), drawing), { code: 'ambiguous_labels' });
});

test('frame membership needs an unambiguous target in the demonstration', () => {
  const source = loadLibraryOf('drawio').world;
  const session = new Session(source, 7, 'two-frames');
  const first = session.state.objects.fs;
  assert.ok(first?.type === 'frame');
  assert.ok(session.act({ name: 'rename_frame', params: { id: 'fd', name: first.name } }).ok);
  assert.ok(session.act({ name: 'set_frame', params: { id: 'a', frameId: 'fs' } }).ok);
  const drawing = `<mxfile><diagram id="p">${modelXml(writeCells(session.state, freshMemory()))}</diagram></mxfile>`;
  assert.throws(() => fromSession(source, session.serialize(), drawing), { code: 'ambiguous_labels' });
});

test('whitespace cannot name a demonstrated destination or a group member', () => {
  const source = loadLibraryOf('drawio').world;
  for (const action of [
    { name: 'move_step', params: { id: 'b', x: 200, y: 200 } },
    { name: 'group_steps', params: { id: 'a', with: 'b' } },
  ]) {
    const session = new Session(source, 7, 'connect');
    assert.ok(session.act({ name: 'rename_step', params: { id: 'b', label: '   ' } }).ok);
    assert.ok(session.act(action).ok);
    const drawing = `<mxfile><diagram id="p">${modelXml(writeCells(session.state, freshMemory()))}</diagram></mxfile>`;
    assert.throws(() => fromSession(source, session.serialize(), drawing), { code: 'ambiguous_labels' });
  }
});
