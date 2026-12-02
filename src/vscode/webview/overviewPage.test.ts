import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

/* A tiny DOM, just enough for media/shared/page.js and media/session/session.js with the tab scripts to run. */
type Handler = (event: Record<string, unknown>) => void;

class FakeText {
  public constructor(public text: string) {}
}

class FakeElement {
  public children: (FakeElement | FakeText)[] = [];
  public attrs: Record<string, string> = {};
  public dataset: Record<string, string> = {};
  public listeners: Record<string, Handler[]> = {};
  public id = '';
  public className = '';
  public type = '';
  public hidden = false;
  public value = '';
  public offsetHeight = 0;
  public readonly style: { values: Record<string, string>; setProperty: (name: string, value: string) => void } = {
    values: {},
    setProperty(name: string, value: string): void {
      this.values[name] = value;
    },
  };
  public readonly classList = {
    toggle: (name: string, force?: boolean): void => {
      const names = new Set(this.className.split(' ').filter(Boolean));
      if (force ?? !names.has(name)) names.add(name);
      else names.delete(name);
      this.className = [...names].join(' ');
    },
    add: (...names: string[]): void => {
      const current = new Set(this.className.split(' ').filter(Boolean));
      for (const name of names) current.add(name);
      this.className = [...current].join(' ');
    },
    remove: (...names: string[]): void => {
      const current = new Set(this.className.split(' ').filter(Boolean));
      for (const name of names) current.delete(name);
      this.className = [...current].join(' ');
    },
    contains: (name: string): boolean => this.className.split(' ').includes(name),
  };

  public constructor(
    public readonly tagName: string,
    private readonly doc: FakeDocument,
  ) {}

  public set textContent(value: string) {
    this.children = [new FakeText(value)];
  }

  public get textContent(): string {
    return this.children.map((child) => (child instanceof FakeText ? child.text : child.textContent)).join('');
  }

  public append(...items: (FakeElement | string)[]): void {
    for (const item of items) this.children.push(typeof item === 'string' ? new FakeText(item) : item);
  }

  public replaceChildren(...items: (FakeElement | string)[]): void {
    this.children = [];
    this.append(...items);
  }

  public setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }

  public addEventListener(type: string, handler: Handler): void {
    (this.listeners[type] ??= []).push(handler);
  }

  public click(): void {
    for (const handler of this.listeners.click ?? []) handler({ target: this });
  }

  public descendants(): FakeElement[] {
    return this.children.flatMap((child) => (child instanceof FakeText ? [] : [child, ...child.descendants()]));
  }

  public querySelector(selector: string): FakeElement | null {
    const match = (node: FakeElement): boolean =>
      selector.startsWith('.') ? node.classList.contains(selector.slice(1)) : node.tagName === selector.toUpperCase();
    return this.descendants().find(match) ?? null;
  }
}

class FakeDocument {
  public readonly root = new FakeElement('MAIN', this);
  public readonly properties: Record<string, string> = {};
  public readonly documentElement = {
    style: {
      setProperty: (name: string, value: string): void => {
        this.properties[name] = value;
      },
    },
  };

  public constructor() {
    this.root.id = 'root';
  }

  public createElement(tag: string): FakeElement {
    return new FakeElement(tag.toUpperCase(), this);
  }

  public createElementNS(_namespace: string, tag: string): FakeElement {
    return this.createElement(tag);
  }

  public getElementById(id: string): FakeElement | null {
    return id === 'root' ? this.root : (this.root.descendants().find((node) => node.id === id) ?? null);
  }

  public querySelector(selector: string): FakeElement | null {
    return this.root.querySelector(selector);
  }

  public get activeElement(): null {
    return null;
  }

  public addEventListener(): void {
    // No document-level listeners are needed by this page.
  }
}

const HEADER = {
  availability: 'ok',
  sessionId: 's1',
  title: 'A session',
  state: 'Completed',
  workflowId: 'wf',
  meta: { stageId: null, createdAt: null, updatedAt: null, isRunning: false, pendingQuestions: 0 },
};

function summary(overrides: Record<string, unknown> = {}) {
  return {
    state: 'completed',
    unknownReason: null,
    runningStage: null,
    runningSummary: null,
    blocked: [],
    quotaResetAt: null,
    pendingQuestions: 0,
    latestExecution: null,
    isRunning: false,
    ...overrides,
  };
}

function execution(overrides: Record<string, unknown> = {}) {
  return {
    id: '0001-draft--attempt-01',
    order: 1,
    stage: 'draft',
    attempt: 1,
    status: 'completed',
    decision: 'go',
    blocker: null,
    client: null,
    model: null,
    hasFailureReport: false,
    kind: null,
    createdAt: null,
    completedAt: null,
    ...overrides,
  };
}

const NO_RECOMMENDATIONS = { state: 'missing', detail: null, notes: [], count: 0 };

/** The Overview tab model of the Session page, as the host builds it. */
function pageModel(overrides: Record<string, unknown> = {}) {
  return {
    tab: 'overview',
    header: HEADER,
    overview: {
      availability: 'ok',
      sessionId: 's1',
      title: 'A session',
      state: 'Completed',
      workflowId: 'wf',
      meta: HEADER.meta,
      outputs: { rows: [], directoryError: null },
      next: { state: 'ok', detail: null, suggestions: [], recommendations: NO_RECOMMENDATIONS },
      otherChildren: [],
      source: null,
      summary: summary(),
      progress: { kind: 'empty' },
      actions: { primary: null, secondary: [] },
      nextStep: null,
      digest: null,
      ...overrides,
    },
  };
}

function load() {
  const doc = new FakeDocument();
  const windowListeners: Record<string, Handler[]> = {};
  const posted: Record<string, unknown>[] = [];
  const window = {
    scrollY: 0,
    scrollTo: (): void => undefined,
    addEventListener: (type: string, handler: Handler): void => {
      (windowListeners[type] ??= []).push(handler);
    },
  };
  class FakeResizeObserver {
    public observe(): void {
      // The page only tracks the footer height.
    }

    public disconnect(): void {
      // The page only tracks the footer height.
    }
  }
  const context = vm.createContext({
    ResizeObserver: FakeResizeObserver,
    window,
    document: doc,
    acquireVsCodeApi: () => ({
      postMessage: (message: Record<string, unknown>) => posted.push(message),
      setState: () => undefined,
    }),
  });
  const media = path.join(__dirname, '../../../media');
  for (const file of [
    'shared/utils.js',
    'shared/icons.js',
    'shared/copy.js',
    'shared/dom.js',
    'shared/components.js',
    'shared/form.js',
    'shared/page.js',
    'session/sessionCopy.js',
    'session/overviewCopy.js',
    'session/resultsCopy.js',
    'session/sessionHeader.js',
    'session/overviewProgress.js',
    'session/summary.js',
    'session/overview.js',
    'session/results.js',
    'session/session.js',
  ]) {
    vm.runInContext(readFileSync(path.join(media, file), 'utf8'), context);
  }
  let revision = 0;
  const deliver = (next: Record<string, unknown>): void => {
    revision += 1;
    for (const handler of windowListeners.message ?? []) {
      handler({ data: { type: 'model', revision, identity: { a: 1 }, model: next } });
    }
  };
  const sections = (): FakeElement[] => doc.root.descendants().filter((node) => node.className.split(' ').includes('mg-section'));
  const titles = (): string[] =>
    sections().map((section) => section.querySelector('.mg-section-title')?.textContent ?? '');
  const section = (title: string): FakeElement | undefined =>
    sections().find((candidate) => candidate.querySelector('.mg-section-title')?.textContent === title);
  const statusButtons = (): FakeElement[] =>
    (sections()[0]?.descendants() ?? []).filter((node) => node.tagName === 'BUTTON' && node.className.startsWith('mg-btn'));
  /** The Upstream section, which sits after the other sections. */
  const source = (): FakeElement | undefined => section('Upstream');
  return { doc, posted, deliver, sections, section, titles, statusButtons, source };
}

