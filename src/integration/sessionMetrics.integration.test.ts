/**
 * Session Metrics page scenarios. The page itself is not inspected: the host's last posted model, its
 * panel titles and its intent handler are.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import * as vscode from 'vscode';

import type { SessionMetricsModel } from '../core/sessionMetricsModel';
import { sessionPageTitle } from '../core/sessionPageModel';
import { SESSION_VIEW_TYPE } from '../vscode/session/panels';
import {
  createProject,
  type Env,
  migentPath,
  RECENT_CREATED_AT,
  removeMigent,
  repoRoot,
  runScenarios,
  type Scenario,
  SETTLE_MS,
  settledRevision,
  sleep,
  waitFor,
  write,
} from './harness';

const CLOSE_SETTLE_MS = 1500;
/** The id inside the fixture's manifest; the fixture directory is copied under this name. */
const SESSION = '00000000-0000-4000-8000-000000000001';

const identity = (env: Env, sessionId: string = SESSION): { project: string; sessionId: string } => {
  const project = env.project();
  assert.ok(project, 'project exists');
  return { project: project.key, sessionId };
};

/** What is left of `.migent/` on disk, to tell a project that outlives its deletion from a stuck delete. */
function describeMigent(root: string): string {
  const dir = path.join(root, '.migent');
  try {
    const entries = fs.readdirSync(dir, { recursive: true }).map(String);
    return `.migent still on disk (${entries.length} entries: ${entries.slice(0, 10).join(', ')})`;
  } catch (error) {
    return `.migent not readable: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** The Metrics tab model last posted to the session's Session panel; null on any other tab or without a panel. */
const metricsOf = (env: Env, id: { project: string; sessionId: string }): SessionMetricsModel | null => {
  const page = env.api.session.lastModel(id);
  return page?.tab === 'metrics' ? page.metrics : null;
};

/** The editor tab title the last posted page asks for. */
const expectedTitle = (env: Env, id: { project: string; sessionId: string }): string | null => {
  const page = env.api.session.lastModel(id);
  return page === null ? null : sessionPageTitle(page.header);
};

const activeFile = (): string => {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputText ? input.uri.fsPath.toLowerCase() : '';
};
const same = (left: string, right: string): boolean => left.toLowerCase() === path.normalize(right).toLowerCase();

const fixtureDir = (): string => path.join(repoRoot(), 'src', 'core', 'fixtures', 'sessions', 'completed');
const sessionFile = (env: Env, ...parts: string[]): string => migentPath(env.root, 'sessions', SESSION, ...parts);
/** The metrics file of CLI 0.9.0 and later, written by the metrics plugin. */
const metricsFile = (env: Env): string => sessionFile(env, 'plugins', 'metrics', 'metrics.json');

/**
 * Record a plugin artifact the way the CLI does: the artifact is written first, then a `plugin.decision` line is
 * appended to `events.jsonl`. That append is the change the page reacts to (the plugin folder is not watched).
 */
function recordPluginDecision(env: Env): void {
  const line = JSON.stringify({
    v: 2,
    seq: 1000,
    event: 'plugin.decision',
    timestamp: '2026-10-26T09:21:00.000+00:00',
    data: {
      plugin: 'metrics',
      invocation_id: 'inv-metrics',
      proposed: [],
      results: [{ kind: 'artifact', status: 'applied', path: 'plugins/metrics/metrics.json' }],
    },
  });
  fs.appendFileSync(sessionFile(env, 'events.jsonl'), `${line}
`);
}

/** A project with the completed fixture session, with or without its plugins/metrics/metrics.json. */
async function metricsProject(env: Env, options: { isMetricsKept: boolean }): Promise<void> {
  fs.mkdirSync(migentPath(env.root, 'sessions'), { recursive: true });
  fs.cpSync(fixtureDir(), migentPath(env.root, 'sessions', SESSION), { recursive: true });
  if (!options.isMetricsKept) fs.rmSync(sessionFile(env, 'plugins'), { recursive: true });
  write(sessionFile(env, 'task.md'), 'a task\n');
  // The fixture's creation date must stay inside the Sessions view's window.
  const manifestPath = sessionFile(env, 'manifest.yaml');
  fs.writeFileSync(manifestPath, fs.readFileSync(manifestPath, 'utf8').replace(/^created_at:.*$/m, `created_at: ${RECENT_CREATED_AT}`));
  const project = await createProject(env);
  await waitFor('session loaded', () => project.store.snapshot(SESSION) !== undefined);
}

async function closeAll(env: Env): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await waitFor('panels closed', () => env.api.session.count === 0);
  // VS Code keeps watching the folder of a closed file for a moment, which blocks deleting it on Windows.
  await sleep(CLOSE_SETTLE_MS);
}

interface Contribution {
  contributes: {
    commands: { command: string }[];
    menus: Record<string, { command: string; when?: string; group?: string }[]>;
  };
}

const scenarios: Scenario[] = [
  {
    name: 'metrics: the command opens one reused page for a Completed session and posts a model without machine fields',
    async run(env) {
      await metricsProject(env, { isMetricsKept: true });
      const id = identity(env);
      await vscode.commands.executeCommand('migent.session.open', { ...id, tab: 'metrics' });
      await waitFor('panel opened', () => env.api.session.has(id));
      await waitFor('model posted', () => metricsOf(env, id) !== null);
      const model = metricsOf(env, id);
      assert.ok(model);
      assert.equal(model.availability, 'ok');
      assert.equal(model.state, 'Completed');
      assert.equal(model.workflowId, 'plan');
      assert.equal(env.api.session.lastModel(id)?.tab, 'metrics');
      assert.equal(
        env.api.session.title(id),
        expectedTitle(env, id),
        'a session titles its tab with the session title',
      );
      assert.equal(model.metrics.kind, 'ok');
      if (model.metrics.kind !== 'ok') return;
      assert.equal(model.metrics.totals.costPartial, true);
      assert.deepEqual(
        model.metrics.stages.map((stage) => stage.id),
        ['plan', 'review_plan'],
      );
      assert.equal(model.metrics.executions.length, 2);
      assert.equal(model.metrics.executions[1]?.usage.costUsd, null, 'a missing cost stays null');
      const json = JSON.stringify(model);
      for (const secret of ['argv', 'agent', 'cli_version', 'git_head', 'git_dirty', 'secret']) {
        assert.ok(!json.includes(secret), `the model does not contain ${secret}`);
      }

      await vscode.commands.executeCommand('migent.session.open', { ...id, tab: 'metrics' });
      assert.equal(env.api.session.count, 1, 'reopening reuses the panel');
      await closeAll(env);
    },
  },
  {
    name: 'metrics: a Completed session without plugins/metrics/metrics.json opens an explanatory model; the file and its decision event updating it',
    async run(env) {
      await metricsProject(env, { isMetricsKept: false });
      const id = identity(env);
      env.api.session.open(id, { tab: 'metrics' });
      await waitFor('model posted', () => metricsOf(env, id) !== null);
      assert.deepEqual(metricsOf(env, id)?.metrics, { kind: 'missing' });
      assert.equal(metricsOf(env, id)?.state, 'Completed');
      assert.equal(env.api.session.title(id), expectedTitle(env, id));

      const taskFile = sessionFile(env, 'task.md');
      await vscode.window.showTextDocument(vscode.Uri.file(taskFile), { preview: false });
      await waitFor('editor focused', () => same(activeFile(), taskFile));
      const baseline = await settledRevision(env, id);

      write(metricsFile(env), fs.readFileSync(path.join(fixtureDir(), 'plugins', 'metrics', 'metrics.json'), 'utf8'));
      recordPluginDecision(env);
      await waitFor('created metrics.json shown', () => metricsOf(env, id)?.metrics.kind === 'ok');
      assert.ok(env.api.session.revision(id) > baseline, 'the revision grew');
      assert.ok(same(activeFile(), taskFile), 'a background change did not move the active editor');
      await closeAll(env);
    },
  },
  {
    name: 'metrics: a session with only the legacy root metrics.json shows missing',
    async run(env) {
      await metricsProject(env, { isMetricsKept: false });
      fs.copyFileSync(path.join(fixtureDir(), 'plugins', 'metrics', 'metrics.json'), sessionFile(env, 'metrics.json'));
      const id = identity(env);
      env.api.session.open(id, { tab: 'metrics' });
      await waitFor('model posted', () => metricsOf(env, id) !== null);
      assert.deepEqual(metricsOf(env, id)?.metrics, { kind: 'missing' });
      await closeAll(env);
    },
  },
  {
    name: 'metrics: rewriting metrics.json bumps the revision; invalid content shows invalid; an unrelated change posts nothing',
    async run(env) {
      await metricsProject(env, { isMetricsKept: true });
      const id = identity(env);
      env.api.session.open(id, { tab: 'metrics' });
      await waitFor('model posted', () => metricsOf(env, id)?.metrics.kind === 'ok');
      const first = await settledRevision(env, id);

      const changed = JSON.parse(fs.readFileSync(metricsFile(env), 'utf8')) as {
        totals: { cost_partial: boolean };
      };
      changed.totals.cost_partial = false;
      write(metricsFile(env), JSON.stringify(changed));
      recordPluginDecision(env);
      await waitFor('rewritten metrics shown', () => {
        const metrics = metricsOf(env, id)?.metrics;
        return metrics?.kind === 'ok' && metrics.totals.costPartial === false;
      });
      assert.ok(env.api.session.revision(id) > first, 'the revision grew');

      write(metricsFile(env), '{ not json');
      recordPluginDecision(env);
      await waitFor('invalid metrics shown', () => metricsOf(env, id)?.metrics.kind === 'invalid');
      assert.equal(metricsOf(env, id)?.state, 'Completed', 'an invalid file keeps the session Completed');

      const settled = await settledRevision(env, id);
      write(sessionFile(env, 'outputs', 'note.md'), 'x');
      await sleep(SETTLE_MS);
      assert.equal(env.api.session.revision(id), settled, 'an unchanged model is not posted again');
      await closeAll(env);
    },
  },
  {
    name: 'metrics: page intents act on the panel session by identity; unknown intents are ignored',
    async run(env) {
      await metricsProject(env, { isMetricsKept: true });
      const id = identity(env);
      env.api.session.open(id, { tab: 'metrics' });
      await waitFor('model posted', () => metricsOf(env, id) !== null);

      await env.api.session.handle(id, { type: 'intent', intent: 'openMetricsFile' });
      await waitFor('metrics.json opened', () => same(activeFile(), metricsFile(env)));
      await env.api.session.handle(id, { type: 'intent', intent: 'sessionAction', action: 'openTask' });
      await waitFor('task.md opened', () => same(activeFile(), sessionFile(env, 'task.md')));
      const before = activeFile();
      await env.api.session.handle(id, { type: 'intent', intent: 'run', command: 'migent' });
      await env.api.session.handle(id, { type: 'intent', intent: 'sessionAction', action: 'deleteSession' });
      await env.api.session.handle(id, { type: 'intent', intent: 'sessionAction', action: 'migent.session.openTask' });
      await sleep(SETTLE_MS);
      assert.equal(activeFile(), before, 'unknown intents open nothing');
      await env.api.session.handle(id, { type: 'intent', intent: 'openOverview' });
      await waitFor('overview tab shown', () => env.api.session.lastModel(id)?.tab === 'overview');
      assert.equal(env.api.session.count, 1, 'Overview replaced Metrics in the same panel');

      await closeAll(env);
    },
  },
  {
    name: 'metrics: a Results Metrics action opens the page; the command is hidden from the Command Palette',
    async run(env) {
      await metricsProject(env, { isMetricsKept: true });
      const id = identity(env);
      env.api.session.open(id, { tab: 'overview' });
      await waitFor('overview model posted', () => env.api.session.lastModel(id)?.tab === 'overview');
      await env.api.session.handle(id, { type: 'intent', intent: 'sessionAction', action: 'openMetrics' });
      await waitFor('metrics tab shown', () => env.api.session.lastModel(id)?.tab === 'metrics');
      assert.equal(env.api.session.count, 1, 'the action switched tabs in place');

      const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot(), 'package.json'), 'utf8')) as Contribution;
      const { menus, commands } = manifest.contributes;
      const removed = [
        'migent.session.openResult',
        'migent.session.openMetrics',
        'migent.session.openWorkflow',
        'migent.session.answerQuestions',
      ];
      assert.deepEqual(
        commands.filter((item) => removed.includes(item.command)).map((item) => item.command),
        [],
        'the per-page open commands are gone',
      );
      assert.ok(commands.some((item) => item.command === 'migent.session.open'));
      assert.deepEqual(
        menus.commandPalette?.filter((item) => item.command === 'migent.session.open').map((item) => item.when),
        ['false'],
      );
      // The inline Answer action of a session with questions opens the page on Questions, not on Overview.
      const answerActions = (menus['view/item/context'] ?? []).filter(
        (item) => item.group?.startsWith('inline') === true && item.when?.includes(';questions') === true,
      );
      assert.deepEqual(answerActions.map((item) => item.command), ['migent.session.answer']);
      await vscode.commands.executeCommand('migent.session.answer', id);
      await waitFor('questions tab shown', () => env.api.session.lastModel(id)?.tab === 'questions');
      assert.equal(env.api.session.count, 1, 'the Answer action reused the open page');
      await closeAll(env);
    },
  },
  {
    name: 'metrics: restore adopts a deserialized panel once; it is unavailable when the project disappears',
    async run(env) {
      await metricsProject(env, { isMetricsKept: true });
      const id = identity(env);
      env.api.session.open(id, { tab: 'metrics' });
      await waitFor('model posted', () => metricsOf(env, id)?.metrics.kind === 'ok');
      await closeAll(env);
      assert.equal(env.api.session.has(id), false);

      const state = { ...id, tab: 'metrics' };
      const create = (): vscode.WebviewPanel =>
        vscode.window.createWebviewPanel(SESSION_VIEW_TYPE, 'Session', vscode.ViewColumn.Active, {
          enableScripts: true,
        });
      env.api.session.restore(create(), state);
      assert.ok(env.api.session.has(id), 'the stored identity restores the panel');
      await waitFor('restored model posted', () => metricsOf(env, id)?.metrics.kind === 'ok');
      assert.equal(
        env.api.session.title(id),
        expectedTitle(env, id),
        'the restored panel is titled again',
      );
      env.api.session.restore(create(), state);
      env.api.session.restore(create(), { project: '', sessionId: '' });
      env.api.session.restore(create(), 'garbage');
      assert.equal(env.api.session.count, 1, 'a duplicate or malformed state adopts nothing');

      fs.rmSync(migentPath(env.root, 'sessions', SESSION), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      await waitFor('removed session shown unavailable', () => metricsOf(env, id)?.availability === 'unavailable');
      assert.ok(env.api.session.has(id), 'the panel stays open');
      assert.equal(metricsOf(env, id)?.sessionId, SESSION);
      assert.equal(env.api.session.title(id), 'Session', 'an unavailable page has the plain title');
      await closeAll(env);
    },
  },
  {
    name: 'metrics: the page becomes unavailable when its project disappears and stays open',
    async run(env) {
      await metricsProject(env, { isMetricsKept: true });
      const id = identity(env);
      env.api.session.open(id, { tab: 'metrics' });
      await waitFor('model posted', () => metricsOf(env, id)?.metrics.kind === 'ok');

      removeMigent(env.root);
      // A dropped delete event is recovered by Refresh, as in the harness.
      for (let attempt = 0; env.project() !== undefined && attempt < 20; attempt += 1) {
        env.api.registry.refresh();
        await sleep(SETTLE_MS);
      }
      assert.equal(env.project(), undefined, `the project is gone; ${describeMigent(env.root)}`);
      await waitFor('project removal shown unavailable', () => metricsOf(env, id)?.availability === 'unavailable');
      assert.ok(env.api.session.has(id), 'the panel stays open');
      assert.equal(env.api.session.title(id), 'Session');
      assert.equal(metricsOf(env, id)?.sessionId, SESSION);
      await closeAll(env);
    },
  },
];

/** Run the Session Metrics scenarios; returns the number of failed ones. */
export function runSessionMetricsScenarios(): Promise<number> {
  return runScenarios(scenarios);
}
