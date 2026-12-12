// The public reports contain the outcomes. Ledger rows let a reader audit coverage,
// but a completed client may have left a wrong board.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonicalJson, sha256Hex } from '../../src/canonical/index.ts';
import { mcnemarExact, wilson } from '../../src/bench/stats.ts';

const read = (file: string): string => readFileSync(new URL('../../docs/benchmarks/challenge/' + file, import.meta.url), 'utf8');
const models = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
type Entry = { taskId: string; model: string; status: string };
function sameTasks(entries: Entry[], n: number): void {
  assert.equal(entries.length, n * models.length);
  const groups = models.map(model => entries.filter(item => item.model === model).map(item => item.taskId).sort());
  for (const tasks of groups) {
    assert.equal(tasks.length, n);
    assert.equal(new Set(tasks).size, n);
    assert.deepEqual(tasks, groups[0]);
  }
}

for (const family of ['repair', 'injection', 'long-horizon', 'limited-checks', 'tight-budget']) {
  test('0.2 findings agree with the preregistration, ledger and gate for ' + family, () => {
    const plan = JSON.parse(read(family + '-round-1.declaration.json'));
    const ledger = JSON.parse(read(family + '-round1.ledger.json'));
    const gate = read(family + '-round1.md');
    assert.equal(sha256Hex(canonicalJson(plan)), ledger.declaration.sha256);
    assert.equal(plan.family, family);
    assert.equal(ledger.family, family);
    assert.deepEqual(plan.ladder, models);
    assert.deepEqual(plan.pair, { strongest: models[0], weakest: models[2] });
    assert.equal(plan.bench.mirror, 'required');
    const n = plan.heldOut.instances;
    assert.equal(n, 26);
    sameTasks(ledger.heldOutRuns, n);
    assert.ok(ledger.heldOutRuns.every((entry: Entry) => entry.status === 'completed'));
    const rows = gate.split('\n').filter(line => line.startsWith('| ladder (claude-code) |'));
    assert.equal(rows.length, models.length);
    const counts = models.map(model => {
      const row = rows.find(line => line.includes('`' + model + '`'));
      assert.ok(row);
      const [, , count, rate, interval] = row.split('|').slice(1).map(cell => cell.trim());
      const passed = Number(count!.split('/')[0]);
      assert.equal(count, passed + '/' + n);
      assert.equal(rate, (passed / n).toFixed(3));
      const { low, high } = wilson(passed, n);
      assert.equal(interval, low.toFixed(3) + '–' + high.toFixed(3));
      return count + ' (' + (100 * low).toFixed(1) + '–' + (100 * high).toFixed(1) + '%)';
    });
    const paired = gate.match(/\| mcnemar \| b = (\d+), c = (\d+), p = ([\d.]+) \|/);
    assert.ok(paired);
    const b = Number(paired[1]), c = Number(paired[2]);
    assert.equal(b - c, parseInt(counts[0]!, 10) - parseInt(counts[2]!, 10));
    const { p } = mcnemarExact(b, c);
    assert.equal(p.toFixed(4), paired[3]);
    const cells = ['[' + family + '](' + family + '-round1.md)', ...counts, b + ' / ' + c, p.toFixed(2)];
    const matches = read('findings.md').split('\n').filter(line => line.startsWith('| [' + family + ']'));
    assert.deepEqual(matches, ['| ' + cells.join(' | ') + ' |']);
  });
}

test('repeating a task or changing the paired set is detectable even with the same run count', () => {
  const rows: Entry[] = JSON.parse(read('repair-round1.ledger.json')).heldOutRuns;
  const [first, second] = rows.filter(entry => entry.model === models[1]);
  first!.taskId = second!.taskId;
  assert.throws(() => sameTasks(rows, 26));
  first!.taskId = 'different-held-out-task';
  assert.throws(() => sameTasks(rows, 26));
});
