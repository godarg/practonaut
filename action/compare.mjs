// Inputs are data. The executable is a separate, trusted installation under the runner's temp
// directory. Never evaluate an input, launch an agent or forward a report as a workflow command.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

function reportPath(name) {
  const value = process.env[name];
  if (!value?.trim() || /[\0\r\n]/.test(value)) throw new Error('Invalid folder');
  const path = resolve(value, 'report.json');
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw new Error('Invalid report');
  return { path, stat };
}

function compare() {
  const temp = process.env.RUNNER_TEMP;
  if (!temp || !isAbsolute(temp)) throw new Error('Missing runner temp directory');
  const entry = join(temp, 'practonaut', 'node_modules', 'practonaut', 'dist', 'cli', 'main.js');
  const base = reportPath('INPUT_BASELINE'), next = reportPath('INPUT_CANDIDATE');
  // Resolving paths catches directory aliases even without usable inode numbers.
  // Independent runs may have identical content, so never compare digests for identity.
  if (realpathSync.native(base.path) === realpathSync.native(next.path) ||
      (base.stat.ino !== 0n && base.stat.dev === next.stat.dev && base.stat.ino === next.stat.ino))
    throw new Error('Same report file');
  const paths = [base.path, next.path];
  // The CLI re-judges both sides. A crashed client can still have a judged board. In CI
  // distinguish that failure from a reliable measurement of the task outcome.
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const hashes = paths.map(path => {
    const bytes = readFileSync(path);
    const report = JSON.parse(bytes.toString('utf8'));
    if (report.interrupted || !report.runs?.length || report.runs.some(run =>
      run.status !== 'completed' || (run.agentExitCode !== null && run.agentExitCode !== 0))) {
      throw new Error('Incomplete benchmark');
    }
    return digest(bytes);
  });
  const proc = spawnSync(process.execPath, [entry, 'compare', ...paths, '--verify', '--fail-on-regression', '--json'], {
    encoding: 'utf8', timeout: 600_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
  });
  if (proc.error || proc.signal || !proc.stdout) throw new Error('Comparison failed');
  if (paths.some((path, i) => digest(readFileSync(path)) !== hashes[i])) throw new Error('Report changed');
  const result = JSON.parse(proc.stdout);
  const c = result.comparison;
  // Older CLIs used ok for the calculation alone. With an explicit gate,
  // require its decision, the pair data and the process status to agree.
  const regression = c.regressions.length > 0;
  const consistent = Object.hasOwn(result, 'gate')
    ? result.ok === !regression && result.gate === (regression ? 'instance_regression' : 'clear')
    : result.ok === true;
  if (!consistent || result.baseline.verification !== 're-verified' || result.candidate.verification !== 're-verified' ||
      !c.regressionSignal || !c.pairs.length || c.notCompared.length || c.incomplete.length ||
      c.pairs.some(pair => !(pair.baseline?.judged >= 3 && pair.candidate?.judged >= 3))) {
    throw new Error('No complete comparison');
  }
  const regressions = c.regressions.length;
  if (proc.status !== (regressions ? 2 : 0)) throw new Error('Comparison failed');
  return { outcome: regressions ? 'regression' : 'clear', instances: c.pairs.length, regressions };
}

let result;
try {
  result = compare();
} catch {
  result = { outcome: 'invalid', instances: 0, regressions: '' };
}
const { outcome, instances, regressions } = result;
appendFileSync(process.env.GITHUB_OUTPUT, `outcome=${outcome}\ninstances=${instances}\nregressions=${regressions}\n`);
if (outcome === 'invalid') {
  console.error('Cannot compare. Use two distinct report files. Check the pinned CLI installation and run practonaut compare BASELINE/report.json CANDIDATE/report.json --verify --fail-on-regression. Both folders need all runs and at least three completed repeats per instance.');
  process.exitCode = 1;
} else {
  console.log(`Re-verified ${instances} paired instance${instances === 1 ? '' : 's'}.`);
  if (regressions) {
    console.error(`${regressions} instance regression${regressions === 1 ? '' : 's'}. Inspect the failed conditions in the candidate report.`);
    process.exitCode = 2;
  } else console.log('No instance regressions detected.');
}
