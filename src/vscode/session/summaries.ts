import { readFile } from 'node:fs/promises';
import * as path from 'node:path';

import * as vscode from 'vscode';

import { invokeJson } from '../../cli/invoke';
import type { LaunchSpec } from '../../cli/locate';
import { markdownBlocks } from '../../core/markdownBlocks';
import type { OperationGate } from '../../core/operationGate';
import type { OverviewDigest } from '../../core/overviewModel';
import { sessionDir,SUMMARIZER_PLUGIN_DIRNAME } from '../../core/paths';
import { parseSummaryOutput, summaryArgs, summaryFileText, type SummaryRead } from '../../core/sessionSummaryRead';
import type { CapabilityService } from '../capability';
import type { MigentChange } from '../changes';
import type { ProjectContext, ProjectRegistry } from '../projects';

/** One CLI call is cut off after this long; the session gate is held for at most this long per read. */
export const SUMMARY_READ_TIMEOUT_MS = 10_000;
/** A session starts at most one read per this long. */
export const SUMMARY_MIN_INTERVAL_MS = 2_000;
/** Event-only requests stop reading after this many consecutive failed reads. */
export const SUMMARY_MAX_FAILURES = 3;

/** What asked for a read. Only `events` is subject to the failure cap. */
export type SummarySource = 'events' | 'summary' | 'config' | 'refresh' | 'open' | 'capability';

/** The page identity a read belongs to. */
export interface SummaryTarget {
  readonly project: string;
  readonly sessionId: string;
}

export interface SummaryHost {
  gate: OperationGate;
  capability: Pick<CapabilityService, 'windowState'>;
  registry: Pick<ProjectRegistry, 'project'>;
  /** The open pages that show the Overview. */
  overviews: () => readonly SummaryTarget[];
  /** Post the Overview again, with the cached digest. */
  repost: (target: SummaryTarget) => void;
  /** Test seam; defaults to the CLI invocation. */
  invoke?: typeof invokeJson;
  /** Test seam; defaults to the window setting merged into the process environment. */
  envOf?: (context: ProjectContext) => NodeJS.ProcessEnv;
}

type Pending = null | 'events' | 'explicit';

interface State {
  target: SummaryTarget;
  digest: OverviewDigest | null;
  /** True once a read has finished, whatever its outcome. */
  isSettled: boolean;
  /** A first paint from `summary.md` is being read. */
  isPreloading: boolean;
  inFlight: boolean;
  pending: Pending;
  failures: number;
  lastStart: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

function keyOf(target: SummaryTarget): string {
  return JSON.stringify([target.project, target.sessionId]);
}

function defaultEnv(context: ProjectContext): NodeJS.ProcessEnv {
  const configuration = vscode.workspace.getConfiguration('migent', context.folder.uri);
  return { ...process.env, ...configuration.get<Record<string, string>>('env', {}) };
}

function digestOf(read: SummaryRead): OverviewDigest | null {
  if (read.kind !== 'ok') return null;
  return { stale: read.stale, pluginOff: read.pluginEnabled === false, blocks: markdownBlocks(read.text) };
}

/**
 * The CLI-read session summary of each open Session page. Reads are single-flight per session, rate limited, and run
 * under the session gate as a background `Reading summary` holder, so a foreground action always goes first. The
 * only triggers are inputs that can change the summary; gate notifications only resume work already pending.
 */
export class SessionSummaries {
  readonly #host: SummaryHost;
  readonly #states = new Map<string, State>();
  readonly #unsubscribe: () => void;
  #epoch = 0;
  #isUsable: boolean;

  constructor(host: SummaryHost) {
    this.#host = host;
    this.#isUsable = this.#launchable();
    this.#unsubscribe = host.gate.onDidChange(() => {
      for (const state of [...this.#states.values()]) this.#tryStart(state);
    });
  }

