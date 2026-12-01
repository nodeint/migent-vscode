import {
  executionBlocker,
  executionCause,
  executionDecision,
  executionEffort,
  type ExecutionEntry,
  executionOutcomeStatus,
} from './executions';
import type { HandoffSummary } from './handoffDocument';
import type { HumanInputFact, InputOrigin } from './humanInput';
import type { ExecutionView } from './sessionMetricsModel';
import type { SessionStagePlan } from './workflowStages';

/**
 * State of one stage or execution row. `unknown` keeps a status this extension
 * does not recognize visible instead of silently dropping it.
 */
export type ProgressState =
  | 'not-run'
  | 'running'
  | 'blocked'
  | 'failed'
  | 'stopped'
  | 'cancelled'
  | 'completed'
  | 'skipped'
  | 'unknown';

/** Another attempt, named by its stage and attempt number. */
export interface AttemptRef {
  readonly stage: string;
  readonly attempt: number;
}

/**
 * Why an attempt ran, when the data says so: it followed the human's answer, or a review's decision routed to it
 * (`revise` when that decision was `revise`, `routed` for any other decision).
 */
export type RunReason =
  | { readonly kind: 'answer' }
  | { readonly kind: 'revise'; readonly from: AttemptRef }
  | { readonly kind: 'routed'; readonly from: AttemptRef };

/** The reply an attempt opened with; answers are not carried, only their count on the asking attempt. */
export interface ReplyFact {
  readonly text: string | null;
  readonly origin: InputOrigin | null;
}

/** What an attempt shows beyond its state. Every field is null when the source does not say. */
export interface AttemptFacts {
  /** The stage's role, else the role `metrics.json` records for the attempt. */
  readonly role: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  /** One line: the handoff summary, else the blocker, else the recorded error; whitespace collapsed. */
  readonly summary: string | null;
  readonly createdAt: string | null;
  readonly wallSeconds: number | null;
  /** The cost `metrics.json` reports; null when it has none. */
  readonly costUsd: number | null;
  /** Why the attempt ran (`turn_kind` with `routed_from`); null when it started the stage or the data is not enough. */
  readonly reason: RunReason | null;
  /** The failed, stopped, cancelled or blocked attempt this one resumed, when nothing else explains the run. */
  readonly retryOf: AttemptRef | null;
  /** True when the attempt ended by asking a question (`outcome.status: question`). */
  readonly asked: boolean;
  /** On an asking attempt, the number of questions answered so far; null otherwise or without a recorded answer. */
  readonly answerCount: number | null;
  /** The reply this attempt opened with; null when none is recorded or the input was answers. */
  readonly reply: ReplyFact | null;
}

/** The attempts of one Progress block added up, for its header. */
export interface ProgressTotals {
  readonly attempts: number;
  /** Sum of the shown attempts' durations. Null when no attempt reports one. */
  readonly runSeconds: number | null;
  /** `metrics.json` `totals.active_seconds`: the session's active time. Null when not reported. */
  readonly activeSeconds: number | null;
  /** Sum of the reported costs; null when no attempt reports one. */
  readonly costUsd: number | null;
  /** Attempts without a cost, so a summed cost understates the spend. */
  readonly costMissing: number;
}

/** One attempt of a stage, for the attempt history. */
export interface StageAttempt extends AttemptFacts {
  /** The execution id, the identity of the attempt across reposts and views. */
  executionId: string;
  /** The execution order in the session, so attempts of every stage sort in the order they ran. */
  order: number;
  attempt: number;
  state: ProgressState;
  decision: string | null;
  completedAt: string | null;
}

/** One workflow stage. `attempts` is the latest run's attempt, null until it runs. */
export interface StageProgressRow {
  id: string;
  state: ProgressState;
  attempts: number | null;
  decision: string | null;
  /** Every non-skipped attempt, oldest first. The last one is the latest. */
  history: StageAttempt[];
  /** When the latest attempt completed; null while it runs or when unknown. */
  completedAt: string | null;
  isCurrent: boolean;
}

/** One execution, used for role sessions and workflows whose plan is unknown. */
export interface ExecutionProgressRow extends AttemptFacts {
  executionId: string;
  stage: string;
  attempt: number;
  state: ProgressState;
  decision: string | null;
  completedAt: string | null;
  isCurrent: boolean;
}

/** `empty` is reserved for a session that is not available to the page. */
export type SessionProgress =
  | { kind: 'stages'; rows: StageProgressRow[]; totals: ProgressTotals }
  | { kind: 'executions'; rows: ExecutionProgressRow[]; totals: ProgressTotals }
  | { kind: 'empty' };

