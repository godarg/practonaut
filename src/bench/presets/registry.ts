/** The registry is pure data. No client starts here, including when a report is verified. */
import { CLAUDE_CODE_STREAM, CODEX_EXEC, OPENCODE_RUN } from '../parsers.ts';

export interface Definition {
  readonly client: 'claude-code' | 'codex' | 'opencode';
  readonly parser: string;
  readonly command: readonly string[];
  readonly modelVariable: string | null;
  readonly environment: 'claude' | 'codex' | 'local';
  readonly knownVersion: string;
  readonly vendorOf: (model: string) => string | null;
  readonly toolName: (server: string, tool: string) => string;
}
const mcpName = (server: string, tool: string) => `mcp__${server}__${tool}`;
const codex = {
  client: 'codex', parser: CODEX_EXEC, knownVersion: '0.159.2', modelVariable: null, toolName: mcpName,
  command: ['codex', 'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--strict-config', '-s', 'read-only'],
} as const;
const definitions: Record<string, Definition> = {
  'claude-code': {
    client: 'claude-code', parser: CLAUDE_CODE_STREAM, modelVariable: 'ANTHROPIC_MODEL', knownVersion: '2.1.302',
    environment: 'claude', vendorOf: model => /^claude-/.test(model) ? 'anthropic' : null, toolName: mcpName,
    command: ['claude', '-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
      '--tools', '', '--allowedTools', 'mcp__practonaut__*', '--strict-mcp-config', '--mcp-config', '{mcp_config}',
      '--setting-sources', '', '--disable-slash-commands', '--no-chrome', '{prompt}'],
  },
  codex: { ...codex, environment: 'codex', vendorOf: () => 'openai' },
  // PADR-0046 §6 needs the local rollout to detect contradictory provider information.
  'codex-oss': { ...codex, command: codex.command.filter(arg => arg !== '--ephemeral'), environment: 'local', vendorOf: () => null },
  'opencode-local': {
    client: 'opencode', parser: OPENCODE_RUN, modelVariable: null, knownVersion: '1.4.11',
    environment: 'local', vendorOf: () => null, toolName: (server, tool) => `${server}_${tool}`,
    command: ['opencode', 'run', '--pure', '--format', 'json', '--title', 'practonaut-bench'],
  },
};
for (const definition of Object.values(definitions)) { Object.freeze(definition.command); Object.freeze(definition); }
export const PRESET_INFO: Readonly<Record<string, Definition>> = Object.freeze(definitions);
export const AGENT_PRESETS: Readonly<Record<string, readonly string[]>> =
  Object.freeze(Object.fromEntries(Object.entries(definitions).map(([name, def]) => [name, def.command])));
export function definitionOf(spec: { kind: string; name: string }): Definition | undefined {
  return spec.kind === 'preset' && Object.hasOwn(definitions, spec.name) ? definitions[spec.name] : undefined;
}
export function presetSettings(spec: { kind: string; name: string }): Array<{ name: string; value: string }> {
  const definition = definitionOf(spec);
  return definition && definition.client !== 'claude-code'
    ? [{ name: 'preset', value: spec.name + '/1' }, { name: 'prompt', value: 'stdin' }] : [];
}
const localNames = new Set(['PATH', 'LANG', 'TZ', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP']);
const windowsNames = new Set(['SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'PROGRAMFILES']);
export function localVariable(name: string): boolean {
  const key = process.platform === 'win32' ? name.toUpperCase() : name;
  return localNames.has(key) || /^LC_[A-Z_]+$/.test(key) || (process.platform === 'win32' && windowsNames.has(key));
}
export function codexWithheld(name: string): boolean {
  const upper = name.toUpperCase();
  return upper.startsWith('OPENAI_') || (upper.startsWith('CODEX_') && upper !== 'CODEX_CA_CERTIFICATE')
    || ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE'].includes(upper);
}