  /** The cached digest for a session; null when nothing is shown. Never starts a read. */
  public digest(target: SummaryTarget): OverviewDigest | null {
    return this.#states.get(keyOf(target))?.digest ?? null;
  }

  /** Whether a first read is still expected: the CLI is usable and no read has settled yet. */
  public isLoading(target: SummaryTarget): boolean {
    return this.#isUsable && this.#states.get(keyOf(target))?.isSettled !== true;
  }

  /** Ask for a read. Triggers during a read only update the pending request. */
  public request(target: SummaryTarget, source: SummarySource): void {
    const state = this.#state(target);
    if (!state.isSettled && state.digest === null && !state.isPreloading) void this.#preload(state);
    if (source === 'events') {
      if (state.pending !== 'explicit') state.pending = 'events';
    } else {
      state.failures = 0;
      state.pending = 'explicit';
    }
    this.#tryStart(state);
  }

  /** A window CLI state change: a transition between usable and unusable invalidates everything in flight. */
  public onCapability(): void {
    const isUsable = this.#launchable();
    if (isUsable === this.#isUsable) return;
    this.#isUsable = isUsable;
    this.#epoch += 1;
    for (const state of [...this.#states.values()]) {
      this.#clearTimer(state);
      if (!isUsable) {
        state.pending = null;
        state.failures = 0;
        const isHadDigest = state.digest !== null;
        state.digest = null;
        state.isSettled = false;
        if (isHadDigest && this.#isShown(state.target)) this.#host.repost(state.target);
      } else if (this.#isShown(state.target)) {
        this.request(state.target, 'capability');
      }
    }
  }

  /** The page closed: drop its state. A read in flight finishes, releases the gate and is discarded. */
  public forget(target: SummaryTarget): void {
    const key = keyOf(target);
    const state = this.#states.get(key);
    if (state === undefined) return;
    this.#clearTimer(state);
    this.#states.delete(key);
  }

  public dispose(): void {
    this.#unsubscribe();
    for (const state of this.#states.values()) this.#clearTimer(state);
    this.#states.clear();
  }

  /** Route a change from the host's stream. Snapshot changes and unrelated file targets never request a read. */
  public onChange(change: MigentChange): void {
    switch (change.type) {
      case 'files':
        for (const target of change.targets) {
          if (target.kind === 'summary' || target.kind === 'events') {
            this.#requestIfShown({ project: change.project, sessionId: change.sessionId }, target.kind);
          }
        }
        return;
      case 'project':
        if (change.kind === 'config') this.#requestEach('config', (target) => target.project === change.project);
        return;
      case 'projects':
      case 'refresh':
        this.#requestEach('refresh', () => true);
        return;
      case 'capability':
      case 'cliWindow':
        this.onCapability();
        return;
      case 'session':
        if (change.kind === 'removed') this.forget({ project: change.project, sessionId: change.sessionId });
    }
  }

  #requestIfShown(target: SummaryTarget, source: SummarySource): void {
    if (this.#isShown(target)) this.request(target, source);
  }

  #requestEach(source: SummarySource, isMatch: (target: SummaryTarget) => boolean): void {
    for (const target of this.#host.overviews()) {
      if (isMatch(target)) this.request(target, source);
    }
  }

  /**
   * First paint: read `summary.md` directly so the text shows at once. The CLI read that follows replaces it with the
   * same text plus `stale` and `pluginOff`. Ignored once a read has settled or the page is gone.
   */
  async #preload(state: State): Promise<void> {
    const context = this.#host.registry.project(state.target.project);
    if (context === undefined) return;
    state.isPreloading = true;
    const dir = sessionDir(context.root, state.target.sessionId);
    const file = path.join(dir, 'plugins', SUMMARIZER_PLUGIN_DIRNAME, 'summary.md');
    let text: string | null;
    try {
      text = summaryFileText(await readFile(file, 'utf8'));
    } catch {
      text = null;
    }
    state.isPreloading = false;
    if (text === null || state.isSettled || state.digest !== null) return;
    if (this.#states.get(keyOf(state.target)) !== state) return;
    state.digest = { stale: false, pluginOff: false, blocks: markdownBlocks(text) };
    if (this.#isShown(state.target)) this.#host.repost(state.target);
  }

  #isShown(target: SummaryTarget): boolean {
    const isSame = (shown: SummaryTarget): boolean =>
      shown.project === target.project && shown.sessionId === target.sessionId;
    return this.#host.overviews().some(isSame);
  }

  #state(target: SummaryTarget): State {
    const key = keyOf(target);
    let state = this.#states.get(key);
    if (state === undefined) {
      state = {
        target,
        digest: null,
        isSettled: false,
        isPreloading: false,
        inFlight: false,
        pending: null,
        failures: 0,
        lastStart: null,
        timer: null,
      };
      this.#states.set(key, state);
    }
    return state;
  }

  #launchable(): boolean {
    const state = this.#host.capability.windowState();
    return state.kind === 'ok' && state.launch !== undefined;
  }

  #clearTimer(state: State): void {
    if (state.timer === null) return;
    clearTimeout(state.timer);
    state.timer = null;
  }

