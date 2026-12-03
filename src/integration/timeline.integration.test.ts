/**
 * S8 timeline document and log channel scenarios (plans/02-monitoring.md §8: AC12, and the §6.4/§6.5 tail lifecycle).
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';

import {
  createProject,
  type Env,
  freshLock,
  manifest,
  migentPath,
  runScenarios,
  type Scenario,
  SETTLE_MS,
  sleep,
  status,
  waitFor,
  write,
} from './harness';

const eventLine = (seq: number, event: string, extra: Record<string, unknown> = {}): string =>
  `${JSON.stringify({
    v: 1,
    seq,
    event,
    timestamp: '2026-11-01T10:15:30.000+00:00',
    execution_id: '0001-plan--attempt-01',
    ...extra,
  })}\n`;

function addSession(env: Env, id: string, state: string, isRunning = false): void {
  write(migentPath(env.root, 'sessions', id, 'manifest.yaml'), manifest(id));
  write(migentPath(env.root, 'sessions', id, 'status.json'), status(state, { workflow_id: 'plan' }));
  if (isRunning) write(migentPath(env.root, 'sessions', id, 'session.lock'), freshLock());
}

const scenarios: Scenario[] = [
  {
    name: 'showLog streams a running session, stops tailing when it stops, and keeps at most 5 channels',
    async run(env) {
      const project = await createProject(env);
      addSession(env, 'run1', 'active', true);
      const events = migentPath(env.root, 'sessions', 'run1', 'events.jsonl');
      write(events, eventLine(1, 'execution.started'));
      await waitFor('session loaded', () => project.store.snapshot('run1')?.displayState.state === 'running');
      const snapshot = project.store.snapshot('run1');
      assert.ok(snapshot);
      env.api.logs.show(project.key, snapshot);
      assert.equal(env.api.logs.tailingCount, 1);
      assert.equal(env.api.tails.activeCount, 1);

      // The session stops: a final read, then no tail.
      fs.appendFileSync(events, eventLine(2, 'execution.completed'));
      fs.rmSync(migentPath(env.root, 'sessions', 'run1', 'session.lock'));
      write(migentPath(env.root, 'sessions', 'run1', 'status.json'), status('completed', { workflow_id: 'plan' }));
      await waitFor('tail released', () => env.api.tails.activeCount === 0);
      assert.equal(env.api.logs.tailingCount, 0);
      await sleep(SETTLE_MS);

      for (let index = 0; index < 6; index += 1) {
        const id = `many${index}`;
        addSession(env, id, 'completed');
        await waitFor(`${id} loaded`, () => project.store.snapshot(id) !== undefined);
        const many = project.store.snapshot(id);
        assert.ok(many);
        env.api.logs.show(project.key, many);
      }
      assert.equal(env.api.logs.names.length, 5);
      assert.ok(!env.api.logs.names.some((name) => name.includes('run1')), 'least recently shown channel was disposed');
      assert.equal(env.api.tails.activeCount, 0, 'channels of stopped sessions hold no tail');
    },
  },
  {
    name: 'a log channel resumes following the tail when its session starts running again',
    async run(env) {
      const project = await createProject(env);
      addSession(env, 'again', 'completed');
      const events = migentPath(env.root, 'sessions', 'again', 'events.jsonl');
      write(events, eventLine(1, 'execution.started'));
      await waitFor('session loaded', () => project.store.snapshot('again') !== undefined);
      const snapshot = project.store.snapshot('again');
      assert.ok(snapshot);
      env.api.logs.show(project.key, snapshot);
      assert.equal(env.api.logs.tailingCount, 0);
      assert.equal(env.api.tails.activeCount, 0);

      addSession(env, 'again', 'active', true);
      await waitFor('following again', () => env.api.logs.tailingCount === 1);
      assert.equal(env.api.tails.activeCount, 1);

      fs.rmSync(migentPath(env.root, 'sessions', 'again', 'session.lock'));
      write(migentPath(env.root, 'sessions', 'again', 'status.json'), status('completed', { workflow_id: 'plan' }));
      await waitFor('released again', () => env.api.logs.tailingCount === 0 && env.api.tails.activeCount === 0);
    },
  },
  {
    name: 'a shared tail is caught up by poll() for a second holder',
    async run(env) {
      const project = await createProject(env);
      addSession(env, 'shared', 'completed');
      const events = migentPath(env.root, 'sessions', 'shared', 'events.jsonl');
      write(events, eventLine(1, 'execution.started'));
      const first = env.api.tails.acquire(project.key, 'shared');
      const second = env.api.tails.acquire(project.key, 'shared');
      assert.ok(first && second);
      fs.appendFileSync(events, eventLine(2, 'execution.completed'));
      second.poll();
      assert.equal(second.history.length, 2);
      assert.equal(first.history.length, 2, 'holders share one tail');
      first.dispose();
      second.dispose();
      assert.equal(env.api.tails.activeCount, 0);
    },
  },
];

/** Run the S8 scenarios; returns the number of failed ones. */
export function runTimelineScenarios(): Promise<number> {
  return runScenarios(scenarios);
}
