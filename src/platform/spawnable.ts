import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
// Windows: `spawn` without a shell starts only executables. npm installs CLIs such as `claude` and
// `npx` as `.cmd` shims, which must go through cmd.exe. The line for cmd.exe is built here with the
// quoting cross-spawn uses (MIT, github.com/moxystudio/node-cross-spawn, lib/util/escape.js): each
// argument is quoted for the C runtime, then every cmd metacharacter is caret-escaped twice, because
// cmd.exe parses the line once and the shim's `%*` expands it a second time.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
function cmdArgument(value: string): string {
  let quoted = value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  quoted = `"${quoted}"`;
  return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}

/** A variable as Windows reads it: names match in any case. Node's `process.env` does this on
 * Windows; a copy of it (`{ ...process.env }`, a preset's environment) does not, and a parent may
 * write the names in another case (`PATH`, `COMSPEC`) than Windows does (`Path`, `ComSpec`). */
export function windowsVariable(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const upper = name.toUpperCase();
  const key = Object.keys(env).find(key => key.toUpperCase() === upper && env[key] !== undefined);
  return key === undefined ? undefined : env[key];
}

/** Finds a bare command on PATH with PATHEXT, the way cmd.exe would; undefined when not found. */
export function windowsResolve(command: string, env: NodeJS.ProcessEnv, exists: (path: string) => boolean): string | undefined {
  const extensions = (windowsVariable(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const candidates = (base: string): string[] => win32.extname(base) ? [base] : extensions.map(extension => base + extension.toLowerCase());
  if (/[\\/]/.test(command)) return candidates(command).find(exists);
  for (const directory of (windowsVariable(env, 'Path') ?? '').split(';').filter(Boolean)) {
    const found = candidates(win32.join(directory, command)).find(exists);
    if (found) return found;
  }
  return undefined;
}

/** The process to start for an argv: unchanged on POSIX and for Windows executables; a `.cmd` or
 * `.bat` goes through `cmd.exe /d /s /c "<quoted line>"` with verbatim arguments. */
export function spawnable(argv: readonly string[], platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): { command: string; args: string[]; windowsVerbatimArguments?: true } {
  const [command, ...args] = argv as [string, ...string[]];
  if (platform !== 'win32') return { command, args };
  const resolved = windowsResolve(command, env, exists);
  if (!resolved || !/\.(?:cmd|bat)$/i.test(resolved)) return { command: resolved ?? command, args };
  const line = [resolved.replace(CMD_META, '^$1'), ...args.map(cmdArgument)].join(' ');
  // Without ComSpec, cmd.exe comes from the system root: `spawn` would look a bare name up on the
  // child's PATH, which for a preset may name only the client's own folder.
  const root = windowsVariable(env, 'SystemRoot');
  const shell = windowsVariable(env, 'ComSpec') ?? (root ? win32.join(root, 'System32', 'cmd.exe') : 'cmd.exe');
  return { command: shell, args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
}