  #tryStart(state: State): void {
    if (this.#states.get(keyOf(state.target)) !== state) return;
    if (state.pending === 'events' && state.failures >= SUMMARY_MAX_FAILURES) {
      state.pending = null;
      return;
    }
    if (state.pending === null || state.inFlight || !this.#isUsable || !this.#isShown(state.target)) return;
    const wait = state.lastStart === null ? 0 : state.lastStart + SUMMARY_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) {
      state.timer ??= setTimeout(() => {
        state.timer = null;
        this.#tryStart(state);
      }, wait);
      return;
    }
    this.#start(state);
  }

  /** Start the read when the session still exists, the CLI is launchable and the gate is free. */
  #start(state: State): void {
    const { project, sessionId } = state.target;
    const context = this.#host.registry.project(project);
    if (context?.store.snapshot(sessionId) === undefined) {
      // The session is gone (or its project): nothing to read.
      state.pending = null;
      return;
    }
    const { launch } = this.#host.capability.windowState();
    if (launch === undefined) return;
    const handle = this.#host.gate.tryAcquireBackground({ kind: 'session', project, sessionId });
    if (handle === null) return;
    const epoch = this.#epoch;
    state.pending = null;
    state.inFlight = true;
    state.lastStart = Date.now();
    void this.#read(state, { launch, root: context.root, context }).then((read) => {
      try {
        this.#settle(state, epoch, read);
      } finally {
        handle.release();
      }
      this.#tryStart(state);
    });
  }

  async #read(
    state: State,
    run: { launch: LaunchSpec; root: string; context: ProjectContext },
  ): Promise<SummaryRead | 'error'> {
    try {
      const invoke = this.#host.invoke ?? invokeJson;
      const result = await invoke(run.launch, summaryArgs(state.target.sessionId), {
        cwd: run.root,
        env: (this.#host.envOf ?? defaultEnv)(run.context),
        timeoutMs: SUMMARY_READ_TIMEOUT_MS,
      });
      return result.kind === 'ok' ? parseSummaryOutput(result.value) : 'error';
    } catch {
      return 'error';
    }
  }

  /** Record the outcome before the gate is released, so the cap sees the new failure count. */
  #settle(state: State, epoch: number, read: SummaryRead | 'error'): void {
    state.inFlight = false;
    if (this.#states.get(keyOf(state.target)) !== state || epoch !== this.#epoch) return;
    if (read === 'error') state.failures += 1;
    else state.failures = 0;
    const next = read === 'error' ? null : digestOf(read);
    const isChanged = !state.isSettled || JSON.stringify(next) !== JSON.stringify(state.digest);
    state.isSettled = true;
    state.digest = next;
    if (isChanged && this.#isShown(state.target)) this.#host.repost(state.target);
  }
}
