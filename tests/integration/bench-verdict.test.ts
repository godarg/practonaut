import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateJunit } from '../support/junit-xsd.ts';

const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const agent = fileURLToPath(new URL('../support/bench-agent.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
const bench = ['bench', '--tasks', 'excalidraw/connect', '--seed-list', '1', '--mirror', 'off'];
const read = (file: string) => readFile(file, 'utf8');

test('the documented grader matches one exact grid after a real bench and independent recheck', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-verdict-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'verdict.json'), second = join(dir, 'checked.json'), xml = join(dir, 'runs.xml');
  const result = run(...bench, '--agent', 'oracle', '--json', '--junit', xml, '--verdict', file);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const receipt = JSON.parse(result.stdout);
  // A temp home under the account directory (e.g. on Windows) is abbreviated in the receipt.
  const expand = (path: string) => path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  const report = expand(receipt.report);
  assert.equal(receipt.verification.reverified, 1);
  const junit = await read(xml);
  assert.deepEqual(validateJunit(junit), []);
  assert.match(junit, /name="practonaut.app" value="excalidraw [^"]+"/);
  assert.match(junit, /name="practonaut.toolchain" value="practonaut"/);
  assert.match(junit, /name="practonaut.verdictLevel" value="session"/);
  assert.match(junit, /name="practonaut.verification" value="re-verified"/);

  const docs = await readFile(new URL('../../docs/benchmarks/README.md', import.meta.url), 'utf8');
  const pattern = /^pattern: '([^']+)'$/m.exec(docs)?.[1];
  assert.ok(pattern);
  const grader = new RegExp(pattern);
  const text = await read(file);
  assert.equal(grader.test(text), true, text);
  assert.equal(JSON.parse(text).trust, 'self-reported');
  for (const bad of [text + text, text.slice(0, -2), text.replace('"pass"', '"fail"'), text.replace('"runs":1', '"runs":2'), text.replace('"grid":"', '"grid":"0')]) {
    assert.equal(grader.test(bad), false, bad);
  }

  const recheck = run('report', report, '--verify', '--verdict=' + second);
  assert.equal(recheck.status, 0, recheck.stderr);
  assert.equal(await read(second), text);
  const third = join(dir, 'unverified.json');
  assert.equal(run('report', report, '--verdict', third).status, 1);
  assert.equal(existsSync(third), false);
  await rm(join(expand(receipt.runsDirectory), 'world.pnworld'));
  assert.equal(run('report', report, '--verify', '--verdict', third).status, 2);
  assert.equal(existsSync(third), false);
});

test('a false success claim cannot pass, and a crash after solving is distinct from a missed goal', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-grader-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [mode, expected, passes] of [['claim', 'fail', 0], ['crash', 'agent_failed', 1]] as const) {
    const file = join(dir, mode);
    const command = [JSON.stringify(process.execPath), JSON.stringify(agent), mode, '{mcp_config}'].join(' ');
    const result = run(...bench, '--agent', command, '--verdict', file, '--label', 'forged "outcome":"pass"', '--fail-on-agent-error');
    assert.equal(result.status, mode === 'crash' ? 2 : 0, result.stderr + result.stdout);
    const text = await read(file);
    const verdict = JSON.parse(text);
    assert.deepEqual([verdict.outcome, verdict.passed, verdict.trust], [expected, passes, 'self-reported']);
    assert.doesNotMatch(text, /forged|"outcome":"pass"/);
  }
});

test('existing and conflicting paths are refused before a bench starts', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-existing-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'result.json'), out = join(dir, 'report.json');
  await writeFile(path, 'keep');
  for (const extra of [['--verdict', path], ['--verdict', out], ['--junit', out, '--verdict', out], ['--verdict', out, '--verdict', path]]) {
    assert.equal(run(...bench, '--agent', 'oracle', '--out', out, ...extra).status, 1);
  }
  const recovery = run(...bench, '--agent', 'oracle', '--recover', dir, '--verdict', out);
  assert.equal(recovery.status, 1);
  assert.match(recovery.stderr, /--verify --verdict/);
  assert.equal(await read(path), 'keep');
  assert.equal(existsSync(out), false);
});

test('another writer winning the race after preflight keeps its file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-race-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, 'writer.mjs'), path = join(dir, 'created.json');
  await writeFile(script, "import { writeFileSync } from 'node:fs'; writeFileSync(process.argv[2], 'other writer', { flag: 'wx' });");
  const writer = [process.execPath, script, path].map(arg => JSON.stringify(arg)).join(' ');
  const result = run(...bench, '--agent', writer + ' {mcp_config}', '--verdict', path);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /EEXIST/);
  assert.equal(await read(path), 'other writer');
});
