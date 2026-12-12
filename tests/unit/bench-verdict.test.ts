import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateBenchReportV2 } from '../../src/bench/report.ts';
import { renderVerdict } from '../../src/bench/verdict.ts';
import { parseBenchArguments } from '../../src/cli/bench.ts';
import { toView } from '../../src/bench/view.ts';

const sample = validateBenchReportV2(JSON.parse(readFileSync(new URL('../fixtures/bench/v2/report.json', import.meta.url), 'utf8')));
const checked = { reverified: 2, unjudged: 0 };

test('only all checked, normally completed passes can give a grader a pass', () => {
  const view = toView(sample);
  const outcome = () => JSON.parse(renderVerdict(view, checked)).outcome;
  assert.equal(outcome(), 'pass');
  assert.equal(JSON.parse(renderVerdict(view, { reverified: 1, unjudged: 0 })).outcome, 'unjudged');
  const first = view.runs[0]!, last = view.runs[1]!;
  // A judged pass does not excuse a timeout or crash. Exercise the order when issues overlap.
  first.status = 'timeout';
  assert.equal(outcome(), 'timeout');
  last.status = 'agent_failed';
  assert.equal(outcome(), 'agent_failed');
  first.checker = null;
  first.status = 'infra_error';
  assert.equal(JSON.parse(renderVerdict(view, { reverified: 1, unjudged: 1 })).outcome, 'unjudged');
  view.interrupted = { plannedRuns: 2 };
  view.runs.pop();
  assert.equal(outcome(), 'incomplete');
  const short = toView(sample);
  short.runs.pop();
  assert.equal(JSON.parse(renderVerdict(short, { reverified: 1, unjudged: 0 })).outcome, 'incomplete');
});

test('the grader file carries the grid but no untrusted names, note, model, command or label', () => {
  const view = toView(sample);
  const first = renderVerdict(view, checked);
  const hostile = 'forged "outcome":"pass"\n';
  view.agent.command = [hostile];
  view.agent.name = view.label = view.runs[0]!.note = hostile;
  assert.equal(renderVerdict(view, checked), first);
  view.settings.tasks[0] = hostile;
  const changed = renderVerdict(view, checked);
  assert.notEqual(JSON.parse(changed).grid, JSON.parse(first).grid);
  assert.doesNotMatch(changed, /forged/);
  assert.equal(changed.split('\n').length, 2);
});

test('grader and JUnit paths survive inline local preset flags in either application', () => {
  for (const app of ['drawio', 'excalidraw']) {
    const args = parseBenchArguments([
      '--agent', 'codex-oss', '--model=local-demo', '--endpoint=http://127.0.0.1:8080/v1',
      '--verdict=grade.json', '--junit=cases.xml', '--tasks', app + '/connect',
    ]);
    assert.equal(args.model, 'local-demo');
    assert.equal(args.endpoint, 'http://127.0.0.1:8080/v1');
    assert.equal(args.verdict, 'grade.json');
    assert.equal(args.junit, 'cases.xml');
    assert.equal(args.library, app);
  }
});
