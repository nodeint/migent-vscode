import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({ workspace: { getConfiguration: () => ({ get: () => ({}) }) } }));

import type { InvokeResult } from '../../cli/invoke';
import { OperationGate } from '../../core/operationGate';
import { SessionSummaries, SUMMARY_MAX_FAILURES, SUMMARY_MIN_INTERVAL_MS, type SummaryTarget } from './summaries';

const target: SummaryTarget = { project: 'p', sessionId: 's1' };
const key = { kind: 'session', project: 'p', sessionId: 's1' } as const;
const OK_OUTPUT = {
  summary: { path: 'x', basis_seq: 1, stale: false, text: 'Hello' },
  plugins: { live_unavailable: null, active: [{ id: 'summarizer', version: '1', enabled: true, advisory: false }] },
};

const OK_LITERAL = { kind: 'ok', launch: { command: 'migent', prefixArgs: [] } };
const MISSING_LITERAL = { kind: 'missing' };
const OK_STATE = OK_LITERAL as never;
const MISSING_STATE = MISSING_LITERAL as never;
const sessions = { present: true, root: '/r' };
const CONTEXT_LITERAL = {
  get root() {
    return sessions.root;
  },
  folder: { uri: {} },
  store: { snapshot: () => (sessions.present ? {} : undefined) },
};
const CONTEXT = CONTEXT_LITERAL as never;

interface Call {
  resolve: (result: InvokeResult<unknown>) => void;
}

function setup() {
  const gate = new OperationGate();
  const calls: Call[] = [];
  const state = { usable: true, active: true, removed: false };
  const reposts = vi.fn();
  const invoke = vi.fn(
    (..._args: unknown[]) =>
      new Promise<InvokeResult<unknown>>((resolve) => {
        calls.push({ resolve });
      }),
  );
  const summaries = new SessionSummaries({
    gate,
    capability: {
      windowState: () => (state.usable ? OK_STATE : MISSING_STATE),
    },
    registry: { project: () => (state.removed ? undefined : CONTEXT) },
    overviews: () => (state.active ? [target] : []),
    repost: reposts,
    invoke: invoke as never,
    envOf: () => ({}),
  });
  const succeed = async (index = calls.length - 1, value: unknown = OK_OUTPUT) => {
    calls[index].resolve({ kind: 'ok', value });
    await vi.advanceTimersByTimeAsync(0);
  };
  const fail = async (index = calls.length - 1) => {
    calls[index].resolve({ kind: 'error', error: { kind: 'exit', detail: 'x', stderr: '' } });
    await vi.advanceTimersByTimeAsync(0);
  };
  const next = () => vi.advanceTimersByTimeAsync(SUMMARY_MIN_INTERVAL_MS);
  return { gate, calls, state, reposts, invoke, summaries, succeed, fail, next };
}

