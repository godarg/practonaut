// The client boundary uses private stand-ins. They start the actual attach-mode bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeCodex } from '../support/fake-codex.ts';
import { fakeOpencode } from '../support/fake-opencode.ts';
import { BENCH_PROMPT } from '../../src/bench/agents.ts';

const CLI = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const localUrl = 'http://127.0.0.1:8080/v1';
async function workspace() {
  const root = await mkdtemp(join(realpathSync(tmpdir()), 'pn presets '));
  const bin = join(root, 'bin'), home = join(root, 'data'), login = join(home, 'clients', 'codex');
  await mkdir(bin); await mkdir(login, { recursive: true, mode: 0o700 });
  const auth = join(login, 'auth.json');
  await writeFile(auth, 'fixture', { mode: 0o600 });
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', env: {
    PATH: bin, PRACTONAUT_HOME: home, OPENCODE_CONFIG_CONTENT: 'planted', OPENAI_BASE_URL: 'planted', CODEX_API_KEY: 'planted',
    ...(process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT, COMSPEC: process.env.COMSPEC } : {}),
  } });
  const bench = (agent: string, ...args: string[]) => cli('bench', '--agent', agent, '--model', 'test+v1', '--mirror', 'off', '--tasks', 'connect', '--junit', join(root, 'report.xml'),
    ...(agent === 'codex' ? [] : ['--endpoint', localUrl]), ...args);
  const log = async () => (await readFile(join(bin,'log'),'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const close = async () => {
    // Restore only the private fixture's read-only config dirs before recursive cleanup.
    for (const dir of await readdir(join(home, 'bench')).catch(() => [] as string[])) {
      for (const run of await readdir(join(home, 'bench', dir)))
        await chmod(join(home, 'bench', dir, run, 'client','xdg-config','opencode'), 0o700).catch(() => {});
    }
    await rm(root,{recursive:true,force:true});
  };
  return { root, bin, home, auth, login, cli, bench, log, close };
}

