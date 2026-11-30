/**
 * Shared pieces of the Overview Summary integration suites: seeding sessions, the fixture CLI's logs, the
 * Overview helpers and message stubs. The fixture CLI is `fixtures/workspace/fake-migent.js` (`session show`).
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import * as vscode from 'vscode';

import type { OverviewModel } from '../core/overviewModel';
import type { ProjectContext } from '../vscode/projects';
import { createProject, type Env, executionRecord, manifest, migentPath, sleep, status, waitFor, write } from './harness';
import { buttonsLabelled, type RenderedPage, renderPage } from './pageRenderer.integration.test';

export const SESSION = 'sum1';
export const EXECUTION = '0001-plan--attempt-01';
export const SUMMARY_TEXT = '# Done\n\nShipped **it**.\n';

/** Run `body` with the fixture CLI configured by environment variables, restoring them afterwards. */
export async function withFake(settings: Record<string, string>, body: () => Promise<void>): Promise<void> {
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  try {
    await body();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

export const sessionPath = (env: Env, ...parts: string[]): string => migentPath(env.root, 'sessions', SESSION, ...parts);

export const eventLine = (seq: number, event: string): string =>
  `${JSON.stringify({ v: 1, seq, event, timestamp: '2026-11-01T10:15:30.000+00:00', execution_id: EXECUTION })}\n`;

export function seedSession(env: Env, state = 'completed', extra: Record<string, unknown> = {}): void {
  write(sessionPath(env, 'manifest.yaml'), manifest(SESSION, 'workflow_id: plan\n'));
  write(sessionPath(env, 'status.json'), status(state, { workflow_id: 'plan', latest_execution_id: EXECUTION, ...extra }));
  write(sessionPath(env, 'events.jsonl'), eventLine(1, 'session.created') + eventLine(2, 'execution.started'));
  write(sessionPath(env, 'executions', EXECUTION, 'execution.json'), executionRecord(EXECUTION, 'plan', { status: 'completed' }));
  write(sessionPath(env, 'task.md'), 'Do the work\n');
}

/** A blocked session whose latest execution carries an ordinary blocker (no questions). */
export function seedBlocked(env: Env): void {
  write(sessionPath(env, 'manifest.yaml'), manifest(SESSION, 'workflow_id: plan\n'));
  write(
    sessionPath(env, 'status.json'),
    status('blocked', { workflow_id: 'plan', latest_execution_id: EXECUTION, blocked_by_execution_ids: [EXECUTION] }),
  );
  write(sessionPath(env, 'events.jsonl'), eventLine(1, 'session.created'));
  write(
    sessionPath(env, 'executions', EXECUTION, 'execution.json'),
    executionRecord(EXECUTION, 'plan', { status: 'blocked', outcome: { blocker: 'needs a decision' } }),
  );
  write(sessionPath(env, 'executions', EXECUTION, 'response.md'), 'Which database?');
  write(
    sessionPath(env, 'executions', EXECUTION, 'conversation.json'),
    JSON.stringify({ history: [{ role: 'user', content: 'Read the task.' }] }),
  );
}

const OPTIONS = [
  { id: 'A', label: 'Keep', description: null },
  { id: 'B', label: 'Replace', description: null },
];

/** A session that waits on one human batch of two questions, in the per-execution layout. */
export function seedQuestions(env: Env): void {
  write(sessionPath(env, 'manifest.yaml'), manifest(SESSION, 'workflow_id: plan\n'));
  write(sessionPath(env, 'status.json'), status('question', { workflow_id: 'plan', latest_execution_id: EXECUTION }));
  write(
    sessionPath(env, 'executions', EXECUTION, 'execution.json'),
    executionRecord(EXECUTION, 'plan', { status: 'completed', outcome: { status: 'question' } }),
  );
  const question = (id: string, selection: string) => ({
    id,
    question: `Question ${id}?`,
    context: 'Some context',
    selection,
    options: OPTIONS,
    recommended: ['A'],
  });
  write(
    sessionPath(env, 'executions', EXECUTION, 'questions.json'),
    JSON.stringify({
      schema_version: 1,
      stage_id: 'plan',
      execution_id: EXECUTION,
      recipient: 'human',
      questions: [question('1', 'single'), question('2', 'multiple')],
    }),
  );
}

export function seedSummary(env: Env, basisSeq = 2): void {
  write(sessionPath(env, 'plugins', 'summarizer', 'summary.md'), SUMMARY_TEXT);
  write(sessionPath(env, 'plugins', 'summarizer', 'summary.meta.json'), JSON.stringify({ basis_seq: basisSeq }));
}

export const showCalls = (env: Env): { at: number; args: string[] }[] => {
  const file = path.join(env.root, 'fake-show.log');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { at: number; args: string[] });
};

export const argvCalls = (env: Env): string[][] => {
  const file = path.join(env.root, 'fake-argv.log');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
};

export const overviewOf = (env: Env, project: ProjectContext, sessionId = SESSION): OverviewModel | null => {
  const page = env.api.session.lastModel({ project: project.key, sessionId });
  return page?.tab === 'overview' ? page.overview : null;
};

export async function openOverview(env: Env, project: ProjectContext, sessionId = SESSION): Promise<void> {
  const identity = { project: project.key, sessionId };
  env.api.session.open(identity, { tab: 'overview' });
  await waitFor('panel opened', () => env.api.session.has(identity));
  await waitFor('overview model posted', () => overviewOf(env, project, sessionId) !== null);
}

export async function closeAll(env: Env): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await waitFor('panels closed', () => env.api.session.count === 0);
  await sleep(1500);
}

/**
 * Open the Overview and return the first model the host posted, before any read could change the session. It is
 * posted synchronously, so a click on one of its rendered buttons can happen later, while the read's lock is shown.
 */
