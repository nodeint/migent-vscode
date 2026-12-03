import path from 'node:path';

import * as vscode from 'vscode';

import type { SessionSnapshot } from '../../core/model';
import type { OperationGate } from '../../core/operationGate';
import { listOutputs, publishedOutputs } from '../../core/outputs';
import { EXECUTIONS_DIRNAME, FAILURE_REPORT_FILENAME, QUESTIONS_FILENAME, sessionDir, TASK_FILENAME } from '../../core/paths';
import { questionsFileToOpen } from '../../core/questions';
import { sessionLabel } from '../../core/sessionPresentation';
import { nextSessionWindow } from '../../core/store';
import { text } from '../../text';
import type { CapabilityService } from '../capability';
import { copyFileToClipboard } from '../copyFile';
import { openFile, openReadOnly } from '../openFile';
import { type PickedSession,pickSession } from '../pick';
import type { ProjectRegistry } from '../projects';
import type { ActiveTarget } from '../session/panels';
import { isTreeNode } from '../views/nodes';
import { isMetaFileNode } from '../views/projectNodes';
import { clearSessions } from './clearSessions';
import { deleteSession } from './deleteSession';

const INFO_MESSAGE_MS = 5000;


/** Command arguments are typed tree nodes; an absent or foreign argument means "ask the user". */
interface Target {
  project: string;
  sessionId: string;
  executionId?: string;
  outputUri?: vscode.Uri;
}

/** A notification names its session explicitly: `{ project, sessionId }` without a tree node's `kind`. */
function explicitTarget(arg: unknown): Target | undefined {
  if (typeof arg !== 'object' || arg === null || !('project' in arg) || !('sessionId' in arg)) return undefined;
  const { project, sessionId } = arg;
  if (typeof project !== 'string' || typeof sessionId !== 'string') return undefined;
  const executionId = 'executionId' in arg && typeof arg.executionId === 'string' ? arg.executionId : undefined;
  return { project, sessionId, executionId };
}

function targetOf(arg: unknown): Target | undefined {
  if (!isTreeNode(arg)) return explicitTarget(arg);
  switch (arg.kind) {
    case 'session':
      return { project: arg.project, sessionId: arg.sessionId };
    case 'execution':
      return { project: arg.project, sessionId: arg.sessionId, executionId: arg.executionId };
    case 'leaf':
      if (arg.sessionId === undefined) return undefined;
      return {
        project: arg.project,
        sessionId: arg.sessionId,
        executionId: arg.executionId,
        outputUri: arg.view.contextValue === 'file.output' ? arg.view.uri : undefined,
      };
    default:
      return undefined;
  }
}

/** What a command needs to find its session: the projects and the active Overview panel. */
export interface CommandHost {
  registry: ProjectRegistry;
  active: ActiveTarget;
}

export type Resolved = PickedSession & { target?: Target };

/**
 * The target is the tree node passed in, else the session of the active Overview panel, else the user's pick.
 * A stale tree selection is never an implicit target.
 */
export interface ResolveQuery {
  title: string;
  /** Limits the Quick Pick; a clicked or panel target is returned as is and judged by the command. */
  isEligible?: (snapshot: SessionSnapshot) => boolean;
}

export async function resolveWith(host: CommandHost, arg: unknown, query: ResolveQuery): Promise<Resolved | undefined> {
  const { registry } = host;
  const target = targetOf(arg) ?? host.active.activeTarget();
  const context = target === undefined ? undefined : registry.project(target.project);
  const snapshot = target === undefined ? undefined : context?.store.snapshot(target.sessionId);
  if (context !== undefined && snapshot !== undefined) return { context, snapshot, target };
  // A notification names its session explicitly: if that session is gone, say so instead of picking another.
  if (explicitTarget(arg) !== undefined) {
    vscode.window.setStatusBarMessage(text('prompts.sessionGone'), INFO_MESSAGE_MS);
    return undefined;
  }
  return pickSession(registry, query.title, query.isEligible);
}

