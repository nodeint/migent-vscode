/**
 * In-memory gate for operations this extension instance starts (plans/03-control.md §1). It is not a
 * lock on the session: `session.lock` stays authoritative for the CLI. It only stops two clicks from
 * submitting competing commands. No `vscode` import.
 */

/** An operation on an existing session. */
export interface SessionKey {
  kind: 'session';
  project: string;
  sessionId: string;
}

/** An operation that creates a session, held until the new session id is known. */
export interface LaunchKey {
  kind: 'launch';
  project: string;
  workflowId: string;
  priorSessionId?: string;
}

export type GateKey = SessionKey | LaunchKey;

/** The phase of a background summary read; a foreground action on the session queues behind it. */
export const SUMMARY_READ_PHASE = 'Reading summary';

export type OperationPhase =
  | 'Starting'
  | 'Running'
  | 'Sending reply'
  | 'Repairing'
  | 'Completing'
  | 'Stopping'
  | 'Deleting'
  | typeof SUMMARY_READ_PHASE;

export interface GateEntry {
  key: GateKey;
  phase: OperationPhase;
}

export function gateId(key: GateKey): string {
  return key.kind === 'session'
    ? JSON.stringify(['session', key.project, key.sessionId])
    : JSON.stringify(['launch', key.project, key.workflowId, key.priorSessionId ?? null]);
}

export interface GateHandle {
  readonly key: GateKey;
  phase(): OperationPhase;
  setPhase(phase: OperationPhase): void;
  /** Idempotent. */
  release(): void;
  /**
   * A launch handle becomes a handle on the created session once its id is known. Returns null
   * (and keeps the launch held) when that session is already busy.
   */
  promote(sessionId: string): GateHandle | null;
}

/**
 * The synchronous foreground decision for a key: held now, queued behind a summary read, or refused because another
 * phase holds it. `queued` settles with the handle for the first waiter and with `null` for every later one.
 */
export type GateClaim =
  | { kind: 'held'; handle: GateHandle }
  | { kind: 'queued'; handle: Promise<GateHandle | null> }
  | { kind: 'busy'; phase: OperationPhase };

interface Waiter {
  phase: OperationPhase;
  settle: (handle: GateHandle | null) => void;
}

export class OperationGate {
  private readonly entries = new Map<string, GateEntry>();
  private readonly owners = new Map<string, GateHandle>();
  private readonly waiters = new Map<string, Waiter[]>();
  private readonly listeners = new Set<() => void>();

  public tryAcquire(key: GateKey, phase: OperationPhase = 'Starting'): GateHandle | null {
    const id = gateId(key);
    if (this.entries.has(id)) return null;
    const handle = this.install(id, key, phase);
    this.notify();
    return handle;
  }

  /**
   * A foreground decision made at this moment. A free key is installed before the call returns; a key held by a
   * summary read queues the caller, who receives the key inside that read's `release`, ahead of any listener.
   */
  public claim(key: GateKey, phase: OperationPhase = 'Starting'): GateClaim {
    const id = gateId(key);
    const entry = this.entries.get(id);
    if (entry === undefined) {
      const handle = this.install(id, key, phase);
      this.notify();
      return { kind: 'held', handle };
    }
    if (entry.phase !== SUMMARY_READ_PHASE) return { kind: 'busy', phase: entry.phase };
    const handle = new Promise<GateHandle | null>((settle) => {
      const queue = this.waiters.get(id) ?? [];
      queue.push({ phase, settle });
      this.waiters.set(id, queue);
    });
    return { kind: 'queued', handle };
  }

  /** `claim`, with `null` for a key another phase holds. */
  public async acquire(key: GateKey, phase: OperationPhase = 'Starting'): Promise<GateHandle | null> {
    const claim = this.claim(key, phase);
    if (claim.kind === 'held') return claim.handle;
    return claim.kind === 'queued' ? claim.handle : null;
  }

  /** A background start: refused while the key is held or a foreground waiter is queued. */
  public tryAcquireBackground(key: GateKey, phase: OperationPhase = SUMMARY_READ_PHASE): GateHandle | null {
    if ((this.waiters.get(gateId(key))?.length ?? 0) > 0) return null;
    return this.tryAcquire(key, phase);
  }

  /** Whether `handle` is the current, unreleased holder of its key. */
  public holds(handle: GateHandle): boolean {
    return this.owners.get(gateId(handle.key)) === handle;
  }

  /** The pending operation on a session, if any. Launch keys are looked up with `isLaunchBusy`. */
  public current(project: string, sessionId: string): GateEntry | undefined {
    return this.entries.get(gateId({ kind: 'session', project, sessionId }));
  }

  public isLaunchBusy(key: LaunchKey): boolean {
    return this.entries.has(gateId(key));
  }

  public onDidChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private install(id: string, key: GateKey, phase: OperationPhase): GateHandle {
    this.entries.set(id, { key, phase });
    const handle = this.handle(id, key);
    this.owners.set(id, handle);
    return handle;
  }

  /** Give the key to the first waiter inside the release, and settle every later one as busy. */
  private handOff(id: string, key: GateKey): void {
    const queue = this.waiters.get(id) ?? [];
    this.waiters.delete(id);
    const first = queue.shift();
    if (first !== undefined) first.settle(this.install(id, key, first.phase));
    for (const waiter of queue) waiter.settle(null);
  }

  private handle(id: string, key: GateKey): GateHandle {
    const { entries } = this;
    let isReleased = false;
    const handle: GateHandle = {
      key,
      phase: () => entries.get(id)?.phase ?? 'Starting',
      setPhase: (phase) => {
        const entry = entries.get(id);
        if (isReleased || entry === undefined || entry.phase === phase) return;
        entry.phase = phase;
        this.notify();
      },
      release: () => {
        if (isReleased) return;
        isReleased = true;
        const isWasSummaryRead = entries.get(id)?.phase === SUMMARY_READ_PHASE;
        entries.delete(id);
        this.owners.delete(id);
        if (isWasSummaryRead) this.handOff(id, key);
        this.notify();
      },
      promote: (sessionId) => {
        if (isReleased || key.kind !== 'launch') return null;
        const next = this.tryAcquire({ kind: 'session', project: key.project, sessionId }, entries.get(id)?.phase);
        if (next === null) return null;
        handle.release();
        return next;
      },
    };
    return handle;
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
