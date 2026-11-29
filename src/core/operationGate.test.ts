import { describe, expect, it } from 'vitest';

import { type LaunchKey, OperationGate, type SessionKey, SUMMARY_READ_PHASE } from './operationGate';

const session = (project: string, sessionId: string): SessionKey => ({ kind: 'session', project, sessionId });
const launch: LaunchKey = { kind: 'launch', project: 'p', workflowId: 'plan' };

describe('OperationGate', () => {
  it('refuses a second operation on the same session, but not on another session or project', () => {
    const gate = new OperationGate();
    const first = gate.tryAcquire(session('p', 's1'));
    expect(first).not.toBeNull();
    expect(gate.tryAcquire(session('p', 's1'))).toBeNull();
    expect(gate.tryAcquire(session('p', 's2'))).not.toBeNull();
    expect(gate.tryAcquire(session('q', 's1'))).not.toBeNull();
    first?.release();
    expect(gate.tryAcquire(session('p', 's1'))).not.toBeNull();
  });

  it('release is idempotent and does not free a newer holder', () => {
    const gate = new OperationGate();
    const first = gate.tryAcquire(session('p', 's1'));
    first?.release();
    const second = gate.tryAcquire(session('p', 's1'));
    first?.release();
    expect(gate.current('p', 's1')).toBeDefined();
    second?.release();
    expect(gate.current('p', 's1')).toBeUndefined();
  });

  it('keeps the launch key apart from the prior source', () => {
    const gate = new OperationGate();
    expect(gate.tryAcquire(launch)).not.toBeNull();
    expect(gate.tryAcquire(launch)).toBeNull();
    expect(gate.tryAcquire({ ...launch, priorSessionId: 'src' })).not.toBeNull();
    expect(gate.isLaunchBusy(launch)).toBe(true);
  });

  it('promotes a launch to the created session and then frees the launch key', () => {
    const gate = new OperationGate();
    const handle = gate.tryAcquire(launch, 'Starting');
    const promoted = handle?.promote('new-id');
    expect(promoted?.key).toEqual(session('p', 'new-id'));
    expect(gate.isLaunchBusy(launch)).toBe(false);
    expect(gate.current('p', 'new-id')?.phase).toBe('Starting');
  });

  it('keeps the launch held when the created session is already busy', () => {
    const gate = new OperationGate();
    gate.tryAcquire(session('p', 'new-id'));
    const handle = gate.tryAcquire(launch);
    expect(handle?.promote('new-id')).toBeNull();
    expect(gate.isLaunchBusy(launch)).toBe(true);
  });

  it('announces phase changes and releases once', () => {
    const gate = new OperationGate();
    let changes = 0;
    gate.onDidChange(() => {
      changes += 1;
    });
    const handle = gate.tryAcquire(session('p', 's1'));
    handle?.setPhase('Running');
    handle?.setPhase('Running');
    handle?.release();
    handle?.release();
    expect(changes).toBe(3);
    expect(gate.current('p', 's1')).toBeUndefined();
  });

  describe('foreground claims behind a summary read', () => {
    const key = session('p', 's1');

    it('claim is synchronous: held on a free key, busy on another phase, queued behind a read', () => {
      const gate = new OperationGate();
      const claim = gate.claim(key, 'Starting');
      expect(claim.kind).toBe('held');
      expect(gate.current('p', 's1')?.phase).toBe('Starting');
      expect(gate.claim(key, 'Stopping')).toEqual({ kind: 'busy', phase: 'Starting' });
      const other = new OperationGate();
      other.tryAcquireBackground(key);
      expect(other.claim(key, 'Starting').kind).toBe('queued');
    });

    it('hands the key to the first waiter before any listener runs and settles later waiters as busy', async () => {
      const gate = new OperationGate();
      const read = gate.tryAcquireBackground(key);
      expect(read).not.toBeNull();
      const first = gate.acquire(key, 'Starting');
      const second = gate.acquire(key, 'Completing');
      let backgroundDuringNotify: unknown = 'unset';
      let holderDuringNotify: string | undefined;
      gate.onDidChange(() => {
        holderDuringNotify = gate.current('p', 's1')?.phase;
        backgroundDuringNotify = gate.tryAcquireBackground(key);
      });
      read?.release();
      expect(holderDuringNotify).toBe('Starting');
      expect(backgroundDuringNotify).toBeNull();
      const handle = await first;
      expect(handle).not.toBeNull();
      expect(await second).toBeNull();
      expect(gate.holds(handle!)).toBe(true);
      handle?.release();
      expect(gate.holds(handle!)).toBe(false);
    });

    it('refuses a background start while a waiter is queued and while the key is held', () => {
      const gate = new OperationGate();
      const read = gate.tryAcquireBackground(key);
      expect(gate.tryAcquireBackground(key)).toBeNull();
      void gate.acquire(key, 'Starting');
      read?.release();
      expect(gate.tryAcquireBackground(key)).toBeNull();
    });

    it('returns null at once for another phase, and keeps projects apart', async () => {
      const gate = new OperationGate();
      gate.tryAcquire(key, 'Running');
      expect(await gate.acquire(key, 'Stopping')).toBeNull();
      expect(gate.tryAcquireBackground(session('q', 's1'))).not.toBeNull();
      expect(gate.current('q', 's1')?.phase).toBe(SUMMARY_READ_PHASE);
    });
  });
});
