import * as vscode from 'vscode';

import type { SessionSnapshot } from '../core/model';
import type { GateClaim, GateHandle, OperationGate, OperationPhase } from '../core/operationGate';
import { sessionLabel } from '../core/sessionPresentation';
import { text } from '../text';
import type { ControlService } from './control';
import { acquireForeground, awaitQueued } from './foregroundGate';
import type { ProjectContext } from './projects';

const INFO_MESSAGE_MS = 5000;

/** A session of a project: what a foreground action takes the gate for. */
export interface SessionTarget {
  context: ProjectContext;
  sessionId: string;
}

/** The outcome of taking a session's gate for a foreground action. */
export type Entered =
  | { kind: 'held'; handle: GateHandle; snapshot: SessionSnapshot }
  | { kind: 'busy' }
  | { kind: 'gone' };

/**
 * How a foreground action takes a session's gate: ahead of any queued background summary read, with the snapshot
 * refreshed under the hold. The caller runs its checks on that snapshot and releases the hold before it shows any
 * refusal, so no message, modal or recovery command runs while it holds the gate.
 */
export class SessionEntry {
  readonly #gate: OperationGate;

  constructor(gate: OperationGate) {
    this.#gate = gate;
  }

  #key(target: SessionTarget): { kind: 'session'; project: string; sessionId: string } {
    return { kind: 'session', project: target.context.key, sessionId: target.sessionId };
  }

  /** Immediate on a free key, queued behind a summary read, `null` for any other holder. */
  public acquire(target: SessionTarget, phase: OperationPhase): Promise<GateHandle | null> {
    return acquireForeground(this.#gate, this.#key(target), phase);
  }

  /**
   * The caller's hold moved to `phase`, or a foreground acquisition when the caller holds nothing. A busy session
   * shows the existing message and gives `null`.
   */
  public async hold(target: SessionTarget, phase: OperationPhase, held?: GateHandle): Promise<GateHandle | null> {
    if (held !== undefined) {
      held.setPhase(phase);
      return held;
    }
    const handle = await this.acquire(target, phase);
    if (handle === null) vscode.window.setStatusBarMessage(text('prompts.operationBusy'), INFO_MESSAGE_MS);
    return handle;
  }

  /** The synchronous foreground decision; a queued claim shows waiting feedback after a second. */
  public claim(target: SessionTarget, phase: OperationPhase): GateClaim {
    const claim = this.#gate.claim(this.#key(target), phase);
    return claim.kind === 'queued' ? { kind: 'queued', handle: awaitQueued(claim.handle) } : claim;
  }

  /** Take the gate, then refresh the snapshot under the hold. */
  public async enter(target: SessionTarget, phase: OperationPhase): Promise<Entered> {
    const handle = await this.acquire(target, phase);
    if (handle === null) return { kind: 'busy' };
    const snapshot = target.context.store.refreshSession(target.sessionId);
    if (snapshot !== undefined) return { kind: 'held', handle, snapshot };
    handle.release();
    return { kind: 'gone' };
  }

  /** `enter`, showing the existing status message when the session is busy or gone. */
  public async enterOrExplain(
    target: SessionTarget,
    phase: OperationPhase,
  ): Promise<{ handle: GateHandle; snapshot: SessionSnapshot } | undefined> {
    const entered = await this.enter(target, phase);
    if (entered.kind === 'held') return entered;
    const message = entered.kind === 'busy' ? 'prompts.operationBusy' : 'prompts.sessionGone';
    vscode.window.setStatusBarMessage(text(message), INFO_MESSAGE_MS);
    return undefined;
  }

  /**
   * The snapshot for Reply's target capture, taken under a short hold that is released before this returns, or
   * without a hold while another foreground phase has the gate. It is the value `refreshSession` built, never a
   * later read of the store, because a listener inside the refresh can release a hold and let a read start.
   */
  public async capture(target: SessionTarget): Promise<SessionSnapshot | undefined> {
    for (;;) {
      const claim = this.claim(target, 'Sending reply');
      // No await between a `busy` decision and the capture: a read cannot take the gate in between.
      if (claim.kind === 'busy') return target.context.store.refreshSession(target.sessionId);
      const handle = claim.kind === 'held' ? claim.handle : await claim.handle;
      // A later waiter was settled as busy by the first one's hold: decide again.
      if (handle === null) continue;
      try {
        return target.context.store.refreshSession(target.sessionId);
      } finally {
        handle.release();
      }
    }
  }
}

/**
 * Continue a session under one hold: take the gate, judge the refreshed snapshot with `isEligible`, and dispatch
 * with the same handle (which re-checks the CLI, a foreign lock and any other operation). An ineligible session
 * releases the hold first and shows its existing message.
 */
export async function continueUnderHold(
  control: ControlService,
  target: SessionTarget,
  isEligible: (snapshot: SessionSnapshot) => boolean,
): Promise<void> {
  const entered = await control.entry.enterOrExplain(target, 'Starting');
  if (entered === undefined) return;
  if (!isEligible(entered.snapshot)) {
    entered.handle.release();
    const key = entered.snapshot.displayState.state === 'running' ? 'prompts.alreadyRunning' : 'prompts.notContinuable';
    vscode.window.setStatusBarMessage(text(key, { label: sessionLabel(entered.snapshot) }), INFO_MESSAGE_MS);
    return;
  }
  await control.continueSession(target.context, entered.snapshot, entered.handle);
}

/**
 * Stop a session. An extension-owned run's handle is reused as it always was. Otherwise Stop queues behind a summary
 * read and stops only a session that still runs after it.
 */
export async function stopSession(
  control: ControlService,
  context: ProjectContext,
  snapshot: SessionSnapshot,
): Promise<void> {
  const target = { context, sessionId: snapshot.sessionId };
  if (control.activeRun(context, target.sessionId) !== undefined) {
    await control.cancel(context, snapshot);
    return;
  }
  const entered = await control.entry.enterOrExplain(target, 'Stopping');
  if (entered === undefined) return;
  if (entered.snapshot.displayState.state === 'running') {
    await control.cancel(context, entered.snapshot, entered.handle);
    return;
  }
  entered.handle.release();
  const label = sessionLabel(entered.snapshot);
  vscode.window.setStatusBarMessage(text('prompts.notRunning', { label }), INFO_MESSAGE_MS);
}