export interface ProgressInput {
  executions: readonly ExecutionEntry[];
  plan: SessionStagePlan;
  /** Stage ids the session status reports as running now. */
  runningStageIds: readonly string[];
  /** `status.json` `latest_execution_id`, used to find the latest running execution. */
  latestExecutionId: string | null;
  /** `metrics.json` executions; absent for an old or running session, which then shows no duration or tokens. */
  metrics?: readonly ExecutionView[];
  /** `metrics.json` `totals.active_seconds`; absent when the file is. */
  activeSeconds?: number | null;
  /** The human input each execution opened with, by execution id (`readInputIndex`); absent when none was read. */
  inputs?: ReadonlyMap<string, HumanInputFact>;
  /** The handoff summary by execution id (`readHandoffIndex`). */
  summaries?: ReadonlyMap<string, HandoffSummary>;
  /** The answered-question count by asking execution id. */
  answers?: ReadonlyMap<string, number>;
  /** The role of a role session, used for execution rows. */
  sessionRole?: string | null;
}

function stateOf(status: string | null): ProgressState {
  switch (status) {
    case 'running':
    case 'blocked':
    case 'failed':
    case 'stopped':
    case 'cancelled':
    case 'completed':
    case 'skipped':
      return status;
    default:
      return 'unknown';
  }
}

/** An attempt whose process completed but whose outcome is `blocked` shows as blocked. */
function attemptState(execution: ExecutionEntry): ProgressState {
  return stateOf(executionOutcomeStatus(execution.execution) === 'blocked' ? 'blocked' : execution.execution.status);
}

function lastMatching<T>(items: readonly T[], isMatch: (item: T) => boolean): T | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item !== undefined && isMatch(item)) return item;
  }
  return null;
}

/** The latest execution that is running: the status's latest one when it says so, else the last one. */
function latestRunning(
  executions: readonly ExecutionEntry[],
  latestExecutionId: string | null,
): ExecutionEntry | null {
  const latest = executions.find((execution) => execution.id === latestExecutionId);
  if (latest?.execution.status === 'running') return latest;
  return lastMatching(executions, (execution) => execution.execution.status === 'running');
}

function sum(values: readonly (number | null)[]): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length === 0 ? null : present.reduce((total, value) => total + value, 0);
}

/**
 * Why an attempt ran. `answers` is the human's answer; `continue` is a revision only when the attempt that routed
 * here decided `revise`, and says nothing without a source. An unknown or missing `turn_kind` keeps the source, if any.
 */
function reasonOf(
  turnKind: string | null,
  from: AttemptRef | null,
  source: ExecutionEntry | undefined,
): RunReason | null {
  if (turnKind === 'answers') return { kind: 'answer' };
  if (turnKind === 'start' || from === null) return null;
  if (turnKind === 'continue' && source !== undefined && executionDecision(source.execution) === 'revise') return { kind: 'revise', from };
  return { kind: 'routed', from };
}

function totalsOf(attempts: readonly AttemptFacts[], activeSeconds: number | null): ProgressTotals {
  return {
    attempts: attempts.length,
    runSeconds: sum(attempts.map((attempt) => attempt.wallSeconds)),
    activeSeconds,
    costUsd: sum(attempts.map((attempt) => attempt.costUsd)),
    costMissing: attempts.filter((attempt) => attempt.costUsd === null).length,
  };
}

const RETRYABLE: readonly ProgressState[] = ['failed', 'stopped', 'cancelled', 'blocked'];

function line(value: string | null = null): string | null {
  const collapsed = (value ?? '').replaceAll(/\s+/g, ' ').trim();
  return collapsed === '' ? null : collapsed;
}

interface FactsSource {
  executions: readonly ExecutionEntry[];
  metrics: readonly ExecutionView[];
  inputs: ReadonlyMap<string, HumanInputFact>;
  summaries: ReadonlyMap<string, HandoffSummary>;
  answers: ReadonlyMap<string, number>;
  /** The role the plan or session names for the attempt; null falls back to `metrics.json`. */
  roleOf: (execution: ExecutionEntry) => string | null;
}

/** The summary line: the handoff summary, else a blocker (outcome, then handoff), else the recorded error. */
function summaryOf(execution: ExecutionEntry, handoff: HandoffSummary | undefined): string | null {
  return (
    line(handoff?.summary) ??
    line(executionBlocker(execution.execution)) ??
    line(handoff?.blocker) ??
    line(executionCause(execution.execution))
  );
}

function replyOf(input: HumanInputFact | undefined): ReplyFact | null {
  return input?.kind === 'reply' ? { text: line(input.text), origin: input.origin } : null;
}

