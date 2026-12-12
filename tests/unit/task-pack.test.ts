import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs, { copyFile, link, mkdir, mkdtemp, rename, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseBenchArguments, prepareBench } from '../../src/cli/bench.ts';
import { prepareTaskPack } from '../../src/bench/task-pack.ts';
import { loadLibraryOf, type LibraryApp } from '../../src/library/index.ts';

const refused = { code: 'task_pack_invalid' };
const options = (...args: string[]) => parseBenchArguments(['--agent', 'oracle', ...args]);

test('pack flags are explicit and cannot silently fall back to another source', () => {
  const request = options('--pack=demo', '--tasks', 'external-task');
  assert.deepEqual(request.pack, { name: 'demo', parent: 'packs' });
  assert.deepEqual(request.tasks, ['external-task']);
  for (const args of [
    ['--pack', 'demo', '--world', 'other'], ['--pack', 'demo', '--oracle', 'elsewhere'],
    ['--packs-dir', 'other'], ['--pack', 'demo', '--pack', 'other'], ['--pack='],
  ]) assert.throws(() => options(...args), { code: 'usage' });
});

async function fixture(t: TestContext, app: LibraryApp = 'excalidraw') {
  const parent = await mkdtemp(join(tmpdir(), 'pn-task-pack-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'team'), dir = join(root, 'oracles');
  await mkdir(join(root, 'world'), { recursive: true });
  await mkdir(dir);
  const { world, library } = loadLibraryOf(app);
  await writeFile(join(root, 'world', 'world.json'), JSON.stringify(world));
  for (const task of library.tasks) await writeFile(join(dir, task.id + '.json'), JSON.stringify(task.oracle));
  const read = (name = 'team') => prepareTaskPack({ parent, name }, ['connect'], [1]);
  return { root, dir, parent, read, arrow: library.tasks.find(task => task.id === 'connect')!.oracle };
}

test('a pack uses its own app and task ids independently of the bundled library prefixes', async t => {
  const { parent } = await fixture(t, 'drawio');
  const args = options('--pack', 'team', '--packs-dir', parent, '--tasks', 'connect');
  assert.equal(args.library, undefined);
  const agent = { kind: 'builtin', name: 'oracle' };
  const prepared = await prepareBench(args, agent);
  assert.equal(prepared.world.source, 'own');
  assert.equal(prepared.world.world.app.adapterId, 'drawio');
  assert.deepEqual(prepared.tasks, ['connect']);
  assert.equal(prepared.references.get('connect')!.source, 'oracle-file');
  const unknown = options('--pack', 'team', '--packs-dir', parent, '--tasks', 'drawio/connect');
  await assert.rejects(prepareBench(unknown, agent), { code: 'task_unknown' });
});

test('a filtered multi-task pack keeps only the chosen steps, checks all bindings and needs complete coverage', async t => {
  const { parent, root, dir, read, arrow } = await fixture(t);
  await writeFile(join(root, 'README.md'), 'Local practice');
  const prepared = await prepareBench(options('--pack', 'team', '--packs-dir=' + parent, '--tasks', 'connect'), { kind: 'builtin', name: 'oracle' });
  assert.deepEqual(prepared.tasks, ['connect']);
  assert.deepEqual([...prepared.references.keys()], ['connect']);
  assert.deepEqual(prepared.references.get('connect')!.steps, [{ name: 'connect', params: { from: 'a', to: 'b' } }]);
  assert.equal('nearMisses' in prepared.references.get('connect')!, false);
  const other = join(dir, 'disconnect.json');
  await writeFile(other, JSON.stringify(arrow));
  await assert.rejects(read(), refused);
  await rm(other);
  await assert.rejects(read(), refused);
});

test('a reference for another world and an arrow drawn backwards both fail before the bench', async t => {
  const { dir, read, arrow } = await fixture(t);
  for (const change of [{ worldId: 'other' }, { steps: [{ name: 'connect', params: { from: 'b', to: 'a' } }] }]) {
    await writeFile(join(dir, 'connect.json'), JSON.stringify({ ...arrow, ...change }));
    await assert.rejects(read(), { code: 'bench_oracle_invalid' });
  }
});

test('an alias is one portable name, even where an alternate spelling resolves to a valid pack', async t => {
  const { read, root } = await fixture(t);
  for (const alias of ['./team', 'other/../team', '..', 'x\\team', root, 'CON', 'NUL', 'x'.repeat(65)]) {
    await assert.rejects(read(alias), { code: 'task_pack_invalid', message: /Invalid task pack at/ });
  }
});

test('reject linked folders and hard-linked data, mixed layouts, hidden files and oversized sidecars', async t => {
  const { root, dir, parent, read } = await fixture(t);
  const source = join(root, 'world'), moved = join(parent, 'outside');
  await rename(source, moved);
  await symlink(moved, source, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(read(), refused);
  await rm(source);
  await rename(moved, source);
  const extra = join(parent, 'copy');
  const sidecar = join(dir, 'disconnect.json');
  await link(sidecar, extra);
  await assert.rejects(read(), refused);
  await rm(extra);
  for (const path of [join(root, 'oracle.json'), join(source, '.hidden'), join(dir, 'extra.json')]) {
    await writeFile(path, '{}');
    await assert.rejects(read(), refused);
    await rm(path);
  }
  await truncate(sidecar, 4 * 1024 * 1024 + 1);
  await assert.rejects(read(), refused);
});

// Interleave real filesystem operations at open, without timers or simulating a stat or read.
async function whileOpening(t: TestContext, file: string, change: () => Promise<void>, read: () => Promise<unknown>) {
  const open = fs.open.bind(fs);
  let changed = false;
  const hook = t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    if (!changed && args[0] === file) {
      await change();
      changed = true;
    }
    return open(...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(read(), refused);
    assert.ok(changed, 'the filesystem change must have happened');
  } finally {
    hook.mock.restore();
    syncBuiltinESMExports();
  }
}

for (const file of ['world/world.json', 'oracles/connect.json']) {
  test('a same-size replacement during loading is refused: ' + file, async t => {
    const { parent, root, read } = await fixture(t);
    const target = join(root, file), replacement = join(parent, 'replacement');
    await copyFile(target, replacement);
    await whileOpening(t, target, () => rename(replacement, target), read);
  });
}

test('recheck a previously read world while loading the references', async t => {
  const { root, dir, read } = await fixture(t);
  const world = join(root, 'world', 'world.json');
  await whileOpening(t, join(dir, 'connect.json'), () => utimes(world, 1, 1), read);
});

test('adding a file to a previously listed directory stops the bench', async t => {
  const { root, dir, read } = await fixture(t);
  await whileOpening(t, join(dir, 'connect.json'), () => writeFile(join(root, 'extra.js'), ''), read);
});

test('pack worlds keep the world reader’s size and content rejection codes', async t => {
  const { root, read } = await fixture(t);
  const world = join(root, 'world', 'world.json');
  await truncate(world, 4 * 1024 * 1024 + 1);
  await assert.rejects(read(), { code: 'E_ENTRY_TOO_LARGE' });
  await writeFile(world, '[]');
  await assert.rejects(read(), { code: 'E_SOURCE_INVALID' });
});
