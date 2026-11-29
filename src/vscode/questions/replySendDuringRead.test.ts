import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  workspace: {
    getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
    textDocuments: [],
  },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
}));

import type { LockProbe, ReplyTarget, SessionSnapshot } from '../../core/model';

const { ControlService } = await import('../control');
const { ReplyService } = await import('../reply');

const dirs: string[] = [];
afterEach(() => {
  runner.calls.length = 0;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const KEY = { kind: 'session' as const, project: 'p', sessionId: 's1' };
const NONE: LockProbe = { kind: 'none' };
const LOCAL: LockProbe = { kind: 'alive', pid: 3, host: os.hostname(), heartbeatAt: null, foreignHost: false };
const TARGET: ReplyTarget = { executionId: '0001-plan--attempt-01', stageId: 'plan', attempt: 1, kind: 'blocker' };

const snapshotWith = (lock: LockProbe, targets: ReplyTarget[]): SessionSnapshot =>
  ({
    sessionId: 's1',
    manifest: null,
    status: null,
    lock,
    displayState: { state: lock.kind === 'alive' ? 'running' : 'blocked', icon: 'x', writable: true },
    titleOverride: null,
    replyTargets: targets,
  }) as unknown as SessionSnapshot;

function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'migent-reply-'));
  dirs.push(root);
  const disk = { value: snapshotWith(NONE, [TARGET]) as SessionSnapshot | undefined };
  const store = {
    snapshot: () => disk.value,
    refreshSession: () => disk.value,
  };
  const context = { key: 'p', root, folder: { uri: {} }, store };
  const registry = { project: () => context, projects: () => [context] };
  const service = { state: () => ({ kind: 'ok', launch: { command: 'migent', prefixArgs: [] } }) };
  const control = new ControlService(registry as never, service as never);
  const storage = path.join(root, 'storage');
  const replies = new ReplyService(registry as never, control, storage);
  const meta = {
    project: 'p',
    sessionId: 's1',
    executionId: TARGET.executionId,
    stageId: 'plan',
    attempt: 1,
    kind: 'blocker' as const,
  };
  mkdirSync(path.join(storage, 'reply-drafts'), { recursive: true });
  writeFileSync(replies.draftPath(meta), 'Please continue.');
  return { control, replies, meta, disk };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** The reply file is written asynchronously before the spawn, so wait for the dispatch. */
async function untilDispatched(): Promise<void> {
  for (let turn = 0; turn < 200 && runner.calls.length === 0; turn += 1) await tick();
}

describe('ReplyService.send behind a summary read', () => {
  it('waits for the read, validates on the post-read snapshot and dispatches once', async () => {
    const { control, replies, meta } = setup();
    const read = control.gate.tryAcquireBackground(KEY);
    const pending = replies.send(meta);
    await tick();
    expect(runner.calls).toEqual([]);
    read?.release();
    await untilDispatched();
    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]).toContain('--reply-file');
    expect(control.gate.current('p', 's1')?.phase).toBe('Sending reply');
    void pending;
  });

  it('a target removed by the read reports it after releasing the gate, and sends nothing', async () => {
    const { control, replies, meta, disk } = setup();
    disk.value = snapshotWith(NONE, []);
    const read = control.gate.tryAcquireBackground(KEY);
    const pending = replies.send(meta);
    read?.release();
    const result = await pending;
    expect(result).toEqual({
      kind: 'blocked',
      reason: 'The session can no longer take a reply for this stage. Your draft was kept.',
    });
    expect(runner.calls).toEqual([]);
    expect(control.gate.current('p', 's1')).toBeUndefined();
  });

  it('a lock still present after the read refuses with the running message', async () => {
    const { control, replies, meta, disk } = setup();
    disk.value = snapshotWith(LOCAL, [TARGET]);
    const read = control.gate.tryAcquireBackground(KEY);
    const pending = replies.send(meta);
    read?.release();
    const result = await pending;
    expect(result).toMatchObject({ kind: 'blocked' });
    if (result.kind === 'blocked') expect(result.reason).toContain('The session is running');
    expect(runner.calls).toEqual([]);
    expect(control.gate.current('p', 's1')).toBeUndefined();
  });

  it('another foreground phase reports the existing busy message at Send', async () => {
    const { control, replies, meta } = setup();
    const other = control.gate.tryAcquire(KEY, 'Starting');
    expect(await replies.send(meta)).toEqual({
      kind: 'blocked',
      reason: 'Another operation on this session is in progress.',
    });
    other?.release();
  });
});
