import * as vscode from 'vscode';

import { invokeJson } from '../../cli/invoke';
import type { LaunchSpec } from '../../cli/locate';
import type { OperationGate } from '../../core/operationGate';
import {
  formatBytes,
  isDuration,
  parsePruneOutcome,
  PRUNE_STATUSES,
  pruneArgs,
  type PruneFilter,
  type PruneOutcome,
} from '../../core/sessionPrune';
import { text } from '../../text';
import type { CapabilityService } from '../capability';
import { confirm, notify, progress } from '../notices';
import type { ProjectContext, ProjectRegistry } from '../projects';

const PRUNE_TIMEOUT_MS = 120_000;
/** Launch-key id for clearing sessions; not a workflow id a project can declare. */
const CLEAR_GATE_ID = '<clear-sessions>';
const AGES = ['7d', '30d', '90d'] as const;

interface ClearHost {
  registry: ProjectRegistry;
  capability: CapabilityService;
  gate: OperationGate;
}

function projectOf(registry: ProjectRegistry, arg: unknown): ProjectContext | undefined {
  const key = typeof arg === 'object' && arg !== null && 'project' in arg ? String(arg.project) : undefined;
  if (key !== undefined) return registry.project(key);
  return registry.projects()[0];
}

async function pickAge(): Promise<string | undefined> {
  const custom = text('prompts.clearCustomAge');
  const picked = await vscode.window.showQuickPick(
    [...AGES.map((value) => ({ label: text('prompts.clearAgeLabel', { value }), value })), { label: custom, value: '' }],
    { title: text('prompts.clearOlderThan') },
  );
  if (picked === undefined) return undefined;
  if (picked.value !== '') return picked.value;
  const entered = await vscode.window.showInputBox({
    title: text('prompts.clearOlderThan'),
    prompt: text('prompts.clearEnterAge'),
    validateInput: (value) => (isDuration(value.trim()) ? undefined : text('prompts.clearInvalidAge')),
  });
  return entered?.trim();
}

async function pickStatuses(): Promise<string[] | undefined> {
  const picked = await vscode.window.showQuickPick(
    PRUNE_STATUSES.map((status) => ({ label: status, picked: true })),
    { title: text('prompts.clearWhichStatuses'), canPickMany: true },
  );
  return picked === undefined || picked.length === 0 ? undefined : picked.map((item) => item.label);
}

type CliRun = { kind: 'ok'; outcome: PruneOutcome } | { kind: 'error'; detail: string };

interface PruneRun {
  launch: LaunchSpec;
  context: ProjectContext;
  filter: PruneFilter;
  mode: 'preview' | 'delete';
}

/** A non-zero exit still prints the outcome when some sessions failed or were refused. */
function printedOutcome(stdout: string | undefined): PruneOutcome | null {
  if (stdout === undefined) return null;
  try {
    return parsePruneOutcome(JSON.parse(stdout));
  } catch {
    return null;
  }
}

async function runPrune({ launch, context, filter, mode }: PruneRun): Promise<CliRun> {
  const configuration = vscode.workspace.getConfiguration('migent', context.folder.uri);
  const env = { ...process.env, ...configuration.get<Record<string, string>>('env', {}) };
  const options = { cwd: context.root, env, timeoutMs: PRUNE_TIMEOUT_MS };
  const result = await invokeJson(launch, pruneArgs(filter, mode), options);
  if (result.kind === 'error') {
    const outcome = printedOutcome(result.error.stdout);
    if (outcome !== null) return { kind: 'ok', outcome };
    return { kind: 'error', detail: result.error.stderr.trim() || result.error.detail };
  }
  const outcome = parsePruneOutcome(result.value);
  if (outcome === null) return { kind: 'error', detail: text('prompts.clearUnexpectedOutput') };
  return { kind: 'ok', outcome };
}

interface ClearChoice {
  context: ProjectContext;
  launch: LaunchSpec;
  filter: PruneFilter;
}

async function choose(host: ClearHost, arg: unknown): Promise<ClearChoice | undefined> {
  const context = projectOf(host.registry, arg);
  if (context === undefined) return undefined;
  const state = host.capability.windowState();
  if (state.kind !== 'ok' || state.launch === undefined) {
    notify('clearSessions.unavailable');
    return undefined;
  }
  const olderThan = await pickAge();
  if (olderThan === undefined) return undefined;
  const statuses = await pickStatuses();
  if (statuses === undefined) return undefined;
  return { context, launch: state.launch, filter: { olderThan, statuses } };
}

/** Preview, confirm once, then delete. Resolves once the user has seen the outcome or declined. */
async function previewAndDelete({ context, launch, filter }: ClearChoice): Promise<void> {
  const run = (mode: PruneRun['mode']): Thenable<CliRun> =>
    progress('clearSessions.running', undefined, () => runPrune({ launch, context, filter, mode }));
  const preview = await run('preview');
  if (preview.kind === 'error') {
    notify('clearSessions.failed', { detail: preview.detail });
    return;
  }
  if (preview.outcome.planned === 0) {
    notify('clearSessions.none');
    return;
  }
  const size = formatBytes(preview.outcome.totalBytes);
  if (!await confirm('clearSessions.confirm', { count: preview.outcome.planned, size })) return;
  const done = await run('delete');
  context.store.load();
  if (done.kind === 'error') {
    notify('clearSessions.failed', { detail: done.detail });
    return;
  }
  const problems = done.outcome.failed + done.outcome.refused;
  if (problems > 0) notify('clearSessions.partial', { deleted: done.outcome.deleted, problems });
  else notify('clearSessions.done', { count: done.outcome.deleted });
}

/**
 * Delete old, stopped sessions with `migent session delete`. The CLI owns the filter and refuses running sessions; the
 * command previews with `--dry-run`, asks once, then deletes. It holds the launch key so two clears cannot overlap.
 */
export async function clearSessions(host: ClearHost, arg: unknown): Promise<void> {
  const choice = await choose(host, arg);
  if (choice === undefined) return;
  const handle = host.gate.tryAcquire({ kind: 'launch', project: choice.context.key, workflowId: CLEAR_GATE_ID });
  if (handle === null) {
    notify('clearSessions.busy');
    return;
  }
  try {
    await previewAndDelete(choice);
  } finally {
    handle.release();
  }
}
