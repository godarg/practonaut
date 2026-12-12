/** Per-run client configuration. No credentials in run folders or argument values. */
import { chmod, lstat, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ensurePrivateDirectory, isPrivateFile } from '../../platform/private-fs.ts';
import { cliText } from '../../cli/messages.ts';
import { safeText } from '../../cli/output.ts';
import type { AgentSpec } from '../agents.ts';
import type { McpServerEntry } from '../mcp-client.ts';
import { definitionOf } from './registry.ts';
import { opencodeJson, refuse } from './config.ts';
import { binaryPath, checkMcp, featuresAndKeys, overrides, versionOf, type Config, type ProcessContext } from './probes.ts';

const LOCAL = 'practonaut-loopback';
const DISABLED = ['PROJECT_CONFIG', 'CLAUDE_CODE', 'EXTERNAL_SKILLS', 'DEFAULT_PLUGINS', 'MODELS_FETCH', 'AUTOUPDATE', 'SHARE', 'LSP_DOWNLOAD'];
const CODEX_FILES = /^((auth|version|models_cache)\.json|\.personality_migration|(?:logs?|tmp|sessions|shell_snapshots|archived_sessions|sqlite|cache)|(?:logs|state)_\d+\.sqlite(?:-shm|-wal)?)$/;
export async function checkLogin(home: string): Promise<void> {
  try {
    await ensurePrivateDirectory(home);
    const auth = await lstat(join(home, 'auth.json')).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (auth && !isPrivateFile(auth)) refuse('bench_client_home_unsafe');
    const entries = await readdir(home, { withFileTypes: true });
    const unexpected = entries.filter(entry => !CODEX_FILES.test(entry.name) || entry.isSymbolicLink());
    if (unexpected.length) refuse('bench_client_home_unexpected', unexpected.slice(0, 5).map(entry => safeText(entry.name)).join(', '));
    if (!auth) {
      const directory = safeText(home);
      const setHome = process.platform === 'win32'
        ? "$env:CODEX_HOME='" + directory.replaceAll("'", "''") + "'\n"
        : "CODEX_HOME='" + directory.replaceAll("'", "'\\''") + "' ";
      refuse('bench_client_login_missing', setHome + "codex login -c 'cli_auth_credentials_store=\"file\"'");
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'RuntimeError') throw error;
    refuse('bench_client_home_unsafe');
  }
}

export interface Installation { binary: string; version: string; features: string[] }
export interface Launch {
  argv: string[];
  context: ProcessContext;
  installation: Installation;
  clientDir: string;
  exportConfig?: string;
}
interface Inputs {
  agent: AgentSpec; run: string; data: string; env: NodeJS.ProcessEnv;
  entry: McpServerEntry; tools: readonly string[]; argv: string[];
  signal?: AbortSignal; kill: ProcessContext['kill']; previous?: Installation;
}

function codexSettings(endpoint: string | undefined): Config {
  const provider = endpoint ? LOCAL : 'openai';
  return {
    ...(endpoint ? { ['model_providers.' + LOCAL]: { name: 'Practonaut loopback', base_url: endpoint, wire_api: 'responses', requires_openai_auth: false } }
      : { forced_login_method: 'chatgpt', cli_auth_credentials_store: 'file' }),
    approval_policy: 'never', model_provider: provider, web_search: 'disabled', project_doc_max_bytes: 0,
    project_root_markers: [], check_for_update_on_startup: false, 'analytics.enabled': false,
    'feedback.enabled': false, 'otel.exporter': 'none', 'otel.trace_exporter': 'none',
    'shell_environment_policy.inherit': 'core', 'mcp_servers.practonaut.default_tools_approval_mode': 'approve',
    ['model_providers.' + provider + '.request_max_retries']: 0,
    ['model_providers.' + provider + '.stream_max_retries']: 0,
    ['model_providers.' + provider + '.stream_idle_timeout_ms']: 60_000,
  };
}
async function localHome(env: NodeJS.ProcessEnv, client: string): Promise<void> {
  const home = join(client, 'home');
  await mkdir(home, { mode: 0o700 });
  env.HOME = home;
  if (process.platform === 'win32') { env.USERPROFILE = home; env.APPDATA = home; env.LOCALAPPDATA = home; }
  for (const suffix of ['CONFIG', 'DATA', 'STATE', 'CACHE']) {
    const path = join(client, 'xdg-' + suffix.toLowerCase());
    await mkdir(path, { mode: 0o700 });
    env['XDG_' + suffix + '_HOME'] = path;
  }
  env.NO_PROXY = env.no_proxy = '127.0.0.1,127.0.0.0/8,::1,[::1]';
}

