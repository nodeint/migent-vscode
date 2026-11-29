import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

/* The real QuestionBatches, AnswerSubmitter and ControlService; the CLI process, vscode and notices are replaced. */
const cli = vi.hoisted(() => ({
  calls: [] as string[][],
  onRun: (() => undefined) as (args: string[]) => void,
  result: undefined as undefined | Promise<unknown>,
  continues: [] as string[][],
}));

vi.mock('../../cli/runner', () => ({
  runLong: (_launch: unknown, args: string[]) => {
    if (args.includes('--reply-file')) cli.calls.push(args);
    else cli.continues.push(args);
    cli.onRun(args);
    return { pid: 1, result: cli.result ?? new Promise(() => undefined) };
  },
}));
vi.mock('vscode', () => ({
  window: {
    createOutputChannel: () => ({ appendLine: vi.fn(), error: vi.fn(), dispose: vi.fn() }),
    setStatusBarMessage: () => ({ dispose: vi.fn() }),
    showWarningMessage: vi.fn(),
  },
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
  commands: { executeCommand: vi.fn() },
}));
vi.mock('../notices', () => ({
  confirm: vi.fn(() => Promise.resolve(true)),
  show: vi.fn(() => Promise.resolve(undefined)),
  notify: vi.fn(),
  progress: (_id: string, _params: unknown, task: (reporter: unknown) => Promise<unknown>) => task({ report: vi.fn() }),
}));

import type { LockProbe, SessionSnapshot } from '../../core/model';
import { sessionDir } from '../../core/paths';
import { capturedDir } from '../../core/testHelpers';
import type { BatchIdentity } from './entry';

const { ControlService } = await import('../control');
const { AnswerSubmitter } = await import('../answers');
const { QuestionBatches } = await import('./batches');

