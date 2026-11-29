/**
 * Foreground order against a Summary read (issue #97, AC6). A read of the fixture CLI holds `session.lock`, a second
 * read is pending behind a Refresh, and a production entry point is invoked meanwhile. Each case asserts that the
 * action is dispatched exactly once after the read and, where the Overview stays open, before the pending read, using
 * the fixture's ordered log (`fake-order.log`: one word per `show`, `run` or `continue` call).
 *
 * Questions Send and the Overview actions go through the rendered page: the host's model is rendered in the real
 * page scripts, the button is clicked, and the message the page emits is passed to the panel's handler.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import * as vscode from 'vscode';

import { LABELS } from '../text/notices';
import type { ProjectContext } from '../vscode/projects';
import type { BatchIdentity } from '../vscode/questions/entry';
import { createProject, type Env, migentPath, runScenarios, type Scenario, sleep, waitFor, write } from './harness';
import { buttonsLabelled, renderPage } from './pageRenderer.integration.test';
import {
  argvCalls,
  clickRendered,
  closeAll,
  EXECUTION,
  identityOf,
  isReading,
  openOverviewCapturing,
  queueRefresh,
  readyProject,
  refusals,
  seedBlocked,
  seedQuestions,
  SESSION,
  sessionPath,
  sessionState,
  startHeldRead,
  withFake,
  withMessages,
  withQuickReply,
  withStatusMessages,
} from './summarySupport.integration.test';

const HOLD_MS = '1500';

const orderLog = (env: Env): string[] => {
  const file = path.join(env.root, 'fake-order.log');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
};

/** Wait until the log is exactly `expected`: the action ran between the two reads, and nothing ran twice. */
async function expectOrder(env: Env, expected: string[]): Promise<void> {
  const isDone = (): boolean => orderLog(env).length >= expected.length;
  const deadline = Date.now() + 12_000;
  while (!isDone() && Date.now() < deadline) await sleep(50);
  await sleep(2500);
  assert.deepEqual(orderLog(env), expected, `calls in order (got ${orderLog(env).join(',')})`);
}

/** A read that holds the lock, with a second read pending behind a Refresh. */
async function heldReadWithPending(env: Env, project: ProjectContext, sessionId = SESSION): Promise<void> {
  await startHeldRead(env, project, sessionId);
  await queueRefresh();
  assert.ok(isReading(env, project, sessionId), 'the read still holds the gate');
}

const waitForReadLock = (project: ProjectContext): Promise<void> =>
  waitFor("the store shows the read's lock", () => sessionState(project) === 'running', 8000);

const confirmContinueWithoutReply = (message: string): string | undefined =>
  message.startsWith('Continue ') && message.includes('without a reply') ? LABELS.continueWithoutReply : undefined;

const WORKFLOWS = ['plan'];

async function preparedSession(env: Env, project: ProjectContext): Promise<{ sessionId: string; taskFile: string }> {
  for (const id of WORKFLOWS) write(migentPath(env.root, 'workflows', `${id}.yaml`), `id: ${id}\nstages:\n  - id: a\n`);
  await waitFor('workflow listed', () => project.catalog.workflows().entries.length === WORKFLOWS.length);
  const prepared = await env.api.control.prepare(project, { workflowId: 'plan', title: 'Draft', taskText: 'Do it.' });
  assert.ok(prepared, 'prepared');
  await waitFor('prepared in the store', () => project.store.snapshot(prepared.sessionId)?.displayState.state === 'prepared');
  return prepared;
}

const continues = (env: Env): string[][] => argvCalls(env).filter((argv) => argv[1] === 'continue');

/**
 * Open the Overview of a stopped session and keep the first model the host posted. It offers Continue; the read's
 * lock appears later, so the rendered button is clicked while the store already shows the session Running.
 */
async function openStoppedOverview(env: Env, project: ProjectContext) {
  const captured = openOverviewCapturing(env, project);
  assert.equal(captured.model.tab, 'overview');
  const page = renderPage();
  page.deliver({ revision: captured.revision, model: captured.model });
  assert.equal(buttonsLabelled(page, 'Continue').length, 1, 'the first Overview offers Continue');
  await waitFor("the read holds the session's gate", () => isReading(env, project), 8000);
  await waitForReadLock(project);
  return captured;
}