export async function prepareClient(input: Inputs): Promise<Launch> {
  const { agent, run, entry, tools, env } = input;
  const def = definitionOf(agent);
  if (!def || agent.kind !== 'preset') throw new TypeError('expected a registered preset');
  const clientDir = join(run, 'client');
  await mkdir(clientDir, { mode: 0o700 });
  if (def.environment !== 'claude') env.GIT_CEILING_DIRECTORIES = run;
  if (def.environment === 'local') {
    if (!agent.endpoint) refuse('bench_endpoint_required');
    if (!agent.model) refuse('bench_model_required');
    await localHome(env, clientDir);
  }
  let exportConfig: string | undefined;
  if (def.client === 'codex') {
    env.CODEX_HOME = def.environment === 'local' ? join(clientDir, 'codex-home') : join(input.data, 'clients', 'codex');
    if (def.environment === 'local') await mkdir(env.CODEX_HOME, { mode: 0o700 });
    else await checkLogin(env.CODEX_HOME);
  } else if (def.client === 'opencode') {
    const config = {
      enabled_providers: [LOCAL],
      provider: { [LOCAL]: { npm: '@ai-sdk/openai-compatible', options: { baseURL: agent.endpoint }, models: { [agent.model!]: { name: agent.model } } } },
      model: LOCAL + '/' + agent.model, small_model: LOCAL + '/' + agent.model,
      permission: { '*': 'deny', ...Object.fromEntries(tools.map(tool => [def.toolName('practonaut', tool), 'allow'])) },
      share: 'disabled', autoupdate: false, instructions: [], plugin: [],
    };
    exportConfig = opencodeJson(config);
    const json = opencodeJson({ ...config, mcp: { practonaut: { type: 'local', command: [entry.command, ...entry.args], environment: entry.env } } });
    env.OPENCODE_CONFIG = join(clientDir, 'opencode.json');
    await writeFile(env.OPENCODE_CONFIG, json, { flag: 'wx', mode: 0o400 });
    const settings = join(env.XDG_CONFIG_HOME!, 'opencode');
    await mkdir(settings, { mode: 0o500 });
    await chmod(settings, 0o500);
    for (const key of DISABLED) env['OPENCODE_DISABLE_' + key] = '1';
  }
  const cwd = join(clientDir, 'probe');
  await mkdir(cwd, { mode: 0o700 });
  const binary = input.previous?.binary ?? await binaryPath(def.command[0]!, env);
  const context: ProcessContext = { cwd, env, binary, kill: input.kill, ...(input.signal ? { signal: input.signal } : {}) };
  const version = input.previous?.version ?? await versionOf(context);
  if (!input.previous && version !== def.knownVersion) process.stderr.write(cliText('bench_client_version', { detail: version }) + '\n');
  let features = input.previous?.features ?? [];
  let argv = [binary, ...input.argv.slice(1)];
  if (def.client === 'codex') {
    const settings = codexSettings(agent.endpoint);
    if (!input.previous) features = await featuresAndKeys(context, settings);
    const config = overrides({ ...settings, 'mcp_servers.practonaut.command': entry.command,
      'mcp_servers.practonaut.args': entry.args, 'mcp_servers.practonaut.env': entry.env ?? {} });
    await checkMcp(context, config, entry);
    if (def.environment === 'codex') await checkLogin(env.CODEX_HOME!);
    argv = [...argv, ...features, ...config, ...(agent.model ? ['-m', agent.model] : []), '-'];
  }
  if (def.client === 'opencode') argv.push('-m', LOCAL + '/' + agent.model);
  return { argv, context, clientDir, installation: { binary, version, features }, ...(exportConfig ? { exportConfig } : {}) };
}
