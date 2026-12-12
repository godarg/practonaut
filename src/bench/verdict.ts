import { sha256Hex } from '../canonical/index.ts';
import type { VerificationResult } from './verify.ts';
import type { BenchReportView } from './view.ts';

/** PADR-0053. Call with a validated report and its own artifact verification. Field order is
 * part of the file contract. Only counts, fixed tokens and a digest reach a file grader. */
export function renderVerdict(report: BenchReportView, verified: VerificationResult): string {
  const { settings, environment, toolchain, runs } = report;
  const planned = settings.tasks.length * settings.seeds.length * settings.repeats;
  const passed = runs.filter(run => run.pass && run.checker !== null).length;
  // A checker can pass a board left by a crashed or timed-out agent. Keep that count, but
  // require normal completion as well for a green smoke test.
  const outcome = report.interrupted || planned !== runs.length || !planned ? 'incomplete'
    : verified.unjudged || verified.reverified !== planned || runs.some(run => !run.checker || run.status === 'infra_error') ? 'unjudged'
    : runs.some(run => run.status === 'agent_failed') ? 'agent_failed'
    : runs.some(run => run.status === 'timeout') ? 'timeout'
    : passed === planned && runs.every(run => run.status === 'completed') ? 'pass' : 'fail';
  const grid = sha256Hex(JSON.stringify([
    environment.world.contentHash, environment.app.adapterId, toolchain.id, settings.tasks, settings.seeds,
    settings.repeats, settings.maxActions, settings.checks ?? null, settings.timeoutSeconds,
  ]));
  return JSON.stringify({
    schema: 'practonaut.verdict/1', trust: 'self-reported', outcome, verification: 're-verified',
    verdictLevel: report.verdictLevel, isolation: report.agent.isolation ?? 'not-recorded',
    mirror: environment.mirror ?? 'not-applicable', planned, runs: runs.length, passed,
    unjudged: verified.unjudged, grid,
  }) + '\n';
}
