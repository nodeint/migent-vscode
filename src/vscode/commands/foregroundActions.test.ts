import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LockProbe, SessionSnapshot } from '../../core/model';
import { OperationGate, SUMMARY_READ_PHASE } from '../../core/operationGate';

/* The real ControlService and command handlers, with vscode, the CLI runner and notices replaced. */
const host = vi.hoisted(() => ({
  handlers: new Map<string, (arg?: unknown) => Promise<void>>(),
  statusMessages: [] as string[],
  confirmations: [] as { id: string; held: () => boolean }[],
  confirmAnswer: true,
  dispatched: [] as string[][],
  invoked: [] as string[][],
  onRun: (() => undefined) as () => void,
  pickedRecovery: undefined as string | undefined,
  shown: [] as { id: string; held: () => boolean }[],
  isHeld: (() => false) as () => boolean,
  onConfirm: undefined as undefined | (() => void),
  runResult: undefined as undefined | Promise<unknown>,
  showWait: undefined as undefined | Promise<string | undefined>,
  onInvoke: undefined as undefined | (() => void),
  commandsRun: [] as { id: string; held: boolean }[],
  quickPicks: [] as unknown[],
  spawned: [] as string[][],
  roots: [] as string[],
}));

vi.mock('vscode', () => ({
  window: {
    createOutputChannel: () => ({
      appendLine: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      show: vi.fn(),
      dispose: vi.fn(),
    }),
    setStatusBarMessage: (message: string) => {
      host.statusMessages.push(message);
      return { dispose: vi.fn() };
    },
    showQuickPick: (items: unknown[]) => {
      host.quickPicks.push(items);
      return Promise.resolve(undefined);
    },
    createInputBox: vi.fn(),
    activeTextEditor: undefined,
  },
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }), textDocuments: [] },
  commands: {
    registerCommand: (id: string, run: (arg?: unknown) => Promise<void>) => {
      host.handlers.set(id, run);
      return { dispose: vi.fn() };
    },
    executeCommand: vi.fn((id: string) => {
      host.commandsRun.push({ id, held: host.isHeld() });
      return Promise.resolve();
    }),
  },
  Uri: class {
    public constructor(public readonly fsPath = '') {}
    public static file(fsPath: string): { fsPath: string } {
      return new this(fsPath);
    }
  },
  ThemeIcon: class {},
  EventEmitter: class {},
  ProgressLocation: { Window: 10, Notification: 15 },
}));

vi.mock('../../cli/runner', () => ({
  runLong: (_launch: unknown, args: string[]) => {
    host.dispatched.push(args);
    if (args.includes('--reply-file')) host.spawned.push(args);
    host.onRun();
    return {
      pid: 1,
      result:
        host.runResult ?? Promise.resolve({ kind: 'exited', exitCode: 0, outcome: 'Success', stderrTail: [] }),
    };
  },
}));

vi.mock('../../cli/invoke', () => ({
  invokeCaptured: (_launch: unknown, args: string[]) => {
    host.invoked.push(args);
    host.onInvoke?.();
    return Promise.resolve({ kind: 'ok', value: { stdout: '', stderr: '' } });
  },
  invokeText: (_launch: unknown, args: string[]) => {
    host.invoked.push(args);
    return Promise.resolve({ kind: 'ok', value: '' });
  },
  invokeJson: (_launch: unknown, args: string[]) => {
    host.invoked.push(args);
    host.onInvoke?.();
    return Promise.resolve({ kind: 'ok', value: {} });
  },
}));

vi.mock('../notices', () => ({
  confirm: (id: string) => {
    host.onConfirm?.();
    host.confirmations.push({ id, held: host.isHeld });
    return Promise.resolve(host.confirmAnswer);
  },
  show: (id: string) => {
    host.shown.push({ id, held: host.isHeld });
    return host.showWait ?? Promise.resolve(host.pickedRecovery);
  },
  notify: vi.fn(),
  progress: (_id: string, _params: unknown, task: (reporter: unknown) => Promise<unknown>) => task({ report: vi.fn() }),
}));

const hostWindow = { window: undefined as unknown as { createInputBox: () => unknown } };