for (const name of ['codex', 'codex-oss', 'opencode-local']) test(name + ': one prompt, observe through the bridge, conservative evidence and re-verification', async () => {
  const p = await workspace();
  try {
    if (name === 'opencode-local') await fakeOpencode(p.bin);
    else await fakeCodex(p.bin);
    const b = p.bench(name);
    assert.equal(b.status, 0, b.stderr);
    assert.match(b.stderr, /bench_unsealed.*OS user.*reference solutions.*MCP/);
    assert.ok(b.stderr.indexOf('bench_unsealed') < b.stderr.indexOf('practonaut bench: 1 run'), b.stderr);
    assert.match(b.stdout, /Experimental parser/);
    assert.match(b.stdout, /Requested model \(unverified\) “test\+v1”/);
    assert.match(b.stdout, /Tool isolation unverified/);
    assert.match(await readFile(join(p.root,'report.xml'), 'utf8'), /practonaut.parser.status" value="experimental parser"/);
    const events = await p.log(), start = events.find(x => x.started);
    assert.equal(start.prompt.trim(), BENCH_PROMPT);
    assert.ok(!start.args.includes(BENCH_PROMPT));
    assert.ok(!start.names.includes('CODEX_API_KEY') && !start.names.includes('OPENAI_BASE_URL'));
    if (name !== 'codex') assert.ok(!start.names.includes('OPENCODE_CONFIG_CONTENT'));
    if (name === 'opencode-local') {
      const file = events.find(e => e.config);
      assert.equal(file.config.provider['practonaut-loopback'].options.baseURL, localUrl);
      assert.equal(file.config.permission['*'],'deny');
      assert.equal(file.config.permission.practonaut_observe,'allow');
      if (process.platform !== 'win32') assert.equal(file.mode, 0o500);
      assert.equal(events.at(-1).mcp, false);
    } else {
      assert.ok(start.args.includes('shell_tool') && start.args.includes('image_generation'));
      assert.ok(!start.args.includes('--oss'));
      assert.equal(start.args.includes('--ephemeral'), name === 'codex');
      assert.equal(start.args.includes('forced_login_method="chatgpt"'), name === 'codex');
      assert.ok(start.args.includes('model_providers.' + (name === 'codex' ? 'openai' : 'practonaut-loopback') + '.request_max_retries=0'));
    }
    const root = join(p.home, 'bench');
    const folder = join(root, (await readdir(root))[0]!);
    const report = join(folder, 'report.json');
    const data = JSON.parse(await readFile(report, 'utf8'));
    assert.equal(data.runs[0].toolCalls.observe, 2, 'one bridge startup read and one agent observation');
    assert.equal(data.runs[0].isolation.evidence, 'no-evidence');
    assert.equal(data.agent.billing.class, name === 'codex' ? 'subscription' : 'unknown');
    assert.equal(data.agent.requestedModel.value, 'test+v1');
    assert.equal(data.agent.model, null);
    assert.equal(data.agent.clientVersion.source, 'preset-requested');
    assert.equal((await readdir(folder, {recursive:true})).some(file => file.endsWith('auth.json')), false);
    const page = join(p.root, 'report.html');
    const verified = p.cli('report', report, '--verify', '--html', page);
    assert.equal(verified.status, 0, verified.stderr);
    const html = await readFile(page, 'utf8');
    assert.match(html, /95\u00a0%\u00a0interval\u00a00–\u206080\u00a0%/);
    assert.match(html, /Tool isolation unverified/);
    assert.match(html, /separate checker judges the task/);
    assert.match(html, /ran under the same OS account as <span class="name">Practonaut<\/span>/);
    assert.match(html, /<dt>Requested model \(unverified\)<\/dt><dd class="model-value"><code class="id">test\+v1<\/code><\/dd>/);
  } finally { await p.close(); }
});

test('invalid choices and an unsafe login are rejected before starting a client', async () => {
  const p = await workspace();
  try {
    await fakeCodex(p.bin); await fakeOpencode(p.bin);
    const rejected = (code: string, agent: string, ...args: string[]) => {
      const result = p.bench(agent, ...args);
      assert.equal(result.status, 2, result.stderr);
      assert.ok(result.stderr.includes(code), result.stderr);
    };
    const remote = p.cli('bench', '--agent', 'opencode-local', '--model', 'test', '--endpoint', 'https://example.invalid', '--tasks', 'connect', '--mirror', 'off', '--json');
    assert.equal(remote.status, 2, remote.stderr);
    assert.equal(JSON.parse(remote.stderr).error.code, 'bench_endpoint_not_loopback');
    rejected('bench_keep_env_forbidden', 'opencode-local', '--keep-env', 'OPENCODE_CONFIG_CONTENT');
    rejected('bench_keep_env_forbidden', 'codex', '--keep-env', 'CODEX_API_KEY');
    for (const name of ['.env', 'AGENTS.md', 'config.toml']) {
      const path = join(p.login, name);
      await writeFile(path, 'fixture');
      rejected('bench_client_home_unexpected', 'codex');
      await rm(path);
    }
    await rm(p.auth);
    rejected('bench_client_login_missing', 'codex');
    if (process.platform !== 'win32') {
      await symlink(join(p.bin,'codex'), p.auth);
      rejected('bench_client_home_unsafe', 'codex');
    }
    await assert.rejects(p.log(), { code: 'ENOENT' });
  } finally { await p.close(); }
});

for (const [mode, code] of [['key-unknown', 'bench_client_key_unknown'], ['literal-fallback','bench_client_config_mismatch'], ['broken-shim','bench_client_unavailable']] as const)
  test(mode + ': no session after a failed probe', async () => {
    const p = await workspace();
    try {
      await fakeCodex(p.bin, mode);
      const result = p.bench('codex-oss');
      assert.equal(result.status, 2, result.stderr);
      assert.ok(result.stderr.includes(code), result.stderr);
      await assert.rejects(p.log(), { code: 'ENOENT' });
    } finally { await p.close(); }
  });

for (const [agent, mode, reason, code] of [
  ['codex-oss','usage-limit','usage_limit','usage_limit_reached'],
  ['codex','partial-then-auth','auth','401'],
  ['opencode-local','login-expired','auth','login_expired'],
  ['opencode-local','api-error','api_error','server_overloaded'],
  ['opencode-local','silent-crash','no_tool_call',null],
  ['opencode-local','too-long',null,null],
  ['opencode-local','agent-error',null,null],
  ['opencode-local','tool-outside',null,null],
  ['codex-oss','tool-outside',null,null],
  ['codex-oss','provider-mismatch','runner',null],
  ['opencode-local','provider-mismatch','runner',null],
  ['opencode-local','bad-session',null,null],
  ['opencode-local','no-record',null,null],
] as const) test(agent + ': ' + mode, async () => {
  const p = await workspace();
  try {
    if (agent === 'opencode-local') await fakeOpencode(p.bin, mode);
    else await fakeCodex(p.bin, mode);
    const stops = reason !== null && agent !== 'codex';
    const result = p.bench(agent, ...(stops ? ['--repeats', '2'] : []));
    assert.equal(result.status, stops ? 75 : 0, result.stderr);
    const root = join(p.home, 'bench');
    const report = join(root, (await readdir(root))[0]!, 'report.json');
    const data = JSON.parse(await readFile(report, 'utf8'));
    const events = await p.log();
    assert.equal(data.runs.length, 1);
    assert.equal(events.filter(x => x.started).length, 1);
    const run = data.runs[0];
    assert.equal(run.status, reason ? 'infra_error' : ['too-long','agent-error'].includes(mode) ? 'agent_failed' : 'completed');
    assert.equal(run.isolation.evidence, mode === 'tool-outside' ? 'tool-outside-servers' : 'no-evidence');
    if (reason) {
      assert.equal(run.checker, null);
      assert.equal(run.failure.reason, reason);
      assert.equal(run.failure.code, code);
      assert.equal(run.failure.beforeModelWork, null);
    }
    if (stops) assert.equal(data.interrupted.stopped.run, run.id);
    if (mode === 'bad-session') assert.ok(!events.some(x => x.exported));
    if (mode === 'provider-mismatch') {
      assert.match(run.note, /^bench_local_provider_mismatch/);
      assert.ok(!(await readdir(join(dirname(report), run.id))).includes('checker.json'), 'recovery must not promote a mismatched run');
    }
    const verified = p.cli('report', report, '--verify');
    assert.equal(verified.status, 0, verified.stderr);
  } finally { await p.close(); }
});

test('a refused preset records the infrastructure error before discarding its empty bench', async () => {
  const p = await workspace();
  try {
    await fakeCodex(p.bin, 'key-unknown');
    const script = `
      import { commandBench } from ${JSON.stringify(new URL('../../src/cli/bench.ts', import.meta.url).href)};
      const events = [];
      const guard = {
        async start(request) { events.push([request.model,request.requested]); return 7; },
        async end(handle,run) { events.push([handle,run.status,run.pass,run.checker]); }
      };
      try {
        await commandBench(['--agent','codex-oss','--model','test+v1','--endpoint','${localUrl}','--tasks','connect','--mirror','off'], { guard });
      } catch (error) { events.push(error.code); }
      console.log(JSON.stringify(events));
    `;
    const child = spawnSync(process.execPath, ['--input-type=module','-e',script], { cwd: p.root, encoding: 'utf8',
      env: { PATH: p.bin, PRACTONAUT_HOME: p.home, ...(process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT, COMSPEC: process.env.COMSPEC } : {}) } });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), [['test+v1','unknown'],[7,'infra_error',false,null],'bench_client_key_unknown']);
    assert.deepEqual(await readdir(join(p.home,'bench')), []);
    await assert.rejects(p.log(), { code: 'ENOENT' });
  } finally { await p.close(); }
});

