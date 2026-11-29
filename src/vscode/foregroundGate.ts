import * as vscode from 'vscode';

import type { GateHandle, GateKey, OperationGate, OperationPhase } from '../core/operationGate';
import { text } from '../text';

/** How long a queued action waits before the status bar says it is waiting for a summary read. */
export const WAIT_FEEDBACK_MS = 1000;

/**
 * Wait for a queued claim. After `WAIT_FEEDBACK_MS` the status bar names what is awaited; the message is cleared
 * when the claim settles, whether with a handle or with `null`.
 */
export async function awaitQueued(pending: Promise<GateHandle | null>): Promise<GateHandle | null> {
  let message: vscode.Disposable | undefined;
  const timer = setTimeout(() => {
    message = vscode.window.setStatusBarMessage(text('prompts.waitingForSummaryRead'));
  }, WAIT_FEEDBACK_MS);
  try {
    return await pending;
  } finally {
    clearTimeout(timer);
    message?.dispose();
  }
}

/** A foreground acquisition: immediate on a free key, queued behind a summary read, `null` for any other holder. */
export async function acquireForeground(
  gate: OperationGate,
  key: GateKey,
  phase: OperationPhase,
): Promise<GateHandle | null> {
  const claim = gate.claim(key, phase);
  if (claim.kind === 'held') return claim.handle;
  return claim.kind === 'queued' ? awaitQueued(claim.handle) : null;
}