const scenarios: Scenario[] = [
  {
    name: 'Order: Save & Run during a read runs once after it and before the pending read',
    async run(env) {
      const project = await createProject(env);
      const prepared = await preparedSession(env, project);
      await withFake({ MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS, MIGENT_FAKE_RUN_MS: '300' }, async () => {
        await heldReadWithPending(env, project, prepared.sessionId);
        await vscode.commands.executeCommand('migent.session.start', vscode.Uri.file(prepared.taskFile));
        await expectOrder(env, ['show', 'run', 'show']);
        assert.equal(argvCalls(env).filter((argv) => argv[1] === 'run').length, 1, 'dispatched once');
      });
      await closeAll(env);
    },
    deadlineMs: 45_000,
  },
  {
    name: 'Order: the rendered Questions Send, clicked while the store shows the read lock, records once after the read',
    async run(env) {
      const project = await createProject(env);
      seedQuestions(env);
      await waitFor('question session loaded', () => project.store.snapshot(SESSION)?.status?.status === 'question');
      const batch: BatchIdentity = { project: project.key, sessionId: SESSION, stageId: 'plan', executionId: EXECUTION };
      await withFake({ MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS }, async () => {
        await heldReadWithPending(env, project);
        env.api.session.open(batch, { tab: 'questions' });
        await waitFor('questions model', () => env.api.session.lastAnswerModel(batch) !== null);
        const model = () => {
          const current = env.api.session.lastAnswerModel(batch);
          assert.ok(current, 'a model is posted');
          return current;
        };
        const edit = (questionId: string, draft: unknown) =>
          env.api.session.handle(batch, { type: 'edit', generation: model().generation, fingerprint: model().fingerprint, questionId, draft });
        await edit('1', { mode: 'choice', selected: ['B'], text: '' });
        await edit('2', { mode: 'choice', selected: ['A'], text: '' });
        await waitForReadLock(project);
        assert.ok(isReading(env, project), 'the read still holds the gate');
        assert.equal(sessionState(project), 'running', "the store reports the read's lock");

        // Render the host's Questions model with the complete draft, and use the rendered Send button.
        const page = renderPage();
        const posted = env.api.session.lastModel(batch);
        assert.equal(posted?.tab, 'questions');
        page.deliver({ revision: env.api.session.revision(batch), model: posted });
        const [send] = buttonsLabelled(page, 'Send answers');
        assert.ok(send, 'the page renders Send answers');
        assert.equal(send.disabled, false, 'Send is enabled while the read holds the lock');
        const before = page.posted.length;
        send.click();
        const message = page.posted.at(before);
        assert.equal(message?.type, 'submit', 'the click emitted the submit message');
        await env.api.session.handle(batch, message);

        // The Questions tab left the Overview, so the pending read does not start; only the answer follows the read.
        await expectOrder(env, ['show', 'continue']);
        assert.equal(argvCalls(env).filter((argv) => argv.includes('--reply-file')).length, 1, 'recorded once');
        assert.ok(['recorded', 'recorded-waiting', 'continuing'].includes(model().state), model().state);
      });
      await closeAll(env);
    },
    deadlineMs: 45_000,
  },
  {
    name: 'Order: the Overview Continue action, queued while the read lock shows, runs once before the pending read',
    async run(env) {
      const project = await readyProject(env, 'active');
      await withFake({ MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS, MIGENT_FAKE_RUN_MS: '300' }, async () => {
        const captured = await openStoppedOverview(env, project);
        await queueRefresh();
        await clickRendered(env, identityOf(project), captured, 'Continue');
        await expectOrder(env, ['show', 'continue', 'show']);
        assert.equal(continues(env).length, 1, 'continued once');
      });
      await closeAll(env);
    },
    deadlineMs: 45_000,
  },
  {
    name: 'Order: the Overview Continue without reply action confirms after the read, runs once, and precedes the pending read',
    async run(env) {
      const project = await createProject(env);
      seedBlocked(env);
      await waitFor('blocked session', () => (project.store.snapshot(SESSION)?.replyTargets.length ?? 0) > 0);
      await withFake({ MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS, MIGENT_FAKE_RUN_MS: '300' }, async () => {
        await withMessages(confirmContinueWithoutReply, async (shown) => {
          const captured = openOverviewCapturing(env, project);
          const page = renderPage();
          page.deliver({ revision: captured.revision, model: captured.model });
          assert.equal(buttonsLabelled(page, 'Continue without reply').length, 1, 'the first Overview offers it');
          await waitFor("the read holds the session's gate", () => isReading(env, project), 8000);
          await waitForReadLock(project);
          await queueRefresh();
          assert.equal(shown.length, 0, 'nothing is asked before the read ends');
          await clickRendered(env, identityOf(project), captured, 'Continue without reply');
          await expectOrder(env, ['show', 'continue', 'show']);
          assert.equal(shown.filter((entry) => entry.message.includes('without a reply')).length, 1, 'confirmed once');
        });
        assert.equal(continues(env).length, 1, 'continued once');
      });
      await closeAll(env);
    },
    deadlineMs: 45_000,
  },
  {
    name: 'Order: Reply during a read offers the blocked execution, sends once, and precedes the pending read',
    async run(env) {
      const project = await createProject(env);
      seedBlocked(env);
      await waitFor('blocked session', () => (project.store.snapshot(SESSION)?.replyTargets.length ?? 0) > 0);
      await withFake({ MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS, MIGENT_FAKE_RUN_MS: '300' }, async () => {
        await withMessages(
          () => undefined,
          async (shown) => {
            await heldReadWithPending(env, project);
            await waitForReadLock(project);
            assert.equal(project.store.snapshot(SESSION)?.replyTargets.length, 0, "the read's lock hides the target");
            await withQuickReply('Use Postgres.', async () => {
              await vscode.commands.executeCommand('migent.session.reply', identityOf(project));
            });
            await expectOrder(env, ['show', 'continue', 'show']);
            const sent = argvCalls(env).filter((argv) => argv[1] === 'continue' && argv.includes('--reply-file'));
            assert.equal(sent.length, 1, 'the reply was sent once');
            assert.deepEqual(
              shown.filter((entry) => entry.message.includes('Nothing to reply') || entry.message.includes('no reply')),
              [],
              'Reply was not refused for lack of targets',
            );
          },
        );
        const draft = env.api.replies.draftPath({ project: project.key, sessionId: SESSION, executionId: EXECUTION });
        assert.equal(fs.existsSync(draft), false, 'the consumed reply deleted its draft');
      });
      await closeAll(env);
    },
    deadlineMs: 45_000,
  },
  {
    name: "Order: Stop clicked on the read's brief Running state sends no cancel",
    async run(env) {
      const project = await readyProject(env, 'completed');
      await withFake({ MIGENT_FAKE_SHOW_HOLD_MS: '1200' }, async () => {
        await startHeldRead(env, project);
        await vscode.commands.executeCommand('migent.session.cancel', identityOf(project));
        await waitFor('read finished', () => sessionState(project) === 'completed', 10_000);
        assert.equal(argvCalls(env).filter((argv) => argv[1] === 'cancel').length, 0, 'no session cancel was sent');
      });
      await closeAll(env);
    },
  },
  {
    name: 'Descendant: a lock that clears before the re-check lets the queued Overview Continue dispatch once',
    async run(env) {
      const project = await readyProject(env, 'active');
      const end = path.join(env.root, 'descendant.end');
      await withFake(
        {
          MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS,
          MIGENT_FAKE_RUN_MS: '300',
          MIGENT_FAKE_SHOW_DESCENDANT: 'held',
          MIGENT_FAKE_DESCENDANT_END: end,
          MIGENT_FAKE_LOCK_REFUSES: '1',
        },
        async () => {
          const captured = await openStoppedOverview(env, project);
          const click = clickRendered(env, identityOf(project), captured, 'Continue');
          // The descendant releases its lock while the read still holds the gate, so the re-check finds none.
          fs.writeFileSync(end, 'go');
          await click;
          await waitFor('continued', () => continues(env).length === 1, 10_000);
          assert.deepEqual(refusals(env), [], 'the CLI did not refuse');
        },
      );
      await closeAll(env);
    },
    deadlineMs: 45_000,
  },
  {
    name: 'Descendant: a lock still held at the re-check refuses the queued Overview Continue and dispatches nothing',
    async run(env) {
      const project = await readyProject(env, 'active');
      const end = path.join(env.root, 'descendant.end');
      await withFake(
        { MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS, MIGENT_FAKE_SHOW_DESCENDANT: 'held', MIGENT_FAKE_DESCENDANT_END: end },
        async () => {
          await withStatusMessages(async (status) => {
            const captured = await openStoppedOverview(env, project);
            // The click is queued behind the read; the descendant keeps the lock past the read's release.
            await clickRendered(env, identityOf(project), captured, 'Continue');
            assert.ok(fs.existsSync(sessionPath(env, 'session.lock')), 'the descendant still holds the lock');
            assert.equal(continues(env).length, 0, 'nothing was dispatched');
            assert.ok(
              status.some((message) => message.includes('is already running')),
              `the existing ineligibility message was shown (${status.join(' | ')})`,
            );
            assert.equal(env.api.control.gate.current(project.key, SESSION), undefined, 'the gate was released');
          });
          fs.writeFileSync(end, 'go');
          await waitFor('the descendant released the lock', () => sessionState(project) !== 'running', 10_000);
        },
      );
      await closeAll(env);
    },
    deadlineMs: 45_000,
  },
  {
    name: "Descendant: a lock that arrives after the re-check gives the CLI's lock-held failure and releases the gate",
    async run(env) {
      const project = await readyProject(env, 'active');
      const start = path.join(env.root, 'descendant.start');
      const end = path.join(env.root, 'descendant.end');
      const hold = path.join(env.root, 'run.hold');
      await withFake(
        {
          MIGENT_FAKE_SHOW_HOLD_MS: HOLD_MS,
          MIGENT_FAKE_SHOW_DESCENDANT: 'late',
          MIGENT_FAKE_DESCENDANT_START: start,
          MIGENT_FAKE_DESCENDANT_END: end,
          MIGENT_FAKE_RUN_HOLD: hold,
          MIGENT_FAKE_LOCK_REFUSES: '1',
        },
        async () => {
          await withMessages(
            () => undefined,
            async (shown) => {
              const captured = await openStoppedOverview(env, project);
              const click = clickRendered(env, identityOf(project), captured, 'Continue');
              // The action passed its re-check on the post-read snapshot and dispatched; the fixture CLI waits before
              // it looks at the lock. The descendant takes the lock now, after the re-check.
              await waitFor('the dispatched Continue is waiting', () => fs.existsSync(hold), 12_000);
              assert.equal(fs.existsSync(sessionPath(env, 'session.lock')), false, 'no lock at the re-check');
              fs.writeFileSync(start, 'go');
              await waitFor('the descendant took the lock', () => fs.existsSync(sessionPath(env, 'session.lock')), 8000);
              fs.rmSync(hold);
              await click;
              await waitFor('the CLI refused', () => refusals(env).length === 1, 10_000);
              assert.match(refusals(env)[0] ?? '', /Session sum1 is being run by another process\./);
              assert.equal(continues(env).length, 1, 'dispatched once');
              assert.ok(
                shown.some((entry) => entry.kind !== 'info'),
                `the failure was reported through the existing path (${shown.map((entry) => entry.message).join(' | ')})`,
              );
              await waitFor('gate released', () => env.api.control.gate.current(project.key, SESSION) === undefined, 10_000);
            },
          );
          fs.writeFileSync(end, 'go');
          await waitFor('the descendant released the lock', () => sessionState(project) !== 'running', 10_000);
        },
      );
      await closeAll(env);
    },
    deadlineMs: 60_000,
  },
];

/** Run the foreground order scenarios; returns the number of failed ones. */
export function runSummaryOrderScenarios(): Promise<number> {
  return runScenarios(scenarios);
}
