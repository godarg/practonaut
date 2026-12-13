/** Private process contract only. The evaluator never imports a bench, host or engine module. */
import { z } from 'zod';
import { CheckerError } from './errors.ts';
import type { ScheduleEvidence } from './schedule.ts';

const count = z.number().int().safe().nonnegative();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);
const scalar = z.union([z.string().max(4096), z.number().int().safe(), z.boolean(), z.null()]);
const record = z.strictObject({
  seq: count, actor: z.enum(['agent', 'co-actor']), client: z.string().max(128).nullable(),
  op: z.enum(['act', 'reset', 'undo', 'check']), outcome: z.enum(['accepted', 'rejected']),
  action: z.strictObject({ name: z.string().regex(/^[a-z_]{1,32}$/),
    params: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/), scalar), baseStep: count.optional() }).optional(),
  entry: count.max(15).optional(), stage: code.optional(), code: code.optional(), step: count, revision: count,
});
const coActor = z.strictObject({ planned: count.max(16), fired: count.max(16), accepted: count.max(16), rejected: count.max(16) });
const counts = { actions: count, agentActions: count, coActor };
const expected = { scheduleHash: digest, ...counts };
const request = z.strictObject({
  kind: z.literal('schedule'), world: z.unknown(), taskId: z.string().min(1).max(64), seed: z.number().int().safe(),
  checks: count.max(1000).optional(), records: z.array(record).max(100_000),
  expected: z.discriminatedUnion('judged', [
    z.strictObject({ ...expected, judged: z.literal(true), session: z.string().min(1) }),
    z.strictObject({ ...expected, judged: z.literal(false), failureReason: z.literal('co_actor_fault') }),
  ]),
});

export function scheduleRequest(raw: unknown): ScheduleEvidence {
  const result = request.safeParse(raw);
  if (!result.success) throw new CheckerError('checker_invalid', 'invalid schedule request');
  // The world stays untrusted. verifySchedule validates its shape, task, action world and targets.
  // JSON cannot carry undefined optional properties.
  return result.data as ScheduleEvidence;
}

/** Never send the potentially large action history, board, messages or a goal verdict back. */
export const scheduleReply = z.strictObject({ ok: z.literal(true), replay: z.strictObject({
  ...counts, hash: digest, outcomes: z.array(z.strictObject({ entry: count.max(15), changed: z.boolean(), kept: z.boolean(),
    refused: z.strictObject({ stage: code, code }).optional() })).max(16),
}) });
