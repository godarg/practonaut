/** A session record can only stop a local bench. It supplies no score, isolation or billing evidence. */
import { constants } from 'node:fs';
import { lstat, open, opendir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isPrivateDirectory, isPrivateFile, ownedByCaller, posixPermissions } from '../../platform/private-fs.ts';
import { capture } from './probes.ts';
import { recordMismatch } from './parser.ts';
import type { Launch } from './client.ts';

const LIMIT = 16 * 1024 * 1024;
async function rollout(root: string, id: string): Promise<string | null> {
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) return null;
  let visits = 0;
  async function find(path: string, depth: number): Promise<string | null> {
    if (depth > 4 || !(await lstat(path)).isDirectory()) return null;
    const directory = await opendir(path);
    for await (const entry of directory) {
      if (++visits > 2_000) return null;
      const child = join(path, entry.name);
      if (entry.isDirectory()) {
        const match = await find(child, depth + 1);
        if (match !== null) return match;
      } else if (entry.isFile() && entry.name.endsWith('-' + id + '.jsonl')) {
        const file = await open(child, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        try {
          const info = await file.stat();
          if (!isPrivateFile(info, undefined, false) || info.size > LIMIT) return null;
          const bytes = Buffer.alloc(info.size + 1);
          let size = 0;
          while (size < bytes.length) {
            const read = await file.read(bytes, size, bytes.length - size, size);
            if (!read.bytesRead) break;
            size += read.bytesRead;
          }
          return size === info.size ? bytes.toString('utf8', 0, size) : null;
        } finally { await file.close(); }
      }
    }
    return null;
  }
  return find(join(root, 'sessions'), 0);
}

/** Run only after host shutdown, with the original MCP entry omitted from any export. */
export async function collectRecord(launch: Launch, session: string, run: string): Promise<boolean> {
  const { clientDir, context, exportConfig } = launch;
  if (!isPrivateDirectory(await lstat(run)) || !isPrivateDirectory(await lstat(clientDir))) return false;
  let text: string | null;
  if (exportConfig) {
    if (!/^ses_[A-Za-z0-9]{1,64}$/.test(session)) return false;
    for (const dir of ['home', 'xdg-config', 'xdg-data', 'xdg-state', 'xdg-cache', 'probe']) {
      if (!isPrivateDirectory(await lstat(join(clientDir, dir)))) return false;
    }
    const config = join(clientDir, 'xdg-config', 'opencode');
    const info = await lstat(config);
    if (!info.isDirectory() || !ownedByCaller(info) || (posixPermissions() && (info.mode & 0o777) !== 0o500)
      || (await readdir(config)).length || (await readdir(context.cwd)).length) return false;
    const path = join(clientDir, 'export.json');
    await writeFile(path, exportConfig, { mode: 0o400, flag: 'wx' });
    const result = await capture({ ...context, env: { ...context.env, OPENCODE_CONFIG: path } }, ['export', session, '--sanitize', '--pure'], LIMIT, 30_000);
    text = result.code === 0 ? result.out : null;
  } else {
    const home = join(clientDir, 'codex-home');
    if (!isPrivateDirectory(await lstat(home))) return false;
    text = await rollout(home, session);
  }
  if (!text || Buffer.byteLength(text) > LIMIT) return false;
  const mismatch = recordMismatch(exportConfig ? 'opencode' : 'codex', text);
  // A file planted by the client must neither be followed nor hide a provider mismatch.
  await writeFile(join(run, 'client.record.json'), text, { flag: 'wx', mode: 0o600 }).catch(() => undefined);
  return mismatch;
}
