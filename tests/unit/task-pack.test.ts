import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseBenchArguments, prepareBench } from '../../src/cli/bench.ts';
import { prepareTaskPack } from '../../src/bench/task-pack.ts';
import { loadLibrary } from '../../src/library/index.ts';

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

async function fixture(t: TestContext) {
  const parent = await mkdtemp(join(tmpdir(), 'pn-task-pack-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'team'), dir = join(root, 'oracles');
  await mkdir(join(root, 'world'), { recursive: true });
  await mkdir(dir);
  const { world, library } = loadLibrary();
  await writeFile(join(root, 'world', 'world.json'), JSON.stringify(world));
  for (const task of library.tasks) await writeFile(join(dir, task.id + '.json'), JSON.stringify(task.oracle));
  const read = (name = 'team') => prepareTaskPack({ parent, name }, ['connect'], [1]);
  return { root, dir, parent, read, arrow: library.tasks.find(task => task.id === 'connect')!.oracle };
}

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