describe('SessionSummaries', () => {
  beforeEach(() => {
    sessions.present = true;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads once, holds the gate meanwhile and caches the parsed digest', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    expect(t.invoke).toHaveBeenCalledTimes(1);
    expect(t.invoke.mock.calls[0][1]).toEqual(['session', 'show', 's1', '--json', '--summary']);
    expect(t.gate.current('p', 's1')?.phase).toBe('Reading summary');
    await t.succeed();
    expect(t.gate.current('p', 's1')).toBeUndefined();
    expect(t.summaries.digest(target)).toMatchObject({ stale: false, pluginOff: false });
    expect(t.reposts).toHaveBeenCalledTimes(1);
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(1);
  });

  it('coalesces triggers during a read into one rate-limited follow-up read', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    t.summaries.request(target, 'summary');
    t.summaries.request(target, 'config');
    expect(t.invoke).toHaveBeenCalledTimes(1);
    await t.succeed();
    expect(t.invoke).toHaveBeenCalledTimes(1);
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(2);
    await t.succeed();
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(2);
  });

  it('defers behind another holder and resumes on release without creating work', async () => {
    const t = setup();
    const holder = t.gate.tryAcquire(key, 'Starting');
    t.summaries.request(target, 'open');
    expect(t.invoke).not.toHaveBeenCalled();
    holder?.release();
    expect(t.invoke).toHaveBeenCalledTimes(1);
    await t.succeed();
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(1);
  });

  it('lets a queued foreground waiter take the gate before a pending read', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    const waiter = t.gate.acquire(key, 'Starting');
    t.summaries.request(target, 'refresh');
    await t.succeed();
    const handle = await waiter;
    expect(handle).not.toBeNull();
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(1);
    handle?.release();
    expect(t.invoke).toHaveBeenCalledTimes(2);
  });

  it('shows nothing and releases the gate when the read fails', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    await t.fail();
    expect(t.summaries.digest(target)).toBeNull();
    expect(t.gate.current('p', 's1')).toBeUndefined();
    // The first settled read reposts once so the page drops its loading placeholder.
    expect(t.reposts).toHaveBeenCalledTimes(1);
    expect(t.summaries.isLoading(target)).toBe(false);
  });

  it('treats a missing summary as none', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    await t.succeed(0, { summary: null });
    expect(t.summaries.digest(target)).toBeNull();
  });

  it('stops event-triggered reads after three failures, including an event during the third', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    await t.fail();
    await t.next();
    t.summaries.request(target, 'events');
    expect(t.invoke).toHaveBeenCalledTimes(2);
    await t.fail();
    await t.next();
    t.summaries.request(target, 'events');
    expect(t.invoke).toHaveBeenCalledTimes(3);
    t.summaries.request(target, 'events');
    await t.fail();
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(SUMMARY_MAX_FAILURES);
    t.summaries.request(target, 'events');
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(SUMMARY_MAX_FAILURES);
  });

  it('lets every explicit source reset the count and read again', async () => {
    for (const source of ['refresh', 'open', 'config', 'summary', 'capability'] as const) {
      const t = setup();
      t.summaries.request(target, 'open');
      for (let i = 0; i < SUMMARY_MAX_FAILURES; i++) {
        await t.fail();
        await t.next();
        t.summaries.request(target, 'events');
      }
      const before = t.invoke.mock.calls.length;
      expect(before).toBe(SUMMARY_MAX_FAILURES);
      t.summaries.request(target, source);
      expect(t.invoke).toHaveBeenCalledTimes(before + 1);
    }
  });

  it('keeps an explicit request that arrives during a failing read', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    t.summaries.request(target, 'events');
    t.summaries.request(target, 'refresh');
    await t.fail();
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(2);
  });

  it('resets the failure count on success', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    await t.fail();
    await t.next();
    t.summaries.request(target, 'events');
    await t.succeed();
    await t.next();
    t.summaries.request(target, 'events');
    expect(t.invoke).toHaveBeenCalledTimes(3);
  });

  it('reads only while the Overview is shown', async () => {
    const t = setup();
    t.state.active = false;
    t.summaries.request(target, 'events');
    await t.next();
    expect(t.invoke).not.toHaveBeenCalled();
  });

  it('clears the cache when the CLI becomes unusable and reads again on recovery', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    await t.succeed();
    t.state.usable = false;
    t.summaries.onCapability();
    expect(t.summaries.digest(target)).toBeNull();
    t.summaries.request(target, 'refresh');
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(1);
    t.state.usable = true;
    t.summaries.onCapability();
    expect(t.invoke).toHaveBeenCalledTimes(2);
  });

  it('discards a read that settles after loss and recovery, and counts no failure for it', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    t.state.usable = false;
    t.summaries.onCapability();
    t.state.usable = true;
    t.summaries.onCapability();
    // The old call is still in flight, so the recovery read waits for it.
    await t.fail(0);
    expect(t.summaries.digest(target)).toBeNull();
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(2);
    // The obsolete failure counted for nothing: three current failures are needed before events stop.
    await t.fail();
    await t.next();
    t.summaries.request(target, 'events');
    await t.fail();
    await t.next();
    t.summaries.request(target, 'events');
    expect(t.invoke).toHaveBeenCalledTimes(4);
    await t.fail();
    await t.next();
    t.summaries.request(target, 'events');
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(4);
  });

  it('drops the result of a read that finishes after the page closed, and releases the gate', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    t.summaries.forget(target);
    await t.succeed();
    expect(t.summaries.digest(target)).toBeNull();
    expect(t.gate.current('p', 's1')).toBeUndefined();
    expect(t.reposts).not.toHaveBeenCalled();
  });

  it('releases the gate when disposed during a read', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    t.summaries.dispose();
    await t.succeed();
    expect(t.gate.current('p', 's1')).toBeUndefined();
  });

  it('drops pending work when the session is removed, and starts no read for it later', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    t.summaries.request(target, 'refresh');
    sessions.present = false;
    t.summaries.onChange({ type: 'session', project: 'p', sessionId: 's1', kind: 'removed' });
    await t.succeed();
    expect(t.summaries.digest(target)).toBeNull();
    expect(t.reposts).not.toHaveBeenCalled();
    await t.next();
    expect(t.invoke).toHaveBeenCalledTimes(1);
  });

  it('starts no read for a session the store no longer has, even from a gate notification', async () => {
    const t = setup();
    const holder = t.gate.tryAcquire(key, 'Starting');
    t.summaries.request(target, 'open');
    sessions.present = false;
    holder?.release();
    await t.next();
    expect(t.invoke).not.toHaveBeenCalled();
  });

  it('starts no read from a session snapshot change or from files that are not its inputs', async () => {
    const t = setup();
    t.summaries.onChange({ type: 'session', project: 'p', sessionId: 's1', kind: 'updated' });
    t.summaries.onChange({ type: 'session', project: 'p', sessionId: 's1', kind: 'added' });
    t.summaries.onChange({ type: 'files', project: 'p', sessionId: 's1', targets: [{ kind: 'next' }, { kind: 'outputs' }, { kind: 'questions' }] });
    t.summaries.onChange({ type: 'project', project: 'p', kind: 'workflows' });
    t.summaries.onChange({ type: 'project', project: 'p', kind: 'scan' });
    await t.next();
    expect(t.invoke).not.toHaveBeenCalled();
    t.summaries.onChange({ type: 'files', project: 'p', sessionId: 's1', targets: [{ kind: 'events' }] });
    expect(t.invoke).toHaveBeenCalledTimes(1);
  });

  it('reads once for each input: summary file, config, refresh and projects changes', async () => {
    const t = setup();
    const inputs = [
      { type: 'files', project: 'p', sessionId: 's1', targets: [{ kind: 'summary' }] },
      { type: 'project', project: 'p', kind: 'config' },
      { type: 'refresh' },
      { type: 'projects' },
    ] as never[];
    for (const [index, change] of inputs.entries()) {
      t.summaries.onChange(change);
      expect(t.invoke).toHaveBeenCalledTimes(index + 1);
      await t.succeed();
      await t.next();
    }
    expect(t.invoke).toHaveBeenCalledTimes(inputs.length);
  });

  it('ignores a config change of another project and a file change of another session', async () => {
    const t = setup();
    t.summaries.onChange({ type: 'project', project: 'other', kind: 'config' });
    t.summaries.onChange({ type: 'files', project: 'p', sessionId: 'other', targets: [{ kind: 'summary' }] });
    await t.next();
    expect(t.invoke).not.toHaveBeenCalled();
  });

  it('discards a success that settles after loss and recovery without touching the cache or the count', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    t.state.usable = false;
    t.summaries.onCapability();
    t.state.usable = true;
    t.summaries.onCapability();
    await t.succeed(0);
    expect(t.summaries.digest(target)).toBeNull();
    expect(t.reposts).not.toHaveBeenCalled();
    await t.next();
    // The recovery read starts after the obsolete call settled, and its own result is the one that counts.
    expect(t.invoke).toHaveBeenCalledTimes(2);
    await t.succeed(1);
    expect(t.summaries.digest(target)).toMatchObject({ stale: false });
  });

  describe.each([
    ['exit', { kind: 'exit', detail: 'x', exitCode: 2, stderr: 'boom', stdout: '' }],
    ['spawn', { kind: 'spawn', detail: 'ENOENT', stderr: '' }],
    ['timeout', { kind: 'timeout', detail: 'timed out', stderr: '' }],
    ['parse', { kind: 'parse', detail: 'not json', stderr: '' }],
  ])('a %s failure', (_name, error) => {
    it('shows nothing, posts once to drop the placeholder, releases the gate and counts once', async () => {
      const t = setup();
      t.summaries.request(target, 'open');
      expect(t.gate.current('p', 's1')?.phase).toBe('Reading summary');
      t.calls[0].resolve({ kind: 'error', error } as never);
      await vi.advanceTimersByTimeAsync(0);
      expect(t.summaries.digest(target)).toBeNull();
      expect(t.reposts).toHaveBeenCalledTimes(1);
      expect(t.gate.current('p', 's1')).toBeUndefined();
      // Two more failures reach the cap of three; a fourth event-only request starts nothing.
      for (let i = 0; i < 2; i++) {
        await t.next();
        t.summaries.request(target, 'events');
        t.calls[i + 1].resolve({ kind: 'error', error } as never);
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(t.invoke).toHaveBeenCalledTimes(3);
      await t.next();
      t.summaries.request(target, 'events');
      await t.next();
      expect(t.invoke).toHaveBeenCalledTimes(3);
    });
  });

  it('treats a thrown invoke like a failure and still releases the gate', async () => {
    const t = setup();
    t.invoke.mockImplementationOnce(() => Promise.reject(new Error('boom')));
    t.summaries.request(target, 'open');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.summaries.digest(target)).toBeNull();
    expect(t.gate.current('p', 's1')).toBeUndefined();
  });

  it('shows a changed digest once and does not repost an unchanged one', async () => {
    const t = setup();
    t.summaries.request(target, 'open');
    await t.succeed();
    await t.next();
    t.summaries.request(target, 'refresh');
    await t.succeed();
    expect(t.reposts).toHaveBeenCalledTimes(1);
  });

  it('shows summary.md at once, then the CLI read replaces it', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'migent-summary-'));
    try {
      const dir = path.join(root, '.migent', 'sessions', 's1', 'plugins', 'summarizer');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'summary.md'), '<!-- migent-summary v1 basis_seq=1 -->\nHello');
      sessions.root = root;
      const t = setup();
      t.summaries.request(target, 'open');
      await vi.advanceTimersByTimeAsync(50);
      await vi.waitFor(() => expect(t.summaries.digest(target)).not.toBeNull());
      expect(t.summaries.digest(target)).toMatchObject({ stale: false, pluginOff: false });
      expect(t.reposts).toHaveBeenCalledTimes(1);
      await t.succeed(0, { ...OK_OUTPUT, summary: { ...OK_OUTPUT.summary, stale: true } });
      expect(t.summaries.digest(target)).toMatchObject({ stale: true });
      expect(t.summaries.isLoading(target)).toBe(false);
    } finally {
      sessions.root = '/r';
      rmSync(root, { recursive: true, force: true });
    }
  });
});