const vscodeModule = await import('vscode');
hostWindow.window = vscodeModule.window as unknown as { createInputBox: () => unknown };
const { ControlService } = await import('../control');
const { registerControlCommands } = await import('./controlCommands');
const { registerReplyCommands } = await import('./replyCommands');
const { deleteSession } = await import('./deleteSession');
const { ReplyService } = await import('../reply');

const KEY = { kind: 'session' as const, project: 'p', sessionId: 's1' };
const NO_LOCK: LockProbe = { kind: 'none' };
const READ_LOCK: LockProbe = { kind: 'alive', pid: 7, host: 'this-host', heartbeatAt: null, foreignHost: false };

function snapshot(state: string, lock: LockProbe = NO_LOCK, extra: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    sessionId: 's1',
    manifest: { session_id: 's1', workflow_id: 'wf', title: 'Mine', created_at: 't', schema_version: 2 },
    unsupportedManifestVersion: null,
    status: { session_id: 's1', status: state, workflow_id: 'wf' },
    statusError: false,
    lock,
    displayState: { state, icon: 'x', writable: true },
    titleOverride: null,
    replyTargets: [],
    ...extra,
  } as unknown as SessionSnapshot;
}

interface World {
  control: InstanceType<typeof ControlService>;
  gate: OperationGate;
  /** What `refreshSession` reads from disk now; the cached snapshot lags until it runs. */
  disk: { value: SessionSnapshot | undefined };
  cached: { value: SessionSnapshot | undefined };
  refreshes: number[];
  capability: { kind: string };
  context: never;
  registry: never;
}

function world(initial: SessionSnapshot): World {
  host.handlers.clear();
  host.statusMessages.length = 0;
  host.confirmations.length = 0;
  host.dispatched.length = 0;
  host.invoked.length = 0;
  host.shown.length = 0;
  host.quickPicks.length = 0;
  host.spawned.length = 0;
  host.confirmAnswer = true;
  host.pickedRecovery = undefined;
  host.onRun = () => undefined;
  host.onConfirm = undefined;
  host.runResult = undefined;
  host.showWait = undefined;
  host.onInvoke = undefined;
  host.commandsRun.length = 0;
  const disk = { value: initial as SessionSnapshot | undefined };
  const cached = { value: initial as SessionSnapshot | undefined };
  const refreshes: number[] = [];
  const store = {
    snapshot: () => cached.value,
    refreshSession: () => {
      refreshes.push(refreshes.length);
      cached.value = disk.value;
      return disk.value;
    },
    load: vi.fn(),
    onDidChange: () => () => undefined,
  };
  const root = mkdtempSync(join(tmpdir(), 'migent-fg-'));
  roots.push(root);
  host.roots.push(root);
  mkdirSync(join(root, '.migent', 'sessions', 's1'), { recursive: true });
  writeFileSync(join(root, '.migent', 'sessions', 's1', 'task.md'), 'do it');
  const context = { key: 'p', root, folder: { uri: {} }, store };
  const registry = { project: () => context, projects: () => [context] };
  const capability = { kind: 'ok' };
  const service = {
    state: () => ({ kind: capability.kind, launch: { command: 'migent', prefixArgs: [] } }),
  };
  const control = new ControlService(registry as never, service as never);
  host.isHeld = () => control.gate.current('p', 's1') !== undefined;
  holder.context = context;
  return {
    control,
    gate: control.gate,
    disk,
    cached,
    refreshes,
    capability,
    context: context as never,
    registry: registry as never,
  };
}

function register(w: World, replies: object = { hasDraft: () => false }): void {
  const commandHost = { registry: w.registry, active: { activeTarget: () => undefined } };
  const memento = { get: () => undefined, update: () => Promise.resolve() };
  const capability = {};
  registerControlCommands(commandHost as never, w.control, memento as never);
  registerReplyCommands({
    host: commandHost as never,
    control: w.control,
    replies: replies as never,
    capability: capability as never,
  });
}

const call = (id: string, arg: unknown = { project: 'p', sessionId: 's1' }): Promise<void> => {
  const handler = host.handlers.get(id);
  if (handler === undefined) throw new Error(`no command ${id}`);
  return handler(arg);
};

