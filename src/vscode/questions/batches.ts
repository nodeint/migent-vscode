import * as vscode from 'vscode';

import { type AnswerModel, buildAnswerModel, parseAnswerMessage } from '../../core/answerModel';
import { canContinueRecorded, refreshBatchState } from '../../core/answerState';
import { listExecutions } from '../../core/executions';
import type { SessionSnapshot } from '../../core/model';
import type { GateHandle } from '../../core/operationGate';
import { sessionDir } from '../../core/paths';
import {
  type AnswerDraft,
  batchFingerprint,
  type Reconciliation,
  type ReplyMap,
  serializeAnswers,
  verifyBatch,
} from '../../core/questionAnswers';
import { pendingOf, type QuestionEntry, type QuestionItem, questionsFileToOpen, type QuestionsRead, readQuestions } from '../../core/questions';
import { titleCase } from '../../core/resultsModel';
import { buildSessionMeta } from '../../core/sessionMeta';
import { sessionTitle } from '../../core/sessionPresentation';
import { text } from '../../text';
import type { AnswerRequest, AnswerSubmitter } from '../answers';
import type { MigentChange } from '../changes';
import type { ControlService } from '../control';
import { confirm } from '../notices';
import { openFile } from '../openFile';
import type { ProjectContext, ProjectRegistry } from '../projects';
import { SESSION_ACTION_COMMANDS } from '../sessionActions';
import { continueUnderHold } from '../sessionEntry';
import { answerRequest } from './answerRequest';
import { DraftStore } from './drafts';
import { type BatchIdentity,batchKeyOf, Entry } from './entry';

const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const workflowIdOf = (snapshot: SessionSnapshot | undefined): string | null =>
  snapshot?.status?.workflow_id ?? snapshot?.manifest?.workflow_id ?? null;

/** Pending records of one batch, in stored order, from the question files of its session. */
export function pendingBatch(id: BatchIdentity, history: QuestionsRead | null): QuestionItem[] {
  return pendingOf(history ?? { kind: 'missing' }).filter(
    (question) => question.execution_id === id.executionId && question.stage_id === id.stageId,
  );
}

/** Where a batch's model goes: the one Session panel, or nothing while another tab is shown. */
export interface QuestionSurface {
  post(model: AnswerModel): void;
  /** The reader asked to put the batch away (Later). */
  close(): void;
}

/** The collaborators a batch set needs besides the registry. */
export interface AnswerServices {
  control: ControlService;
  submitter: AnswerSubmitter;
}

interface EditMessage {
  generation: number;
  fingerprint: string;
  questionId: string;
  draft: AnswerDraft;
}

/** A decided (or still unconfirmed) submission, ready to show. */
interface Settled {
  reconciliation: Reconciliation;
  stderrLast: string | null;
  cleanupError: string | null;
}

/** The gate a Submit holds, and the snapshot refreshed under it. */
interface Held {
  handle: GateHandle;
  context: ProjectContext;
  snapshot: SessionSnapshot;
}

interface Resolved {
  context: ProjectContext;
  snapshot: SessionSnapshot | undefined;
}

/**
 * Question batches without a webview: the host keeps each batch's draft, validation, CLI call and
 * reconciliation, and posts its model to whichever surface is attached. The Session panel owns the panel
 * and switches the surface when the reader changes tab or batch.
 */