const dirs: string[] = [];
afterEach(() => {
  cli.calls.length = 0;
  cli.continues.length = 0;
  cli.onRun = () => undefined;
  cli.result = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const identity: BatchIdentity = {
  project: 'p',
  sessionId: 's1',
  stageId: 'planner',
  executionId: '0001-planner--attempt-01',
};
const KEY = { kind: 'session' as const, project: 'p', sessionId: 's1' };
const NONE: LockProbe = { kind: 'none' };
const READ_LOCK: LockProbe = { kind: 'alive', pid: 4, host: os.hostname(), heartbeatAt: null, foreignHost: false };

const snapshotWith = (lock: LockProbe, state = 'question'): SessionSnapshot =>
  ({
    sessionId: 's1',
    manifest: { session_id: 's1', workflow_id: 'wf', title: 'T', created_at: 't', schema_version: 2 },
    unsupportedManifestVersion: null,
    status: { session_id: 's1', status: state, workflow_id: 'wf' },
    statusError: false,
    lock,
    displayState: { state: lock.kind === 'alive' ? 'running' : state, icon: 'x', writable: true },
    titleOverride: null,
    replyTargets: [],
  }) as unknown as SessionSnapshot;

interface Setup {
  batches: InstanceType<typeof QuestionBatches>;
  control: InstanceType<typeof ControlService>;
  disk: { value: SessionSnapshot };
  cached: { value: SessionSnapshot };
  root: string;
  refreshHooks: (() => void)[];
}

function setup(initial: SessionSnapshot, fixture = 'question-pending'): Setup {
  const root = mkdtempSync(path.join(os.tmpdir(), 'migent-race-'));
  dirs.push(root);
  const session = sessionDir(root, 's1');
  mkdirSync(session, { recursive: true });
  copyFileSync(path.join(capturedDir(fixture), 'questions.json'), path.join(session, 'questions.json'));
  const disk = { value: initial };
  const cached = { value: initial };
  const refreshHooks: (() => void)[] = [];
  const store = {
    snapshot: () => cached.value,
    refreshSession: () => {
      const built = disk.value;
      cached.value = built;
      // A synchronous listener inside the refresh replaces the cache; the returned value is what was built.
      for (const hook of refreshHooks) hook();
      return built;
    },
    onDidChange: () => () => undefined,
  };
  const context = { key: 'p', root, folder: { uri: {} }, store };
  const registry = {
    project: () => context,
    projects: () => [context],
    onDidChange: () => ({ dispose: () => undefined }),
  };
  const service = { state: () => ({ kind: 'ok', launch: { command: 'migent', prefixArgs: [] } }) };
  const control = new ControlService(registry as never, service as never);
  const submitter = new AnswerSubmitter(control, path.join(root, 'answers'));
  const data = new Map<string, unknown>();
  const memento = {
    get: (key: string) => data.get(key),
    update: (key: string, value: unknown): Promise<void> => {
      data.set(key, value);
      return Promise.resolve();
    },
  };
  const batches = new QuestionBatches(registry as never, { control, submitter }, memento as never);
  batches.attach(identity, { post: vi.fn(), close: vi.fn() });
  return { batches, control, disk, cached, root, refreshHooks };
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

const submit = async (batches: InstanceType<typeof QuestionBatches>): Promise<void> => {
  const model = batches.lastModel(identity);
  if (model === null) throw new Error('no model');
  await batches.handle(identity, { type: 'submit', revision: model.revision, fingerprint: model.fingerprint });
};

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

/** What a real CLI does once it accepts the reply: the three records become answered. */
function recordAnswers(root: string): void {
  const file = path.join(sessionDir(root, 's1'), 'questions.json');
  const data = JSON.parse(readFileSync(file, 'utf8')) as { questions: Record<string, unknown>[] };
  const answers: Record<string, { selected: string[] }> = { 1: { selected: ['B'] }, 2: { selected: ['A', 'C'] }, 3: { selected: ['A'] } };
  for (const question of data.questions) {
    question.status = 'answered';
    question.answer = { question_id: String(question.id), ...answers[String(question.id)] };
  }
  writeFileSync(file, JSON.stringify(data));
}

describe('Questions Submit during a summary read', () => {
  it('a valid Submit queued behind a read dispatches the answers once, ahead of a pending read', async () => {
    const t = setup(snapshotWith(READ_LOCK));
    await answerAll(t.batches);
    const read = t.control.gate.tryAcquireBackground(KEY);
    const started: unknown[] = [];
    t.control.gate.onDidChange(() => {
      started.push(t.control.gate.tryAcquireBackground(KEY));
    });
    t.disk.value = snapshotWith(NONE);
    let startedAtDispatch: unknown[] = [];
    cli.onRun = () => {
      startedAtDispatch = [...started];
      recordAnswers(t.root);
    };
    const done = submit(t.batches);
    await settle();
    expect(cli.calls).toEqual([]);
    read?.release();
    await done;
    expect(cli.calls).toHaveLength(1);
    expect(cli.calls[0]).toContain('--reply-file');
    // The pending read was refused at the handoff and when the hold's phase changed; none started before dispatch.
    expect(startedAtDispatch.every((value) => value === null)).toBe(true);
    expect(t.batches.lastModel(identity)?.state).toMatch(/recorded|continuing/);
  });

  it('uses the snapshot refreshSession returned when a listener replaces the cache inside the refresh', async () => {
    const t = setup(snapshotWith(NONE));
    await answerAll(t.batches);
    t.refreshHooks.push(() => {
      // The replaced cache would refuse the batch for a live lock.
      t.cached.value = snapshotWith(READ_LOCK);
    });
    cli.onRun = () => {
      recordAnswers(t.root);
    };
    await submit(t.batches);
    expect(cli.calls).toHaveLength(1);
    expect(t.batches.lastModel(identity)?.state).toMatch(/recorded|continuing/);
  });

  it('builds the CLI target from the refreshed manifest, not from a cache a listener replaced', async () => {
    const t = setup(snapshotWith(NONE));
    await answerAll(t.batches);
    const roleManifest = { session_id: 's1', workflow_id: null, title: 'R', created_at: 't', schema_version: 2, role: 'dev' };
    t.refreshHooks.push(() => {
      // The replaced cache holds a role manifest, which would drop `--stage` from the arguments.
      t.cached.value = { ...snapshotWith(NONE), manifest: roleManifest } as unknown as SessionSnapshot;
    });
    cli.onRun = () => {
      recordAnswers(t.root);
    };
    await submit(t.batches);
    expect(cli.calls).toHaveLength(1);
    expect(cli.calls[0]).toContain('--stage');
    expect(cli.calls[0]).toContain('planner');
  });

  it('a lock that is really held after the read still refuses the Send and sends nothing', async () => {
    const t = setup(snapshotWith(READ_LOCK));
    await answerAll(t.batches);
    const read = t.control.gate.tryAcquireBackground(KEY);
    t.disk.value = snapshotWith(READ_LOCK);
    const done = submit(t.batches);
    await settle();
    read?.release();
    await done;
    expect(cli.calls).toEqual([]);
    expect(t.batches.lastModel(identity)?.message).toContain('The session is running');
    expect(t.control.gate.current('p', 's1')).toBeUndefined();
  });
});

describe('Questions recovery Continue', () => {
  /**
   * A real Submit whose CLI records the answers and keeps running: the batch is `recorded-waiting`, the stage has not
   * continued and the session status still reads `question`.
   */
  async function recorded(): Promise<Setup> {
    const t = setup(snapshotWith(NONE, 'question'));
    await answerAll(t.batches);
    cli.onRun = () => {
      recordAnswers(t.root);
    };
    await submit(t.batches);
    expect(cli.calls).toHaveLength(1);
    expect(t.batches.lastModel(identity)?.state).toBe('recorded-waiting');
    cli.calls.length = 0;
    // A continue run takes effect at once: its lock shows and the process exits.
    cli.result = Promise.resolve({ kind: 'exited', exitCode: 0, outcome: 'Success', stderrTail: [] });
    cli.onRun = () => {
      t.disk.value = snapshotWith(READ_LOCK, 'question');
    };
    return t;
  }

  it('dispatches continue once without resending the answers', async () => {
    const t = await recorded();
    await t.batches.handle(identity, { type: 'continue' });
    expect(cli.continues).toHaveLength(1);
    expect(cli.continues[0]).toContain('continue');
    expect(cli.continues[0]).not.toContain('--reply-file');
    expect(cli.calls).toEqual([]);
    expect(t.control.gate.current('p', 's1')).toBeUndefined();
  });

  it('waits behind a read, revalidates after it, and dispatches once', async () => {
    const t = await recorded();
    const read = t.control.gate.tryAcquireBackground(KEY);
    t.cached.value = snapshotWith(READ_LOCK, 'question');
    const done = t.batches.handle(identity, { type: 'continue' });
    await settle();
    expect(cli.continues).toEqual([]);
    read?.release();
    await done;
    expect(cli.continues).toHaveLength(1);
    expect(cli.calls).toEqual([]);
  });

  it('does not dispatch when the stage already continued while waiting', async () => {
    const t = await recorded();
    const read = t.control.gate.tryAcquireBackground(KEY);
    const done = t.batches.handle(identity, { type: 'continue' });
    await settle();
    // A later execution of the answered stage appears: the stage continued elsewhere.
    cpSync(
      path.join(capturedDir('question-answered'), 'executions', '0002-planner--attempt-02'),
      path.join(sessionDir(t.root, 's1'), 'executions', '0002-planner--attempt-02'),
      { recursive: true },
    );
    read?.release();
    await done;
    expect(cli.continues).toEqual([]);
    expect(t.control.gate.current('p', 's1')).toBeUndefined();
  });

  it('does not dispatch when the answer records disappear while Continue waits', async () => {
    const t = await recorded();
    const read = t.control.gate.tryAcquireBackground(KEY);
    const done = t.batches.handle(identity, { type: 'continue' });
    await settle();
    rmSync(path.join(sessionDir(t.root, 's1'), 'questions.json'));
    read?.release();
    await done;
    expect(cli.continues).toEqual([]);
    expect(t.control.gate.current('p', 's1')).toBeUndefined();
  });

  it('does not dispatch when one record of the batch disappears while Continue waits', async () => {
    const t = await recorded();
    const read = t.control.gate.tryAcquireBackground(KEY);
    const done = t.batches.handle(identity, { type: 'continue' });
    await settle();
    const file = path.join(sessionDir(t.root, 's1'), 'questions.json');
    const data = JSON.parse(readFileSync(file, 'utf8')) as { questions: { id: string }[] };
    // Two of the three answered records survive: each is answered, but together they are not the batch.
    data.questions = data.questions.filter((question) => question.id !== '3');
    writeFileSync(file, JSON.stringify(data));
    read?.release();
    await done;
    expect(cli.continues).toEqual([]);
    expect(t.control.gate.current('p', 's1')).toBeUndefined();
  });

  it('does not dispatch when the answer records become unreadable while Continue waits', async () => {
    const t = await recorded();
    const read = t.control.gate.tryAcquireBackground(KEY);
    const done = t.batches.handle(identity, { type: 'continue' });
    await settle();
    writeFileSync(path.join(sessionDir(t.root, 's1'), 'questions.json'), '{ not json');
    read?.release();
    await done;
    expect(cli.continues).toEqual([]);
    expect(t.control.gate.current('p', 's1')).toBeUndefined();
  });

  it('does not dispatch while the session really runs', async () => {
    const t = await recorded();
    t.disk.value = snapshotWith(READ_LOCK, 'question');
    await t.batches.handle(identity, { type: 'continue' });
    expect(cli.continues).toEqual([]);
    expect(t.control.gate.current('p', 's1')).toBeUndefined();
  });
});