export function openOverviewCapturing(env: Env, project: ProjectContext, sessionId = SESSION): CapturedPage {
  const identity = { project: project.key, sessionId };
  env.api.session.open(identity, { tab: 'overview' });
  const page = env.api.session.lastModel(identity);
  assert.ok(page?.tab === 'overview', 'the first Overview model was posted');
  return { model: page, revision: env.api.session.revision(identity) };
}

export interface CapturedPage {
  model: NonNullable<ReturnType<Env['api']['session']['lastModel']>>;
  revision: number;
}

/** Render a host model in the production page and return the page. */
export function renderModel(model: unknown, revision: number): RenderedPage {
  const page = renderPage();
  page.deliver({ revision, model });
  return page;
}

/**
 * Click the rendered button `label` of a captured page and pass the message the page emitted to the panel's handler,
 * as the webview would. The returned promise settles when the host finished handling it.
 */
export function clickRendered(
  env: Env,
  identity: { project: string; sessionId: string },
  captured: CapturedPage,
  label: string,
): Promise<void> {
  const page = renderModel(captured.model, captured.revision);
  const [button] = buttonsLabelled(page, label);
  assert.ok(button, `the page renders a ${label} button`);
  assert.equal(button.disabled, false, `${label} is enabled`);
  const before = page.posted.length;
  button.click();
  const message = page.posted.at(before);
  assert.ok(message, `clicking ${label} emitted a message`);
  return env.api.session.handle(identity, message);
}

/** Record the status bar messages the extension shows (the refusals of an action that finds no eligible state). */
export async function withStatusMessages(body: (shown: string[]) => Promise<void>): Promise<void> {
  const window = vscode.window as unknown as Record<string, unknown>;
  const saved = window.setStatusBarMessage;
  const shown: string[] = [];
  window.setStatusBarMessage = (message: string): vscode.Disposable => {
    shown.push(message);
    return { dispose: () => undefined };
  };
  try {
    await body(shown);
  } finally {
    window.setStatusBarMessage = saved;
  }
}

export const refusals = (env: Env): string[] => {
  const file = path.join(env.root, 'fake-refused.log');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
};

export const sessionState = (project: ProjectContext, sessionId = SESSION): string | undefined =>
  project.store.snapshot(sessionId)?.displayState.state;

export async function readyProject(env: Env, state = 'completed'): Promise<ProjectContext> {
  const project = await createProject(env);
  seedSession(env, state);
  await waitFor('session loaded', () => project.store.snapshot(SESSION) !== undefined);
  return project;
}

/** True while a summary read holds the session's gate. */
export const isReading = (env: Env, project: ProjectContext, sessionId = SESSION): boolean =>
  env.api.control.gate.current(project.key, sessionId)?.phase === 'Reading summary';

/**
 * Start a read that holds `session.lock` for `holdMs` and wait until it holds the gate. Opens the Overview, which is
 * what asks for the read.
 */
export async function startHeldRead(env: Env, project: ProjectContext, sessionId = SESSION): Promise<void> {
  await openOverview(env, project, sessionId);
  await waitFor("the read holds the session's gate", () => isReading(env, project, sessionId), 8000);
}

/** Queue one more read behind the running one: an explicit Refresh makes it pending. */
export async function queueRefresh(): Promise<void> {
  await vscode.commands.executeCommand('migent.refresh');
}

export interface Shown {
  kind: 'info' | 'warning' | 'error';
  message: string;
}

/**
 * Record every notification and answer a modal or warning from `answer` (a button label, or undefined to dismiss).
 * The window functions are restored afterwards.
 */
export async function withMessages(
  answer: (message: string) => string | undefined,
  body: (shown: Shown[]) => Promise<void>,
): Promise<void> {
  const window = vscode.window as unknown as Record<string, unknown>;
  const saved = {
    info: window.showInformationMessage,
    warning: window.showWarningMessage,
    error: window.showErrorMessage,
  };
  const shown: Shown[] = [];
  const stub =
    (kind: Shown['kind']) =>
    (message: string): Promise<string | undefined> => {
      shown.push({ kind, message });
      return Promise.resolve(answer(message));
    };
  window.showInformationMessage = stub('info');
  window.showWarningMessage = stub('warning');
  window.showErrorMessage = stub('error');
  try {
    await body(shown);
  } finally {
    window.showInformationMessage = saved.info;
    window.showWarningMessage = saved.warning;
    window.showErrorMessage = saved.error;
  }
}

/** Answer the quick reply box with `reply`, as if it were typed and accepted. Restored afterwards. */
export async function withQuickReply(reply: string, body: () => Promise<void>): Promise<void> {
  const window = vscode.window as unknown as Record<string, unknown>;
  const saved = window.createInputBox;
  window.createInputBox = () => {
    const handlers: Record<string, () => void> = {};
    const box = {
      value: '',
      buttons: [],
      title: '',
      prompt: '',
      placeholder: '',
      ignoreFocusOut: false,
      validationMessage: undefined as string | undefined,
      onDidChangeValue: () => ({ dispose: () => undefined }),
      onDidAccept: (fn: () => void) => (handlers.accept = fn),
      onDidTriggerButton: (fn: () => void) => (handlers.button = fn),
      onDidHide: (fn: () => void) => (handlers.hide = fn),
      hide: () => handlers.hide?.(),
      dispose: () => undefined,
      show: () => {
        setTimeout(() => {
          box.value = reply;
          handlers.accept?.();
        }, 0);
      },
    };
    return box;
  };
  try {
    await body();
  } finally {
    window.createInputBox = saved;
  }
}

export const identityOf = (project: ProjectContext, sessionId = SESSION): { project: string; sessionId: string } => {
  assert.ok(project.key);
  return { project: project.key, sessionId };
};