/** A read holds the gate and the cache shows its lock; releasing it makes the disk show `after`. */
function duringRead(w: World, after: SessionSnapshot) {
  const read = w.gate.tryAcquireBackground(KEY);
  if (read === null) throw new Error('read not started');
  w.cached.value = snapshot('running', READ_LOCK);
  w.disk.value = after;
  return {
    read,
    /** A background read that is pending and eligible to start when the gate is released. */
    pendingStart: (options: { isSettling?: boolean; isEligible?: () => boolean } = {}) => {
      const started: unknown[] = [];
      // One pending wish: once a read has started, nothing is pending any more.
      let isPending = true;
      w.gate.onDidChange(() => {
        if (!isPending) return;
        // Eligibility is asked at every start, as the real service does: a removed session drops the wish.
        if (options.isEligible?.() === false) {
          isPending = false;
          return;
        }
        const next = w.gate.tryAcquireBackground(KEY);
        started.push(next);
        if (next === null) return;
        isPending = false;
        // A real read settles by itself; its release hands the key on like any other.
        if (options.isSettling === true) setTimeout(() => { next.release(); }, 0);
      });
      return started;
    },
  };
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const holder = { context: undefined as unknown as { store: { refreshSession: () => unknown } } };

const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Continue during a summary read', () => {
  it('waits, refreshes, dispatches once under the same hold, and the pending read yields', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    const { read, pendingStart } = duringRead(w, snapshot('stopped'));
    const started = pendingStart();
    const done = call('migent.session.continue');
    await settle();
    expect(host.dispatched).toEqual([]);
    read.release();
    await done;
    expect(started).toEqual([null]);
    expect(host.dispatched).toHaveLength(1);
    expect(host.dispatched[0]).toContain('continue');
    expect(w.refreshes.length).toBeGreaterThan(0);
  });

  it('does not dispatch when the refreshed session is ineligible, and releases the hold', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    const { read } = duringRead(w, snapshot('completed'));
    const done = call('migent.session.continue');
    await settle();
    read.release();
    await done;
    expect(host.dispatched).toEqual([]);
    expect(host.statusMessages.some((message) => message.includes('cannot be continued'))).toBe(true);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('shows the running message when the session really runs after the read', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    const { read } = duringRead(w, snapshot('running', READ_LOCK));
    const done = call('migent.session.continue');
    await settle();
    read.release();
    await done;
    expect(host.dispatched).toEqual([]);
    expect(host.statusMessages.some((message) => message.includes('is already running'))).toBe(true);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('a second action queued behind the first gets the existing busy message', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    const { read } = duringRead(w, snapshot('stopped'));
    const first = call('migent.session.continue');
    await settle();
    const second = call('migent.session.complete');
    await settle();
    read.release();
    await Promise.all([first, second]);
    expect(host.statusMessages).toContain('Another operation on this session is in progress.');
    expect(host.dispatched).toHaveLength(1);
  });
});

describe('Start (Save & Run) during a summary read', () => {
  it('takes the gate before the prepared check, so the read lock never reads as not prepared', async () => {
    const w = world(snapshot('prepared'));
    register(w);
    const { read, pendingStart } = duringRead(w, snapshot('prepared'));
    const started = pendingStart();
    let startedBeforeDispatch: unknown[] = [];
    host.onRun = () => {
      startedBeforeDispatch = [...started];
      // The run takes effect: its lock shows, so the start is confirmed and the gate is released.
      w.disk.value = snapshot('running', READ_LOCK);
    };
    const done = call('migent.session.start', { project: 'p', sessionId: 's1', kind: 'session' });
    // Start reads `task.md` before it queues; releasing earlier would let the pending read take the free gate.
    for (let turn = 0; turn < 5; turn += 1) await settle();
    read.release();
    await done;
    expect(host.statusMessages).not.toContain('This session is no longer prepared.');
    // The pending read was refused at the handoff and again until dispatch; it starts only after the release.
    expect(startedBeforeDispatch).toEqual([null]);
    expect(host.dispatched).toHaveLength(1);
    expect(started[0]).toBeNull();
  });
});

