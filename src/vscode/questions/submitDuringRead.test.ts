import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const runner = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock('../../cli/runner', () => ({
  runLong: (_launch: unknown, args: string[]) => {
    runner.calls.push(args);
    return { pid: 1, result: new Promise(() => undefined) };
  },
}));
vi.mock('vscode', () => ({
  window: {
    createOutputChannel: () => ({ appendLine: vi.fn(), error: vi.fn(), dispose: vi.fn() }),
    setStatusBarMessage: () => ({ dispose: vi.fn() }),
  },
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
}));

import type { LockProbe, SessionSnapshot } from '../../core/model';
import { sessionDir } from '../../core/paths';
import { capturedDir } from '../../core/testHelpers';
import type { AnswerRequest } from '../answers';

const { ControlService } = await import('../control');
const { AnswerSubmitter } = await import('../answers');

const dirs: string[] = [];
afterEach(() => {
  runner.calls.length = 0;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const KEY = { kind: 'session' as const, project: 'p', sessionId: 's1' };
const NONE: LockProbe = { kind: 'none' };
const LOCAL: LockProbe = { kind: 'alive', pid: 3, host: os.hostname(), heartbeatAt: null, foreignHost: false };

const snapshotWith = (lock: LockProbe): SessionSnapshot =>
  ({
    sessionId: 's1',
    manifest: null,
    status: null,
    lock,
    displayState: { state: lock.kind === 'alive' ? 'running' : 'question', icon: 'x', writable: true },
    titleOverride: null,
    replyTargets: [],
  }) as unknown as SessionSnapshot;

function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'migent-submit-'));
  dirs.push(root);
  const session = sessionDir(root, 's1');
  mkdirSync(session, { recursive: true });
  copyFileSync(path.join(capturedDir('question-pending'), 'questions.json'), path.join(session, 'questions.json'));
  const disk = { value: snapshotWith(NONE) };
  const cached = { value: snapshotWith(LOCAL) };
  const store = {
    snapshot: () => cached.value,
    refreshSession: () => {
      cached.value = disk.value;
      return disk.value;
    },
  };
  const context = { key: 'p', root, folder: { uri: {} }, store };
  const registry = { project: () => context, projects: () => [context] };
  const service = { state: () => ({ kind: 'ok', launch: { command: 'migent', prefixArgs: [] } }) };
  const control = new ControlService(registry as never, service as never);
  const submitter = new AnswerSubmitter(control, path.join(root, 'answers'));
  const request = {
    context,
    sessionId: 's1',
    target: { executionId: '0001-planner--attempt-01', stageId: 'planner' },
    reply: { 1: 'B' },
    cliStage: 'planner',
    fingerprint: 'f',
    batchKey: 'p#s1#planner#e1',
  } as unknown as AnswerRequest;
  return { control, submitter, request, disk };
}

describe('AnswerSubmitter.submit behind a summary read', () => {
  it('queues, refreshes after the read and is not refused for the read lock, then reaches the batch check', async () => {
    const { control, submitter, request } = setup();
    const read = control.gate.tryAcquireBackground(KEY);
    const pending = submitter.submit(request);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runner.calls).toEqual([]);
    read?.release();
    const result = await pending;
    // The fingerprint is not the real batch's, so the post-hold verification refuses; the lock never did.
    expect(result.kind).toBe('blocked');
    if (result.kind === 'blocked') expect(result.reason).not.toContain('The session is running');
    expect(control.gate.current('p', 's1')).toBeUndefined();
  });

  it('a lock still present after the read refuses with the running message and releases the gate', async () => {
    const { control, submitter, request, disk } = setup();
    disk.value = snapshotWith(LOCAL);
    const read = control.gate.tryAcquireBackground(KEY);
    const pending = submitter.submit(request);
    read?.release();
    const result = await pending;
    expect(result).toMatchObject({ kind: 'blocked' });
    if (result.kind === 'blocked') expect(result.reason).toContain('The session is running');
    expect(runner.calls).toEqual([]);
    expect(control.gate.current('p', 's1')).toBeUndefined();
  });

  it('a second submit queued behind the first gets the existing busy reason when the read releases', async () => {
    const { control, submitter, request } = setup();
    const read = control.gate.tryAcquireBackground(KEY);
    const first = submitter.submit(request);
    const second = submitter.submit({ ...request, batchKey: 'p#s1#other#e2' });
    read?.release();
    expect(await second).toEqual({ kind: 'blocked', reason: 'Another operation on this session is in progress.' });
    await first;
  });
});
