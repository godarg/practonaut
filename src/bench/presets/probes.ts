/** Model-free client probes, with the same environment and binary as the bench. */
import { spawn } from 'node:child_process';
import { constants, existsSync as spawnableFile } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { spawnable, windowsResolve } from '../../platform/spawnable.ts';
import { CLIENT_VERSION } from '../report.ts';
import type { McpServerEntry } from '../mcp-client.ts';
import { refuse, tomlValue } from './config.ts';

export type ProcessContext = {
  binary: string; cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal;
  kill: (pid: number | undefined, signal: NodeJS.Signals) => void;
};

export async function binaryPath(name: string, env: NodeJS.ProcessEnv): Promise<string> {
  const sources = process.platform === 'win32' ? [windowsResolve(name, env, path => isAbsolute(path) && spawnableFile(path))]
    : (env.PATH ?? '').split(delimiter).filter(path => isAbsolute(path)).map(path => join(path, name));
  for (const candidate of sources) {
    if (!candidate) continue;
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate; // npm launchers may point to a differently named .js file.
    } catch { /* Continue with the next absolute PATH entry. */ }
  }
  return refuse('bench_client_unavailable', name);
}

export async function capture(context: ProcessContext, argv: string[], maxBytes = 65_536, timeout = 10_000) {
  const { cwd, env, signal, kill } = context;
  const launch = spawnable([context.binary, ...argv], process.platform, env);
  return new Promise<{ code: number; out: string; err: string }>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const child = spawn(launch.command, launch.args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
      windowsHide: true, ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
    const chunks: Buffer[][] = [[], []];
    let bytes = 0, finished = false;
    const abort = () => done(null);
    const timer = setTimeout(abort, timeout);
    function done(code: number | null): void {
      if (finished) return;
      finished = true; clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      kill(child.pid, 'SIGKILL');
      if (code === null) { reject(new Error('probe failed, interrupted or exceeded its limit')); return; }
      resolve({ code, out: Buffer.concat(chunks[0]!).toString('utf8'), err: Buffer.concat(chunks[1]!).toString('utf8') });
    }
    signal?.addEventListener('abort', abort, { once: true });
    [child.stdout, child.stderr].forEach((stream, index) => {
      stream.on('data', (data: Buffer) => {
        if (finished) return;
        bytes += data.length;
        if (bytes > maxBytes) abort(); else chunks[index]!.push(data);
      });
      stream.once('error', abort);
    });
    child.once('error', abort);
    child.once('close', done);
  });
}

async function probe(ctx: ProcessContext, args: string[], expectedError = false) {
  const result = await capture(ctx, args).catch(() => refuse('bench_client_unavailable', 'probe'));
  if (!expectedError && result.code !== 0) refuse('bench_client_unavailable', 'exit ' + result.code);
  return result;
}
export async function versionOf(ctx: ProcessContext) {
  const { out } = await probe(ctx, ['--version']);
  const version = out.trim().match(/(?:^|\s)(\d+\.\d+\.\d+[\w.+-]*)(?:\s|$)/)?.[1];
  if (!version || !CLIENT_VERSION.test(version)) return refuse('bench_client_unavailable', '--version');
  return version;
}

export type Config = Record<string, unknown>;
export const overrides = (config: Config) => Object.entries(config).flatMap(([key, value]) => ['-c', key + '=' + tomlValue(value)]);

/** Unknown -c keys may be ignored. Each wrong type must cause an error naming its key. */
export async function featuresAndKeys(ctx: ProcessContext, config: Config): Promise<string[]> {
  const { out } = await probe(ctx, ['features', 'list']);
  const features: string[] = [];
  let seen = false;
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const entry = line.trim().match(/^([a-zA-Z0-9_-]+)\s+.+?\s+(true|false)$/);
    if (!entry) refuse('bench_client_unavailable', 'features list');
    seen = true;
    if (entry[2] === 'true') features.push('--disable', entry[1]!);
  }
  if (!seen) refuse('bench_client_unavailable', 'features list');
  for (const [key, value] of Object.entries(config)) {
    const wrong = typeof value === 'string' ? true : 'wrong type';
    const result = await probe(ctx, [...overrides({ [key]: wrong }), 'mcp', 'get', 'practonaut', '--json'], true);
    if (result.code === 0 || !result.err.includes(key)) refuse('bench_client_key_unknown', key);
  }
  return features;
}

export async function checkMcp(ctx: ProcessContext, overrides: string[], entry: McpServerEntry) {
  const { out } = await probe(ctx, [...overrides, 'mcp', 'get', 'practonaut', '--json']);
  let data: unknown;
  try { data = JSON.parse(out); } catch { return refuse('bench_client_config_mismatch'); }
  const transport = (data as { transport?: Partial<McpServerEntry> } | null)?.transport;
  if (!transport || transport.command !== entry.command || !isDeepStrictEqual(transport.args, entry.args)
    || !isDeepStrictEqual(transport.env, entry.env)) refuse('bench_client_config_mismatch');
}
