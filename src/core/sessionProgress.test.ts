import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { type ExecutionEntry, listExecutions } from './executions';
import type { HandoffSummary } from './handoffDocument';
import type { ExecutionView, UsageView } from './sessionMetricsModel';
import { buildProgress, type SessionProgress, type StageProgressRow } from './sessionProgress';
import { executionEntry, type ExecutionFixture } from './testHelpers';
import type { SessionStagePlan } from './workflowStages';

const fixture = (name: string): string =>
  path.join(process.cwd(), 'src', 'core', 'fixtures', 'sessions', name);

function plan(stages: string[]): SessionStagePlan {
  return { kind: 'ok', stages: stages.map((id) => ({ id, role: null })) };
}

function execution(
  id: string,
  stage: string,
  attempt: number,
  status: string | null,
  decision: string | null = null,
  extra: Partial<ExecutionFixture> = {},
): ExecutionEntry {
  return executionEntry({ id, stage, attempt, status, decision, ...extra });
}

function stagesOf(progress: SessionProgress): StageProgressRow[] {
  if (progress.kind !== 'stages') throw new Error(`expected stages, got ${progress.kind}`);
  return progress.rows;
}

describe('buildProgress', () => {
  it('maps the completed, failed, blocked and cancelled fixture executions to stage states', () => {
    const expected = {
      completed: 'completed',
      failed: 'failed',
      blocked: 'blocked',
      cancelled: 'cancelled',
    };
    for (const [name, state] of Object.entries(expected)) {
      const progress = buildProgress({
        executions: listExecutions(fixture(name)),
        plan: plan(['plan']),
        runningStageIds: [],
        latestExecutionId: null,
      });
      expect(stagesOf(progress)).toMatchObject([
        { id: 'plan', state, attempts: 1, decision: null, history: [{ attempt: 1, state, decision: null }], isCurrent: false },
      ]);
    }
  });

  it('lists future stages as not-run and marks the latest running execution current', () => {
    const progress = buildProgress({
      executions: listExecutions(fixture('running')),
      plan: plan(['plan', 'review']),
      runningStageIds: [],
      latestExecutionId: '0001-plan--attempt-01',
    });

    expect(stagesOf(progress)).toMatchObject([
      { id: 'plan', state: 'running', attempts: 1, decision: null, history: [{ order: 1, attempt: 1, state: 'running', decision: null, completedAt: null }], completedAt: null, isCurrent: true },
      { id: 'review', state: 'not-run', attempts: null, decision: null, history: [], completedAt: null, isCurrent: false },
    ]);
  });

  it('marks a stage current from runningStageIds even before it has an execution', () => {
    const progress = buildProgress({
      executions: [],
      plan: plan(['plan', 'review']),
      runningStageIds: ['review'],
      latestExecutionId: null,
    });

    expect(stagesOf(progress).map((row) => [row.id, row.isCurrent])).toEqual([
      ['plan', false],
      ['review', true],
    ]);
  });

  it('uses the latest non-skipped execution for state, attempt and decision', () => {
    const progress = buildProgress({
      executions: [
        execution('0001-plan--attempt-01', 'plan', 1, 'completed', 'approved'),
        execution('0002-plan--attempt-02', 'plan', 2, 'skipped'),
      ],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });

    expect(stagesOf(progress)).toMatchObject([
      { id: 'plan', state: 'completed', attempts: 1, decision: 'approved', history: [{ order: 1, attempt: 1, state: 'completed', decision: 'approved', completedAt: null }], completedAt: null, isCurrent: false },
    ]);
  });

  it('lists every non-skipped attempt of a stage, oldest first, with its decision and time', () => {
    const first = execution('0001-plan--attempt-01', 'plan', 1, 'completed', 'revise', { completedAt: '2026-11-01T10:00:00.000Z' });
    const second = execution('0002-plan--attempt-02', 'plan', 2, 'completed', 'approved', { completedAt: '2026-11-01T11:00:00.000Z' });
    const progress = buildProgress({
      executions: [second, first, execution('0003-plan--attempt-03', 'plan', 3, 'skipped')],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });

    expect(stagesOf(progress)[0]).toMatchObject({
      attempts: 2,
      decision: 'approved',
      completedAt: '2026-11-01T11:00:00.000Z',
      history: [
        { attempt: 1, state: 'completed', decision: 'revise', completedAt: '2026-11-01T10:00:00.000Z' },
        { attempt: 2, state: 'completed', decision: 'approved', completedAt: '2026-11-01T11:00:00.000Z' },
      ],
    });
  });

  it('shows a stage with only skipped executions as skipped', () => {
    const progress = buildProgress({
      executions: [execution('0001-plan--attempt-03', 'plan', 3, 'skipped')],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });

    expect(stagesOf(progress)[0]).toMatchObject({ state: 'skipped', attempts: 3 });
  });

  it('lists every prepared stage as not-run', () => {
    const progress = buildProgress({
      executions: [],
      plan: plan(['build', 'verify']),
      runningStageIds: [],
      latestExecutionId: null,
    });

    expect(stagesOf(progress)).toEqual([
      { id: 'build', state: 'not-run', attempts: null, decision: null, history: [], completedAt: null, isCurrent: false },
      { id: 'verify', state: 'not-run', attempts: null, decision: null, history: [], completedAt: null, isCurrent: false },
    ]);
  });

  it('appends stage ids that have executions but are no longer declared, once, in execution order', () => {
    const progress = buildProgress({
      executions: [
        execution('0001-plan--attempt-01', 'plan', 1, 'completed'),
        execution('0002-legacy--attempt-01', 'legacy', 1, 'completed'),
        execution('0003-legacy--attempt-02', 'legacy', 2, 'failed'),
      ],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });

    expect(stagesOf(progress).map((row) => [row.id, row.state])).toEqual([
      ['plan', 'completed'],
      ['legacy', 'failed'],
    ]);
  });

  it('falls back to one row per execution when the plan is missing, invalid, empty or unreadable', () => {
    const executions = [
      execution('0001-developer--attempt-01', 'developer', 1, 'completed', 'done'),
      execution('0002-developer--attempt-02', 'developer', 2, 'skipped'),
      execution('0003-developer--attempt-03', 'developer', 3, 'running'),
    ];
    const plans: SessionStagePlan[] = [
      { kind: 'missing' },
      { kind: 'invalid', error: 'boom' },
      { kind: 'unreadable', error: 'denied' },
      { kind: 'ok', stages: [] },
    ];

    for (const fallback of plans) {
      const progress = buildProgress({
        executions,
        plan: fallback,
        runningStageIds: [],
        latestExecutionId: '0003-developer--attempt-03',
      });
      expect(progress.kind).toBe('executions');
      if (progress.kind !== 'executions') return;
      expect(progress.rows.map((row) => [row.executionId, row.state, row.isCurrent])).toEqual([
        ['0001-developer--attempt-01', 'completed', false],
        ['0002-developer--attempt-02', 'skipped', false],
        ['0003-developer--attempt-03', 'running', true],
      ]);
    }
  });

  it('keeps an unrecognized status visible as unknown', () => {
    const progress = buildProgress({
      executions: [execution('0001-plan--attempt-01', 'plan', 1, null)],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });

    expect(stagesOf(progress)[0]?.state).toBe('unknown');
  });

  it('shows a completed execution whose outcome is blocked as blocked', () => {
    const progress = buildProgress({
      executions: [
        execution('0001-plan--attempt-01', 'plan', 1, 'completed', null, { outcomeStatus: 'blocked' }),
        execution('0002-plan--attempt-02', 'plan', 2, 'completed', null, { outcomeStatus: 'complete' }),
      ],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });

    expect(stagesOf(progress)[0]?.history.map((attempt) => attempt.state)).toEqual(['blocked', 'completed']);
  });

describe('attempt facts', () => {
  const usage = (inputTokens: number | null, outputTokens: number | null) => ({
    inputTokens, outputTokens, reasoningTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null,
  });
  const measured = (id: string, extra: Partial<ExecutionView>): ExecutionView => ({
    id,
    order: Number(id.slice(0, 4)),
    stageId: 'plan',
    attempt: 1,
    role: null,
    client: null,
    model: null,
    status: 'completed',
    decision: null,
    createdAt: null,
    completedAt: null,
    wallSeconds: null,
    verifySeconds: null,
    turns: null,
    usage: usage(null, null),
    usageMissing: usage(null, null),
    verify: null,
    skipReason: null,
    resumesExecutionId: null,
    routedFrom: null,
    ...extra,
  });

  it('carries model, effort, summary and start time from the execution, and no figures without metrics.json', () => {
    const progress = buildProgress({
      executions: [execution('0001-plan--attempt-01', 'plan', 1, 'blocked', null, { model: 'claude-sonnet-5-5', effort: 'medium', blocker: 'needs  a\ntoken', createdAt: '2026-11-01T10:00:00Z' })],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });
    expect(stagesOf(progress)[0]?.history[0]).toMatchObject({
      role: null,
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      summary: 'needs a token',
      createdAt: '2026-11-01T10:00:00Z',
      wallSeconds: null,
      costUsd: null,
      retryOf: null,
      reason: null,
      asked: false,
      answerCount: null,
      reply: null,
    });
  });

  const usageOf = (extra: Partial<UsageView>): UsageView => ({ ...usage(null, null), ...extra });

  it('takes duration and cost from metrics', () => {
    const rows = stagesOf(buildProgress({
      executions: [execution('0001-plan--attempt-01', 'plan', 1, 'completed')],
      plan: plan(['plan', 'review']),
      runningStageIds: [],
      latestExecutionId: null,
      metrics: [measured('0001-plan--attempt-01', { wallSeconds: 62, usage: usageOf({ inputTokens: 10, costUsd: 0.5 }) })],
    }));
    expect(rows[0]?.history[0]).toMatchObject({ wallSeconds: 62, costUsd: 0.5 });
    expect(rows[1]?.history).toEqual([]);
  });

  describe('summary', () => {
    const summaryOf = (extra: Partial<ExecutionFixture>, handoff?: HandoffSummary) => stagesOf(buildProgress({
      executions: [execution('0001-plan--attempt-01', 'plan', 1, 'failed', null, extra)],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
      summaries: handoff === undefined ? undefined : new Map([['0001-plan--attempt-01', handoff]]),
    }))[0]?.history[0]?.summary;

    it('prefers the handoff summary, then the blocker, then the error, else null', () => {
      expect(summaryOf({ blocker: 'b', error: 'e' }, { summary: ' done\n well ', blocker: null })).toBe('done well');
      expect(summaryOf({ blocker: 'b', error: 'e' })).toBe('b');
      expect(summaryOf({ error: 'e  x' }, { summary: null, blocker: 'from handoff' })).toBe('from handoff');
      expect(summaryOf({ error: 'e  x' })).toBe('e x');
      expect(summaryOf({})).toBeNull();
    });
  });

  describe('role', () => {
    const roleOf = (stageRole: string | null, metricsRole: string | null, withMetrics = true) =>
      stagesOf(buildProgress({
      executions: [execution('0001-plan--attempt-01', 'plan', 1, 'running')],
      plan: { kind: 'ok', stages: [{ id: 'plan', role: stageRole }] },
      runningStageIds: [],
      latestExecutionId: null,
      metrics: withMetrics ? [measured('0001-plan--attempt-01', { role: metricsRole })] : undefined,
    }))[0]?.history[0]?.role;

    it('prefers the stage role over metrics, falls back to metrics, and shows a running attempt without metrics', () => {
      expect(roleOf('planner', 'other')).toBe('planner');
      expect(roleOf(null, 'other')).toBe('other');
      expect(roleOf('planner', null, false)).toBe('planner');
      expect(roleOf(null, null, false)).toBeNull();
    });

    it('uses the session role for execution rows, then metrics', () => {
      const run = (sessionRole: string | null) => {
        const progress = buildProgress({
          executions: [execution('0001-developer--attempt-01', 'developer', 1, 'completed')],
          plan: { kind: 'missing' },
          runningStageIds: [],
          latestExecutionId: null,
          sessionRole,
          metrics: [measured('0001-developer--attempt-01', { role: 'metric-role' })],
        });
        return progress.kind === 'executions' ? progress.rows[0]?.role : undefined;
      };
      expect(run('developer')).toBe('developer');
      expect(run(null)).toBe('metric-role');
    });
  });

  describe('answer count', () => {
    const asked = (answers: Map<string, number>) => stagesOf(buildProgress({
      executions: [
        execution('0001-plan--attempt-01', 'plan', 1, 'completed', null, { outcomeStatus: 'question' }),
        execution('0002-plan--attempt-02', 'plan', 2, 'completed', null, { turnKind: 'answers' }),
      ],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
      answers,
    }))[0]?.history.map((attempt) => attempt.answerCount);

    it('lands on the asking attempt only, and is null without a recorded answer', () => {
      expect(asked(new Map([['0001-plan--attempt-01', 7]]))).toEqual([7, null]);
      expect(asked(new Map([['0002-plan--attempt-02', 7]]))).toEqual([null, null]);
      expect(asked(new Map())).toEqual([null, null]);
    });
  });

  describe('retry', () => {
    const first = '0001-plan--attempt-01';
    const second = (
      firstEntry: ExecutionEntry,
      extra: Partial<ExecutionFixture>,
      options: { resumes?: string | null; metricsResumes?: string | null; metrics?: boolean; routedFrom?: string } = {},
    ) => {
      const base = execution('0002-plan--attempt-02', 'plan', 2, 'running', null, extra);
      if (options.resumes !== undefined) base.execution.resumes_execution_id = options.resumes;
      const metrics = options.metrics === false ? undefined : [measured('0002-plan--attempt-02', {
        resumesExecutionId: options.metricsResumes ?? null,
        routedFrom: options.routedFrom ?? null,
      })];
      const progress = buildProgress({
        executions: [firstEntry, base],
        plan: plan(['plan']),
        runningStageIds: [],
        latestExecutionId: null,
        metrics,
      });
      return stagesOf(progress)[0]?.history[1];
    };
    const ended = (status: string, outcomeStatus: string | null = null) =>
      execution(first, 'plan', 1, status, null, { outcomeStatus });

    it('names the resumed attempt for each retry-eligible terminal state', () => {
      for (const entry of [ended('failed'), ended('stopped'), ended('cancelled'), ended('completed', 'blocked')]) {
        expect(second(entry, {}, { resumes: first })?.retryOf).toEqual({ stage: 'plan', attempt: 1 });
      }
    });

    it('prefers execution metadata, falls back to metrics, and works for a running retry without metrics', () => {
      expect(second(ended('failed'), {}, { resumes: first, metrics: false })?.retryOf).not.toBeNull();
      expect(second(ended('failed'), {}, { metricsResumes: first })?.retryOf).not.toBeNull();
      expect(second(ended('failed'), {}, { resumes: '0009-gone--attempt-01', metricsResumes: first })?.retryOf).toBeNull();
    });

    it('is null for an unresolved id, a completed source, and any answer or routed continuation', () => {
      expect(second(ended('failed'), {}, { resumes: '0009-gone--attempt-01' })?.retryOf).toBeNull();
      expect(second(ended('completed'), { turnKind: 'continue' }, { resumes: first })).toMatchObject({ retryOf: null, reason: null });
      expect(second(ended('failed'), { turnKind: 'answers' }, { resumes: first })).toMatchObject({ retryOf: null, reason: { kind: 'answer' } });
      expect(second(ended('failed'), { turnKind: 'continue' }, { resumes: first, routedFrom: first })).toMatchObject({ retryOf: null, reason: { kind: 'routed' } });
    });
  });

  it('gives an execution that metrics.json does not list no duration and no usage', () => {
    const progress = buildProgress({
      executions: [execution('0001-plan--attempt-01', 'plan', 1, 'completed')],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
      metrics: [],
    });
    expect(stagesOf(progress)[0]?.history[0]).toMatchObject({ wallSeconds: null, costUsd: null });
  });

  it('does not name an attempt that is not in the session', () => {
    const progress = buildProgress({
      executions: [execution('0001-plan--attempt-01', 'plan', 1, 'completed', null, { turnKind: 'continue' })],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
      metrics: [measured('0001-plan--attempt-01', { resumesExecutionId: '0009-gone--attempt-01', routedFrom: '0008-gone--attempt-01' })],
    });
    expect(stagesOf(progress)[0]?.history[0]).toMatchObject({ retryOf: null, reason: null });
  });

  describe('why an attempt ran', () => {
    const reasonOfSecond = (
      turnKind: string | null,
      routed: boolean,
      sourceDecision: string | null = 'revise',
    ) => {
      const executions = [
        execution('0001-review--attempt-01', 'review', 1, 'completed', sourceDecision),
        execution('0002-plan--attempt-02', 'plan', 2, 'completed', null, { turnKind }),
      ];
      const metrics = [measured('0002-plan--attempt-02', routed ? { routedFrom: '0001-review--attempt-01' } : {})];
      const progress = buildProgress({ executions, plan: plan(['plan', 'review']), runningStageIds: [], latestExecutionId: null, metrics });
      return stagesOf(progress)[0]?.history[0]?.reason;
    };
    const fromReview = { stage: 'review', attempt: 1 };

    it('says nothing for a start, and nothing for a continue without a source', () => {
      expect(reasonOfSecond('start', false)).toBeNull();
      expect(reasonOfSecond('start', true)).toBeNull();
      expect(reasonOfSecond('continue', false)).toBeNull();
    });

    it('says the human answered for answers, whatever else is recorded', () => {
      expect(reasonOfSecond('answers', false)).toEqual({ kind: 'answer' });
      expect(reasonOfSecond('answers', true)).toEqual({ kind: 'answer' });
    });

    it('says revise only for a continue whose source decided revise, else routed', () => {
      expect(reasonOfSecond('continue', true)).toEqual({ kind: 'revise', from: fromReview });
      expect(reasonOfSecond('continue', true, 'rejected')).toEqual({ kind: 'routed', from: fromReview });
      expect(reasonOfSecond('continue', true, null)).toEqual({ kind: 'routed', from: fromReview });
    });

    it('keeps only the routed source when turn_kind is missing or unrecognized', () => {
      expect(reasonOfSecond(null, true)).toEqual({ kind: 'routed', from: fromReview });
      expect(reasonOfSecond('later', true)).toEqual({ kind: 'routed', from: fromReview });
      expect(reasonOfSecond(null, false)).toBeNull();
    });
  });

  it('marks an attempt that ended by asking a question, and no other', () => {
    const progress = buildProgress({
      executions: [
        execution('0001-plan--attempt-01', 'plan', 1, 'completed', null, { outcomeStatus: 'question' }),
        execution('0002-plan--attempt-02', 'plan', 2, 'completed', null, { outcomeStatus: 'complete' }),
      ],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
    });
    expect(stagesOf(progress)[0]?.history.map((attempt) => attempt.asked)).toEqual([true, false]);
  });

  it('gives each attempt the human input it opened with, and none to the others', () => {
    const inputs = new Map([
      ['0002-plan--attempt-02', { kind: 'reply' as const, text: 'go  on', origin: 'cut_off' as const }],
      ['0003-plan--attempt-03', { kind: 'answers' as const, text: '{"a":1}', origin: 'human' as const }],
    ]);
    const progress = buildProgress({
      executions: [
        execution('0001-plan--attempt-01', 'plan', 1, 'cancelled'),
        execution('0002-plan--attempt-02', 'plan', 2, 'completed'),
        execution('0003-plan--attempt-03', 'plan', 3, 'completed'),
      ],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
      inputs,
    });
    expect(stagesOf(progress)[0]?.history.map((attempt) => attempt.reply)).toEqual([
      null,
      { text: 'go on', origin: 'cut_off' },
      null,
    ]);
  });

  describe('totals', () => {
    const run = (metrics?: ExecutionView[], activeSeconds?: number | null) => buildProgress({
      executions: [
        execution('0001-plan--attempt-01', 'plan', 1, 'completed'),
        execution('0002-plan--attempt-02', 'plan', 2, 'completed'),
      ],
      plan: plan(['plan']),
      runningStageIds: [],
      latestExecutionId: null,
      metrics,
      activeSeconds,
    });
    const totalsOf = (progress: SessionProgress) => (progress.kind === 'empty' ? null : progress.totals);

    it('sums attempt time and cost, and keeps session active time apart', () => {
      const progress = run([
        measured('0001-plan--attempt-01', { wallSeconds: 60, usage: usageOf({ costUsd: 0.25 }) }),
        measured('0002-plan--attempt-02', { wallSeconds: 40, usage: usageOf({ costUsd: 0.5 }) }),
      ], 500);
      expect(totalsOf(progress)).toEqual({
        attempts: 2, runSeconds: 100, activeSeconds: 500,
        costUsd: 0.75,
        costMissing: 0
      });
    });

    it('counts attempts without a cost and leaves unreported figures null', () => {
      const progress = run([
        measured('0001-plan--attempt-01', { usage: usageOf({ costUsd: 1 }) }),
        measured('0002-plan--attempt-02', { usage: usageOf({ inputTokens: 3 }) }),
      ]);
      expect(totalsOf(progress)).toEqual({
        attempts: 2, runSeconds: null, activeSeconds: null,
        costUsd: 1,
        costMissing: 1
      });
    });

    it('counts an attempt without a metrics entry as missing its cost, and has no figures without metrics', () => {
      expect(totalsOf(run([measured('0001-plan--attempt-01', { usage: usageOf({ costUsd: 1 }) })]))).toMatchObject({ costUsd: 1, costMissing: 1 });
      expect(totalsOf(run())).toEqual({
        attempts: 2, runSeconds: null, activeSeconds: null,
        costUsd: null,
        costMissing: 2
      });
    });

    it('uses the same totals for role-session rows', () => {
      const roles = buildProgress({
        executions: [execution('0001-developer--attempt-01', 'developer', 1, 'completed')],
        plan: { kind: 'missing' },
        runningStageIds: [],
        latestExecutionId: null,
        metrics: [measured('0001-developer--attempt-01', { wallSeconds: 5, usage: usageOf({ costUsd: 2 }) })],
        activeSeconds: 9,
      });
      expect(totalsOf(roles)).toEqual({ attempts: 1, runSeconds: 5, activeSeconds: 9, costUsd: 2, costMissing: 0 });
    });
  });

  it('gives the same facts to execution rows of a role session', () => {
    const progress = buildProgress({
      executions: [execution('0001-developer--attempt-01', 'developer', 1, 'completed', null, { model: 'm', effort: 'high' })],
      plan: { kind: 'missing' },
      runningStageIds: [],
      latestExecutionId: null,
      metrics: [measured('0001-developer--attempt-01', { wallSeconds: 5, usage: usage(1, 2) })],
    });
    expect(progress.kind === 'executions' ? progress.rows[0] : null).toMatchObject({ model: 'm', effort: 'high', wallSeconds: 5, costUsd: null });
  });
});
});