export function resolve(host: CommandHost, arg: unknown, title: string): Promise<Resolved | undefined> {
  return resolveWith(host, arg, { title });
}

/** A file or folder row of the Files tree, or a workflow or config row: its path and project root. */
function fileNodeLocation(registry: ProjectRegistry, arg: unknown): { uri: vscode.Uri; root: string } | undefined {
  if (isMetaFileNode(arg)) {
    const root = registry.project(arg.project)?.root;
    return root === undefined ? undefined : { uri: vscode.Uri.file(arg.file), root };
  }
  if (!isTreeNode(arg)) return undefined;
  const root = registry.project(arg.project)?.root;
  if (root === undefined) return undefined;
  if (arg.kind === 'leaf' && arg.view.uri !== undefined) return { uri: arg.view.uri, root };
  if (arg.kind === 'directory') {
    return { uri: vscode.Uri.file(path.join(sessionDir(root, arg.sessionId), arg.relativePath)), root };
  }
  return undefined;
}

/** What a file command acts on: the clicked file or folder, an attempt folder, else the session folder. */
async function nodeLocation(host: CommandHost, arg: unknown): Promise<{ uri: vscode.Uri; root: string } | undefined> {
  const direct = fileNodeLocation(host.registry, arg);
  if (direct !== undefined) return direct;
  const resolved = await resolve(host, arg, text('prompts.revealWhich'));
  if (resolved === undefined) return undefined;
  const dir = sessionDir(resolved.context.root, resolved.snapshot.sessionId);
  const executionId = resolved.target?.executionId;
  const folder = executionId === undefined ? dir : path.join(dir, EXECUTIONS_DIRNAME, executionId);
  return { uri: vscode.Uri.file(folder), root: resolved.context.root };
}

async function openOutput(host: CommandHost, arg: unknown): Promise<void> {
  const resolved = await resolve(host, arg, text('prompts.openOutputWhich'));
  if (resolved === undefined) return;
  if (resolved.target?.outputUri !== undefined) {
    await vscode.commands.executeCommand('vscode.open', resolved.target.outputUri);
    return;
  }
  const { context, snapshot } = resolved;
  const rows = listOutputs(sessionDir(context.root, snapshot.sessionId), publishedOutputs(snapshot.status)).rows.filter(
    (row) => row.state === 'ok' && row.absolutePath !== null,
  );
  if (rows.length === 0) {
    vscode.window.setStatusBarMessage(text('prompts.noOutputFiles', { label: sessionLabel(snapshot) }), INFO_MESSAGE_MS);
    return;
  }
  const picked =
    rows.length === 1
      ? rows[0]
      : (await vscode.window.showQuickPick(
          rows.map((row) => ({ label: row.name ?? path.posix.basename(row.path), description: row.path, row })),
          { title: text('prompts.openOutput') },
        ))?.row;
  if (picked?.absolutePath !== undefined && picked.absolutePath !== null) {
    await openFile(picked.absolutePath, text('prompts.fileKindOutput'));
  }
}

/** The file path of the selected execution, or undefined after reporting why it cannot be opened. */
async function executionFilePath(host: CommandHost, arg: unknown, file: string): Promise<string | undefined> {
  const resolved = await resolve(host, arg, text('prompts.openFileWhich', { file }));
  if (resolved === undefined) return undefined;
  const executionId = resolved.target?.executionId ?? resolved.snapshot.status?.latest_execution_id ?? null;
  if (executionId === null) {
    vscode.window.setStatusBarMessage(text('prompts.noExecutionYet', { label: sessionLabel(resolved.snapshot) }), INFO_MESSAGE_MS);
    return undefined;
  }
  const dir = sessionDir(resolved.context.root, resolved.snapshot.sessionId);
  return path.join(dir, EXECUTIONS_DIRNAME, executionId, file);
}

async function openExecutionFile(host: CommandHost, arg: unknown, file: string): Promise<void> {
  const target = await executionFilePath(host, arg, file);
  if (target !== undefined) await openFile(target, file);
}