export class QuestionBatches implements vscode.Disposable {
  readonly #registry: ProjectRegistry;
  readonly #control: ControlService;
  readonly #submitter: AnswerSubmitter;
  readonly #drafts: DraftStore;
  readonly #entries = new Map<string, Entry>();
  readonly #surfaces = new Map<string, QuestionSurface>();
  readonly #dirty = new Set<string>();
  /** Closed batches whose draft could not be saved; the draft is not lost until storage accepts it. */
  readonly #unsaved = new Map<string, Entry>();
  readonly #subscriptions: vscode.Disposable[];
  #flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(registry: ProjectRegistry, services: AnswerServices, state: vscode.Memento) {
    this.#registry = registry;
    this.#control = services.control;
    this.#submitter = services.submitter;
    this.#drafts = new DraftStore(state);
    this.#subscriptions = [
      registry.onDidChange((change) => {
        this.#onChange(change);
      }),
      { dispose: this.#control.gate.onDidChange(() => { this.#markAll(); }) },
    ];
  }

  /** Batches held in memory (for tests). */
  public get count(): number {
    return this.#entries.size;
  }

  public has(identity: BatchIdentity): boolean {
    return this.#entries.has(batchKeyOf(identity));
  }

  public lastModel(identity: BatchIdentity): AnswerModel | null {
    return this.#entries.get(batchKeyOf(identity))?.lastModel ?? null;
  }

  /** Bind a batch to a surface and publish its current model. A batch keeps its state while detached. */
  public attach(identity: BatchIdentity, surface: QuestionSurface): void {
    const key = batchKeyOf(identity);
    const entry = this.#entries.get(key) ?? this.#makeEntry(identity);
    this.#entries.set(key, entry);
    this.#surfaces.set(key, surface);
    this.#publish(entry, true);
  }

  /** Stop posting a batch (another tab was selected) but keep its draft and state for a later return. */
  public detach(identity: BatchIdentity): void {
    this.#surfaces.delete(batchKeyOf(identity));
  }

  /** The panel that showed the batch is gone: flush the draft and keep an unsaved one in memory. */
  public async release(identity: BatchIdentity): Promise<void> {
    const key = batchKeyOf(identity);
    this.#surfaces.delete(key);
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    this.#entries.delete(key);
    this.#dirty.delete(key);
    if ((await entry.flush()) === null) return;
    this.#unsaved.set(key, entry);
  }

  public dispose(): void {
    if (this.#flushTimer !== null) clearTimeout(this.#flushTimer);
    this.#entries.clear();
    this.#surfaces.clear();
    for (const subscription of this.#subscriptions.splice(0)) subscription.dispose();
  }

  #resolve(identity: BatchIdentity): Resolved | undefined {
    const context = this.#registry.project(identity.project);
    return context === undefined ? undefined : { context, snapshot: context.store.snapshot(identity.sessionId) };
  }

  #saveDraft(entry: Entry): Promise<void> {
    return this.#drafts.save(entry.identity, {
      fingerprint: entry.fingerprint,
      questions: entry.questions,
      draft: entry.draft,
    });
  }

  #makeEntry(identity: BatchIdentity): Entry {
    const current = pendingBatch(identity, this.#readHistory(identity));
    const key = batchKeyOf(identity);
    const kept = this.#unsaved.get(key);
    this.#unsaved.delete(key);
    const stored = kept === undefined ? this.#drafts.load(identity) : { questions: kept.questions, draft: kept.draft };
    const entry = new Entry(
      { identity, questions: stored?.questions ?? current, draft: stored?.draft ?? {} },
      (target) => this.#saveDraft(target),
      () => {
        const open = this.#entries.get(key);
        if (open !== undefined) this.#publish(open, false);
      },
    );
    const archived = this.#drafts.loadArchive(identity);
    if (archived !== undefined) entry.archive = { questions: archived.questions, draft: archived.draft };
    if (kept !== undefined) {
      entry.markUnsaved();
      entry.schedule();
    }
    this.#sync(entry);
    this.#restoreUncertain(entry);
    return entry;
  }

  /** An unconfirmed submission survives a closed panel or a reload: restore it before anything can be sent. */
  #restoreUncertain(entry: Entry): void {
    const reply = this.#submitter.pending(batchKeyOf(entry.identity));
    if (reply === null) return;
    entry.setSubmitted(reply);
    entry.move({ state: 'unconfirmed', message: text('prompts.unconfirmed') });
  }

  /** Handle a page message for the batch. Public so tests can drive it without a webview. */
  public async handle(identity: BatchIdentity, raw: unknown): Promise<void> {
    const entry = this.#entries.get(batchKeyOf(identity));
    const message = parseAnswerMessage(raw);
    if (entry === undefined || message === null) return;
    switch (message.type) {
      case 'edit':
        this.#edit(entry, message);
        return;
      case 'submit':
        if (message.revision === entry.revision && message.fingerprint === entry.fingerprint) await this.#submit(entry);
        else this.#publish(entry, true);
        return;
      case 'sessionAction':
        {
          const command = SESSION_ACTION_COMMANDS[message.action];
          if (command !== undefined) await this.#runSessionCommand(entry, command);
        }
        return;
      default:
        await this.#command(entry, message.type);
    }
  }

  async #command(entry: Entry, type: string): Promise<void> {
    switch (type) {
      case 'reload':
        await this.#reload(entry);
        return;
      case 'discard':
        await this.#discard(entry);
        return;
      case 'recheck':
        await this.#recheck(entry);
        return;
      case 'continue':
        await this.#continue(entry);
        return;
      case 'viewLog':
        this.#control.showLog();
        return;
      case 'openQuestions':
        await this.#openQuestions(entry);
        return;
      case 'later':
        this.#surfaces.get(batchKeyOf(entry.identity))?.close();
        return;
      case 'openOverview':
        await this.#runSessionCommand(entry, 'migent.session.open');
        return;
      case 'openMetrics': {
        const command = SESSION_ACTION_COMMANDS.openMetrics;
        if (command !== undefined) await this.#runSessionCommand(entry, command);
        return;
      }
      default:
        this.#publish(entry, true);
    }
  }

  /** A session command always receives this batch's own session, never the active panel or a picker. */
  async #runSessionCommand(entry: Entry, command: string): Promise<void> {
    const { project, sessionId } = entry.identity;
    await vscode.commands.executeCommand(command, { project, sessionId });
  }

  async #openQuestions(entry: Entry): Promise<void> {
    const resolved = this.#resolve(entry.identity);
    if (resolved === undefined) return;
    const { sessionId } = entry.identity;
    const file = questionsFileToOpen(sessionDir(resolved.context.root, sessionId));
    await openFile(file, 'questions.json');
  }

  #edit(entry: Entry, message: EditMessage): void {
    // A late message from an older view, an older draft generation or another batch is dropped.
    const isKnown = entry.questions.some((question) => question.id === message.questionId);
    const isCurrent = message.fingerprint === entry.fingerprint && message.generation === entry.generation;
    if (!isCurrent || !entry.isEditable || !isKnown) {
      this.#publish(entry, true);
      return;
    }
    entry.setDraft(message.questionId, message.draft);
    entry.schedule();
    this.#publish(entry, false);
  }

  async #reload(entry: Entry): Promise<void> {
    const current = pendingBatch(entry.identity, this.#readHistory(entry.identity));
    if (current.length === 0 || entry.state !== 'stale') return;
    // The old batch and draft are archived durably before the current questions replace them.
    const old = { questions: entry.questions, draft: entry.draft };
    try {
      await this.#drafts.saveArchive(entry.identity, {
        fingerprint: batchFingerprint(old.questions),
        questions: old.questions,
        draft: old.draft,
      });
    } catch (error) {
      entry.setMessage(text('prompts.archiveFailed', { error: describeError(error) }));
      this.#publish(entry, true);
      return;
    }
    entry.archiveCurrent();
    entry.replaceBatch(current);
    await entry.persist();
    this.#publish(entry, true);
  }

  async #discard(entry: Entry): Promise<void> {
    if (!entry.isEditable && entry.state !== 'stale') return;
    if (!(await confirm('questions.discardConfirm'))) return;
    entry.clearDraft();
    try {
      await this.#drafts.delete(entry.identity);
    } catch (error) {
      entry.setMessage(text('prompts.draftDeleteFailed', { error: describeError(error) }));
    }
    this.#publish(entry, true);
  }

  async #continue(entry: Entry): Promise<void> {
    const resolved = this.#resolve(entry.identity);
    if (resolved === undefined) return;
    // Continue without the reply file: recorded answers are never submitted again. The recorded batch and the
    // session are judged under the hold: the batch must still be recorded and waiting (a later execution means the
    // stage already continued), and the session must not be running. The session status is not filtered: it still
    // reads `question` until the stage continues.
    const isRecoverable = (snapshot: SessionSnapshot): boolean =>
      snapshot.displayState.state !== 'running' && canContinueRecorded(this.#stateInput(entry, resolved));
    const target = { context: resolved.context, sessionId: entry.identity.sessionId };
    await continueUnderHold(this.#control, target, isRecoverable);
    this.#sync(entry);
    this.#publish(entry, false);
  }

  /** The submission of `reply` from the snapshot the caller judged (its context and manifest). */
  #request(entry: Entry, reply: ReplyMap, judged: Resolved): AnswerRequest {
    const { identity, fingerprint } = entry;
    const { context, snapshot } = judged;
    return answerRequest({ identity, fingerprint, context, reply, manifest: snapshot?.manifest ?? null });
  }

  async #recheck(entry: Entry): Promise<void> {
    const resolved = this.#resolve(entry.identity);
    if (resolved === undefined || entry.submitted === null) {
      this.#publish(entry, true);
      return;
    }
    const { reconciliation, cleanupError } = await this.#submitter.recheck(
      this.#request(entry, entry.submitted, resolved),
    );
    this.#apply(entry, { reconciliation, stderrLast: null, cleanupError });
  }

  #readHistory(identity: BatchIdentity): QuestionsRead | null {
    const resolved = this.#resolve(identity);
    return resolved === undefined ? null : readQuestions(sessionDir(resolved.context.root, identity.sessionId));
  }

  /**
   * The reason Send is unavailable, or null. The whole authoritative batch is verified (a supported question
   * file, consistent membership, human recipients, the exact content shown), then the CLI and lock.
   * Draft editing stays possible either way.
   */
  #blockReason(entry: Entry, resolved: Resolved | undefined, hasGate = false): string | null {
    const history = this.#readHistory(entry.identity);
    if (resolved?.snapshot === undefined || history === null) return text('prompts.sessionUnavailable');
    const { executionId, stageId } = entry.identity;
    const verified = verifyBatch({
      summary: pendingBatch(entry.identity, history),
      history,
      target: { executionId, stageId },
      fingerprint: entry.fingerprint,
    });
    if (verified.kind !== 'ok') return verified.reason;
    return this.#control.answerBlock(resolved.context, resolved.snapshot, hasGate);
  }

  /** The reply to send and where, or null with the reason left on the entry. */
  #prepareSubmit(entry: Entry, held: Held): { request: AnswerRequest } | null {
    // The snapshot `refreshSession` returned under the hold, never a later read of the cache.
    const resolved: Resolved = { context: held.context, snapshot: held.snapshot };
    const reply = serializeAnswers(entry.questions, entry.draft);
    // Submit already holds the session's gate, so its own hold is not another operation.
    const reason = this.#blockReason(entry, resolved, true);
    if (reply === null || reason !== null) {
      entry.setMessage(reason ?? text('prompts.answerEvery'));
      return null;
    }
    // The CLI target comes from the manifest of the snapshot judged here, not from a later read of the cache.
    return { request: this.#request(entry, reply, held) };
  }

  /** The batch session's gate and its refreshed snapshot, or undefined (reason on the entry) when not available. */
  async #hold(entry: Entry): Promise<Held | undefined> {
    const resolved = this.#resolve(entry.identity);
    if (resolved === undefined) return undefined;
    const { sessionId } = entry.identity;
    const { context } = resolved;
    const handle = await this.#control.entry.acquire({ context, sessionId }, 'Sending reply');
    if (handle === null) {
      entry.setMessage(text('prompts.operationBusy'));
      return undefined;
    }
    const snapshot = context.store.refreshSession(sessionId);
    if (snapshot !== undefined) return { handle, context, snapshot };
    handle.release();
    entry.setMessage(text('prompts.sessionUnavailable'));
    return undefined;
  }

  /** Sending waits until the draft is durable, so a storage failure cannot lose answers. */
  async #isDraftSaved(entry: Entry): Promise<boolean> {
    const unsaved = await entry.flush();
    if (unsaved === null) return true;
    entry.setMessage(text('prompts.draftNotSavedNothingSent', { error: unsaved }));
    return false;
  }

  /** The failure reason is already on the entry; only the state goes back. */
  #putBack(entry: Entry, state: Entry['state']): void {
    entry.move({ state, message: entry.message });
    this.#publish(entry, true);
  }

  async #submit(entry: Entry): Promise<void> {
    const before = { state: entry.state };
    if (before.state !== 'editing' && before.state !== 'rejected') return;
    // The sending state is set before the first await, so a second Submit cannot start a competing call.
    entry.move({ state: 'sending', message: text('prompts.sending') });
    this.#publish(entry, true);
    const held = (await this.#isDraftSaved(entry)) ? await this.#hold(entry) : undefined;
    const prepared = held === undefined ? null : this.#prepareSubmit(entry, held);
    if (held === undefined || prepared === null) {
      held?.handle.release();
      this.#putBack(entry, before.state);
      return;
    }
    entry.setSubmitted(prepared.request.reply);
    const result = await this.#submitter.submit(prepared.request, held.handle);
    if (result.kind === 'done') {
      this.#apply(entry, result);
      return;
    }
    const message = result.kind === 'blocked' ? result.reason : text('prompts.spawnFailed', { detail: result.detail });
    entry.move({ state: 'editing', message });
    entry.setSubmitted(null);
    // A blocked send often means the batch moved: let persisted state decide whether it is now stale.
    this.#sync(entry, message);
    this.#publish(entry, true);
  }

  #apply(entry: Entry, settled: Settled): void {
    const { reconciliation: outcome, stderrLast, cleanupError } = settled;
    if (outcome.kind === 'recorded') {
      const note = cleanupError === null ? '' : text('prompts.cleanupNote', { error: cleanupError });
      entry.move({ state: 'recorded', message: text('prompts.answersSent', { note }) });
      // The exact submitted snapshot is archived; later edits would belong to a new batch.
      void this.#drafts.delete(entry.identity).catch(() => undefined);
      this.#sync(entry);
    } else if (outcome.kind === 'pending') {
      const detail = stderrLast === null ? '' : text('prompts.rejectedDetail', { last: stderrLast });
      entry.move({ state: 'rejected', message: text('prompts.notAccepted', { detail }) });
    } else if (outcome.kind === 'answered-elsewhere') {
      entry.move({ state: 'answered-elsewhere', message: text('prompts.answeredSomewhere') });
    } else {
      entry.move({ state: 'unconfirmed', message: text('prompts.unconfirmed') });
    }
    if (outcome.kind !== 'unconfirmed') entry.setSubmitted(null);
    this.#publish(entry, true);
  }

  #stateInput(entry: Entry, resolved: Resolved): Parameters<typeof refreshBatchState>[0] {
    const { identity } = entry;
    const history = this.#readHistory(identity);
    const dir = sessionDir(resolved.context.root, identity.sessionId);
    return {
      state: entry.state,
      fingerprint: entry.fingerprint,
      current: pendingBatch(identity, history),
      history: history?.kind === 'ok' ? history.questions : null,
      target: { executionId: identity.executionId, stageId: identity.stageId },
      executions: listExecutions(dir).map(({ id, execution }) => ({ id, stage: execution.stage_id })),
    };
  }

  /**
   * Bring an entry in line with persisted state: wait for the project, load a batch that was not known yet
   * (a panel restored before discovery), then apply stale / answered / continuing transitions.
   */
  #sync(entry: Entry, keepMessage: string | null = null): void {
    const resolved = this.#resolve(entry.identity);
    if (resolved?.snapshot === undefined) {
      if (entry.state === 'editing' || entry.state === 'unavailable') {
        entry.move({ state: 'unavailable', message: text('prompts.loadingProject') });
      }
      return;
    }
    const current = pendingBatch(entry.identity, this.#readHistory(entry.identity));
    if (entry.questions.length === 0 && current.length > 0) entry.replaceBatch(current);
    const update = refreshBatchState(this.#stateInput(entry, resolved));
    entry.move(update);
    if (update === null && keepMessage !== null) entry.setMessage(keepMessage);
  }

  /** Answered records of this batch, shown read-only once the form is no longer editable. */
  #recorded(entry: Entry): QuestionEntry[] | null {
    if (entry.isEditable || entry.state === 'stale') return null;
    const { executionId, stageId } = entry.identity;
    const history = this.#readHistory(entry.identity);
    const records = history?.kind === 'ok' ? history.questions : [];
    return records.filter(
      ({ item, status }) => item.execution_id === executionId && item.stage_id === stageId && status === 'answered',
    );
  }

  #buildModel(entry: Entry): AnswerModel {
    const resolved = this.#resolve(entry.identity);
    return buildAnswerModel({
      revision: entry.revision + 1,
      generation: entry.generation,
      fingerprint: entry.fingerprint,
      title: resolved?.snapshot === undefined ? entry.identity.sessionId : sessionTitle(resolved.snapshot),
      workflowId: workflowIdOf(resolved?.snapshot),
      meta: buildSessionMeta(resolved?.snapshot),
      sessionState: titleCase(resolved?.snapshot?.displayState.state ?? text('views.unavailable')),
      state: entry.state,
      message: entry.message ?? (entry.saveError === null ? null : text('prompts.draftNotSaved', { error: entry.saveError })),
      questions: entry.questions,
      draft: entry.draft,
      blockReason: this.#blockReason(entry, resolved),
      records: this.#recorded(entry),
      archive: entry.archive,
    });
  }

  #publish(entry: Entry, isForced: boolean): void {
    const model = this.#buildModel(entry);
    const withoutRevision = (value: AnswerModel): string => JSON.stringify({ ...value, revision: 0 });
    if (!isForced && entry.lastModel !== null && withoutRevision(entry.lastModel) === withoutRevision(model)) return;
    entry.accept(model);
    this.#surfaces.get(batchKeyOf(entry.identity))?.post(model);
  }

  #onChange(change: MigentChange): void {
    switch (change.type) {
      case 'session':
      case 'project':
        this.#mark((entry) => entry.identity.project === change.project);
        return;
      case 'files':
        this.#mark(
          (entry) => entry.identity.project === change.project && entry.identity.sessionId === change.sessionId,
        );
        return;
      case 'projects':
      case 'refresh':
      case 'capability':
        this.#mark(() => true);
        return;
      case 'cliWindow':
        return;
    }
  }

  /** Whether Send is allowed follows the gate phase, which can change before any lock event is delivered. */
  #markAll(): void {
    this.#mark(() => true);
  }

  #mark(isMatch: (entry: Entry) => boolean): void {
    for (const [key, entry] of this.#entries) {
      if (isMatch(entry)) this.#dirty.add(key);
    }
    if (this.#dirty.size === 0) return;
    this.#flushTimer ??= setTimeout(() => {
      this.#flushTimer = null;
      this.#flushDirty();
    }, 0);
  }

  #flushDirty(): void {
    const keys = [...this.#dirty];
    this.#dirty.clear();
    for (const key of keys) {
      const entry = this.#entries.get(key);
      if (entry === undefined) continue;
      this.#sync(entry);
      this.#publish(entry, false);
    }
  }
}