describe('Overview page', () => {
  it('draws Status first, then the results blocks in their fixed order', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'completed' }),
      actions: { primary: null, secondary: ['openTask'] },
      nextStep: { kind: 'done' },
    }));

    expect(page.titles()).toEqual(['Status', 'Outputs', 'Progress']);
    expect(page.doc.root.descendants().filter((node) => node.classList.contains('mg-empty'))).toHaveLength(2);
  });

  it('omits Status when it has no action', () => {
    const page = load();
    page.deliver(pageModel());

    expect(page.titles()).toEqual(['Outputs', 'Progress']);
  });

  it('hides Outputs and Next steps until the session is Completed', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'prepared' }),
      actions: { primary: 'start', secondary: ['openTask'] },
      outputs: { rows: [outputRow('report.md')], directoryError: null },
      next: { state: 'ok', detail: null, suggestions: [suggestion()], recommendations: NO_RECOMMENDATIONS },
    }));

    expect(page.titles()).toEqual(['Status', 'Progress']);
  });

  it('shows the Provider update, the stage only when supplied, one primary action and a framed Stop while Running', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'running', isRunning: true, runningStage: 'draft', runningSummary: 'drafting' }),
      actions: { primary: 'showLog', secondary: ['stop'] },
    }));

    const [status] = page.sections();
    expect(status?.textContent).toContain('Stage');
    expect(status?.textContent).toContain('draft');
    expect(status?.textContent).toContain('Provider update');
    expect(status?.textContent).toContain('drafting');
    expect(status?.textContent).not.toContain('Latest update');
    expect(status?.querySelector('.mg-status')).toBeNull();
    const buttons = page.statusButtons();
    expect(buttons.map((button) => button.textContent)).toEqual(['View log', 'Stop']);
    expect(buttons[0]?.className).toContain('mg-btn--primary');
    expect(buttons[1]?.className).toContain('mg-btn--secondary');
    expect(buttons.filter((button) => button.className.includes('mg-btn--primary'))).toHaveLength(1);
    // Message, details, then actions, in that order.
    const order = (status?.descendants() ?? []).map((node) => node.className.split(' ')[0]);
    expect(order.indexOf('mg-kv')).toBeGreaterThan(-1);
    expect(order.indexOf('mg-kv')).toBeLessThan(order.indexOf('mg-actions'));

    buttons[0]?.click();
    buttons[1]?.click();
    expect(page.posted.slice(-2)).toMatchObject([
      { type: 'intent', intent: 'sessionAction', action: 'showLog' },
      { type: 'intent', intent: 'sessionAction', action: 'stop' },
    ]);
  });

  it('draws the blocked reason, the recorded blocker and, without a reply target, no primary action', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({
        state: 'blocked',
        blocked: [{ executionId: '0001-draft--attempt-01', stageId: 'draft', attempt: 2, blocker: 'needs a token' }],
      }),
      actions: { primary: null, secondary: ['showLog'] },
    }));

    const [status] = page.sections();
    expect(status?.textContent).toContain('Blocked');
    expect(status?.textContent).toContain('Blocked in');
    expect(status?.textContent).toContain('draft · attempt 2');
    expect(status?.textContent).toContain('Blocker');
    expect(status?.textContent).toContain('needs a token');
    expect(page.statusButtons().map((button) => button.textContent)).toEqual(['View log']);
    expect(page.statusButtons()[0]?.className).toContain('mg-btn--secondary');
  });

  it('orders a Blocked card message, then details, then actions', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({
        state: 'blocked',
        blocked: [{ executionId: '0001-draft--attempt-01', stageId: 'draft', attempt: 1, blocker: 'needs a token' }],
      }),
      actions: { primary: null, secondary: ['showLog'] },
    }));

    const status = page.section('Status');
    const order = (status?.descendants() ?? []).map((node) => node.className.split(' ')[0]);
    const message = (status?.descendants() ?? []).findIndex((node) => node.textContent === 'The session waits on an external blocker.');
    expect(message).toBeGreaterThan(-1);
    expect(message).toBeLessThan(order.indexOf('mg-kv'));
    expect(order.indexOf('mg-kv')).toBeLessThan(order.indexOf('mg-actions'));
  });

  it('offers only Answer questions while a batch is pending', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'question', pendingQuestions: 2 }),
      actions: { primary: 'answerQuestions', secondary: [] },
    }));

    const [status] = page.sections();
    expect(status?.textContent).toContain('2 questions pending.');
    expect(page.statusButtons().map((button) => button.textContent)).toEqual(['Answer questions']);
    expect(page.statusButtons()[0]?.className).toContain('mg-btn--primary');
  });

  it('offers Continue and the secondary failure report and log for a Failed session', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'failed', latestExecution: execution({ status: 'failed', hasFailureReport: true }) }),
      actions: { primary: 'continue', secondary: ['openFailure', 'showLog'] },
    }));

    const [status] = page.sections();
    expect(status?.textContent).toContain('The last execution failed.');
    // Progress shows the latest execution and its decision, so Status does not repeat them.
    expect(status?.textContent).not.toContain('Latest execution');
    expect(status?.textContent).not.toContain('Decision');
    expect(status?.querySelector('.mg-status')).toBeNull();
    expect(page.statusButtons().map((button) => button.textContent)).toEqual([
      'Continue',
      'Open failure report',
      'View log',
    ]);
  });

  it('names each Unknown reason instead of a generic sentence', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'unknown', unknownReason: 'missing-status' }),
      actions: { primary: null, secondary: ['showLog'] },
    }));

    const [status] = page.sections();
    expect(status?.textContent).toContain('status.json is missing.');
  });

  it('shows the pending question count and a local-free quota reset time', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'running', isRunning: true, pendingQuestions: 1, quotaResetAt: Date.UTC(2026, 10, 1, 12, 34) }),
      actions: { primary: 'showLog', secondary: [] },
    }));

    const [status] = page.sections();
    expect(status?.textContent).toContain('1 question pending.');
    expect(status?.textContent).toContain('Quota resets');
    expect(status?.textContent).toContain('12:34 UTC');
  });
  const stageRow = (overrides: Record<string, unknown>) => ({
    id: 'plan',
    state: 'completed',
    attempts: 1,
    decision: null,
    history: [{ order: 1, attempt: 1, state: 'completed', decision: null, completedAt: null, ...attemptFacts() }],
    completedAt: null,
    isCurrent: false,
    ...overrides,
  });

  const attemptFacts = (overrides: Record<string, unknown> = {}) => ({
    role: null,
    model: null,
    effort: null,
    summary: null,
    createdAt: null,
    wallSeconds: null,
    costUsd: null,
    reason: null,
    retryOf: null,
    asked: false,
    answerCount: null,
    reply: null,
    ...overrides,
  });
  const attempt = (order: number, overrides: Record<string, unknown> = {}) => ({
    executionId: `000${order}-plan--attempt-0${order}`,
    order, attempt: order, state: 'completed', decision: null, completedAt: null, ...attemptFacts(), ...overrides,
  });
  const totals = (overrides: Record<string, unknown> = {}) => ({
    attempts: 0, runSeconds: null, activeSeconds: null, costUsd: null, costMissing: 0, ...overrides,
  });
  const stages = (rows: unknown[], overrides: Record<string, unknown> = {}) => ({
    kind: 'stages', rows, totals: totals(), ...overrides,
  });
  const entries = (page: ReturnType<typeof load>) =>
    page.section('Progress')?.descendants().filter((node) => node.classList.contains('mg-tl-item')) ?? [];
  const nameOf = (item: FakeElement | undefined): string | undefined => item?.querySelector('.mg-tl-name')?.textContent;
  const pillOf = (item: FakeElement | undefined) => item?.querySelector('.mg-tl-pill');
  const dotOf = (item: FakeElement | undefined) => item?.querySelector('.mg-tl-dot');
  const stateName = (item: FakeElement | undefined): string | undefined =>
    dotOf(item)?.querySelector('.mg-visually-hidden')?.textContent;
  const progressOf = (rows: unknown[], overrides: Record<string, unknown> = {}) => {
    const page = load();
    page.deliver(pageModel({ progress: stages(rows, overrides) }));
    return page;
  };
  const single = (extra: Record<string, unknown>, row: Record<string, unknown> = {}) =>
    entries(progressOf([stageRow({ history: [attempt(1, extra)], ...row })]))[0];

  it('draws Progress as an ordered timeline of rows on a rail, with no framed card', () => {
    const page = progressOf([
      stageRow({ id: 'plan' }),
      stageRow({ id: 'implement', state: 'running', isCurrent: true, history: [attempt(2, { state: 'running' })] }),
      stageRow({ id: 'review', state: 'not-run', attempts: null, history: [] }),
    ]);
    const rows = entries(page);
    expect(page.section('Progress')?.querySelector('.mg-tl')?.tagName).toBe('OL');
    expect(page.section('Progress')?.descendants().some((node) => node.classList.contains('mg-item'))).toBe(false);
    expect(rows.map(nameOf)).toEqual(['plan', 'implement', 'review']);
    expect(rows[1]?.className).toContain('mg-tl-item--info');
    expect(rows[2]?.className).toContain('mg-tl-item--muted');
    // The old metadata and answers lines are gone from the collapsed view.
    for (const old of ['.mg-tl-sub', '.mg-tl-note', '.mg-tl-head .mg-tl-meta']) {
      expect(page.section('Progress')?.querySelector(old)).toBeNull();
    }
  });

  it('shows the attempt number, the relation line and the summary, and nothing for a plain attempt', () => {
    const rows = entries(progressOf([stageRow({
      attempts: 2,
      history: [attempt(1), attempt(2, { reason: { kind: 'revise', from: { stage: 'plan', attempt: 1 } }, summary: 'All good.' })],
    })]));
    expect(rows.map((row) => row.querySelector('.mg-tl-number')?.textContent)).toEqual(['#1', '#2']);
    expect(rows[0]?.querySelector('.mg-tl-relation')).toBeNull();
    expect(rows[0]?.querySelector('.mg-tl-summary')).toBeNull();
    expect(rows[1]?.querySelector('.mg-tl-relation')?.textContent).toBe('↳ revise from plan #1');
    expect(rows[1]?.querySelector('.mg-tl-summary')?.textContent).toBe('All good.');
  });

  it('words each relation alone: answer, revise, routed and retry', () => {
    const rows = entries(progressOf([stageRow({
      history: [
        attempt(1),
        attempt(2, { reason: { kind: 'answer' } }),
        attempt(3, { reason: { kind: 'revise', from: { stage: 'review_work', attempt: 1 } } }),
        attempt(4, { reason: { kind: 'routed', from: { stage: 'review_work', attempt: 2 } } }),
        attempt(5, { retryOf: { stage: 'plan', attempt: 4 } }),
      ],
    })]));
    expect(rows.map((row) => row.querySelector('.mg-tl-relation')?.textContent ?? null)).toEqual([
      null,
      '↳ after your answer',
      '↳ revise from review_work #1',
      '↳ routed from review_work #2',
      '↳ retry of plan #4',
    ]);
    expect(rows[1]?.textContent).not.toContain('retry of');
    expect(rows[4]?.textContent).not.toContain('after your answer');
  });

  describe('states', () => {
    interface Expected { tone: string; shape: string; pill: string | null; pillTone?: string; name: string }
    const cases: [string, Record<string, unknown>, Expected][] = [
      ['completed, no decision', {}, { tone: 'ok', shape: 'solid', pill: null, name: 'Completed' }],
      ['asked', { asked: true, decision: 'revise' }, { tone: 'warn', shape: 'hollow', pill: 'Asked', pillTone: 'warn', name: 'Asked a question' }],
      ['revise', { decision: 'revise' }, { tone: 'warn', shape: 'solid', pill: 'Revise', pillTone: 'warn', name: 'Completed' }],
      ['approved', { decision: 'approved' }, { tone: 'ok', shape: 'solid', pill: 'Approved', pillTone: 'ok', name: 'Completed' }],
      ['approved with comments', { decision: 'approved-with-comments' }, { tone: 'ok', shape: 'solid', pill: 'Approved with comments', pillTone: 'ok', name: 'Completed' }],
      ['other decision', { decision: 'go' }, { tone: 'ok', shape: 'solid', pill: 'go', pillTone: 'muted', name: 'Completed' }],
      ['failed', { state: 'failed' }, { tone: 'error', shape: 'solid', pill: 'Failed', pillTone: 'error', name: 'Failed' }],
      ['stopped', { state: 'stopped' }, { tone: 'muted', shape: 'solid', pill: 'Paused', pillTone: 'muted', name: 'Stopped' }],
      ['cancelled', { state: 'cancelled' }, { tone: 'muted', shape: 'solid', pill: 'Paused', pillTone: 'muted', name: 'Cancelled' }],
      ['blocked', { state: 'blocked' }, { tone: 'error', shape: 'dashed', pill: 'Blocked', pillTone: 'error', name: 'Blocked' }],
      ['running', { state: 'running' }, { tone: 'info', shape: 'solid', pill: 'Running', pillTone: 'info', name: 'Running' }],
      ['unknown', { state: 'unknown' }, { tone: 'muted', shape: 'solid', pill: 'Unknown', pillTone: 'muted', name: 'Unknown' }],
      ['skipped execution', { state: 'skipped' }, { tone: 'muted', shape: 'solid', pill: 'Unknown', pillTone: 'muted', name: 'Skipped' }],
    ];
    it.each(cases)('draws %s with its dot shape, pill and accessible state name', (_label, extra, expected) => {
      const row = single(extra);
      expect(dotOf(row)?.className).toBe(`mg-tl-dot mg-tl-dot--${expected.tone} mg-tl-dot--${expected.shape}`);
      expect(stateName(row)).toBe(expected.name);
      if (expected.pill === null) expect(pillOf(row)).toBeNull();
      else {
        expect(pillOf(row)?.textContent).toBe(expected.pill);
        expect(pillOf(row)?.className).toContain(`mg-tl-pill--${expected.pillTone}`);
      }
    });

    it('shows a decision that collides with a state label or an inherited key verbatim in the neutral pill', () => {
      for (const decision of ['blocked', 'constructor', '__proto__', 'toString', 'asked', 'Approved']) {
        const row = single({ decision });
        expect(pillOf(row)?.textContent, decision).toBe(decision);
        expect(pillOf(row)?.className, decision).toContain('mg-tl-pill--muted');
        expect(stateName(row), decision).toBe('Completed');
      }
    });

    it('softens the failed pill, names stopped and cancelled in the Paused tooltip, and keeps the not-run row static', () => {
      expect(pillOf(single({ state: 'failed' }))?.className).toContain('mg-tl-pill--soft');
      expect(pillOf(single({ state: 'stopped' }))?.attrs['data-tip']).toBe('Stopped');
      expect(pillOf(single({ state: 'cancelled' }))?.attrs['data-tip']).toBe('Cancelled');
      const [notRun] = entries(progressOf([stageRow({ id: 'review', state: 'not-run', attempts: null, history: [] })]));
      expect(dotOf(notRun)?.className).toBe('mg-tl-dot mg-tl-dot--muted mg-tl-dot--hollow');
      expect(pillOf(notRun)).toBeNull();
      expect(notRun?.querySelector('.mg-tl-duration-text')?.textContent).toBe('—');
      expect(notRun?.descendants().some((node) => node.tagName === 'BUTTON' || node.tagName === 'DL')).toBe(false);
      // A stage with only skipped executions is the same static not-run style.
      const [skipped] = entries(progressOf([stageRow({ id: 'x', state: 'skipped', attempts: 3, history: [] })]));
      expect(dotOf(skipped)?.className).toContain('mg-tl-dot--hollow');
      expect(stateName(skipped)).toBe('Skipped');
    });

    it('puts the state name and the times in the dot tooltip', () => {
      const row = single({ state: 'blocked', createdAt: '2026-11-01T10:00:00.000Z', completedAt: '2026-11-01T10:05:00.000Z' });
      const tip = dotOf(row)?.attrs['data-tip'] ?? '';
      expect(tip).toContain('Blocked');
      expect(tip).toContain('started ');
      expect(tip).toContain('finished ');
    });
  });

  describe('header', () => {
    const noteOf = (progress: Record<string, unknown>) => {
      const page = load();
      page.deliver(pageModel({ progress }));
      return page.section('Progress')?.querySelector('.mg-section-note');
    };

    it('reads N attempts · time · $cost, with the active time and the partial cost in tooltips', () => {
      const note = noteOf(stages([stageRow({})], {
        totals: totals({ attempts: 2, runSeconds: 282, activeSeconds: 1458, costUsd: 0.094, costMissing: 1 }),
      }));
      expect(note?.textContent).toBe('2 attempts · 4m 42s · $0.09');
      const tips = (note?.descendants() ?? []).filter((node) => node.attrs['data-tip']).map((node) => node.attrs['data-tip']);
      expect(tips).toEqual(['Total run time of the attempts · Active 24m 18s', 'Excludes 1 attempt without cost data']);
      expect(note?.textContent).not.toContain('+');
    });

    it('omits the unknown parts, keeps a plain tooltip without active time and none without a missing cost', () => {
      const note = noteOf(stages([stageRow({})], { totals: totals({ attempts: 1, runSeconds: 90, costUsd: 2.281 }) }));
      expect(note?.textContent).toBe('1 attempt · 1m 30s · $2.28');
      const tips = (note?.descendants() ?? []).filter((node) => node.attrs['data-tip']).map((node) => node.attrs['data-tip']);
      expect(tips).toEqual(['Total run time of the attempts']);
      expect(noteOf(stages([stageRow({})], { totals: totals({ attempts: 1 }) }))?.textContent).toBe('1 attempt');
    });

    it('keeps the explanatory note when nothing is known, for stages and for a role session', () => {
      expect(noteOf(stages([]))?.textContent).toBe('Every attempt, in the order it ran.');
      expect(noteOf({ kind: 'executions', rows: [], totals: totals() })?.textContent).toBe('Executions of this role session.');
    });
  });

  describe('duration', () => {
    it('scales each bar to the longest row and draws a placeholder without a duration', () => {
      const rows = entries(progressOf([stageRow({
        history: [attempt(1, { wallSeconds: 50 }), attempt(2, { wallSeconds: 200 }), attempt(3)],
      })]));
      expect(rows.map((row) => row.querySelector('.mg-tl-duration-text')?.textContent)).toEqual(['50s', '3m 20s', '—']);
      expect(rows.map((row) => row.querySelector('.mg-tl-bar-fill')?.style.values['--mg-tl-ratio'] ?? null)).toEqual(['0.25', '1', null]);
    });
  });

  describe('detail', () => {
    const detailOf = (extra: Record<string, unknown>): string[] => {
      const row = single(extra);
      return (row?.querySelector('.mg-tl-detail')?.descendants() ?? []).filter((node) => node.tagName === 'DT' || node.tagName === 'DD').map((node) => node.textContent);
    };

    it('shows Role, Model and Cost, with placeholders for a missing model and cost', () => {
      expect(detailOf({ role: 'planner', model: 'sonnet', effort: 'high', costUsd: 0.5 }))
        .toEqual(['Role', 'planner', 'Model', 'sonnet · high', 'Cost', '$0.50']);
      expect(detailOf({})).toEqual(['Model', '—', 'Cost', '—']);
      expect(detailOf({ model: 'sonnet' })).toEqual(['Model', 'sonnet', 'Cost', '—']);
    });

    it('shows Answers only on an asking attempt with at least one answer, and the reply with its attribution', () => {
      expect(detailOf({ asked: true, answerCount: 7 })).toEqual(['Model', '—', 'Cost', '—', 'Answers', '7 answers']);
      expect(detailOf({ asked: true, answerCount: 1 })).toContain('1 answer');
      expect(detailOf({ asked: true, answerCount: null })).not.toContain('Answers');
      expect(detailOf({ reply: { text: 'go on', origin: 'human' } })).toEqual(['Model', '—', 'Cost', '—', 'Reply', 'go on']);
      expect(detailOf({ reply: { text: 'go on', origin: 'cut_off' } }))
        .toEqual(['Model', '—', 'Cost', '—', 'Cut-off reply written by Migent', 'go on']);
    });

    it('keeps the collapsed row free of cost, model, answers and raw JSON, and renders text as text', () => {
      const row = single({ model: 'sonnet', costUsd: null, asked: true, answerCount: 2, summary: '<b>hi</b>', reply: { text: '{"a":1}', origin: 'human' } });
      const collapsed = row?.querySelector('.mg-tl-row')?.textContent ?? '';
      for (const old of ['no cost record', '$+', 'Your answers', '{', 'sonnet']) expect(collapsed).not.toContain(old);
      expect(row?.querySelector('.mg-tl-summary')?.textContent).toBe('<b>hi</b>');
      expect(row?.descendants().some((node) => node.tagName === 'B')).toBe(false);
    });
  });

  describe('accessible name', () => {
    const buttonOf = (extra: Record<string, unknown>) => single(extra)?.querySelector('.mg-tl-row');
    const describedBy = (page: FakeElement | undefined, id: string) =>
      page?.descendants().find((node) => node.id === id)?.textContent;

    it('names the button from the stage, number, pill or state and duration, not from the summary', () => {
      const withPill = buttonOf({ decision: 'approved', wallSeconds: 62, summary: 'A long summary.' });
      expect(withPill?.attrs['aria-label']).toBe('plan #1, Approved, 1m 2s');
      const noPill = buttonOf({});
      expect(noPill?.attrs['aria-label']).toBe('plan #1, Completed');
      expect(buttonOf({ state: 'stopped', wallSeconds: 5 })?.attrs['aria-label']).toBe('plan #1, Paused, 5s');
    });

    it('describes the button with the relation, the summary and a state the pill does not name', () => {
      const row = single({ state: 'cancelled', summary: 'Stopped early.', reason: { kind: 'answer' } });
      const button = row?.querySelector('.mg-tl-row');
      const ids = (button?.attrs['aria-describedby'] ?? '').split(' ');
      expect(ids.map((id) => describedBy(row, id))).toEqual(['Cancelled', '↳ after your answer', 'Stopped early.']);
      // A state the pill already says is not repeated.
      const failed = single({ state: 'failed' })?.querySelector('.mg-tl-row');
      expect(failed?.attrs['aria-describedby']).toBeUndefined();
    });
  });

  describe('expansion identity', () => {
    it('keeps the same execution open when a repost switches between the stage and execution views', () => {
      const page = load();
      const id = '0001-plan--attempt-01';
      page.deliver(pageModel({ progress: stages([stageRow({ history: [attempt(1, { executionId: id, role: 'planner' })] })]) }));
      const button = () => entries(page)[0]?.querySelector('.mg-tl-row');
      button()?.click();
      expect(button()?.attrs['aria-expanded']).toBe('true');
      page.deliver(pageModel({
        progress: {
          kind: 'executions',
          totals: totals(),
          rows: [{ executionId: id, stage: 'plan', attempt: 1, state: 'completed', decision: null, completedAt: null, isCurrent: false, ...attemptFacts({ role: 'planner' }) }],
        },
      }));
      expect(button()?.attrs['aria-expanded']).toBe('true');
    });

    it('does not share expansion between two executions with the same stage, attempt and order', () => {
      const page = load();
      page.deliver(pageModel({
        progress: stages([stageRow({
          history: [
            attempt(1, { executionId: '0001-plan--attempt-01', role: 'a' }),
            attempt(1, { executionId: '0001-plan--attempt-01-b', role: 'b' }),
          ],
        })]),
      }));
      const buttons = () => entries(page).map((row) => row.querySelector('.mg-tl-row'));
      buttons()[0]?.click();
      expect(buttons().map((button) => button?.attrs['aria-expanded'])).toEqual(['true', 'false']);
    });
  });

  it('toggles a row and keeps it open after the model is posted again', () => {
    const page = progressOf([stageRow({ history: [attempt(1, { role: 'planner' })] })]);
    const button = () => entries(page)[0]?.querySelector('.mg-tl-row');
    expect(button()?.tagName).toBe('BUTTON');
    expect(button()?.attrs['aria-expanded']).toBe('false');
    button()?.click();
    expect(button()?.attrs['aria-expanded']).toBe('true');
    page.deliver(pageModel({ progress: stages([stageRow({ history: [attempt(1, { role: 'planner' })] })]) }));
    expect(button()?.attrs['aria-expanded']).toBe('true');
    expect(entries(page)[0]?.querySelector('.mg-tl-detail')?.hidden).toBe(false);
  });

  it('orders attempts of every stage by when they ran, then the stages that never ran', () => {
    const rows = entries(progressOf([
      stageRow({ id: 'implement', attempts: 2, history: [attempt(1), attempt(3)] }),
      stageRow({ id: 'review', attempts: 2, history: [attempt(2), attempt(4)] }),
      stageRow({ id: 'pr', state: 'not-run', attempts: null, history: [] }),
    ]));
    expect(rows.map((row) => nameOf(row) + ' ' + (row.querySelector('.mg-tl-number')?.textContent ?? '')))
      .toEqual(['implement #1', 'review #2', 'implement #3', 'review #4', 'pr ']);
  });

  it('lists the execution turns of a role session as the same timeline', () => {
    const page = load();
    page.deliver(pageModel({
      progress: {
        kind: 'executions',
        totals: totals({ attempts: 2 }),
        rows: [
          { executionId: '0001-review--attempt-01', stage: 'review', attempt: 1, state: 'completed', decision: 'approved', completedAt: null, isCurrent: false, ...attemptFacts({ model: 'claude-opus-5-5', effort: 'high', wallSeconds: 75, role: 'reviewer' }) },
          { executionId: '0002-review--attempt-02', stage: 'review', attempt: 2, state: 'failed', decision: null, completedAt: null, isCurrent: true, ...attemptFacts({ summary: 'handoff file invalid' }) },
        ],
      },
    }));
    const rows = entries(page);
    expect(rows.map(nameOf)).toEqual(['review', 'review']);
    expect(pillOf(rows[0])?.textContent).toBe('Approved');
    expect(rows[0]?.querySelector('.mg-tl-duration-text')?.textContent).toBe('1m 15s');
    expect(rows[1]?.className).toContain('mg-tl-item--info');
    expect(pillOf(rows[1])?.textContent).toBe('Failed');
    expect(rows[1]?.querySelector('.mg-tl-summary')?.textContent).toBe('handoff file invalid');
    expect(page.section('Progress')?.querySelector('.mg-card-stack')).toBeNull();
  });

  it('shows one empty notice when there is no progress to list', () => {
    const page = load();
    page.deliver(pageModel({ progress: { kind: 'empty' } }));

    const progress = page.section('Progress');
    expect(progress?.descendants().filter((node) => node.classList.contains('mg-empty'))).toHaveLength(1);
    expect(progress?.textContent).toContain('No stages or executions to list.');
    expect(progress?.querySelector('.mg-card-stack')).toBeNull();
  });
  const suggestion = (overrides: Record<string, unknown> = {}) => ({
    workflow: 'next-wf',
    task: 'Go',
    declared: true,
    target: 'available',
    launch: { state: 'ready' },
    children: [],
    artifacts: [],
    recommendedBy: [],
    ...overrides,
  });

  const SOURCE_MODEL = {
    sessionId: 'source',
    title: 'Source',
    availability: 'retained',
    provenance: {
      state: 'ok',
      artifacts: [{
        name: 'a.md',
        output: 'report.md',
        path: 'handoff/1/a.md',
        localState: 'ok',
        sha256: 'abc',
        sourcePath: 'C:/x/a.md',
      }],
    },
  };

  const outputRow = (key: string, overrides: Record<string, unknown> = {}) => ({
    key,
    label: key,
    path: 'outputs/' + key,
    state: 'ok',
    stage: null,
    attempt: null,
    publishedAt: null,
    ...overrides,
  });

  it('renders Status, Outputs, Next steps and Progress in that order, then Upstream', () => {
    const page = load();
    page.deliver(pageModel({
      summary: summary({ state: 'completed' }),
      actions: { primary: null, secondary: ['openTask'] },
      nextStep: { kind: 'run', workflow: 'next-wf' },
      outputs: { rows: [outputRow('report.md')], directoryError: null },
      next: { state: 'ok', detail: null, suggestions: [suggestion()], recommendations: NO_RECOMMENDATIONS },
      source: SOURCE_MODEL,
    }));

    expect(page.titles()).toEqual([
      'Status',
      'Outputs',
      'Next steps',
      'Progress',
      'Upstream',
    ]);
    const stack = page.doc.root.descendants().find((node) => node.children.includes(page.sections()[0] as FakeElement));
    expect(stack?.children.at(-1)).toBe(page.source());
    expect(page.section('Outputs')?.querySelector('.mg-empty')).toBeNull();
  });

  describe('Summary', () => {
    const digest = (overrides: Record<string, unknown> = {}) => ({
      stale: false,
      pluginOff: false,
      blocks: [
        { type: 'heading', level: 1, children: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', children: [{ type: 'text', text: '<b>raw</b> ' }, { type: 'link', href: 'http://e.x', children: [{ type: 'text', text: 'go' }] }] },
        { type: 'list', ordered: true, start: 3, items: [[{ type: 'paragraph', children: [{ type: 'text', text: 'one' }] }]] },
        { type: 'code', text: '| a |', info: '' },
        { type: 'mystery' },
      ],
      ...overrides,
    });

    it('renders right after Status, with links as titled spans and no markup', () => {
      const page = load();
      page.deliver(pageModel({ digest: digest(), actions: { primary: null, secondary: ['openTask'] }, nextStep: { kind: 'done' } }));
      expect(page.titles().slice(0, 2)).toEqual(['Status', 'Summary']);
      const node = page.section('Summary');
      const all = node?.descendants() ?? [];
      expect(all.some((child) => child.tagName === 'A')).toBe(false);
      expect(all.find((child) => child.className.includes('summary-link'))?.attrs.title).toBe('http://e.x');
      expect(all.find((child) => child.tagName === 'OL')?.attrs.start).toBe('3');
      expect(all.find((child) => child.tagName === 'PRE')?.textContent).toBe('| a |');
      expect(node?.textContent).toContain('<b>raw</b>');
      expect(all.some((child) => child.tagName === 'B')).toBe(false);
    });

    it('shows the Stale and plugin-off notes only when set', () => {
      const page = load();
      page.deliver(pageModel({ digest: digest() }));
      expect(page.section('Summary')?.textContent).not.toContain('changed after');
      expect(page.section('Summary')?.textContent).not.toContain('plugin is off');
      page.deliver(pageModel({ digest: digest({ stale: true }) }));
      expect(page.section('Summary')?.textContent).toContain('The session changed after this summary was written.');
      page.deliver(pageModel({ digest: digest({ pluginOff: true }) }));
      expect(page.section('Summary')?.textContent).toContain('The summarizer plugin is off, so this summary will not update.');
    });

    it('omits the section without a digest', () => {
      const page = load();
      page.deliver(pageModel({ digest: null }));
      expect(page.titles()).not.toContain('Summary');
    });
  });

  it('shows a count chip only for two or more items', () => {
    const page = load();
    const chip = (title: string) => page.section(title)?.querySelector('.mg-chip');
    page.deliver(pageModel({ outputs: { rows: [outputRow('a.md')], directoryError: null } }));
    expect(chip('Outputs')).toBeNull();
    page.deliver(pageModel({ outputs: { rows: [outputRow('a.md'), outputRow('b.md')], directoryError: null } }));
    expect(chip('Outputs')?.textContent).toBe('2');
  });

  it('shows no Next steps section without a suggestion, and a warn banner with Open next.json when the file is unusable', () => {
    const empty = load();
    empty.deliver(pageModel({ next: { state: 'missing', detail: null, suggestions: [], recommendations: NO_RECOMMENDATIONS } }));
    expect(empty.titles()).not.toContain('Next steps');

    const invalid = load();
    invalid.deliver(pageModel({ next: { state: 'invalid', detail: 'bad', suggestions: [], recommendations: NO_RECOMMENDATIONS } }));
    const section = invalid.section('Next steps');
    const banner = section?.descendants().find((node) => node.classList.contains('mg-banner'));
    expect(banner?.classList.contains('mg-banner--warn')).toBe(true);
    expect(banner?.textContent).toContain('Next steps are invalid');
    expect(banner?.textContent).toContain('bad');
    expect(banner?.textContent).toContain('Open next.json');
  });

  it('draws each next step as a clickable card that runs it, with the sessions that already ran it under the card', () => {
    const links = (host: ReturnType<typeof load>) =>
      (host.section('Next steps')?.descendants() ?? []).filter((node) => node.classList.contains('ov-step-head--link') || node.classList.contains('mg-item-link'));
    const page = load();
    page.deliver(pageModel({ next: { state: 'ok', detail: null, suggestions: [suggestion()], recommendations: NO_RECOMMENDATIONS } }));
    const [card] = links(page);
    expect(card?.textContent).toContain('next-wf');
    expect(card?.textContent).toContain('Go');
    expect(card?.textContent).toContain('Run');
    card?.click();
    expect(page.posted.at(-1)).toMatchObject({ type: 'intent', intent: 'openNextStep', workflow: 'next-wf' });

    const ran = load();
    ran.deliver(pageModel({
      next: {
        state: 'ok',
        detail: null,
        suggestions: [suggestion({
          children: [
            { sessionId: 'c2', title: 'Newest', state: 'Completed', stageId: 'ack', createdAt: null },
            { sessionId: 'c1', title: 'Older', state: 'Completed', stageId: null, createdAt: null },
          ],
        })],
        recommendations: NO_RECOMMENDATIONS,
      },
    }));
    const section = ran.section('Next steps');
    const [step] = links(ran);
    const [newest, older] = (section?.descendants() ?? []).filter((node) => node.classList.contains('ov-step-row'));
    expect(step?.textContent).toContain('next-wf');
    // The sessions are flat lines inside the step's card, never framed cards of their own.
    expect((section?.descendants() ?? []).some((node) => node.classList.contains('mg-item'))).toBe(false);
    expect(ran.section('Next steps')?.textContent).toContain('Already ran · 2');
    expect(newest?.textContent).toContain('Newest');
    expect(newest?.textContent).toContain('c2');
    expect(older?.textContent).toContain('Older');
    newest?.click();
    expect(ran.posted.at(-1)).toMatchObject({ intent: 'openSession', sessionId: 'c2' });
  });

  it('shows a blocked step with its reason chip; only an invalid or duplicate target is clickable, opening its workflow', () => {
    const cases: [Record<string, unknown>, string, boolean][] = [
      [{ declared: false, launch: { state: 'blocked', reason: 'notDeclared' } }, 'not declared', false],
      [{ declared: null, launch: { state: 'blocked', reason: 'declarationUnreadable' } }, 'declaration unreadable', false],
      [{ target: 'not-found', launch: { state: 'blocked', reason: 'targetNotFound' } }, 'target not found', false],
      [{ target: 'invalid', launch: { state: 'blocked', reason: 'targetInvalid' } }, 'target invalid', true],
      [{ target: 'duplicate', launch: { state: 'blocked', reason: 'targetDuplicate' } }, 'target duplicate', true],
    ];
    for (const [overrides, chip, clickable] of cases) {
      const page = load();
      page.deliver(pageModel({ next: { state: 'ok', detail: null, suggestions: [suggestion(overrides)], recommendations: NO_RECOMMENDATIONS } }));
      const next = page.section('Next steps');
      expect(next?.textContent, chip).toContain(chip);
      const link = next?.descendants().find((node) => node.classList.contains('ov-step-head--link'));
      expect(Boolean(link), chip).toBe(clickable);
      link?.click();
      if (clickable) expect(page.posted.at(-1)).toMatchObject({ intent: 'openTargetWorkflow', workflow: 'next-wf' });
    }
  });

  describe('recommendations in Next steps', () => {
    const recommendations = (overrides: Record<string, unknown>) => ({
      state: 'ok',
      detail: null,
      notes: [],
      count: 1,
      ...overrides,
    });
    const nextWith = (suggestions: unknown[], overrides: Record<string, unknown>, state = 'ok') => ({
      next: { state, detail: null, suggestions, recommendations: recommendations(overrides) },
    });

    it('marks the one recommended card with a chip, hides the reasons since nothing is left to choose, and keeps the card action', () => {
      const page = load();
      page.deliver(
        pageModel(
          nextWith([suggestion({ recommendedBy: [{ stageId: 'design', reason: 'Ready to plan' }] }), suggestion({ workflow: 'other' })], {}),
        ),
      );
      const next = page.section('Next steps');
      expect(next?.textContent).toContain('Recommended');
      expect(next?.textContent).not.toContain('Ready to plan');
      expect(next?.textContent).not.toContain('Why');
      expect(next?.textContent?.split('Recommended').length).toBe(2);
      const cards = (next?.descendants() ?? []).filter((node) => node.classList.contains('ov-step-head--link'));
      expect(cards).toHaveLength(2);
      cards[0]?.click();
      expect(page.posted.at(-1)).toMatchObject({ intent: 'openNextStep', workflow: 'next-wf' });
    });

    it('lists an abstention, a warning and an unmatched workflow as note lines, the warning in the warn tone', () => {
      const page = load();
      page.deliver(
        pageModel(
          nextWith([suggestion()], {
            count: 3,
            notes: [
              { stageId: 'a', workflow: null, reason: 'nothing to run', warning: null },
              { stageId: 'b', workflow: 'next-wf', reason: 'go', warning: 'not in downstream' },
              { stageId: 'c', workflow: 'elsewhere', reason: 'maybe', warning: null },
            ],
          }),
        ),
      );
      const lines = (page.section('Next steps')?.descendants() ?? []).filter((node) => node.classList.contains('mg-alert'));
      expect(lines.map((node) => node.textContent)).toEqual([
        'a: no recommendation — nothing to run',
        'b: next-wf — go (not in downstream)',
        'c: elsewhere — maybe',
      ]);
      expect(lines.map((node) => node.classList.contains('mg-warn'))).toEqual([false, true, false]);
    });

    it('shows the section with recommendations alone, as in a running session', () => {
      const page = load();
      page.deliver(
        pageModel(
          nextWith([], { notes: [{ stageId: 'a', workflow: 'w', reason: 'r', warning: null }] }, 'missing'),
        ),
      );
      expect(page.section('Next steps')?.textContent).toContain('a: w — r');
    });

    it('shows nothing extra for a missing file and one warning line for an unusable one', () => {
      const missing = load();
      missing.deliver(pageModel(nextWith([], { state: 'missing', count: 0 }, 'missing')));
      expect(missing.titles()).not.toContain('Next steps');

      const page = load();
      page.deliver(pageModel(nextWith([suggestion()], { state: 'invalid', detail: 'bad json', count: 0 })));
      const lines = (page.section('Next steps')?.descendants() ?? []).filter((node) => node.classList.contains('mg-alert'));
      expect(lines.map((node) => node.textContent)).toEqual(['Recommendations are invalid (bad json)']);
      expect(lines[0]?.classList.contains('mg-warn')).toBe(true);
      expect((page.section('Next steps')?.descendants() ?? []).filter((node) => node.classList.contains('ov-step-head--link'))).toHaveLength(1);
    });
  });

  it('puts the next action in Status as a line, never a run button', () => {
    const withLog = { actions: { primary: null, secondary: ['showLog'] } };
    const run = load();
    run.deliver(pageModel({ ...withLog, nextStep: { kind: 'run', workflow: 'next-wf' } }));
    expect(run.statusButtons().map((node) => node.textContent)).not.toContain('Run');

    expect(run.section('Status')?.textContent).toContain('A next step can run. Start it under Next steps.');
    expect(run.section('Status')?.textContent).not.toContain('No action is available.');

    const lines: [Record<string, unknown>, string][] = [
      [{ kind: 'choose', count: 2 }, '2 next steps can run. Pick one under Next steps.'],
      [{ kind: 'blocked', count: 1 }, 'The next steps are blocked. See Next steps for each reason.'],
      [{ kind: 'done' }, 'Nothing left to run.'],
    ];
    for (const [nextStep, line] of lines) {
      const page = load();
      page.deliver(pageModel({ ...withLog, nextStep }));
      expect(page.section('Status')?.textContent).toContain(line);
      expect(page.statusButtons().map((node) => node.textContent)).toEqual(['View log']);
    }
  });

  it('draws no in-card badge or note, and no Status when a state has no action', () => {
    const page = load();
    page.deliver(pageModel({ summary: summary({ state: 'cancelled' }) }));
    expect(page.section('Status')).toBeUndefined();

    const withAction = load();
    withAction.deliver(pageModel({ summary: summary({ state: 'stopped' }), actions: { primary: 'continue', secondary: [] } }));
    expect(withAction.section('Status')?.textContent).toBe('StatusContinue');
  });

  it('lists a child no step claims under Next steps, clamps its task, shows its facts, and sends openSession from the whole row', () => {
    const page = load();
    const task =
      'A child task that is much longer than two lines so the item head cannot show all of it without a clamp.';
    page.deliver(pageModel({
      otherChildren: [{ sessionId: 'c1', title: 'Child', state: 'Running', task, workflowId: null, stageId: 'draft', createdAt: '2026-11-01T10:00:00.000Z' }],
    }));

    const children = page.section('Next steps');
    const title = children?.querySelector('.mg-item-title');
    expect(title?.className).toContain('mg-item-title--clamp-2');
    expect(title?.textContent).toBe(task);
    const link = children?.querySelector('.mg-item-link');
    expect(link?.attrs['aria-label']).toContain(task);
    expect(link?.textContent).toContain('c1');
    expect(link?.textContent).toContain('draft');
    expect(link?.textContent).toContain('Running');
    expect((link?.children.at(-1) as FakeElement).className).toBe('mg-item-afford');
    expect(children?.descendants().filter((node) => node.tagName === 'BUTTON')).toHaveLength(1);
    expect(children?.textContent).toContain('Other child sessions');
    link?.click();
    expect(page.posted.at(-1)).toMatchObject({ intent: 'openSession', sessionId: 'c1' });
  });

  it('shows the recommended steps first, the rest under Other options, and no Child sessions section', () => {
    const page = load();
    page.deliver(pageModel({
      next: {
        state: 'ok',
        detail: null,
        suggestions: [
          suggestion({ workflow: 'product' }),
          suggestion({ workflow: 'design', recommendedBy: [{ stageId: 'triage', reason: 'Needs a structural decision.' }] }),
        ],
        recommendations: NO_RECOMMENDATIONS,
      },
    }));
    const section = page.section('Next steps');
    const names = (section?.descendants() ?? []).filter((node) => node.classList.contains('ov-step-title')).map((node) => node.textContent);
    expect(names).toEqual(['design', 'product']);
    expect(section?.textContent).toContain('Other options');
    expect(page.section('Child sessions')).toBeUndefined();
  });

  it('shows Why with each stage and its reason only when two or more steps are recommended', () => {
    const page = load();
    page.deliver(pageModel({
      next: {
        state: 'ok',
        detail: null,
        suggestions: [
          suggestion({ workflow: 'pr', recommendedBy: [{ stageId: 'implement', reason: 'Done and approved.' }, { stageId: 'review_work', reason: 'Scope approved.' }] }),
          suggestion({ workflow: 'design', recommendedBy: [{ stageId: 'triage', reason: 'Needs a structural decision.' }] }),
        ],
        recommendations: NO_RECOMMENDATIONS,
      },
    }));
    const section = page.section('Next steps');
    const tags = (section?.descendants() ?? []).filter((node) => node.classList.contains('ov-step-tag')).map((node) => node.textContent);
    expect(tags).toEqual(['implement', 'review_work', 'triage']);
    expect(section?.textContent).toContain('Done and approved.');
    expect(section?.textContent?.split('Why').length).toBe(3);
  });

  const cls = (node: FakeElement, name: string): boolean => node.classList.contains(name);

  it('shows the source session as one Upstream card: the session row and each file with its path as a link and a Ready chip, no hash, source path or output', () => {
    const page = load();
    page.deliver(pageModel({ source: { ...SOURCE_MODEL, sessionId: '00000000-0000-4000-8000-0000000000b1' } }));

    const upstream = page.source();
    const all = upstream?.descendants() ?? [];
    expect(all.filter((node) => cls(node, 'ov-up'))).toHaveLength(1);
    expect(all.find((node) => cls(node, 'ov-up-title'))?.textContent).toBe('Source');
    expect(upstream?.textContent).toContain('Upstream session');
    expect(upstream?.textContent).toContain('Handed-over files');
    expect(all.find((node) => cls(node, 'ov-up-kind'))?.textContent).toBe('A.md');
    expect(all.find((node) => cls(node, 'mg-chip--ok'))?.textContent).toBe('Ready');
    expect(upstream?.textContent).not.toContain('abc');
    expect(upstream?.textContent).not.toContain('C:/x/a.md');
    expect(upstream?.textContent).not.toContain('← output');
    expect(all.some((node) => cls(node, 'ov-up--warn'))).toBe(false);

    all.find((node) => cls(node, 'ov-up-link'))?.click();
    expect(page.posted.at(-1)).toMatchObject({ intent: 'openSession', sessionId: '00000000-0000-4000-8000-0000000000b1' });
    all.find((node) => cls(node, 'ov-up-path'))?.click();
    expect(page.posted.at(-1)).toMatchObject({ intent: 'openHandoffFile', name: 'a.md' });
  });

  it('reads an input name as a label', () => {
    const page = load();
    const artifact = { ...SOURCE_MODEL.provenance.artifacts[0], name: 'design_comment' };
    page.deliver(pageModel({ source: { ...SOURCE_MODEL, provenance: { state: 'ok', artifacts: [artifact] } } }));
    expect(page.source()?.textContent).toContain('Design comment');
  });

  it.each(['hidden', 'missing'] as const)('shows a %s upstream as a plain row with a Not retained chip, its reason and a warning edge', (availability) => {
    const page = load();
    page.deliver(pageModel({ source: { ...SOURCE_MODEL, availability, provenance: { state: 'none' } } }));
    const from = page.source();
    const all = from?.descendants() ?? [];
    expect(all.some((node) => cls(node, 'ov-up-link'))).toBe(false);
    expect(all.some((node) => cls(node, 'ov-up--warn'))).toBe(true);
    expect(from?.textContent).toContain('Not retained');
    expect(from?.textContent).toContain(
      availability === 'hidden' ? 'Show more in the Sessions view to load the source.' : 'The source session was not found.',
    );
  });

  it('marks a file whose local copy cannot be opened with a warning chip and a disabled path', () => {
    const page = load();
    const artifact = { ...SOURCE_MODEL.provenance.artifacts[0], localState: 'missing' };
    page.deliver(pageModel({ source: { ...SOURCE_MODEL, provenance: { state: 'ok', artifacts: [artifact] } } }));
    const from = page.source();
    const all = from?.descendants() ?? [];
    expect(from?.textContent).toContain('local copy missing');
    expect(all.find((node) => cls(node, 'ov-up-path'))?.attrs.disabled ?? (all.find((node) => cls(node, 'ov-up-path')) as unknown as { disabled: boolean }).disabled).toBeTruthy();
    expect(all.some((node) => cls(node, 'ov-up--warn'))).toBe(true);
  });

  it('keeps an output path as a mono segment only when it adds information, and shows who published it', () => {
    const page = load();
    page.deliver(pageModel({
      outputs: {
        rows: [
          outputRow('report', { path: 'outputs/report.md', stage: 'draft', attempt: 2, publishedAt: '2026-11-01T10:00:00.000Z' }),
          outputRow('plan', { path: 'elsewhere/plan.md' }),
        ],
        directoryError: null,
      },
    }));
    const all = page.section('Outputs')?.descendants() ?? [];
    const paths = all.filter((node) => node.classList.contains('ov-up-path'));
    expect(paths.map((node) => node.textContent)).toEqual(['outputs/report.md', 'elsewhere/plan.md']);
    paths[0]?.click();
    expect(page.posted.at(-1)).toMatchObject({ intent: 'openOutput', name: 'report', mode: 'source' });
    const opens = all.filter((node) => node.classList.contains('ov-up-open'));
    expect(opens.map((node) => node.textContent)).toEqual(['Preview', 'Preview']);
    opens[0]?.click();
    expect(page.posted.at(-1)).toMatchObject({ intent: 'openOutput', name: 'report' });
    expect(page.posted.at(-1)).not.toHaveProperty('mode');
  });

});
