import * as vscode from 'vscode';

import type { AnswerModel } from '../../core/answerModel';
import { metricsPath, workflowDraftPath } from '../../core/paths';
import { defaultAttempt, findAttempt, type QuestionAttempt } from '../../core/questionHistory';
import type { SessionAction } from '../../core/resultsIntent';
import { parseSessionPageMessage, type SessionPageIntent, type SessionPageMessage } from '../../core/sessionPageIntent';
import { type SessionBatchRef, type SessionPageModel, type SessionTab,workflowHeader } from '../../core/sessionPageModel';
import { readSessionWorkflow } from '../../core/sessionWorkflow';
import { text } from '../../text';
import type { AnswerSubmitter } from '../answers';
import { EMPTY_VALIDATION } from '../authoringSave';
import type { CapabilityService } from '../capability';
import type { MigentChange } from '../changes';
import { ClientCatalog } from '../clientCatalog';
import type { ControlService } from '../control';
import { pickModel } from '../modelPicker';
import { openFile } from '../openFile';
import type { ProjectRegistry } from '../projects';
import { QuestionBatches, type QuestionSurface } from '../questions/batches';
import { type BatchIdentity,batchKeyOf } from '../questions/entry';
import { SESSION_ACTION_COMMANDS } from '../sessionActions';
import { pageResourceRoots, renderPage } from '../webview/page';
import {
  Entry,
  type Identity,
  isIdentity,
  isTab,
  keyOf,
  type RestoredState,
  type Transient,
} from './entry';
import { SESSION_PAGE } from './page';
import {
  attemptsOf,
  batchOf,
  buildAttemptRecord,
  buildEmptyAnswerHeader,
  buildMetricsPage,
  buildOverviewPage,
  buildQuestionsPage,
  questionRecords,
} from './pageModels';
import { runResultsIntent } from './resultsActions';
import { SessionSummaries } from './summaries';
import { type SaveRequest, WorkflowSaver } from './workflowSave';

export const SESSION_VIEW_TYPE = 'migent.session';

export type { Identity } from './entry';

/** The session a command should act on when it is invoked from a Session panel. */
export interface ActiveTarget {
  activeTarget: () => Identity | undefined;
}

/** Actions the page delegates to the Next step feature; set once by the extension. */
export interface SessionActions {
  openNextStep: (identity: Identity, workflow: string) => void;
}

export interface SessionOpenOptions {
  tab?: SessionTab;
  batch?: SessionBatchRef;
}

/** Header actions that only move between tabs of this page instead of running a command. */
const TAB_ACTIONS: Partial<Record<SessionAction, SessionTab>> = {
  openResult: 'overview',
  openMetrics: 'metrics',
  openQuestions: 'questions',
  openWorkflow: 'workflow',
};

/** What the Session panel set needs besides the registry. */
export interface SessionPanelsDeps {
  capability: CapabilityService;
  control: ControlService;
  submitter: AnswerSubmitter;
  extensionUri: vscode.Uri;
  memento: vscode.Memento;
}

/**
 * The one Session page: Overview, Session Metrics, Session Workflow and Questions of one session, as tabs of a
 * single webview. One panel per `(project, session)`, reused on reopen and restored by a serializer. Only the
 * active tab is built; a background change reposts the model of that tab, never focusing or revealing anything.
 */
export class SessionPanels implements vscode.Disposable, ActiveTarget {
  readonly #registry: ProjectRegistry;
  readonly #deps: SessionPanelsDeps;
  readonly #entries = new Map<string, Entry>();
  readonly #dirty = new Set<string>();
  readonly #subscriptions: vscode.Disposable[];
  readonly #questions: QuestionBatches;
  readonly #clients: ClientCatalog;
  readonly #saver: WorkflowSaver;
  readonly #summaries: SessionSummaries;
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  #actions: SessionActions | null = null;

