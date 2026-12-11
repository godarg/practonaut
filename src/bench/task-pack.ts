/** A local alias over a complete own-world bench (PADR-0051). Nothing in a pack selects
 * a process, a path outside the pack or the agent's configuration. */
import { lstat, opendir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { cliText } from '../cli/messages.ts';
import { safeText } from '../cli/output.ts';
import { RuntimeError } from '../cli/runtime.ts';
import { LIMITS, PackageError } from '../package/index.ts';
import { checkEntryName } from '../package/paths.ts';
import { TASK_ID } from './report.ts';
import {
  MAX_ORACLE_BYTES, ownBenchWorld, ownReferences, parseOracleBytes, readRegularFile,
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

// Walk exactly one level at a time. Never descend into an unexpected entry. A pack is a
// static input directory like a world source, not a sandbox against concurrent local writers.
async function entries(dir: string, label: string, allowed: ReadonlySet<string>, directories: string[] = []): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  const info = await lstat(dir).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) invalid(label);
  const handle = await opendir(dir).catch(() => null);
  if (!handle) invalid(label);
  for await (const entry of handle) {
    const path = label + '/' + entry.name;
    if (!allowed.has(entry.name) || found.has(entry.name)) invalid(path);
    const st = await lstat(join(dir, entry.name)).catch(() => null);
    if (!st || st.isSymbolicLink()) invalid(path);
    if (directories.includes(entry.name) ? !st.isDirectory() : !st.isFile() || st.nlink !== 1) invalid(path);
    found.set(entry.name, st.size);
  }
  return found;
}

export async function prepareTaskPack(location: PackLocation, requested: 'all' | readonly string[], seeds: number[]) {
  const { name, parent } = location;
  checkName(name);
  const root = resolve(parent, name);
  const files = await entries(root, name, new Set(['world', 'oracle.json', 'oracles', 'README.md', 'LICENSE', 'NOTICE']), ['world', 'oracles']);
  if (!files.has('world')) invalid(name + '/world');
  const single = files.has('oracle.json');
  if (single === files.has('oracles')) invalid(name + '/oracle.json');
  const source = join(root, 'world');
  const contents = await entries(source, name + '/world', new Set(['world.json']));
  if (!contents.has('world.json')) invalid(name + '/world/world.json');

  const world = await ownBenchWorld(source);
  const ids = resolveWorldTasks(world.world, 'all');
  const tasks = requested === 'all' ? ids : resolveWorldTasks(world.world, requested);
  if (single && ids.length !== 1) invalid(name + '/oracle.json');
  let sidecars = files;
  if (!single) {
    ids.forEach(checkName);
    const expected = new Set(ids.map(id => id + '.json'));
    sidecars = await entries(join(root, 'oracles'), name + '/oracles', expected);
    for (const file of expected) if (!sidecars.has(file)) invalid(name + '/oracles/' + file);
  }

  // Parse one file at a time. Keep only the selected steps, never the near misses.
  let remaining = LIMITS.maxTotalBytes;
  const references = new Map<string, BenchReference>();
  const selected = new Set(tasks);
  for (const id of ids) {
    const file = single ? 'oracle.json' : 'oracles/' + id + '.json';
    const path = join(root, file);
    const size = sidecars.get(single ? file : id + '.json')!;
    if (size > MAX_ORACLE_BYTES || size > remaining) invalid(name + '/' + file);
    const bytes = await readRegularFile(path, size);
    if (!bytes || bytes.length !== size) invalid(name + '/' + file);
    remaining -= bytes.length;
    const oracle = parseOracleBytes(bytes, path);
    if (oracle.taskId !== id) invalid(name + '/' + file);
    const validated = ownReferences(world.world, [id], [{ path, oracle }]);
    if (selected.has(id)) references.set(id, validated.get(id)!);
  }
  await validateOwnReferences(world.world, references, seeds);
  return { world, tasks, references };
}
