/** A private executable with an embedded test mode: the local presets deliberately drop PN_FAKE_*. */
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function fakePreset(bin: string, binary: 'codex' | 'opencode', mode: string): Promise<void> {
  const script = join(bin, binary + '.mjs');
  const bridge = new URL('../../src/bench/mcp-client.ts', import.meta.url).href;
  await writeFile(script, `import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const mode = ${JSON.stringify(mode)}, bin = ${JSON.stringify(bin)}, binary = ${JSON.stringify(binary)};
const args = process.argv.slice(2);
const emit = data => console.log(JSON.stringify(data));
const log = data => appendFileSync(join(bin, 'log'), JSON.stringify(data) + '\\n');
if (args[0] === '--version') {
  if (mode === 'broken-shim') process.exit(1);
  console.log(binary === 'codex' ? 'codex-cli 0.159.2' : '1.4.11'); process.exit();
}
if (args[0] === 'features') { console.log('shell_tool stable true\\nimage_generation stable true\\nother stable false'); process.exit(); }
let server;
const provider = mode === 'provider-mismatch' ? 'external' : 'practonaut-loopback';
if (binary === 'codex') {
  const entries = args.flatMap((arg, i) => arg === '-c' ? [args[i+1]] : []);
  if (entries.length === 1) {
    if (mode === 'key-unknown') process.exit(0);
    console.error('invalid type for ' + entries[0].split('=')[0]); process.exit(2);
  }
  const value = key => entries.find(item => item.startsWith('mcp_servers.practonaut.' + key + '=')).split('=').slice(1).join('=');
  const env = JSON.parse(value('env').replace('{PRACTONAUT_HOME=', '{"PRACTONAUT_HOME":'));
  server = { command: JSON.parse(value('command')), args: JSON.parse(value('args')), env };
  if (args.includes('get')) { emit({ transport: mode === 'literal-fallback' ? 'literal' : server }); process.exit(); }
  emit({ type: 'thread.started', thread_id: 'test-thread' });
  if (!args.includes('--ephemeral') && mode !== 'no-record' && entries.includes('model_provider="practonaut-loopback"')) {
    const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '10', '21'); mkdirSync(dir, {recursive:true});
    writeFileSync(join(dir,'rollout-test-thread.jsonl'),JSON.stringify({ type: 'session_meta', payload: { model_provider: provider } }));
  }
} else {
  const config = JSON.parse(readFileSync(process.env.OPENCODE_CONFIG, 'utf8'));
  if (args[0] === 'export') {
    log({ exported: args[1], mcp: !!config.mcp });
    if (mode === 'no-record') process.exit(1);
    emit({ messages:[{ info: { providerID: provider } }] }); process.exit();
  }
  const mcp = config.mcp.practonaut;
  server = { command: mcp.command[0], args: mcp.command.slice(1), env: mcp.environment };
  emit({ type:'step_start', sessionID: mode === 'bad-session' ? '--flag' : 'ses_local1' });
  log({ config, mode: statSync(join(process.env.XDG_CONFIG_HOME, 'opencode')).mode & 511 });
}
const prompt = readFileSync(0,'utf8');
log({ args, names: Object.keys(process.env), prompt, started: true });
if (mode === 'silent-crash') process.exit(3);
if (mode === 'partial-then-auth') emit({ type:'item.completed', item: {type:'agent_message'} });
const code = { 'usage-limit':'usage_limit_reached','login-expired':'login_expired','api-error':'server_overloaded','partial-then-auth':'401' }[mode];
if (code) { emit({ type:'error', error:{code} });process.exit(1); }
const { StdioMcpClient } = await import(${JSON.stringify(bridge)});
const client = await StdioMcpClient.start(server, {cwd:process.cwd(),env:process.env});
await client.call('observe',{});
await client.close();
if (mode === 'tool-outside') emit(binary === 'codex' ? {type:'item.completed',item:{type:'command_execution'}} : {type:'tool_use',part:{tool:'bash'}});
if (mode === 'too-long') emit({ type:'error',error:{code:413} });
if (mode === 'agent-error' || mode === 'too-long') process.exit(1);
`);
  if (process.platform === 'win32') await writeFile(join(bin, binary + '.cmd'), `@"${process.execPath}" "${script}" %*\r\n`);
  else {
    await writeFile(join(bin, binary), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    await chmod(join(bin, binary), 0o755);
  }
}
