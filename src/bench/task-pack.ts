/** A local alias over a complete own-world bench (PADR-0051). Nothing in a pack selects
 * a process, a path outside the pack or the agent's configuration. */
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, opendir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { cliText } from '../cli/messages.ts';
import { safeText } from '../cli/output.ts';
import { RuntimeError } from '../cli/runtime.ts';
import { LIMITS, PackageError } from '../package/index.ts';
import { checkEntryName } from '../package/paths.ts';
import { TASK_ID } from './report.ts';
import {
  MAX_ORACLE_BYTES, ownReferences, parseOracleBytes, readAtMost, taskPackWorld,
  resolveWorldTasks, validateOwnReferences, type BenchReference,
} from './world.ts';

export interface PackLocation { name: string; parent: string }

function invalid(entry: string): never {
  throw new RuntimeError('task_pack_invalid', cliText('taskPackInvalid', { entry: safeText(entry) }));
}

/** Use the package's portable filename rules even on systems that allow device names. */
function checkName(name: string): void {
  if (!TASK_ID.test(name)) invalid('--pack');
  try { checkEntryName(name, LIMITS, false); }
  catch (error) { if (error instanceof PackageError) invalid(name); throw error; }
}

// Compare identities using integer metadata, including on filesystems with large inode numbers.
// Reading may update atime. A folder still needs a trusted, quiescent writer (PADR-0051).
function unchanged(before: BigIntStats, after: BigIntStats): boolean {
  return before.dev === after.dev && before.ino === after.ino && before.mode === after.mode &&
    before.size === after.size && before.nlink === after.nlink &&
    before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}

async function inspect(path: string, label: string): Promise<BigIntStats> {
  const st = await lstat(path, { bigint: true }).catch(() => null);
  if (!st || st.isSymbolicLink()) invalid(label);
  return st;
}

// Walk one level at a time. List all sidecars before opening the world, then match their
// names exactly to its task ids. The world format has fewer tasks than maxEntries.
async function entries(dir: string, label: string, expected: BigIntStats, allowed: (name: string) => boolean, directories: string[] = []) {
  if (!expected.isDirectory() || !unchanged(expected, await inspect(dir, label))) invalid(label);
  const found = new Map<string, BigIntStats>();
  const handle = await opendir(dir).catch(() => null);
  if (!handle) invalid(label);
  try {
    for await (const entry of handle) {
      const path = label + '/' + entry.name;
      if (found.size >= LIMITS.maxEntries || !allowed(entry.name) || found.has(entry.name)) invalid(path);
      const st = await inspect(join(dir, entry.name), path);
      if (directories.includes(entry.name) ? !st.isDirectory() : !st.isFile() || st.nlink !== 1n) invalid(path);
      found.set(entry.name, st);
    }
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    invalid(label);
  }
  return found;
}

// A changed file may still have the same size, or even have been replaced with a FIFO.
// Bind both sides of the bounded read to the file seen during the directory walk.
async function readEntry(path: string, label: string, expected: BigIntStats, limit: number): Promise<Buffer> {
  if (expected.size > limit) invalid(label);
  const flags = constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(path, flags).catch(() => null);
  if (!handle) invalid(label);
  try {
    if (!unchanged(expected, await handle.stat({ bigint: true }))) invalid(label);
    const bytes = await readAtMost(handle, Number(expected.size));
    if (!bytes || bytes.length !== Number(expected.size) || !unchanged(expected, await handle.stat({ bigint: true }))) invalid(label);
    return bytes;
  } catch {
    invalid(label);
  } finally { await handle.close(); }
}

async function recheck(dir: string, label: string, expected: BigIntStats, before: ReadonlyMap<string, BigIntStats>) {
  const folders = [...before].filter(([, st]) => st.isDirectory()).map(([name]) => name);
  const after = await entries(dir, label, expected, name => before.has(name), folders);
  for (const [name, st] of before) {
    const current = after.get(name);
    if (!current || !unchanged(st, current)) invalid(label + '/' + name);
  }
}

export async function prepareTaskPack(location: PackLocation, requested: 'all' | readonly string[], seeds: number[]) {
  const { name, parent } = location;
  checkName(name);
  const root = resolve(parent, name);
  const rootInfo = await inspect(root, name);
  const files = await entries(root, name, rootInfo,
    file => ['world', 'oracle.json', 'oracles', 'README.md', 'LICENSE', 'NOTICE'].includes(file), ['world', 'oracles']);
  const worldDir = files.get('world');
  if (!worldDir) invalid(name + '/world');
  const single = files.has('oracle.json');
  if (single === files.has('oracles')) invalid(name + '/oracle.json');
  const source = join(root, 'world'), oracleDir = join(root, 'oracles');
  const contents = await entries(source, name + '/world', worldDir, file => file === 'world.json');
  const input = contents.get('world.json');
  if (!input) invalid(name + '/world/world.json');
  const sidecars = single ? files : await entries(oracleDir, name + '/oracles', files.get('oracles')!,
    file => file.endsWith('.json') && TASK_ID.test(file.slice(0, -5)));

  const world = await taskPackWorld(source, input.size, () =>
    readEntry(join(source, 'world.json'), name + '/world/world.json', input, LIMITS.maxEntryBytes));
  const ids = resolveWorldTasks(world.world, 'all');
  const tasks = requested === 'all' ? ids : resolveWorldTasks(world.world, requested);
  if (single && ids.length !== 1) invalid(name + '/oracle.json');
  if (!single) {
    ids.forEach(checkName);
    const expected = new Set(ids.map(id => id + '.json'));
    for (const file of sidecars.keys()) if (!expected.has(file)) invalid(name + '/oracles/' + file);
    for (const file of expected) if (!sidecars.has(file)) invalid(name + '/oracles/' + file);
  }

  // Parse one file at a time. Keep only the selected steps, never the near misses.
  let remaining = LIMITS.maxTotalBytes;
  const references = new Map<string, BenchReference>();
  const selected = new Set(tasks);
  for (const id of ids) {
    const file = single ? 'oracle.json' : 'oracles/' + id + '.json';
    const path = join(root, file);
    const info = sidecars.get(single ? file : id + '.json')!;
    const bytes = await readEntry(path, name + '/' + file, info, Math.min(MAX_ORACLE_BYTES, remaining));
    remaining -= bytes.length;
    const oracle = parseOracleBytes(bytes, path);
    if (oracle.taskId !== id) invalid(name + '/' + file);
    const validated = ownReferences(world.world, [id], [{ path, oracle }]);
    if (selected.has(id)) references.set(id, validated.get(id)!);
  }
  // Catch late additions and edits, including to unselected sidecars. No input path is
  // consulted after this point. Only the public world goes to the host.
  await recheck(root, name, rootInfo, files);
  await recheck(source, name + '/world', worldDir, contents);
  if (!single) await recheck(oracleDir, name + '/oracles', files.get('oracles')!, sidecars);
  await validateOwnReferences(world.world, references, seeds);
  return { world, tasks, references };
}
