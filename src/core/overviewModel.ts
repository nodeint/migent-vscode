import type { EventEntry } from './eventTail';
import type { ExecutionEntry } from './executions';
import type { HandoffSummary } from './handoffDocument';
import type { HumanInputFact } from './humanInput';
import { manifestRole } from './manifest';
import type { MarkdownBlock } from './markdownBlocks';
import { type OverviewActions,overviewActions } from './overviewActions';
import type { QuestionEntry } from './questions';
import { buildResultsModel, type ResultsInput, type ResultsModel,type ResultsNext } from './resultsModel';
import { buildActivity, type SessionActivity } from './sessionActivity';
import type { ExecutionView } from './sessionMetricsModel';
import { buildProgress, type SessionProgress } from './sessionProgress';
import { buildSummary, NO_SESSION_SUMMARY, type SessionSummary } from './sessionSummary';
import type { SessionStagePlan } from './workflowStages';

/**
 * The Overview page data: the existing results blocks plus the Status, Progress,
 * Latest activity and action fields. The host reads executions, the stage plan
 * and recent events; this builder never touches disk.
 */
/** The stored session summary as an inert block tree, with the CLI's freshness and plugin facts. */
export interface OverviewDigest {
  stale: boolean;
  pluginOff: boolean;
  blocks: MarkdownBlock[];
}

export type OverviewModel = ResultsModel & {
  /** The summarizer's stored summary; null when none is shown. */
  digest: OverviewDigest | null;
  summary: SessionSummary;
  progress: SessionProgress;
  activity: SessionActivity;
  actions: OverviewActions;
  /** What to do after a Completed session; null for any other state or an unusable `next.json`. */
  nextStep: NextStepAction | null;
};

export type NextStepAction =
  | { kind: 'run'; workflow: string }
  | { kind: 'choose'; count: number }
  | { kind: 'blocked'; count: number }
  | { kind: 'done' };

/**
 * The next action of a Completed session, from the per-suggestion launch states. Only suggestions that can launch
 * and have no child yet count as actionable; blocked ones never raise a count or turn `run` into `choose`.
 */
export function nextStepAction(state: string, next: ResultsNext): NextStepAction | null {
  if (state !== 'completed') return null;
  if (next.state === 'missing') return { kind: 'done' };
  if (next.state !== 'ok') return null;
  const notRun = next.suggestions.filter((suggestion) => suggestion.children.length === 0);
  const actionable = notRun.filter((suggestion) => suggestion.launch.state === 'ready');
  if (actionable.length === 1) return { kind: 'run', workflow: actionable[0].workflow };
  if (actionable.length > 1) return { kind: 'choose', count: actionable.length };
  if (notRun.length > 0) return { kind: 'blocked', count: notRun.length };
  return { kind: 'done' };
}

export interface OverviewInput extends ResultsInput {
  executions: readonly ExecutionEntry[];
  plan: SessionStagePlan;
  /** `metrics.json` executions when the file is readable; the host passes none otherwise. */
  metrics?: readonly ExecutionView[];
  /** `metrics.json` `totals.active_seconds`: the session's active time. */
  activeSeconds?: number | null;
  /** The handoff summary of each execution; the host passes none when unreadable. */
  summaries?: ReadonlyMap<string, HandoffSummary>;
  /** The answered-question count by asking execution. */
  answers?: ReadonlyMap<string, number>;
  /** The human input each execution opened with; the host reads it for any session state. */
  inputs?: ReadonlyMap<string, HumanInputFact>;
  /** Already-read recent events; the host passes none unless the session is Running. */
  events: readonly EventEntry[];
  /** The cached summary read; the host passes none when nothing is shown. */
  digest?: OverviewDigest | null;
  /** The recorded questions (`questions.json`); the Status card counts those still pending. */
  questions?: readonly QuestionEntry[];
}

function pendingCount(questions: readonly QuestionEntry[] | undefined): number {
  return (questions ?? []).filter(({ status }) => status === 'pending').length;
}

export function buildOverviewModel(input: OverviewInput): OverviewModel {
  const base = buildResultsModel(input);
  const snapshot = input.snapshots.find((candidate) => candidate.sessionId === input.sessionId);
  if (snapshot === undefined) {
    return {
      ...base,
      digest: null,
      summary: NO_SESSION_SUMMARY,
      progress: { kind: 'empty' },
      activity: { visible: false },
      actions: { primary: null, secondary: [] },
      nextStep: null,
    };
  }

  const summary = buildSummary(snapshot, input.executions, pendingCount(input.questions));
  return {
    ...base,
    digest: input.digest ?? null,
    summary,
    progress: buildProgress({
      executions: input.executions,
      plan: input.plan,
      runningStageIds: [],
      latestExecutionId: snapshot.status?.latest_execution_id ?? null,
      metrics: input.metrics,
      activeSeconds: input.activeSeconds,
      inputs: input.inputs,
      summaries: input.summaries,
      answers: input.answers,
      sessionRole: manifestRole(snapshot.manifest),
    }),
    activity: summary.isRunning ? buildActivity(input.events) : { visible: false },
    actions: overviewActions(snapshot, summary.latestExecution),
    nextStep: nextStepAction(snapshot.displayState.state, base.next),
  };
}