describe('Run next stage once, Continue without reply, Repair and Complete', () => {
  it('continueOnce runs its display-state check after the read, then dispatches once under one hold', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    const { read } = duringRead(w, snapshot('stopped'));
    const done = call('migent.session.continueOnce');
    await settle();
    read.release();
    await done;
    expect(host.statusMessages.some((message) => message.includes('no stage to run once'))).toBe(false);
    expect(host.dispatched).toHaveLength(1);
    expect(host.dispatched[0]).toContain('--once');
  });

  it('complete releases before the modal, re-acquires after confirming and dispatches once', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    const done = call('migent.session.complete');
    await done;
    expect(host.confirmations).toHaveLength(1);
    expect(host.confirmations[0]?.held()).toBe(false);
    expect(host.invoked).toHaveLength(1);
    expect(host.invoked[0]).toContain('complete');
  });

  it('a read that starts while the modal is open makes the dispatch wait and re-check afterwards', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    let reading: ReturnType<typeof duringRead> | undefined;
    host.confirmAnswer = true;
    host.onConfirm = () => {
      reading = duringRead(w, snapshot('completed'));
    };
    const done = call('migent.session.complete');
    await settle();
    expect(host.invoked).toEqual([]);
    reading?.read.release();
    await done;
    expect(host.invoked).toEqual([]);
    expect(host.statusMessages.some((message) => message.includes('cannot be completed'))).toBe(true);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('cancelling the modal leaves nothing held and dispatches nothing', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    host.confirmAnswer = false;
    await call('migent.session.complete');
    expect(host.invoked).toEqual([]);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('Complete wins the handoff over an eligible pending read, which starts only after the dispatch', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    const { read, pendingStart } = duringRead(w, snapshot('stopped'));
    const started = pendingStart({ isSettling: true });
    const done = call('migent.session.complete');
    await settle();
    read.release();
    await done;
    expect(host.invoked.filter((argv) => argv.includes('complete'))).toHaveLength(1);
    // The release hands the key to Complete before any listener: the pending read is refused at that moment.
    expect(started[0]).toBeNull();
    // Complete released its check hold before the modal, so the read may start then; the dispatch hold waits for it
    // and the command still runs exactly once.
    expect(started.some((value) => value !== null)).toBe(true);
    // The pending read settles by itself and the key is free again.
    await settle();
    await settle();
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('Complete acquires a free key at once and refreshes, so a read lock still cached does not refuse it', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    // The read ended but the watcher has not refreshed: the cache still shows its lock (Running).
    w.cached.value = snapshot('running', READ_LOCK);
    w.disk.value = snapshot('stopped');
    await call('migent.session.complete');
    expect(host.statusMessages.some((message) => message.includes('cannot be completed'))).toBe(false);
    expect(host.invoked).toHaveLength(1);
  });

  it('Repair and Continue without reply run their checks on the refreshed snapshot', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    w.cached.value = snapshot('running', READ_LOCK);
    w.disk.value = snapshot('stopped');
    await call('migent.session.repair');
    expect(host.statusMessages).not.toContain('A running session cannot be repaired. Stop it first.');
    expect(host.invoked.some((argv) => argv.includes('repair'))).toBe(true);
    w.cached.value = snapshot('running', READ_LOCK);
    w.disk.value = snapshot('blocked');
    await call('migent.session.continueWithoutReply');
    expect(host.confirmations.map((entry) => entry.id)).toContain('reply.continueWithoutConfirm');
    expect(host.dispatched).toHaveLength(1);
  });

  it('a session that is really running at the check hold gets the existing message', async () => {
    const w = world(snapshot('running', READ_LOCK));
    register(w);
    await call('migent.session.repair');
    expect(host.statusMessages).toContain('A running session cannot be repaired. Stop it first.');
    expect(host.invoked).toEqual([]);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });
});

