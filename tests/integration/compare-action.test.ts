// The same CLI runs as in a packed install. The temporary entry delegates to the source build so
// test:integration can also run before npm run build. All evidence comes from real bench runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from '../support/yaml.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cli = new URL('../../src/cli/main.ts', import.meta.url);
const fixture = join(root, 'tests', 'fixtures', 'ci-recipe');

test('compare action rechecks complete evidence, distinguishes a regression and refuses missing evidence', { timeout: 240_000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'pn action '));
  try {
    const meta = parseYaml(await readFile(join(root, 'action.yml'), 'utf8')) as { runs: { main: string } };
    const tool = join(temp, 'practonaut', 'node_modules', 'practonaut', 'dist', 'cli');
    await mkdir(tool, { recursive: true });
    await writeFile(join(tool, 'main.js'), 'void import(' + JSON.stringify(cli.href) + ');\n');
    const bench = (name: string, oracle: string, repeats = 3): string => {
      const home = join(temp, name);
      const result = spawnSync(process.execPath, [fileURLToPath(cli), 'bench', '--agent', 'oracle',
        '--world', join(fixture, 'world'), '--oracle', join(fixture, oracle), '--seed-list', '1',
        '--repeats', String(repeats), '--max-actions', '3', '--mirror', 'off', '--json'],
      { cwd: temp, env: { ...process.env, PRACTONAUT_HOME: home }, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return join(temp, JSON.parse(result.stdout).runsDirectory);
    };
    const baseline = bench('baseline', 'oracle.json');
    const candidate = bench('with a space & a dollar $', 'oracle.json');
    const regressed = bench('regressed', 'oracle-regressed.json');
    const anotherShort = bench('other short', 'oracle.json', 1);
    const short = bench('short', 'oracle.json', 1);
    const output = join(temp, 'outputs');
    const run = (base: string, next: string) => spawnSync(process.execPath, [join(root, meta.runs.main)], {
      cwd: temp, encoding: 'utf8',
      env: { ...process.env, RUNNER_TEMP: temp, INPUT_BASELINE: base, INPUT_CANDIDATE: next, GITHUB_OUTPUT: output },
    });
    const alias = join(temp, 'alias');
    await symlink(baseline, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const linked = join(temp, 'linked');
    await cp(baseline, linked, { recursive: true });
    await rm(join(linked, 'report.json'));
    await link(join(baseline, 'report.json'), join(linked, 'report.json'));
    const outcomes = [baseline, alias, linked].map(next => run(baseline, next).status);
    for (const folder of [candidate, regressed]) {
      const file = join(folder, 'report.json');
      const saved = await readFile(file, 'utf8');
      const bad = JSON.parse(saved);
      bad.runs[0].agentExitCode = 42;
      await writeFile(file, JSON.stringify(bad));
      outcomes.push(run(baseline, folder).status, run(folder, baseline).status);
      const verdict = join(folder, 'invalid-verdict.json');
      const invalid = spawnSync(process.execPath, [fileURLToPath(cli), 'report', file, '--verify', '--verdict', verdict],
        { cwd: temp, encoding: 'utf8' });
      assert.equal(invalid.status, 2, 'the CLI rejects an invalid report with exit 2');
      assert.match(invalid.stderr, /agentExitCode/);
      await assert.rejects(access(verdict), { code: 'ENOENT' });
      await writeFile(file, saved);
    }
    assert.deepEqual(outcomes, Array(7).fill(1), 'each alias and contradictory exit is invalid');
    const pass = run(baseline, candidate);
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /1 paired instance/);
    const fail = run(baseline, regressed);
    assert.equal(fail.status, 2, fail.stderr);
    assert.match(fail.stderr, /1 instance regression/);
    assert.equal(run(short, anotherShort).status, 1, 'one repeat supplies no regression signal');
    assert.equal(run(regressed, baseline).status, 0, 'an improvement is allowed');
    const before = await readFile(join(candidate, 'report.json'), 'utf8');
    const status = JSON.parse(before);
    status.runs[0].status = 'agent_failed';
    await writeFile(join(candidate, 'report.json'), JSON.stringify(status));
    assert.equal(run(baseline, candidate).status, 1);
    await writeFile(join(candidate, 'report.json'), before);
    assert.equal(run(baseline, '').status, 1);
    const injected = run(baseline, 'missing\n::warning::never print this');
    assert.equal(injected.status, 1);
    assert.doesNotMatch(injected.stdout + injected.stderr, /never print this/);
    const file = join(candidate, 'report.json');
    const report = JSON.parse(await readFile(file, 'utf8'));
    report.runs[0].pass = false;
    await writeFile(file, JSON.stringify(report));
    const broken = run(baseline, candidate);
    assert.equal(broken.status, 1);
    assert.doesNotMatch(broken.stderr, /instance regression/);
    await writeFile(file, before);
    await rm(join(candidate, report.runs[0].id, 'checker.json'));
    assert.equal(run(baseline, candidate).status, 1, 'a report alone cannot pass');
    assert.equal((await readFile(output, 'utf8')).trim().split('\n').filter(line => line.startsWith('outcome=')).join(' '),
      'outcome=invalid '.repeat(7) + 'outcome=clear outcome=regression outcome=invalid outcome=clear ' +
      'outcome=invalid outcome=invalid outcome=invalid outcome=invalid outcome=invalid');
  } finally { await rm(temp, { recursive: true, force: true }); }
});
