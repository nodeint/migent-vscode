import { isRecord } from './record';

/** Header actions, a closed set. The host maps each to an existing session command for the panel's own session. */
export const SESSION_ACTIONS = [
  'openResult',
  'openTask',
  'showLog',
  'copyId',
  'revealInExplorer',
  'revealInExplorerView',
  'openQuestions',
  'openMetrics',
  'answerQuestions',
  'openWorkflow',
  'completeSession',
  'renameSession',
  'start',
  'stop',
  'continue',
  'openFailure',
  'reply',
  'continueWithoutReply',
] as const;

export type SessionAction = (typeof SESSION_ACTIONS)[number];

/**
 * What the Overview page may ask the host to do. Intents carry identity only (a key, a name or a
 * session id), never a path or a command: the host resolves each against fresh data.
 */
export type ResultsIntent =
  /** `mode: 'source'` opens the file in its editor; without it a Markdown file opens as a preview. */
  | { intent: 'openOutput'; name: string; mode?: 'source' }
  | { intent: 'openNextFile' }
  | { intent: 'openNextStep'; workflow: string }
  | { intent: 'openManifest' }
  | { intent: 'openTargetWorkflow'; workflow: string }
  | { intent: 'openHandoffFile'; name: string }
  | { intent: 'copyValue'; kind: 'sessionId'; sessionId: string }
  | { intent: 'copyValue'; kind: 'handoffHash' | 'handoffSourcePath'; name: string }
  | { intent: 'openSession'; sessionId: string }
  | { intent: 'sessionAction'; action: SessionAction };

export type ResultsMessage = { type: 'ready' } | { type: 'intent'; value: ResultsIntent };

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function sessionAction(value: unknown): SessionAction | null {
  return SESSION_ACTIONS.find((action) => action === value) ?? null;
}

/** A copy intent: a session id, or a handoff artifact value resolved by name on the host. */
function copyIntent(message: Record<string, unknown>): ResultsIntent | null {
  if (message.kind === 'sessionId') {
    const sessionId = text(message.sessionId);
    return sessionId === null ? null : { intent: 'copyValue', kind: 'sessionId', sessionId };
  }
  if (message.kind === 'handoffHash' || message.kind === 'handoffSourcePath') {
    const name = text(message.name);
    return name === null ? null : { intent: 'copyValue', kind: message.kind, name };
  }
  return null;
}

/** An open-output intent: by name, and in the editor only when the page asks for the source. */
function outputIntent(message: Record<string, unknown>): ResultsIntent | null {
  const name = text(message.name);
  if (name === null) return null;
  return message.mode === 'source' ? { intent: 'openOutput', name, mode: 'source' } : { intent: 'openOutput', name };
}

function intentWith(message: Record<string, unknown>): ResultsIntent | null {
  switch (message.intent) {
    case 'openNextFile':
    case 'openManifest':
      return { intent: message.intent };
    case 'openOutput':
      return outputIntent(message);
    case 'openHandoffFile': {
      const name = text(message.name);
      return name === null ? null : { intent: message.intent, name };
    }
    case 'copyValue':
      return copyIntent(message);
    case 'openNextStep':
    case 'openTargetWorkflow': {
      const workflow = text(message.workflow);
      return workflow === null ? null : { intent: message.intent, workflow };
    }
    case 'sessionAction': {
      const action = sessionAction(message.action);
      return action === null ? null : { intent: 'sessionAction', action };
    }
    case 'openSession': {
      const sessionId = text(message.sessionId);
      return sessionId === null ? null : { intent: 'openSession', sessionId };
    }
    default:
      return null;
  }
}

/** Validate a message from the page. Anything outside the contract is dropped (null). */
export function parseResultsMessage(message: unknown): ResultsMessage | null {
  if (!isRecord(message)) return null;
  if (message.type === 'ready') return { type: 'ready' };
  if (message.type !== 'intent') return null;
  const value = intentWith(message);
  return value === null ? null : { type: 'intent', value };
}
