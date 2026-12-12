// A run that cannot show what the model can do is an infra_error, not a model failure (PADR-0040,
// second review B-A): the claude-code preset through the real CLI and runner with a stand-in `claude`
// that hits a subscription usage limit, an API error, ends without a tool call, or fails on its own
// (error_max_turns, another agent error: those stay agent_failed and are judged). --stop-on-infra
// stops at the first infra_error with a partial report naming the tasks to resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeClaude } from '../support/fake-claude.ts';

const CLI = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
type Json = Record<string, any>;
const benchRoot = (): string => join(process.env.PRACTONAUT_HOME!, 'bench');

test('usage limits, API errors and silent ends are infra_error and unjudged; the agent\'s own failures stay agent_failed; --stop-on-infra stops and names the rest', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(realpathSync(tmpdir()), 'pn-bench-infra-'));
  try {
    const bin = join(dir, 'bin'); await mkdir(bin); await fakeClaude(bin);
    const pathKey = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
    const bench = async (mode: Record<string, string>, ...args: string[]) => {
      const before = new Set(await readdir(benchRoot()).catch(() => [] as string[]));
      const result = spawnSync(process.execPath, [CLI, 'bench', '--agent', 'claude-code', '--mirror', 'off', '--timeout', '60', ...args], { encoding: 'utf8', env: { ...process.env, [pathKey]: bin + delimiter + (process.env[pathKey] ?? ''), PN_FAKE_MODEL: 'claude-opus-5-5', ...mode } });
      const created = (await readdir(benchRoot())).filter(name => !before.has(name));
      assert.equal(created.length, 1, result.stderr);
      const path = join(benchRoot(), created[0]!, 'report.json');
      return { result, path, report: JSON.parse(await readFile(path, 'utf8')) as Json };
    };
    const one = async (mode: string) => { const { result, report, path } = await bench({ PN_FAKE_MODE: mode }, '--tasks', 'connect'); assert.equal(result.status, 0, result.stderr); return { run: report.runs[0] as Json, path }; };
    // Expected classes, by hand from the stand-in's behaviour.
    for (const [mode, note] of [['usage-limit', /the client reported a usage or rate limit/], ['api-error', /the client reported an API error/], ['login-expired', /the client reported an authentication or billing error/], ['silent-crash', /the agent ended \(agent_failed\) without a single tool call/]] as const) {
      const { run, path } = await one(mode);
      assert.equal(run.status, 'infra_error', mode); assert.match(run.note, note, mode);
      assert.equal(run.checker, null, `${mode}: not judged`); assert.equal(run.artifacts, undefined);
      assert.equal(run.pass, false);
      const verified = spawnSync(process.execPath, [CLI, 'report', path, '--verify'], { encoding: 'utf8' });
      assert.equal(verified.status, 0, verified.stderr);
    }
    for (const mode of ['max-turns', 'agent-error', 'too-long']) {
      const { run } = await one(mode);
      assert.equal(run.status, 'agent_failed', mode); assert.notEqual(run.checker, null, `${mode}: judged`);
      assert.equal(run.toolCalls.observe >= 1, true);
    }
    // The init event's Claude Code version is recorded per run.
    const observed = await one('observe');
    assert.equal(observed.run.client.version, '2.1.0');
    // A report relabelled to another model without the agent's own output is refused by --verify.
    const relabelled = join(dir, 'relabelled'); await cp(join(observed.path, '..'), relabelled, { recursive: true });
    const value = JSON.parse(await readFile(join(relabelled, 'report.json'), 'utf8')) as Json;
    value.agent.model = 'claude-haiku-5-5'; value.runs[0].client.model = 'claude-haiku-5-5';
    await writeFile(join(relabelled, 'report.json'), JSON.stringify(value));
    const refused = spawnSync(process.execPath, [CLI, 'report', join(relabelled, 'report.json'), '--verify'], { encoding: 'utf8' });
    assert.equal(refused.status, 2); assert.match(refused.stderr, /run connect-s1-r1: the report names model claude-haiku-5-5, but the agent's own output names claude-opus-5-5/);

    // --stop-on-infra: the first start observes, the second hits the limit; the bench stops there.
    const state = join(dir, 'state'); await mkdir(state);
    const stopped = await bench({ PN_FAKE_LIMIT_AFTER: '1', PN_FAKE_STATE: state }, '--tasks', 'connect,restyle-flow,insert-between', '--stop-on-infra');
    assert.equal(stopped.result.status, 75, stopped.result.stderr);
    assert.deepEqual(stopped.report.runs.map((run: Json) => run.status), ['completed', 'infra_error']);
    assert.deepEqual(stopped.report.interrupted, { plannedRuns: 3, stopped: { run: 'restyle-flow-s1-r1', remaining: ['restyle-flow', 'insert-between'] } });
    assert.match(stopped.result.stdout, /Stopped after run restyle-flow-s1-r1: the client reported a usage or rate limit .*--tasks restyle-flow,insert-between/s);
    assert.equal(spawnSync(process.execPath, [CLI, 'report', stopped.path, '--verify'], { encoding: 'utf8' }).status, 0);
    const partial = await bench({ PN_FAKE_MODE: 'usage-limit' }, '--tasks', 'connect,restyle-flow', '--stop-on-infra', '--json');
    assert.equal(partial.result.status, 75, partial.result.stderr);
    const receipt = JSON.parse(partial.result.stdout);
    assert.deepEqual(receipt.interrupted, { plannedRuns: 2, stopped: { run: 'connect-s1-r1', remaining: ['connect', 'restyle-flow'] } });
    assert.equal(receipt.summary.infraErrors, 1);
    assert.equal(receipt.summary.judged, 0);
    assert.equal(receipt.agentFailures, 0);
    const failed = await bench({ PN_FAKE_MODE: 'agent-error' }, '--tasks', 'connect', '--fail-on-agent-error', '--json');
    assert.equal(failed.result.status, 2, failed.result.stderr);
    const failure = JSON.parse(failed.result.stdout);
    assert.equal(failure.summary.infraErrors, 0);
    assert.equal(failure.agentFailures, 1);
    // Without it every later run is an infra_error too, and the bench completes.
    await rm(join(state, 'starts'));
    const all = await bench({ PN_FAKE_LIMIT_AFTER: '1', PN_FAKE_STATE: state }, '--tasks', 'connect,restyle-flow,insert-between');
    assert.equal(all.result.status, 0);
    assert.deepEqual(all.report.runs.map((run: Json) => run.status), ['completed', 'infra_error', 'infra_error']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// The bundled oracle needs no reference preflight. The first scoring process reads the session,
// the second reads the native export. Delay just that process past its real wall limit.
for (const [phase, start] of [['session', 1], ['native', 2]] as const) {
  test(`live checker: a ${phase} timeout identifies the phase and leaves the run unjudged without retry`, async () => {
    const dir = await mkdtemp(join(realpathSync(tmpdir()), 'pn-bench-stall-'));
    try {
      const starts = join(dir, 'starts'); await mkdir(starts);
      const hook = new URL('../support/stall-checker.ts', import.meta.url).href;
      const out = join(dir, 'report.json');
      const result = spawnSync(process.execPath, [CLI, '--lang', 'en', 'bench', '--agent', 'oracle', '--tasks', 'connect,decision',
        '--mirror', 'required', '--stop-on-infra', '--out', out, '--json'], {
        encoding: 'utf8', env: { ...process.env, PN_STALL_DIR: starts, PN_STALL_AT: String(start),
          NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${hook}`].filter(Boolean).join(' ') },
      });
      assert.equal(result.status, 75, result.stderr);
      assert.match(result.stderr, /connect-s1-r1 +not judged .*\[infra_error\] +checker_timeout/);
      assert.equal((await readdir(starts)).length, start, 'no extra checker start after the stall');
      const receipt = JSON.parse(result.stdout);
      assert.deepEqual([receipt.summary.judged, receipt.summary.infraErrors, receipt.agentFailures], [0, 1, 0]);
      const { runs } = JSON.parse(await readFile(out, 'utf8'));
      assert.equal(runs.length, 1);
      const [run] = runs;
      assert.deepEqual([run.status, run.pass, run.checker, run.artifacts], ['infra_error', false, null, undefined]);
      assert.equal(run.note, `checker_timeout: [${phase}] checker exceeded 10 s wall limit`);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}

// An empty but successfully submitted solution is judged. A client that dies before its first
// tool call is not. Both count as not passed, but only one has a failing verdict.
for (const [language, unjudged] of [['en', 'not judged'], ['de', 'nicht bewertet']] as const) {
  for (const json of [false, true]) {
    test(`live progress in ${language} (${json ? 'JSON' : 'table'}) distinguishes a missing verdict from a judged failure`, () => {
      for (const exit of [0, 1]) {
        const agent = `${JSON.stringify(process.execPath)} -e "process.exit(${exit})" {mcp_config}`;
        const result = spawnSync(process.execPath, [CLI, '--lang', language, 'bench', '--agent', agent, '--tasks', 'connect',
          '--mirror', 'off', ...(json ? ['--json'] : [])], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        const lines = result.stderr.split(/\r?\n/).filter(line => line.includes('connect-s1-r1'));
        assert.equal(lines.length, 1, result.stderr);
        const line = lines[0]!;
        if (exit === 1) {
          assert.doesNotMatch(line, /\bFAIL\b/);
          assert.ok(line.includes(unjudged), line);
          assert.match(line, /\[infra_error\].*without a single tool call/);
        } else {
          assert.match(line, /\bFAIL\b/);
          assert.doesNotMatch(line, /\[infra_error\]/);
        }
        if (json) {
          const { summary, agentFailures } = JSON.parse(result.stdout);
          assert.deepEqual([summary.passed, summary.judged, summary.infraErrors, agentFailures], [0, 1 - exit, exit, 0]);
        } else {
          assert.match(result.stdout, exit === 1 ? /^\? connect-s1-r1 /m : /^✗ connect-s1-r1 /m);
        }
      }
    });
  }
}
