import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({
  window: {
    createOutputChannel: () => ({ appendLine: vi.fn(), error: vi.fn(), dispose: vi.fn() }),
    setStatusBarMessage: () => ({ dispose: vi.fn() }),
    showWarningMessage: vi.fn(),
  },
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
  commands: { executeCommand: vi.fn() },
}));

import type { LockProbe, SessionSnapshot } from '../../core/model';
import { SUMMARY_READ_PHASE } from '../../core/operationGate';
import { sessionDir } from '../../core/paths';
import { capturedDir } from '../../core/testHelpers';
import type { AnswerSubmitter } from '../answers';
import type { BatchIdentity } from './entry';

const { ControlService } = await import('../control');
const { QuestionBatches } = await import('./batches');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const identity: BatchIdentity = {
  project: 'p',
  sessionId: 's1',
  stageId: 'planner',
  executionId: '0001-planner--attempt-01',
};
const KEY = { kind: 'session' as const, project: 'p', sessionId: 's1' };

const lockOf = (host: string | null): LockProbe => ({
  kind: 'alive',
  pid: 4,
  host,
  heartbeatAt: null,
  foreignHost: host !== os.hostname(),
});

function snapshotWith(lock: LockProbe): SessionSnapshot {
  return {
    sessionId: 's1',
    manifest: { session_id: 's1', workflow_id: 'wf', title: 'T', created_at: 't', schema_version: 2 },
    unsupportedManifestVersion: null,
    status: { session_id: 's1', status: 'question', workflow_id: 'wf' },
    statusError: false,
    lock,
    displayState: { state: lock.kind === 'alive' ? 'running' : 'question', icon: 'x', writable: true },
    titleOverride: null,
    replyTargets: [],
  } as unknown as SessionSnapshot;
}

function setup(initial: SessionSnapshot) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'migent-qread-'));
  dirs.push(root);
  const session = sessionDir(root, 's1');
  mkdirSync(session, { recursive: true });
  copyFileSync(path.join(capturedDir('question-pending'), 'questions.json'), path.join(session, 'questions.json'));
  const current = { value: initial };
  const store = {
    snapshot: () => current.value,
    refreshSession: () => current.value,
    onDidChange: () => () => undefined,
  };
  const context = { key: 'p', root, folder: { uri: {} }, store };
  const registry = {
    project: () => context,
    projects: () => [context],
    onDidChange: () => ({ dispose: () => undefined }),
  };
  const capability = { kind: 'ok' };
  const service = { state: () => ({ kind: capability.kind, launch: { command: 'migent', prefixArgs: [] } }) };
  const control = new ControlService(registry as never, service as never);
  const submitter = { pending: () => null } as unknown as AnswerSubmitter;
  const data = new Map<string, unknown>();
  const memento = {
    get: (key: string) => data.get(key),
    update: (key: string, value: unknown): Promise<void> => {
      data.set(key, value);
      return Promise.resolve();
    },
  };
  const batches = new QuestionBatches(registry as never, { control, submitter }, memento as never);
  const surface = { post: vi.fn(), close: vi.fn() };
  batches.attach(identity, surface);
  return { batches, control, current, surface, capability };
}

async function answerAll(batches: InstanceType<typeof QuestionBatches>): Promise<void> {
  for (const [id, selected] of [['1', ['B']], ['2', ['A', 'C']], ['3', ['A']]] as const) {
    const model = batches.lastModel(identity);
    if (model === null) throw new Error('no model');
    await batches.handle(identity, {
      type: 'edit',
      generation: model.generation,
      fingerprint: model.fingerprint,
      questionId: id,
      draft: { mode: 'choice', selected: [...selected], text: '' },
    });
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe('Questions Send during a summary read', () => {
  it('stays enabled for a complete batch with the read lock, local or of unknown owner', async () => {
    for (const lock of [lockOf(os.hostname()), lockOf(null)]) {
      const { batches, control } = setup(snapshotWith(lock));
      await answerAll(batches);
      const read = control.gate.tryAcquireBackground(KEY);
      expect(read?.phase()).toBe(SUMMARY_READ_PHASE);
      await settle();
      const model = batches.lastModel(identity);
      expect(model?.blockReason).toBeNull();
      expect(model?.canSubmit).toBe(true);
      read?.release();
    }
  });

  it('reposts the model when the gate phase changes, without any lock event', async () => {
    const { batches, control, surface } = setup(snapshotWith(lockOf(os.hostname())));
    await answerAll(batches);
    await settle();
    // Without a read, a live lock disables Send.
    expect(batches.lastModel(identity)?.canSubmit).toBe(false);
    const posts = surface.post.mock.calls.length;
    const read = control.gate.tryAcquireBackground(KEY);
    await settle();
    expect(surface.post.mock.calls.length).toBeGreaterThan(posts);
    expect(batches.lastModel(identity)?.canSubmit).toBe(true);
    read?.release();
    await settle();
    expect(batches.lastModel(identity)?.canSubmit).toBe(false);
  });

  it('disables Send for a parsed lock from another host and for an unusable CLI', async () => {
    const foreign = setup(snapshotWith(lockOf('elsewhere')));
    await answerAll(foreign.batches);
    const read = foreign.control.gate.tryAcquireBackground(KEY);
    await settle();
    expect(foreign.batches.lastModel(identity)?.canSubmit).toBe(false);
    expect(foreign.batches.lastModel(identity)?.blockReason).toContain('Another process holds');
    read?.release();

    const unusable = setup(snapshotWith(lockOf(os.hostname())));
    await answerAll(unusable.batches);
    unusable.capability.kind = 'missing';
    const second = unusable.control.gate.tryAcquireBackground(KEY);
    await settle();
    expect(unusable.batches.lastModel(identity)?.canSubmit).toBe(false);
    second?.release();
  });

  it('a real execution lock with no read holder still disables Send', async () => {
    const { batches } = setup(snapshotWith(lockOf(os.hostname())));
    await answerAll(batches);
    await settle();
    expect(batches.lastModel(identity)?.canSubmit).toBe(false);
    expect(batches.lastModel(identity)?.blockReason).toContain('The session is running');
  });

  it('an invalid batch still disables Send during a read', async () => {
    const { batches, control } = setup(snapshotWith({ kind: 'none' }));
    const read = control.gate.tryAcquireBackground(KEY);
    await settle();
    // Only one of the two questions is answered.
    const model = batches.lastModel(identity);
    if (model === null) throw new Error('no model');
    await batches.handle(identity, {
      type: 'edit',
      generation: model.generation,
      fingerprint: model.fingerprint,
      questionId: '1',
      draft: { mode: 'choice', selected: ['B'], text: '' },
    });
    expect(batches.lastModel(identity)?.canSubmit).toBe(false);
    read?.release();
  });
});
