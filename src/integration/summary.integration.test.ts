/**
 * Overview Summary scenarios (issue #97). The fixture CLI's `session show --json --summary` really takes and
 * releases `session.lock`, so these check the production path end to end: one read per opening, no reads from the
 * read's own lock events, bounded retries, and live refresh from the summary file, the events and the config.
 * Foreground ordering against a held read is in `summaryOrder.integration.test.ts`.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';

import * as vscode from 'vscode';

import { migentPath, runScenarios, type Scenario, sleep, waitFor, write } from './harness';
import {
  closeAll,
  eventLine,
  identityOf,
  openOverview,
  overviewOf,
  readyProject,
  renderModel,
  seedSummary,
  sessionPath,
  showCalls,
  withFake,
  withMessages,
} from './summarySupport.integration.test';

const scenarios: Scenario[] = [
  {
    name: 'Summary: a stored summary shows after Status as inert blocks, and opening reads once',
    async run(env) {
      const project = await readyProject(env);
      seedSummary(env);
      // The seeded file is written before the panel opens; let its watcher event pass so it is not a second trigger.
      await sleep(2500);
      await withFake({ MIGENT_FAKE_SHOW_HOLD_MS: '300' }, async () => {
        await openOverview(env, project);
        await waitFor('summary shown', () => overviewOf(env, project)?.digest !== null);
        const { digest } = overviewOf(env, project) ?? {};
        assert.equal(digest?.stale, false);
        assert.equal(digest?.pluginOff, false);
        assert.equal(digest?.blocks[0]?.type, 'heading');
        const id = identityOf(project);
        const rendered = renderModel(env.api.session.lastModel(id), env.api.session.revision(id));
        assert.deepEqual(rendered.titles().slice(0, 2), ['Status', 'Summary'], 'Summary renders right after Status');
        await sleep(4500);
        const calls = showCalls(env);
        assert.equal(calls.length, 1, `one read for the opening, none from the read's lock events (${JSON.stringify(calls.map((call) => call.at - (calls[0]?.at ?? 0)))})`);
        assert.deepEqual(showCalls(env)[0]?.args, ['session', 'show', 'sum1', '--json', '--summary']);
      });
      await closeAll(env);
    },
  },
  {
    name: 'Summary: no stored summary omits the section, keeps the other sections, and raises no error or diagnostic',
    async run(env) {
      const project = await readyProject(env);
      await withMessages(
        () => undefined,
        async (shown) => {
          await openOverview(env, project);
          await waitFor('read happened', () => showCalls(env).length === 1);
          await sleep(800);
          const model = overviewOf(env, project);
          assert.equal(model?.digest, null, 'no Summary section in the model');
          assert.equal(model?.state, 'Completed');
          assert.ok(model?.summary, 'Status stays');
          // Render the model the host posted after the read.
          const id = identityOf(project);
          const titles = renderModel(env.api.session.lastModel(id), env.api.session.revision(id)).titles();
          assert.ok(!titles.includes('Summary'), `no Summary section is rendered (${titles.join(', ')})`);
          assert.deepEqual(titles.slice(0, 1), ['Status'], 'Status still renders first');
          assert.ok(titles.includes('Progress'), 'the other sections still render');
          assert.deepEqual(shown, [], 'no notification of any kind');
        },
      );
      assert.deepEqual(vscode.languages.getDiagnostics().filter(([, found]) => found.length > 0), [], 'no diagnostic');
      assert.equal(env.api.session.count, 1);
      await closeAll(env);
    },
  },
  {
    name: 'Summary: an event append makes it Stale, a rewrite shows new text, and Refresh reads once',
    async run(env) {
      const project = await readyProject(env);
      seedSummary(env);
      await openOverview(env, project);
      await waitFor('summary shown', () => overviewOf(env, project)?.digest !== null);
      assert.equal(overviewOf(env, project)?.digest?.stale, false);

      fs.appendFileSync(sessionPath(env, 'events.jsonl'), eventLine(3, 'execution.started'));
      await waitFor('summary is Stale', () => overviewOf(env, project)?.digest?.stale === true, 10_000);

      seedSummary(env, 3);
      write(sessionPath(env, 'plugins', 'summarizer', 'summary.md'), '# Fresh\n');
      await waitFor(
        'new text and fresh',
        () => {
          const digest = overviewOf(env, project)?.digest;
          return digest?.stale === false && JSON.stringify(digest.blocks).includes('Fresh');
        },
        10_000,
      );

      await sleep(2500);
      const before = showCalls(env).length;
      await vscode.commands.executeCommand('migent.refresh');
      await waitFor('refresh read', () => showCalls(env).length === before + 1, 10_000);
      await sleep(2500);
      assert.equal(showCalls(env).length, before + 1, 'Refresh read once');
      await closeAll(env);
    },
  },
  {
    name: 'Summary: deleting the plugins folder clears the shown summary',
    async run(env) {
      const project = await readyProject(env);
      seedSummary(env);
      await openOverview(env, project);
      await waitFor('summary shown', () => overviewOf(env, project)?.digest !== null);
      fs.rmSync(sessionPath(env, 'plugins'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      await waitFor('summary cleared', () => overviewOf(env, project)?.digest === null, 12_000);
      await closeAll(env);
    },
  },
  {
    name: 'Summary: toggling the plugin in config.local.yaml shows and removes the note on an open Overview',
    async run(env) {
      const project = await readyProject(env);
      seedSummary(env);
      await openOverview(env, project);
      await waitFor('summary shown', () => overviewOf(env, project)?.digest !== null);
      assert.equal(overviewOf(env, project)?.digest?.pluginOff, false);

      write(migentPath(env.root, 'config.local.yaml'), 'schema_version: 1\nplugins:\n  summarizer:\n    enabled: false\n');
      await waitFor('plugin off note', () => overviewOf(env, project)?.digest?.pluginOff === true, 10_000);

      write(migentPath(env.root, 'config.local.yaml'), 'schema_version: 1\nplugins:\n  summarizer:\n    enabled: true\n');
      await waitFor('note gone', () => overviewOf(env, project)?.digest?.pluginOff === false, 10_000);
      await closeAll(env);
    },
  },
  {
    name: 'Summary: reaping reads stop after the repair events settle',
    async run(env) {
      const project = await readyProject(env);
      seedSummary(env);
      await withFake({ MIGENT_FAKE_SHOW_REAP: '2' }, async () => {
        await openOverview(env, project);
        await waitFor('reads', () => showCalls(env).length >= 1);
        await sleep(9000);
        const settled = showCalls(env).length;
        assert.ok(settled >= 1 && settled <= 4, `a finite number of reads (${settled})`);
        await sleep(4500);
        assert.equal(showCalls(env).length, settled, 'no further reads');
      });
      await closeAll(env);
    },
    deadlineMs: 40_000,
  },
  {
    name: 'Summary: three hanging reads, then quiet, then exactly one successful Refresh read',
    async run(env) {
      const project = await readyProject(env);
      seedSummary(env);
      await withFake({ MIGENT_FAKE_SHOW_HANG: '1' }, async () => {
        await openOverview(env, project);
        await waitFor('three reads', () => showCalls(env).length >= 3, 55_000);
        // The third read times out after 10 s; the event it appended must not start a fourth.
        await sleep(13_000);
        assert.equal(showCalls(env).length, 3, 'exactly three automatic reads');
        assert.equal(overviewOf(env, project)?.digest, null, 'no section after failed reads');
        // The next fixture call succeeds.
        delete process.env.MIGENT_FAKE_SHOW_HANG;
        await vscode.commands.executeCommand('migent.refresh');
        await waitFor('refresh read shows the summary', () => overviewOf(env, project)?.digest !== null, 10_000);
        await sleep(5000);
        assert.equal(showCalls(env).length, 4, 'exactly one Refresh read');
      });
      await closeAll(env);
    },
    deadlineMs: 120_000,
  },
];

/** Run the Overview Summary scenarios; returns the number of failed ones. */
export function runSummaryScenarios(): Promise<number> {
  return runScenarios(scenarios);
}
