import type { ScanOutcome, SessionSnapshot } from './model';
import { pendingQuestions } from './questions';

export type SessionGroup = 'running' | 'attention' | 'prepared' | 'recent';

/** Placement in the Sessions tree: each session appears in exactly one group. */
export function groupOf(snapshot: SessionSnapshot): SessionGroup {
  switch (snapshot.displayState.state) {
    case 'running':
      // A running session with pending questions stays here; the questions are an indicator.
      return 'running';
    case 'question':
    case 'blocked':
    case 'expired':
    case 'failed':
    case 'stopped':
    case 'unknown':
      return 'attention';
    case 'prepared':
      return 'prepared';
    case 'completed':
    case 'cancelled':
      return 'recent';
  }
}

export function pendingQuestionCount(_snapshot: SessionSnapshot): number {
  return pendingQuestions().length;
}

/**
 * Counted toward the badge and status bar: Blocked, Failed, Question, or pending
 * questions in any state. Unknown is never counted (its status cannot be trusted);
 * Stopped is counted only through pending questions.
 */
export function isCounted(snapshot: SessionSnapshot): boolean {
  const { state } = snapshot.displayState;
  if (state === 'unknown') return false;
  return (
    state === 'blocked' ||
    state === 'failed' ||
    state === 'question' ||
    state === 'expired' ||
    pendingQuestionCount(snapshot) > 0
  );
}

/**
 * Never hidden by the session window: work that is running or needs a person, and
 * prepared sessions that have not been started yet. Applies
 * to Unknown too when it carries pending questions, so the window cannot bury them.
 */
export function isRetentionExempt(snapshot: SessionSnapshot): boolean {
  const { state } = snapshot.displayState;
  return (
    state === 'running' ||
    state === 'prepared' ||
    state === 'question' ||
    state === 'blocked' ||
    state === 'expired' ||
    pendingQuestionCount(snapshot) > 0
  );
}

/** Aggregate for welcome content across projects: `loading` until the first load finished. */
export type SessionsState = 'loading' | 'empty' | 'error' | 'ready';

export function aggregateSessionsState(scans: readonly ScanOutcome[], isLoaded: boolean): SessionsState {
  if (!isLoaded) return 'loading';
  if (scans.some((scan) => scan.state === 'unreadable')) return 'error';
  return scans.some((scan) => scan.eligible.length > 0) ? 'ready' : 'empty';
}

export interface AttentionSummary {
  running: number;
  /** Unique counted sessions (one session with a blocker and questions counts once). */
  needsAttention: number;
  blocked: number;
  failed: number;
  /** Sessions in the Question state. */
  asking: number;
  /** Total pending question records across counted sessions. */
  pendingQuestions: number;
}

export function summarize(snapshots: readonly SessionSnapshot[]): AttentionSummary {
  const summary: AttentionSummary = {
    running: 0,
    needsAttention: 0,
    blocked: 0,
    failed: 0,
    asking: 0,
    pendingQuestions: 0,
  };
  for (const snapshot of snapshots) {
    const { state } = snapshot.displayState;
    if (state === 'running') summary.running += 1;
    if (!isCounted(snapshot)) continue;
    summary.needsAttention += 1;
    summary.pendingQuestions += pendingQuestionCount(snapshot);
    if (state === 'blocked') summary.blocked += 1;
    if (state === 'failed') summary.failed += 1;
    if (state === 'question') summary.asking += 1;
  }
  return summary;
}
