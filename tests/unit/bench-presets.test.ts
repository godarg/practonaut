import test from 'node:test';
import assert from 'node:assert/strict';
import { agentEnvironment, resolveAgent, requestedBilling, requestedModelOf, vendorOf } from '../../src/bench/agents.ts';
import { configurePreset, loopback, opencodeJson, tomlValue } from '../../src/bench/presets/config.ts';
import { parseStream, recordMismatch } from '../../src/bench/presets/parser.ts';

test('local clients require a model and a numeric loopback URL and receive only the allowlist', () => {
  for (const name of ['codex-oss', 'opencode-local']) {
    const spec = resolveAgent(name);
    assert.throws(() => configurePreset(spec, 'demo', undefined, []), { code: 'bench_endpoint_required' });
    assert.throws(() => configurePreset(spec, undefined, 'http://127.0.0.1', []), { code: 'bench_model_required' });
    for (const key of ['OPENCODE_CONFIG_CONTENT', 'OPENCODE_CONFIG_DIR', 'OPENCODE_AUTH_CONTENT', 'OTHER'])
      assert.throws(() => configurePreset(spec, 'demo', 'http://127.0.0.1', [key]), { code: 'bench_keep_env_forbidden' });
    const ready = configurePreset(spec, 'models/quant+v2', 'http://127.1:8080/v1', []);
    assert.deepEqual(requestedModelOf(ready, {}), { value: 'models/quant+v2', source: 'preset-requested' });
    assert.deepEqual(requestedBilling(ready), { class: 'unknown', source: 'preset-requested' });
    assert.deepEqual(vendorOf(ready, null, requestedModelOf(ready, {})), { value: null, source: 'none' });
    assert.deepEqual(agentEnvironment(ready, { PATH: '/bin', TZ: 'UTC', HOME: 'home', OPENCODE_CONFIG_CONTENT: 'x', CODEX_API_KEY: 'x', http_proxy: 'x', NODE_OPTIONS: 'x' }).env, { PATH: '/bin', TZ: 'UTC' });
  }
  assert.equal(loopback('http://127.1:8080/v1'), 'http://127.0.0.1:8080/v1');
  assert.equal(loopback('https://[::1]:80'), 'https://[::1]:80/');
  for (const value of ['ftp://127.0.0.1', 'https://localhost', 'https://127.example', 'https://example.org','http://[::ffff:7f00:1]','http://u:p@127.0.0.1', 'http://127.0.0.1/?', 'http://127.0.0.1/#', 'http://127.0.0.1?x=y', '/v1'])
    assert.throws(() => loopback(value), { code: 'bench_endpoint_not_loopback' });
  const codex = resolveAgent('codex');
  for (const key of ['OPENAI_BASE_URL', 'codex_api_key', 'AWS_PROFILE', 'ANTHROPIC_API_KEY']) assert.throws(() => configurePreset(codex, 'gpt-test', undefined, [key]), { code: 'bench_keep_env_forbidden' });
  assert.throws(() => configurePreset(codex, 'x', 'http://127.1', []), { code: 'bench_endpoint_not_applicable' });
  for (const value of ['-m', 'a'.repeat(129), 'a\n', 'x y', '{env:X}']) assert.throws(() => configurePreset(codex, value, undefined, []), { code: 'bench_model_invalid' });
  assert.throws(() => configurePreset(resolveAgent('oracle'), 'demo', undefined, []), { code: 'bench_model_not_applicable' });
});

test('one encoder preserves TOML types and control characters and rejects substitutions in opencode JSON', () => {
  assert.equal(tomlValue('C:\\Users\\a b\\x.js'), '"C:\\\\Users\\\\a b\\\\x.js"');
  assert.equal(tomlValue('x"\n\t\0\x1f\x7f\u2028🙂'), '"x\\"\\n\\t\\u0000\\u001F\\u007F\u2028🙂"');
  assert.equal(tomlValue(['true', '[1]', '{a=1}', '']), '["true","[1]","{a=1}",""]');
  assert.equal(tomlValue({ 'a.b': true, x: 2 }), '{"a.b"=true,x=2}');
  for (const value of ['\ud800', [{ a: 'b' }], [['x']], -1, null]) assert.throws(() => tomlValue(value), { code: 'bench_client_config_unencodable' });
  for (const value of [{ x: '{env:X}' }, { x: [{ '{ ENV:X }': '' }] }, { x: '{file:a}' }]) assert.throws(() => opencodeJson(value), { code: 'bench_client_config_unencodable' });
});

test('experimental streams never attest a model or release a budget reservation', () => {
  for (const [code, reason] of [['usage_limit_reached','usage_limit'],['workspace_member_usage_limit_reached','usage_limit'],['rate_limit_reached','usage_limit'],['quota_exceeded','usage_limit'],['usage_not_included','usage_limit'],['429','usage_limit'],['401','auth'],['403','auth'],['workspace_owner_credits_depleted','auth'],['login_expired','auth'],['500','api_error'],['server_overloaded','api_error'],['ECONNREFUSED','api_error']] as const) {
    const parsed = parseStream('codex', 'bad\n{"type":"item.completed","item":{"type":"agent_message"}}\n'+JSON.stringify({ type: 'turn.failed', error: { code } }), ['observe']);
    assert.equal(parsed.failure?.reason, reason); assert.equal(parsed.failure.code, code);
    assert.equal(parsed.failure.beforeModelWork, null); assert.equal(parsed.skipped, 1);
  }
  assert.equal(parseStream('codex', '{"type":"error","code":413}', []).failure, null);
  assert.equal(parseStream('codex', '{"type":"item.started","item":{"type":"mcp_tool_call","server":"practonaut","tool":"observe"}}', ['observe']).outside, false);
  assert.equal(parseStream('codex', '{"type":"item.completed","item":{"type":"command_execution"}}', []).outside, true);
  assert.equal(parseStream('opencode', '{"type":"tool_use","part":{"tool":"practonaut_other"}}', ['observe']).outside, true);
  assert.equal(parseStream('opencode', '{"type":"error","error":{"data":{"statusCode":429}}}', []).failure?.reason, 'usage_limit');
  assert.equal(recordMismatch('codex', '{"type":"session_meta","payload":{"model_provider":"external"}}'), true);
  assert.equal(recordMismatch('opencode', '{"messages":[{"info":{"providerID":"practonaut-loopback"}}]}'), false);
  assert.equal(recordMismatch('opencode', '{"messages":[{"info":{"providerID":"external"}}]}'), true);
});