async function openSessionFile(host: CommandHost, arg: unknown, file: string): Promise<void> {
  const resolved = await resolve(host, arg, text('prompts.openFileWhich', { file }));
  if (resolved === undefined) return;
  await openFile(path.join(sessionDir(resolved.context.root, resolved.snapshot.sessionId), file), file);
}

/** The session questions file (Migent up to 0.7), else the pending batch's own file. */
async function openQuestionsFile(host: CommandHost, arg: unknown): Promise<void> {
  const resolved = await resolve(host, arg, text('prompts.openFileWhich', { file: QUESTIONS_FILENAME }));
  if (resolved === undefined) return;
  const dir = sessionDir(resolved.context.root, resolved.snapshot.sessionId);
  await openFile(questionsFileToOpen(dir), QUESTIONS_FILENAME);
}

function showMore(registry: ProjectRegistry, arg: unknown): void {
  const project = typeof arg === 'object' && arg !== null && 'project' in arg ? String(arg.project) : undefined;
  const context = project === undefined ? undefined : registry.project(project);
  if (context === undefined) return;
  const next = nextSessionWindow(context.store.windowDays);
  if (next !== undefined) context.store.setWindow(next);
}

/** Read-only session commands: open files, copy the id, reveal the folder, show more. */
export function registerSessionCommands(
  host: CommandHost,
  gate: OperationGate,
  capability: CapabilityService,
): vscode.Disposable[] {
  const { registry } = host;
  const register = (id: string, run: (arg: unknown) => Promise<void> | void): vscode.Disposable =>
    vscode.commands.registerCommand(id, run);
  return [
    register('migent.session.delete', (arg) => deleteSession({ registry, gate }, arg)),
    register('migent.sessions.clear', (arg) => clearSessions({ registry, capability, gate }, arg)),
    register('migent.session.openTask', (arg) => openSessionFile(host, arg, TASK_FILENAME)),
    register('migent.session.openPrompt', (arg) => openExecutionFile(host, arg, 'prompt.md')),
    register('migent.session.openResponse', (arg) => openExecutionFile(host, arg, 'response.md')),
    register('migent.session.openFailure', async (arg) => {
      const target = await executionFilePath(host, arg, FAILURE_REPORT_FILENAME);
      if (target !== undefined) await openReadOnly(target, FAILURE_REPORT_FILENAME);
    }),
    register('migent.session.openOutput', (arg) => openOutput(host, arg)),
    register('migent.session.openQuestions', (arg) => openQuestionsFile(host, arg)),
    register('migent.session.revealInExplorer', async (arg) => {
      const location = await nodeLocation(host, arg);
      if (location !== undefined) await vscode.commands.executeCommand('revealFileInOS', location.uri);
    }),
    register('migent.session.revealInExplorerView', async (arg) => {
      const location = await nodeLocation(host, arg);
      if (location !== undefined) await vscode.commands.executeCommand('revealInExplorer', location.uri);
    }),
    register('migent.session.openInTerminal', async (arg) => {
      const location = await nodeLocation(host, arg);
      if (location !== undefined) await vscode.commands.executeCommand('openInTerminal', location.uri);
    }),
    register('migent.session.copyFile', async (arg) => {
      const location = await nodeLocation(host, arg);
      if (location !== undefined) await copyFileToClipboard(location.uri.fsPath);
    }),
    register('migent.session.copyPath', async (arg) => {
      const location = await nodeLocation(host, arg);
      if (location !== undefined) await vscode.env.clipboard.writeText(location.uri.fsPath);
    }),
    register('migent.session.copyRelativePath', async (arg) => {
      const location = await nodeLocation(host, arg);
      if (location === undefined) return;
      await vscode.env.clipboard.writeText(path.relative(location.root, location.uri.fsPath));
    }),
    register('migent.sessions.showMore', (arg) => {
      showMore(registry, arg);
    }),
  ];
}
