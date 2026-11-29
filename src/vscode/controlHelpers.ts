import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import * as vscode from 'vscode';

import { invokeCaptured, invokeText } from '../cli/invoke';
import type { LaunchSpec } from '../cli/locate';
import { doctorArgs, doctorLines, parseDoctorOutput, renameArgs } from '../core/controlArgs';
import type { SessionSnapshot } from '../core/model';
import { workflowDraftPath } from '../core/paths';
import { sessionLabel } from '../core/sessionPresentation';
import { text } from '../text';
import { notify, progress, show } from './notices';
import type { ProjectContext } from './projects';

const COMPLETED_MESSAGE_MS = 3000;
/** `<session-id>/task.md` relative to `.migent/sessions`. */
const TASK_PATH_PARTS = 2;

/** Whether persisted state shows the command had an effect on the session. */
export function isEffectConfirmed(
  context: ProjectContext,
  sessionId: string,
  before: SessionSnapshot | undefined,
): boolean {
  const now = context.store.snapshot(sessionId);
  if (now === undefined) return false;
  if (now.lock.kind === 'alive') return true;
  if (before === undefined) return now.status !== null;
  return (
    now.status?.latest_execution_id !== before.status?.latest_execution_id ||
    now.displayState.state !== before.displayState.state
  );
}

/** Project and session id of the editor document `uri`, when it is a session's `task.md`. */
export function sessionOfTask(
  projects: readonly ProjectContext[],
  uri: vscode.Uri,
): { context: ProjectContext; sessionId: string } | undefined {
  for (const context of projects) {
    const relative = path.relative(path.join(context.root, '.migent', 'sessions'), uri.fsPath);
    const parts = relative.split(path.sep);
    if (relative.startsWith('..') || path.isAbsolute(relative) || parts.length !== TASK_PATH_PARTS) continue;
    if (parts[1] === 'task.md') return { context, sessionId: parts[0] };
  }
  return undefined;
}

/**
 * Whether the session directory holds its editable `workflow.yaml`. The CLI keeps it after freezing.
 *
 * This reads session data, not the CLI version: a session prepared before CLI 0.3.5 has no file.
 */
export function hasWorkflowDraft(projectRoot: string, sessionId: string): boolean {
  return existsSync(workflowDraftPath(projectRoot, sessionId));
}

/**
 * Whether a finished command is a proven pre-execution rejection of a prepared session's draft: it started from
 * `prepared`, the CLI reported a configuration error, the session still reads `prepared` and no runner holds it.
 */
export function isRejectedStart(
  context: ProjectContext,
  input: { sessionId: string; before: SessionSnapshot | undefined; outcome: string },
): boolean {
  const { sessionId, before, outcome } = input;
  if (outcome !== 'ConfigError' || before?.displayState.state !== 'prepared') return false;
  const now = context.store.snapshot(sessionId);
  return hasWorkflowDraft(context.root, sessionId) && now?.displayState.state === 'prepared' && now.lock.kind !== 'alive';
}

/**
 * Report a finished `session complete`. The CLI warns on stderr about each missing required artifact and
 * completes anyway; the warnings go to the log only, and the status bar message is the same either way.
 */
export function reportCompleted(
  snapshot: SessionSnapshot,
  warnings: string,
  sinks: { log: (line: string) => void },
): void {
  if (warnings !== '') sinks.log(text('documents.logCompleteWarnings', { warnings }));
  vscode.window.setStatusBarMessage(text('prompts.completedStatus', { label: sessionLabel(snapshot) }), COMPLETED_MESSAGE_MS);
}

/**
 * Run `session rename` and report a failure. The CLI usability check runs here, at dispatch, because it can change
 * while the title prompt is open. Success returns through the `title.json` watcher.
 */
export async function runRename(
  target: { context: ProjectContext; snapshot: SessionSnapshot; title: string },
  control: { ensureWritable: (context: ProjectContext) => Promise<boolean>; showLog: () => void },
  runtime: readonly [launch: LaunchSpec | undefined, env: NodeJS.ProcessEnv, output: vscode.LogOutputChannel],
): Promise<void> {
  const { context, snapshot, title } = target;
  const [launch, env, output] = runtime;
  if (!(await control.ensureWritable(context)) || launch === undefined) return;
  const options = { cwd: context.root, env, timeoutMs: 30_000 };
  const result = await progress('control.renaming', { label: sessionLabel(snapshot) }, () =>
    invokeCaptured(launch, renameArgs(snapshot.sessionId, title), options),
  );
  if (result.kind === 'ok') return;
  const detail = result.error.stderr.trim() || result.error.detail;
  output.error(text('documents.logRenameFailed', { detail }));
  const picked = await show('control.renameFailed', { detail });
  if (picked === 'viewLog') control.showLog();
}

export async function runDoctor(
  context: ProjectContext,
  runtime: { launch: LaunchSpec; env: NodeJS.ProcessEnv; output: vscode.LogOutputChannel; showLog: () => void },
): Promise<void> {
  const { launch, env, output, showLog } = runtime;
  const options = { cwd: context.root, env, timeoutMs: 30_000 };
  const result = await progress('control.doctorRunning', undefined, () => invokeText(launch, doctorArgs(), options));
  const checks = parseDoctorOutput(result.kind === 'ok' ? result.value : (result.error.stdout ?? ''));
  if (checks === null) {
    const detail = result.kind === 'error' ? result.error.stderr.trim() || result.error.detail : text('states.unexpectedOutput');
    output.error(text('documents.logDoctorFailed', { detail }));
    const picked = await show('control.doctorFailed', { detail });
    if (picked === 'viewLog') showLog();
    return;
  }
  output.appendLine(text('documents.doctorHeading', { folder: context.folder.name }));
  for (const line of doctorLines(checks)) output.appendLine(line);
  showLog();
}

/** `session prepare` has already written an empty `task.md`, so the user's task replaces it. */
export async function writeTaskText(file: string, content = ''): Promise<void> {
  try {
    await writeFile(file, content, { encoding: 'utf8' });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    notify('control.taskNotWritten', { detail });
  }
}