  constructor(registry: ProjectRegistry, deps: SessionPanelsDeps) {
    this.#registry = registry;
    this.#deps = deps;
    this.#questions = new QuestionBatches(
      registry,
      { control: deps.control, submitter: deps.submitter },
      deps.memento,
    );
    this.#clients = new ClientCatalog(deps.capability);
    this.#saver = new WorkflowSaver({
      registry,
      capability: deps.capability,
      isCurrent: (entry) => this.#entries.get(keyOf(entry)) === entry,
      send: (entry, state) => this.#sendWorkflow(entry, true, state),
      publishLast: (entry, state) => this.#publishWorkflowLast(entry, state),
    });
    this.#summaries = new SessionSummaries({
      gate: deps.control.gate,
      capability: deps.capability,
      registry,
      overviews: () => [...this.#entries.values()].filter((entry) => entry.tab === 'overview'),
      repost: (target) => {
        const entry = this.#entries.get(keyOf(target));
        if (entry?.tab === 'overview') this.#sendEntry(entry, false, false);
      },
    });
    this.#subscriptions = [
      registry.onDidChange((change) => {
        this.#onChange(change);
      }),
      vscode.window.registerWebviewPanelSerializer(SESSION_VIEW_TYPE, {
        deserializeWebviewPanel: (panel, state: unknown) => {
          this.#restore(panel, state);
          return Promise.resolve();
        },
      }),
    ];
  }

  public setActions(actions: SessionActions): void {
    this.#actions = actions;
  }

  /** Number of open panels (for tests). */
  public get count(): number {
    return this.#entries.size;
  }

  public has(identity: Identity): boolean {
    return this.#entries.has(keyOf(identity));
  }

  public lastModel(identity: Identity): SessionPageModel | null {
    return this.#entries.get(keyOf(identity))?.lastModel ?? null;
  }

  /** The answer model last posted for the selected batch (for tests). */
  public lastAnswerModel(identity: Identity): AnswerModel | null {
    return this.#entries.get(keyOf(identity))?.lastAnswerModel ?? null;
  }

  public revision(identity: Identity): number {
    return this.#entries.get(keyOf(identity))?.revision ?? 0;
  }

  public title(identity: Identity): string | null {
    return this.#entries.get(keyOf(identity))?.panel.title ?? null;
  }

  public activeTarget(): Identity | undefined {
    for (const entry of this.#entries.values()) {
      if (entry.panel.active) return { project: entry.project, sessionId: entry.sessionId };
    }
    return undefined;
  }

  /** Adopt a deserialized panel; the serializer and tests use this. Malformed or duplicate state disposes it. */
  public restore(panel: vscode.WebviewPanel, state: unknown): void {
    this.#restore(panel, state);
  }

  /** Open the panel for a session, or reveal it on the requested tab. The only place a panel is revealed. */
  public open(identity: Identity, options: SessionOpenOptions = {}): void {
    const existing = this.#entries.get(keyOf(identity));
    if (existing !== undefined) {
      const tab = options.tab ?? (options.batch === undefined ? undefined : 'questions');
      if (tab === undefined) existing.panel.reveal(existing.panel.viewColumn ?? vscode.ViewColumn.Active);
      else if (tab === 'questions' && options.batch === undefined) {
        this.#answerPending(existing);
        existing.panel.reveal(existing.panel.viewColumn ?? vscode.ViewColumn.Active);
      } else this.#reveal(existing, tab, options.batch);
      return;
    }
    const tab = options.tab ?? (options.batch === undefined ? 'overview' : 'questions');
    const batch = options.batch === undefined ? null : batchOf(identity, options.batch);
    const panel = vscode.window.createWebviewPanel(
      SESSION_VIEW_TYPE,
      text('shell.sessionPanel'),
      vscode.ViewColumn.Active,
      { ...this.#webviewOptions(), retainContextWhenHidden: true },
    );
    this.#adopt(panel, { identity, tab, batch });
  }

  /** Handle a message from the page. Public so tests can drive the intents without a webview. */
  public async handle(identity: Identity, raw: unknown): Promise<void> {
    const entry = this.#entries.get(keyOf(identity));
    if (entry === undefined) return;
    const message = parseSessionPageMessage(raw);
    if (message !== null) await this.#dispatch(entry, message, raw);
  }

  public dispose(): void {
    if (this.#flushTimer !== null) clearTimeout(this.#flushTimer);
    for (const entry of [...this.#entries.values()]) entry.panel.dispose();
    this.#entries.clear();
    this.#dirty.clear();
    this.#questions.dispose();
    this.#clients.dispose();
    this.#summaries.dispose();
    for (const subscription of this.#subscriptions.splice(0)) subscription.dispose();
  }

  async #dispatch(entry: Entry, message: SessionPageMessage, raw: unknown): Promise<void> {
    switch (message.type) {
      case 'ready':
        // The webview's first message repeats the post made on adoption; it must not ask for another read.
        this.#sendEntry(entry, true, false);
        return;
      case 'intent':
        await this.#runIntent(entry, message.value);
        return;
      case 'saveForm':
        await this.#saveForm(entry, { rawForm: message.form, baseHash: message.baseHash });
        return;
      case 'reload':
        await this.#reload(entry, raw);
        return;
      case 'openFile':
        await this.#openWorkflowFile(entry);
        return;
      case 'pickModel':
        await this.#pickModel(entry);
        return;
      default:
        await this.#handleAnswer(entry, raw, message.type);
    }
  }

  #webviewOptions(): vscode.WebviewPanelOptions & vscode.WebviewOptions {
    return {
      enableScripts: true,
      localResourceRoots: pageResourceRoots(this.#deps.extensionUri, SESSION_PAGE),
    };
  }

  #restore(panel: vscode.WebviewPanel, state: unknown): void {
    if (!isIdentity(state) || this.#entries.has(keyOf(state))) {
      panel.dispose();
      return;
    }
    const restored = state as RestoredState;
    const tab = isTab(restored.tab) ? restored.tab : 'overview';
    const executionId = typeof restored.executionId === 'string' ? restored.executionId : '';
    const stageId = typeof restored.stageId === 'string' ? restored.stageId : null;
    const batch: BatchIdentity | null =
      executionId === ''
        ? null
        : { project: restored.project, sessionId: restored.sessionId, stageId, executionId };
    const { webview } = panel;
    webview.options = this.#webviewOptions();
    this.#adopt(panel, { identity: { project: restored.project, sessionId: restored.sessionId }, tab, batch });
  }

  #adopt(
    panel: vscode.WebviewPanel,
    init: { identity: Identity; tab: SessionTab; batch: BatchIdentity | null },
  ): void {
    const entry = new Entry({ ...init, panel, extensionUri: this.#deps.extensionUri });
    const key = keyOf(init.identity);
    this.#entries.set(key, entry);
    const { webview } = panel;
    webview.html = renderPage(webview, this.#deps.extensionUri, SESSION_PAGE);
    webview.onDidReceiveMessage((raw: unknown) => {
      void this.handle(init.identity, raw);
    });
    panel.onDidDispose(() => {
      entry.release();
      if (entry.questionBatch !== null) void this.#questions.release(entry.questionBatch);
      this.#entries.delete(key);
      this.#dirty.delete(key);
      this.#summaries.forget(entry);
    });
    this.#sendEntry(entry, true);
    void this.#loadClients(entry);
  }

  #reveal(entry: Entry, tab: SessionTab, ref: SessionBatchRef | undefined): void {
    this.#selectTab(entry, tab, ref);
    entry.panel.reveal(entry.panel.viewColumn ?? vscode.ViewColumn.Active);
  }

  /** Open Questions on the latest attempt still waiting for answers; without one the current selection stays. */
  #answerPending(entry: Entry): void {
    const attempt = defaultAttempt(attemptsOf(entry, this.#registry, questionRecords(entry, this.#registry)));
    const ref = attempt?.status === 'pending' ? { stageId: attempt.stageId, executionId: attempt.executionId } : undefined;
    this.#selectTab(entry, 'questions', ref);
  }

  /** Move to a tab, detaching the answer batch when Questions stops being shown. */
  #selectTab(entry: Entry, tab: SessionTab, ref: SessionBatchRef | undefined): void {
    const next = ref === undefined ? entry.questionBatch : batchOf(entry, ref);
    const isBatchChange =
      next !== null && entry.questionBatch !== null && batchKeyOf(next) !== batchKeyOf(entry.questionBatch);
    if (entry.questionBatch !== null && (tab !== 'questions' || isBatchChange)) {
      this.#questions.detach(entry.questionBatch);
    }
    entry.setTab(tab, next);
    this.#sendEntry(entry, true);
  }

  /** `isOpen` is true when the user opens or switches to the tab, which asks for a summary read. */
  #sendEntry(entry: Entry, isForced: boolean, isOpen = isForced): void {
    entry.retain(this.#registry.project(entry.project));
    switch (entry.tab) {
      case 'questions':
        this.#sendQuestions(entry, isForced);
        return;
      case 'overview':
        {
          // One read of the question history feeds both the Status count and the Questions tab availability.
          const records = questionRecords(entry, this.#registry);
          const model = buildOverviewPage(entry, this.#registry, {
            digest: this.#summaries.digest(entry),
            isDigestLoading: this.#summaries.isLoading(entry),
            records,
          });
          entry.publish(this.#withQuestions(entry, model, attemptsOf(entry, this.#registry, records)), isForced);
        }
        if (isOpen) this.#summaries.request(entry, 'open');
        return;
      case 'metrics':
        entry.publish(this.#withQuestions(entry, buildMetricsPage(entry, this.#registry)), isForced);
        return;
      case 'workflow':
        this.#sendWorkflow(entry, isForced);
    }
  }

  /**
   * Show the selected attempt: a batch still waiting (or one this panel is answering) is attached to the answer
   * flow; any other attempt is a read-only record from `questions.json`. Without a selection the latest waiting
   * attempt is shown, else the latest one.
   */
  /**
   * The model with the header's `hasQuestions`, which every tab shows (the Questions tab is disabled without), and
   * the count of questions still waiting, which the tab's badge shows.
   */
  #withQuestions(entry: Entry, model: SessionPageModel, known?: readonly QuestionAttempt[]): SessionPageModel {
    const attempts =
      model.tab === 'questions'
        ? model.questions.attempts
        : (known ?? attemptsOf(entry, this.#registry, questionRecords(entry, this.#registry)));
    const waiting = attempts.reduce((total, attempt) => total + (attempt.status === 'pending' ? attempt.count : 0), 0);
    const meta = { ...model.header.meta, pendingQuestions: waiting };
    return { ...model, header: { ...model.header, hasQuestions: attempts.length > 0, meta } };
  }

  #sendQuestions(entry: Entry, isForced: boolean): void {
    const records = questionRecords(entry, this.#registry);
    const attempts = attemptsOf(entry, this.#registry, records);
    this.#settleAttempt(entry, attempts);
    const batch = entry.questionBatch;
    const attempt = findAttempt(attempts, batch);
    if (batch === null) {
      entry.setAnswerModel(null);
      const header = buildEmptyAnswerHeader(entry, this.#registry);
      entry.publish(this.#withQuestions(entry, { tab: 'questions', header, questions: { model: null, selected: null, attempts } }), isForced);
      return;
    }
    if (attempt === undefined || attempt.status === 'pending' || this.#questions.has(batch)) {
      this.#questions.attach(batch, this.#surface(entry));
      return;
    }
    const model = buildAttemptRecord(entry, this.#registry, { attempt, records });
    entry.setAnswerModel(model);
    const page = buildQuestionsPage(entry, this.#registry, model);
    if (page !== null) entry.publish(this.#withQuestions(entry, page), isForced);
  }

  /** Keep the selected attempt while the session lists it (or this panel answers it), else show the default one. */
  #settleAttempt(entry: Entry, attempts: readonly QuestionAttempt[]): void {
    const selected = entry.questionBatch;
    if (selected !== null && (findAttempt(attempts, selected) !== undefined || this.#questions.has(selected))) return;
    const fallback = defaultAttempt(attempts);
    entry.setBatch(fallback === undefined ? null : batchOf(entry, fallback));
  }

  #surface(entry: Entry): QuestionSurface {
    return {
      post: (model) => {
        entry.setAnswerModel(model);
        const page = buildQuestionsPage(entry, this.#registry, model);
        if (page !== null) entry.publish(this.#withQuestions(entry, page), false);
      },
      close: () => {
        this.#selectTab(entry, 'overview', undefined);
      },
    };
  }

  #sendWorkflow(entry: Entry, isForced: boolean, state?: Transient): void {
    const context = this.#registry.project(entry.project);
    if (context === undefined) return;
    const model = readSessionWorkflow({
      projectKey: entry.project,
      projectName: context.folder.name,
      projectRoot: context.root,
      sessionId: entry.sessionId,
      snapshot: context.store.snapshot(entry.sessionId),
      scan: context.catalog.workflows(),
      config: context.catalog.config(),
      clients: entry.clients,
    });
    if (entry.validationHash !== null && model.savedHash !== entry.validationHash) {
      entry.setValidation(EMPTY_VALIDATION, null);
    }
    model.validation = entry.validation;
    entry.publish(this.#withQuestions(entry, { tab: 'workflow', header: workflowHeader(model), workflow: model }), isForced, state);
  }

  async #runIntent(entry: Entry, intent: SessionPageIntent): Promise<void> {
    switch (intent.intent) {
      case 'selectTab':
        this.#selectTab(entry, intent.tab, undefined);
        return;
      case 'selectBatch':
        this.#selectTab(entry, 'questions', intent.batch);
        return;
      case 'sessionAction':
        await this.#sessionAction(entry, intent.action);
        return;
      case 'openOverview':
        this.#selectTab(entry, 'overview', undefined);
        return;
      case 'openMetricsFile': {
        const context = this.#registry.project(entry.project);
        if (context !== undefined) await openFile(metricsPath(context.root, entry.sessionId), 'metrics.json');
        return;
      }
      default:
        await runResultsIntent(
          {
            registry: this.#registry,
            openNextStep: (identity, workflow) => { this.#actions?.openNextStep(identity, workflow); },
            sessionAction: (target, action) => this.#sessionAction(target, action),
            open: (identity, options) => { this.open(identity, options); },
          },
          entry,
          intent,
        );
    }
  }

  async #sessionAction(entry: Entry, action: SessionAction): Promise<void> {
    if (action === 'answerQuestions') {
      this.#answerPending(entry);
      return;
    }
    const tab = TAB_ACTIONS[action];
    if (tab !== undefined) {
      this.#selectTab(entry, tab, undefined);
      return;
    }
    const command = SESSION_ACTION_COMMANDS[action];
    if (command === undefined) return;
    await vscode.commands.executeCommand(command, {
      project: entry.project,
      sessionId: entry.sessionId,
    });
  }

  async #handleAnswer(entry: Entry, raw: unknown, type: string): Promise<void> {
    if (type === 'openOverview') {
      this.#selectTab(entry, 'overview', undefined);
      return;
    }
    if (type === 'openMetrics') {
      this.#selectTab(entry, 'metrics', undefined);
      return;
    }
    if (entry.tab !== 'questions' || entry.questionBatch === null) return;
    await this.#questions.handle(entry.questionBatch, raw);
  }

  async #reload(entry: Entry, raw: unknown): Promise<void> {
    if (entry.tab === 'workflow') this.#sendWorkflow(entry, true);
    else await this.#handleAnswer(entry, raw, 'reload');
  }

  async #openWorkflowFile(entry: Entry): Promise<void> {
    const context = this.#registry.project(entry.project);
    if (context !== undefined) await openFile(workflowDraftPath(context.root, entry.sessionId), 'workflow.yaml');
  }

  async #saveForm(entry: Entry, request: SaveRequest): Promise<void> {
    if (entry.tab === 'workflow') await this.#saver.save(entry, request);
  }

  async #pickModel(entry: Entry): Promise<void> {
    if (entry.tab !== 'workflow' || entry.clients.length === 0) return;
    const picked = await pickModel(text('prompts.inlineAgentModel'), entry.clients, false);
    if (picked === undefined) return;
    void entry.panel.webview.postMessage({
      type: 'modelPicked',
      client: picked.model.client,
      model: picked.model.model,
    });
  }

  /** Repost the shown workflow model with the current diagnostics and a transient state. */
  #publishWorkflowLast(entry: Entry, state: Transient): void {
    const last = entry.lastModel;
    if (last?.tab !== 'workflow') return;
    entry.publish({ ...last, workflow: { ...last.workflow, validation: entry.validation } }, true, state);
  }

  async #loadClients(entry: Entry): Promise<void> {
    const context = this.#registry.project(entry.project);
    if (context === undefined) return;
    const clients = await this.#clients.get(context);
    if (this.#entries.get(keyOf(entry)) !== entry) return;
    entry.setClients(clients);
    if (entry.tab === 'workflow') this.#sendWorkflow(entry, true);
  }

  #onChange(change: MigentChange): void {
    this.#summaries.onChange(change);
    switch (change.type) {
      case 'session':
        this.#mark((entry) => entry.project === change.project);
        return;
      case 'files':
        this.#mark((entry) => entry.project === change.project && entry.sessionId === change.sessionId);
        return;
      case 'project':
        if (change.kind !== 'config') this.#mark((entry) => entry.project === change.project);
        return;
      case 'projects':
      case 'refresh':
        this.#mark(() => true);
        return;
      case 'capability':
      case 'cliWindow':
        return;
    }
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
      if (entry !== undefined) this.#sendEntry(entry, false);
    }
  }
}
