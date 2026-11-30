import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OperationGate } from '../../core/operationGate';

const bar = vi.hoisted(() => ({ messages: [] as string[], disposed: 0 }));
vi.mock('vscode', () => ({
  window: {
    setStatusBarMessage: (message: string) => {
      bar.messages.push(message);
      return {
        dispose: () => {
          bar.disposed += 1;
        },
      };
    },
  },
}));

const { acquireForeground, WAIT_FEEDBACK_MS } = await import('../foregroundGate');

const KEY = { kind: 'session' as const, project: 'p', sessionId: 's1' };

beforeEach(() => {
  vi.useFakeTimers();
  bar.messages.length = 0;
  bar.disposed = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('acquireForeground waiting feedback', () => {
  it('shows nothing for a free key or a quick wait', async () => {
    const gate = new OperationGate();
    expect(await acquireForeground(gate, KEY, 'Starting')).not.toBeNull();
    const second = new OperationGate();
    const read = second.tryAcquireBackground(KEY);
    const pending = acquireForeground(second, KEY, 'Starting');
    await vi.advanceTimersByTimeAsync(WAIT_FEEDBACK_MS - 1);
    read?.release();
    expect(await pending).not.toBeNull();
    expect(bar.messages).toEqual([]);
  });

  it('shows the message after one second and clears it when the waiter settles with a handle', async () => {
    const gate = new OperationGate();
    const read = gate.tryAcquireBackground(KEY);
    const pending = acquireForeground(gate, KEY, 'Starting');
    await vi.advanceTimersByTimeAsync(WAIT_FEEDBACK_MS);
    expect(bar.messages).toEqual(['Waiting for the session summary read to finish…']);
    expect(bar.disposed).toBe(0);
    read?.release();
    expect(await pending).not.toBeNull();
    expect(bar.disposed).toBe(1);
  });

  it('clears the message for a later waiter that settles as busy, while the first keeps the gate', async () => {
    const gate = new OperationGate();
    const read = gate.tryAcquireBackground(KEY);
    // The first waiter keeps the key (for example in "Status not confirmed").
    const first = acquireForeground(gate, KEY, 'Starting');
    const second = acquireForeground(gate, KEY, 'Completing');
    await vi.advanceTimersByTimeAsync(WAIT_FEEDBACK_MS);
    expect(bar.messages).toHaveLength(2);
    read?.release();
    const firstHandle = await first;
    expect(firstHandle).not.toBeNull();
    expect(await second).toBeNull();
    expect(bar.disposed).toBe(2);
    expect(gate.current('p', 's1')?.phase).toBe('Starting');
    // A new click now gets the existing busy outcome at once.
    expect(await acquireForeground(gate, KEY, 'Completing')).toBeNull();
  });
});