for (const [agent, mode, status] of [
  ['codex', 'observe', 'completed'],
  ['codex-oss', 'observe', 'completed'],
  ['opencode-local', 'agent-error', 'agent_failed'],
  ['codex-oss', 'provider-mismatch', 'infra_error'],
] as const) test(agent + ': JSON receipt and recovery preserve ' + status + ' without another client', async () => {
  const p = await workspace();
  try {
    if (agent === 'opencode-local') await fakeOpencode(p.bin, mode);
    else await fakeCodex(p.bin, mode);
    const first = p.bench(agent, '--json');
    assert.equal(first.status, status === 'infra_error' ? 75 : 0, first.stderr);
    const receipt = JSON.parse(first.stdout);
    assert.equal(receipt.verification.level, 'consistency-checked');
    assert.deepEqual(receipt.resume.remaining, status === 'infra_error' ? ['excalidraw/connect'] : []);
    const root = join(p.home, 'bench'), folder = join(root, (await readdir(root))[0]!);
    const report = join(folder, 'report.json');
    const original = JSON.parse(await readFile(report, 'utf8'));
    assert.equal(original.runs[0].status, status);
    const events = await p.log();
    await rm(report);
    const result = p.bench(agent, '--recover', folder, '--json');
    assert.equal(result.status, 0, result.stderr);
    const recovered = JSON.parse(await readFile(report, 'utf8'));
    assert.equal(recovered.runs[0].status, status);
    assert.equal(recovered.runs[0].pass, false);
    assert.deepEqual(recovered.runs[0].checker, original.runs[0].checker);
    assert.equal(recovered.agent.requestedModel.value, null);
    assert.equal(recovered.agent.clientVersion.value, null);
    const second = JSON.parse(result.stdout);
    assert.equal(second.verification.level, 're-verified');
    assert.deepEqual(second.resume, receipt.resume);
    assert.equal(second.agentFailures, status === 'agent_failed' ? 1 : 0);
    assert.deepEqual(await p.log(), events);
  } finally { await p.close(); }
});

test('recovery refuses a missing, changed, unsafe or misattributed preset process record', async () => {
  const p = await workspace();
  try {
    await fakeCodex(p.bin);
    const first = p.bench('codex-oss', '--json');
    assert.equal(first.status, 0, first.stderr);
    const root = join(p.home, 'bench'), folder = join(root, (await readdir(root))[0]!);
    const report = join(folder, 'report.json');
    const run = JSON.parse(await readFile(report, 'utf8')).runs[0];
    const record = join(folder, run.id, 'preset-exit');
    const saved = await readFile(record, 'utf8');
    assert.match(saved, /^completed [a-f0-9]{64}\n$/);
    const events = await p.log();
    await rm(report);
    const refuses = async (agent = 'codex-oss') => {
      const result = p.bench(agent, '--recover', folder, '--json');
      assert.notEqual(result.status, 0, result.stderr);
      assert.match(JSON.parse(result.stderr).error.message, /preset-exit/);
      assert.equal((await readdir(folder)).includes('report.json'), false);
    };
    await refuses('codex');
    await writeFile(record, saved.replace('completed', 'agent_failed'));
    await refuses();
    await rm(record);
    await refuses();
    if (process.platform !== 'win32') {
      const copy = join(p.root, 'copy');
      await writeFile(copy, saved, { mode: 0o600 });
      await symlink(copy, record);
      await refuses();
    }
    assert.deepEqual(await p.log(), events);
  } finally { await p.close(); }
});