/** The facts of every execution by id, resolving `retry of` and `routed from` to named attempts. */
function factsOf(source: FactsSource): (execution: ExecutionEntry) => AttemptFacts {
  const byId = new Map(source.executions.map((execution) => [execution.id, execution]));
  const metricsById = new Map(source.metrics.map((entry) => [entry.id, entry]));
  const refOf = (id: string | null | undefined): AttemptRef | null => {
    const target = id === null || id === undefined ? undefined : byId.get(id);
    return target === undefined ? null : { stage: target.execution.stage_id, attempt: target.attempt };
  };
  /** The attempt this one resumed, only when it ended without success and nothing else explains the run. */
  const retryOf = (execution: ExecutionEntry, measured: ExecutionView | undefined, reason: RunReason | null) => {
    if (reason !== null) return null;
    const resumedId = execution.execution.resumes_execution_id ?? measured?.resumesExecutionId ?? null;
    const resumed = resumedId === null ? undefined : byId.get(resumedId);
    return resumed !== undefined && RETRYABLE.includes(attemptState(resumed)) ? refOf(resumedId) : null;
  };
  return (execution) => {
    const measured = metricsById.get(execution.id);
    const reason = reasonOf(
      execution.execution.turn_kind ?? null,
      refOf(measured?.routedFrom),
      byId.get(measured?.routedFrom ?? ''),
    );
    const isAsked = executionOutcomeStatus(execution.execution) === 'question';
    const answered = source.answers.get(execution.id) ?? 0;
    return {
      role: source.roleOf(execution) ?? line(measured?.role),
      model: execution.execution.model ?? null,
      effort: executionEffort(execution.execution),
      summary: summaryOf(execution, source.summaries.get(execution.id)),
      createdAt: execution.execution.created_at,
      wallSeconds: measured?.wallSeconds ?? null,
      costUsd: measured?.usage.costUsd ?? null,
      reason,
      retryOf: retryOf(execution, measured, reason),
      asked: isAsked,
      answerCount: isAsked && answered >= 1 ? answered : null,
      reply: replyOf(source.inputs.get(execution.id)),
    };
  };
}

interface StageContext {
  facts: (execution: ExecutionEntry) => AttemptFacts;
  executions: readonly ExecutionEntry[];
  runningStageIds: ReadonlySet<string>;
  running: ExecutionEntry | null;
}

function stageRow(id: string, context: StageContext): StageProgressRow {
  const stageExecutions = context.executions.filter((execution) => execution.execution.stage_id === id);
  const chosen =
    lastMatching(stageExecutions, (execution) => execution.execution.status !== 'skipped') ??
    stageExecutions.at(-1) ??
    null;
  return {
    id,
    state: chosen === null ? 'not-run' : attemptState(chosen),
    attempts: chosen?.attempt ?? null,
    decision: chosen === null ? null : executionDecision(chosen.execution),
    history: stageExecutions
      .filter((execution) => execution.execution.status !== 'skipped')
      .map((execution) => ({
        executionId: execution.id,
        order: execution.order,
        attempt: execution.attempt,
        state: attemptState(execution),
        decision: executionDecision(execution.execution),
        completedAt: execution.execution.completed_at ?? null,
        ...context.facts(execution),
      })),
    completedAt: chosen?.execution.completed_at ?? null,
    isCurrent:
      context.runningStageIds.has(id) ||
      (context.runningStageIds.size === 0 && context.running?.execution.stage_id === id),
  };
}

/**
 * Build the Progress rows: one per declared stage when the session's workflow is
 * readable, else one per execution. Stage ids that have executions but are no
 * longer declared are appended in execution order, so a workflow edit never hides
 * work that already ran. Pure: the caller reads executions, the plan and status.
 */
export function buildProgress(input: ProgressInput): SessionProgress {
  const executions = [...input.executions].sort(
    (left, right) => left.order - right.order || (left.id < right.id ? -1 : 1),
  );
  const running = latestRunning(executions, input.latestExecutionId);
  const activeSeconds = input.activeSeconds ?? null;
  const common = {
    executions,
    metrics: input.metrics ?? [],
    inputs: input.inputs ?? new Map<string, HumanInputFact>(),
    summaries: input.summaries ?? new Map<string, HandoffSummary>(),
    answers: input.answers ?? new Map<string, number>(),
  };

  if (input.plan.kind !== 'ok' || input.plan.stages.length === 0) {
    const sessionRole = line(input.sessionRole);
    const facts = factsOf({ ...common, roleOf: () => sessionRole });
    const rows: ExecutionProgressRow[] = executions.map((execution) => ({
      executionId: execution.id,
      stage: execution.execution.stage_id,
      attempt: execution.attempt,
      state: attemptState(execution),
      decision: executionDecision(execution.execution),
      completedAt: execution.execution.completed_at ?? null,
      isCurrent: execution.id === running?.id,
      ...facts(execution),
    }));
    return { kind: 'executions', rows, totals: totalsOf(rows, activeSeconds) };
  }

  const roles = new Map(input.plan.stages.map((stage) => [stage.id, stage.role]));
  const facts = factsOf({ ...common, roleOf: (execution) => roles.get(execution.execution.stage_id) ?? null });
  const runningStageIds = new Set(input.runningStageIds);
  const planned = new Set(input.plan.stages.map((stage) => stage.id));
  const extraStages: string[] = [];
  for (const execution of executions) {
    const stage = execution.execution.stage_id;
    if (stage === '' || planned.has(stage) || extraStages.includes(stage)) continue;
    extraStages.push(stage);
  }
  const rows = [...input.plan.stages.map((stage) => stage.id), ...extraStages].map((id) =>
    stageRow(id, { facts, executions, runningStageIds, running }));
  return { kind: 'stages', rows, totals: totalsOf(rows.flatMap((row) => row.history), activeSeconds) };
}
