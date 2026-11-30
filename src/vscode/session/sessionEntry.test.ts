import { describe, expect, it, vi } from 'vitest';

import { OperationGate, SUMMARY_READ_PHASE } from '../../core/operationGate';

const statusBar = vi.fn();
vi.mock('vscode', () => ({
  window: { setStatusBarMessage: (...args: unknown[]) => statusBar(...args) },
}));

const { SessionEntry } = await import('../sessionEntry');

function setup() {
  const gate = new OperationGate();
  const snapshots: unknown[] = [{ sessionId: 's1', displayState: { state: 'stopped' } }];
  const refreshSession = vi.fn(() => snapshots[0]);
  const context = { key: 'p', store: { refreshSession } };
  const target = { context: context as never, sessionId: 's1' };
  const key = { kind: 'session' as const, project: 'p', sessionId: 's1' };
  return { gate, entry: new SessionEntry(gate), target, key, refreshSession, snapshots };
}

describe('SessionEntry', () => {
  it('takes a free key at once and refreshes under the hold', async () => {
    const { gate, entry, target, refreshSession } = setup();
    const entered = await entry.enter(target, 'Starting');
    expect(entered.kind).toBe('held');
    expect(refreshSession).toHaveBeenCalledTimes(1);
    if (entered.kind === 'held') expect(gate.holds(entered.handle)).toBe(true);
  });

  it('is handed the key inside the read release, ahead of a background start, and refreshes after the read', async () => {
    const { gate, entry, target, key, refreshSession } = setup();
    const read = gate.tryAcquireBackground(key);
    let background: unknown = 'unset';
    gate.onDidChange(() => {
      background = gate.tryAcquireBackground(key);
    });
    const pending = entry.enter(target, 'Starting');
    expect(refreshSession).not.toHaveBeenCalled();
    read?.release();
    const entered = await pending;
    expect(background).toBeNull();
    expect(entered.kind).toBe('held');
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it('reports busy for another phase and gone for a removed session, releasing the hold', async () => {
    const { gate, entry, target, key, snapshots } = setup();
    const other = gate.tryAcquire(key, 'Running');
    expect((await entry.enter(target, 'Stopping')).kind).toBe('busy');
    other?.release();
    snapshots[0] = undefined;
    expect((await entry.enter(target, 'Starting')).kind).toBe('gone');
    expect(gate.current('p', 's1')).toBeUndefined();
  });

  it('captures from the snapshot refreshSession returned, and releases before returning', async () => {
    const { gate, entry, target, key, refreshSession } = setup();
    const built = { sessionId: 's1', displayState: { state: 'blocked' } };
    refreshSession.mockImplementation(() => {
      // A nested refresh replaces the cached value; the capture still returns what it built.
      return built as never;
    });
    const read = gate.tryAcquireBackground(key);
    const pending = entry.capture(target);
    read?.release();
    expect(await pending).toBe(built);
    expect(gate.current('p', 's1')).toBeUndefined();
  });

  it('captures without a hold while another foreground phase has the gate', async () => {
    const { gate, entry, target, key, refreshSession } = setup();
    const other = gate.tryAcquire(key, 'Starting');
    await entry.capture(target);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(gate.current('p', 's1')?.phase).toBe('Starting');
    other?.release();
  });

  it('claims again after a later waiter settles as busy', async () => {
    const { gate, entry, target, key } = setup();
    const read = gate.tryAcquireBackground(key, SUMMARY_READ_PHASE);
    const first = entry.acquire(target, 'Starting');
    const capture = entry.capture(target);
    read?.release();
    const startHandle = await first;
    expect(startHandle).not.toBeNull();
    const captured = vi.fn();
    void capture.then(captured);
    await Promise.resolve();
    startHandle?.release();
    await capture;
    expect(captured).toHaveBeenCalled();
  });
});