describe('write recovery', () => {
  it('releases the hold before the notification, runs the picked recovery with nothing held, and a later release is harmless', async () => {
    const w = world(snapshot('stopped'));
    register(w);
    w.capability.kind = 'missing';
    let pick: (value: string | undefined) => void = () => undefined;
    host.showWait = new Promise((resolve) => {
      pick = resolve;
    });
    const done = call('migent.session.continue');
    await settle();
    // The notification is open: the action holds nothing, so a pending read can take the key.
    expect(host.shown).toHaveLength(1);
    expect(host.shown[0]?.held()).toBe(false);
    const meanwhile = w.gate.tryAcquireBackground(KEY);
    expect(meanwhile).not.toBeNull();
    meanwhile?.release();
    pick('recheck');
    await done;
    expect(host.commandsRun).toEqual([{ id: 'migent.cli.recheck', held: false }]);
    expect(host.dispatched).toEqual([]);
    // The caller's own release after the refusal changes nothing.
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('a foreign lock offers Refresh with the hold released, and Refresh runs with nothing held', async () => {
    const foreign: LockProbe = { kind: 'alive', pid: 3, host: 'elsewhere', heartbeatAt: null, foreignHost: true };
    const w = world(snapshot('stopped', foreign));
    register(w);
    host.pickedRecovery = 'refresh';
    await call('migent.session.continue');
    expect(host.shown[0]?.held()).toBe(false);
    expect(host.commandsRun).toEqual([{ id: 'migent.refresh', held: false }]);
    expect(host.dispatched).toEqual([]);
  });
});

describe('Stop', () => {
  it('queues behind a read and sends no cancel when the session only looked running', async () => {
    const w = world(snapshot('running', READ_LOCK));
    register(w);
    const { read } = duringRead(w, snapshot('stopped'));
    const done = call('migent.session.cancel');
    await settle();
    read.release();
    await done;
    expect(host.invoked).toEqual([]);
    expect(host.statusMessages.some((message) => message.includes('is not running'))).toBe(true);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('stops a session an external process still runs after the read, with the handle passed through', async () => {
    const w = world(snapshot('running', READ_LOCK));
    register(w);
    const { read } = duringRead(w, snapshot('running', READ_LOCK));
    const done = call('migent.session.cancel');
    await settle();
    read.release();
    await done;
    expect(host.invoked.filter((argv) => argv.includes('cancel'))).toHaveLength(1);
  });

  it('reuses an extension-owned run handle and never queues', async () => {
    const w = world(snapshot('running', READ_LOCK));
    register(w);
    // A Continue started by this extension: its run handle stays tracked until the run ends.
    w.disk.value = snapshot('stopped');
    w.cached.value = snapshot('stopped');
    let finish: (value: unknown) => void = () => undefined;
    host.runResult = new Promise((resolve) => {
      finish = resolve;
    });
    host.onRun = () => {
      w.disk.value = snapshot('running', READ_LOCK);
    };
    const running = call('migent.session.continue');
    await settle();
    expect(w.gate.current('p', 's1')).toBeDefined();
    const claim = vi.spyOn(w.gate, 'claim');
    await call('migent.session.cancel');
    expect(claim).not.toHaveBeenCalled();
    expect(host.invoked.filter((argv) => argv.includes('cancel'))).toHaveLength(1);
    finish({ kind: 'exited', exitCode: 0, outcome: 'Success', stderrTail: [] });
    await running;
  });

  it('Stop wins the handoff over an eligible pending read, which starts only after the cancel', async () => {
    const w = world(snapshot('running', READ_LOCK));
    register(w);
    const { read, pendingStart } = duringRead(w, snapshot('running', READ_LOCK));
    const started = pendingStart();
    let startedBeforeCancel: unknown[] = [];
    host.onInvoke = () => {
      startedBeforeCancel = [...started];
    };
    const done = call('migent.session.cancel');
    await settle();
    read.release();
    await done;
    expect(host.invoked.filter((argv) => argv.includes('cancel'))).toHaveLength(1);
    expect(startedBeforeCancel).toEqual([null]);
    expect(started.at(-1)).not.toBeNull();
  });

  it('another foreground phase gives the existing busy message and sends nothing', async () => {
    const w = world(snapshot('running', READ_LOCK));
    register(w);
    w.gate.tryAcquire(KEY, 'Starting');
    await call('migent.session.cancel');
    expect(host.statusMessages).toContain('Another operation on this session is in progress.');
    expect(host.invoked).toEqual([]);
  });
});

/** The quick box is the first prompt Reply reaches; it records its state and stops the flow. */
function prompt(onOpen: () => void): void {
  const window = vscodeWindow();
  window.createInputBox = () => {
    onOpen();
    throw new Error('prompt reached');
  };
}

function vscodeWindow(): { createInputBox: () => unknown } {
  return hostWindow.window;
}

describe('Reply target capture', () => {
  const blocked = (): SessionSnapshot =>
    snapshot('blocked', NO_LOCK, {
      replyTargets: [{ executionId: 'e1', stageId: 'plan', attempt: 1, kind: 'blocker' }],
    } as never);

  it('queues ahead of a pending read, captures post-read targets and releases before prompting', async () => {
    const w = world(blocked());
    register(w);
    const { read, pendingStart } = duringRead(w, blocked());
    const started = pendingStart();
    let phaseWhilePrompting: string | undefined;
    prompt(() => {
      phaseWhilePrompting = w.gate.current('p', 's1')?.phase;
    });
    const done = call('migent.session.reply');
    await settle();
    read.release();
    await expect(done).rejects.toThrow('prompt reached');
    // The handoff and Reply's own release both notified listeners; only the last may have started the read.
    expect(started[0]).toBeNull();
    expect(host.statusMessages.some((message) => message.includes('nothing to reply to'))).toBe(false);
    // The quick box opens with Reply holding nothing: any holder is the pending read, never Reply's own phase.
    expect(phaseWhilePrompting).not.toBe('Sending reply');
  });

  it('captures without a hold and opens the prompt while another foreground phase holds the gate', async () => {
    const w = world(blocked());
    register(w);
    const other = w.gate.tryAcquire(KEY, 'Sending reply');
    let isOpened = false;
    prompt(() => {
      isOpened = true;
    });
    await expect(call('migent.session.reply')).rejects.toThrow('prompt reached');
    expect(isOpened).toBe(true);
    expect(host.statusMessages).not.toContain('Another operation on this session is in progress.');
    expect(w.gate.current('p', 's1')?.phase).toBe('Sending reply');
    other?.release();
  });

  it('uses the snapshot refreshSession returned, not a later read of the store', async () => {
    const w = world(blocked());
    register(w);
    const built = blocked();
    const running = snapshot('running', READ_LOCK);
    holder.context.store.refreshSession = () => {
      // A listener inside the refresh replaces the cached snapshot with a Running one.
      w.cached.value = running;
      return built;
    };
    prompt(() => undefined);
    await expect(call('migent.session.reply')).rejects.toThrow('prompt reached');
    expect(host.statusMessages.some((message) => message.includes('nothing to reply to'))).toBe(false);
  });
});

/** A quick box the test drives: it resolves as the user would, on the next microtask after `show`. */
function quickBox(action: 'cancel' | 'send' | 'editor', value = 'go on'): { opened: () => number } {
  let opened = 0;
  hostWindow.window.createInputBox = () => {
    opened += 1;
    const listeners: Record<string, (() => void)[]> = {};
    const on = (name: string) => (listener: () => void) => {
      listeners[name] = [...(listeners[name] ?? []), listener];
      return { dispose: () => undefined };
    };
    const fire = (name: string): void => {
      for (const listener of listeners[name] ?? []) listener();
    };
    const box = {
      title: '',
      prompt: '',
      placeholder: '',
      ignoreFocusOut: false,
      buttons: [] as unknown[],
      value: '',
      validationMessage: undefined as string | undefined,
      onDidChangeValue: on('value'),
      onDidAccept: on('accept'),
      onDidTriggerButton: on('button'),
      onDidHide: on('hide'),
      show: () => {
        queueMicrotask(() => {
          if (action === 'cancel') {
            fire('hide');
            return;
          }
          box.value = value;
          fire(action === 'send' ? 'accept' : 'button');
        });
      },
      hide: () => {
        fire('hide');
      },
      dispose: () => undefined,
    };
    return box;
  };
  return { opened: () => opened };
}

describe('Reply flows through the command', () => {
  const target = { executionId: '0001-plan--attempt-01', stageId: 'plan', attempt: 1, kind: 'blocker' } as const;
  const blockedWith = (targets: unknown[] = [target]): SessionSnapshot =>
    snapshot('blocked', NO_LOCK, { replyTargets: targets } as never);

  function withReplies(w: World) {
    const root = host.roots.at(-1) ?? '';
    const replies = new ReplyService(w.registry, w.control, join(root, 'storage'));
    register(w, replies);
    const meta = {
      project: 'p',
      sessionId: 's1',
      executionId: target.executionId,
      stageId: 'plan',
      attempt: 1,
      kind: 'blocker' as const,
    };
    return { replies, meta, root };
  }

  async function untilSpawned(): Promise<void> {
    for (let turn = 0; turn < 200 && host.spawned.length === 0; turn += 1) await settle();
  }

  it('cancelling the quick box holds nothing, sends nothing and leaves no handle', async () => {
    const w = world(blockedWith());
    withReplies(w);
    const box = quickBox('cancel');
    await call('migent.session.reply');
    expect(box.opened()).toBe(1);
    expect(host.spawned).toEqual([]);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('cancelling the target picker holds nothing and sends nothing', async () => {
    const second = { ...target, executionId: '0002-review--attempt-01', stageId: 'review' };
    const w = world(blockedWith([target, second]));
    withReplies(w);
    const box = quickBox('send');
    await call('migent.session.reply');
    expect(host.quickPicks).toHaveLength(1);
    expect(box.opened()).toBe(0);
    expect(host.spawned).toEqual([]);
    expect(w.gate.current('p', 's1')).toBeUndefined();
  });

  it('quick Send takes the gate before validating and dispatches the reply once', async () => {
    const w = world(blockedWith());
    withReplies(w);
    quickBox('send', 'go on');
    void call('migent.session.reply');
    await untilSpawned();
    expect(host.spawned).toHaveLength(1);
    expect(host.spawned[0]).toContain('--reply-file');
    expect(w.gate.current('p', 's1')?.phase).toBe('Sending reply');
  });

  it('draft Send waits for a read, validates on the post-read snapshot and dispatches once', async () => {
    const w = world(blockedWith());
    const { replies, meta, root } = withReplies(w);
    mkdirSync(join(root, 'storage', 'reply-drafts'), { recursive: true });
    writeFileSync(replies.draftPath(meta), 'Please continue.');
    writeFileSync(replies.draftPath(meta).replace(/.md$/, '.json'), JSON.stringify(meta));
    const { read, pendingStart } = duringRead(w, blockedWith());
    const started = pendingStart();
    const uri = vscodeModule.Uri.file(replies.draftPath(meta));
    void call('migent.session.sendReply', uri);
    // Send reads the draft before it queues; releasing earlier would let the pending read take the free gate.
    for (let turn = 0; turn < 10; turn += 1) await settle();
    expect(host.spawned).toEqual([]);
    read.release();
    await untilSpawned();
    expect(host.spawned).toHaveLength(1);
    expect(started[0]).toBeNull();
  });

  it('a holder released on the first microtask after a busy claim cannot empty the captured targets', async () => {
    const w = world(blockedWith());
    withReplies(w);
    const other = w.gate.tryAcquire(KEY, 'Sending reply');
    const real = w.gate.claim.bind(w.gate);
    vi.spyOn(w.gate, 'claim').mockImplementation((...args) => {
      const claim = real(...args);
      if (claim.kind === 'busy') {
        queueMicrotask(() => {
          // The pending read starts on this release and its lock makes the session look Running.
          w.disk.value = snapshot('running', READ_LOCK);
          other?.release();
        });
      }
      return claim;
    });
    const box = quickBox('cancel');
    await call('migent.session.reply');
    expect(host.statusMessages.some((message) => message.includes('nothing to reply to'))).toBe(false);
    expect(box.opened()).toBe(1);
  });

  it('a release inside the refresh that lets a read start, with a nested refresh replacing the cache', async () => {
    const w = world(blockedWith());
    withReplies(w);
    const other = w.gate.tryAcquire(KEY, 'Starting');
    const built = blockedWith();
    holder.context.store.refreshSession = () => {
      // A listener confirms the run and releases the hold inside the emit; a read starts and the cache goes Running.
      other?.release();
      w.cached.value = snapshot('running', READ_LOCK);
      return built;
    };
    const box = quickBox('cancel');
    await call('migent.session.reply');
    expect(w.cached.value?.displayState.state).toBe('running');
    expect(host.statusMessages.some((message) => message.includes('nothing to reply to'))).toBe(false);
    expect(box.opened()).toBe(1);
  });
});

describe('Delete during a summary read', () => {
  const node = { kind: 'session', id: 'n', project: 'p', sessionId: 's1' };

  it('queues behind the read, re-checks, removes once, and a pending read starts only after the removal', async () => {
    const w = world(snapshot('stopped'));
    const { read, pendingStart } = duringRead(w, snapshot('stopped'));
    const started = pendingStart();
    const remove = vi.fn(() => Promise.resolve());
    const errors: string[] = [];
    const error = (failure: { id: string }): void => {
      errors.push(failure.id);
    };
    let startedBeforeRemoval: unknown[] = [];
    remove.mockImplementation(() => {
      startedBeforeRemoval = [...started];
      return Promise.resolve();
    });
    const ui = { confirm: () => Promise.resolve(true), remove, error };
    const done = deleteSession({ registry: w.registry, gate: w.gate }, node, ui as never);
    await settle();
    expect(remove).not.toHaveBeenCalled();
    read.release();
    await done;
    expect(remove).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([]);
    // The handoff refused the pending read; it can start only once Delete has released.
    expect(startedBeforeRemoval).toEqual([null]);
    expect(started.at(-1)).not.toBeNull();
  });

  it('drops the pending read when Delete removed the session', async () => {
    const w = world(snapshot('stopped'));
    const { read, pendingStart } = duringRead(w, snapshot('stopped'));
    const started = pendingStart({ isEligible: () => w.cached.value !== undefined });
    // The removal takes the session off the disk and out of the store.
    const remove = vi.fn(() => {
      w.disk.value = undefined;
      w.cached.value = undefined;
      return Promise.resolve();
    });
    const ui = { confirm: () => Promise.resolve(true), remove, error: vi.fn() };
    const done = deleteSession({ registry: w.registry, gate: w.gate }, node, ui as never);
    await settle();
    read.release();
    await done;
    expect(remove).toHaveBeenCalledTimes(1);
    // The handoff refused the read once; after the removal the wish is dropped and no read ever starts.
    expect(started).toEqual([null]);
    expect(w.gate.current('p', 's1')).toBeUndefined();
    expect(w.gate.tryAcquireBackground(KEY)).not.toBeNull();
  });

  it('releases the hold before the refusal UI', async () => {
    const w = world(snapshot('running', READ_LOCK));
    let isHeldDuringError: boolean | undefined;
    const ui = {
      confirm: () => Promise.resolve(true),
      remove: vi.fn(),
      error: () => {
        isHeldDuringError = w.gate.current('p', 's1') !== undefined;
      },
    };
    await deleteSession({ registry: w.registry, gate: w.gate }, node, ui as never);
    expect(isHeldDuringError).toBe(false);
  });
});

describe('answerBlock during a summary read', () => {
  const local = READ_LOCK;
  const unknownOwner: LockProbe = { kind: 'alive', pid: null, host: null, heartbeatAt: null, foreignHost: true };
  const other: LockProbe = { kind: 'alive', pid: 2, host: 'elsewhere', heartbeatAt: null, foreignHost: true };

  it('does not block on the read lock, a parsed local lock or an unknown owner', () => {
    const w = world(snapshot('question', local));
    const read = w.gate.tryAcquireBackground(KEY);
    expect(w.control.answerBlock(w.context, snapshot('question', local))).toBeNull();
    expect(w.control.answerBlock(w.context, snapshot('question', unknownOwner))).toBeNull();
    read?.release();
  });

  it('still blocks a lock from another host and an unusable CLI', () => {
    const w = world(snapshot('question', other));
    const read = w.gate.tryAcquireBackground(KEY);
    expect(w.control.answerBlock(w.context, snapshot('question', other))).toContain('Another process holds');
    w.capability.kind = 'missing';
    expect(w.control.answerBlock(w.context, snapshot('question', local))).toContain('unavailable');
    read?.release();
  });

  it('without a read, a live lock still refuses and an unknown owner counts as foreign', () => {
    const w = world(snapshot('question', local));
    expect(w.control.answerBlock(w.context, snapshot('question', local))).toContain('session is running');
    expect(w.control.answerBlock(w.context, snapshot('question', unknownOwner))).toContain('Another process holds');
    const holder = w.gate.tryAcquire(KEY, 'Starting');
    expect(w.control.answerBlock(w.context, snapshot('question', NO_LOCK))).toContain('still running');
    holder?.release();
  });
});

describe('gate phase constant', () => {
  it('is the phase the read uses', () => {
    expect(SUMMARY_READ_PHASE).toBe('Reading summary');
  });
});
