import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { afterEach, describe, expect, it } from 'vitest';

import { buildSessionMetricsModel } from '../../core/sessionMetricsModel';
import { snapshotFromDir } from '../../core/testHelpers';

/* A tiny DOM, just enough to run the Metrics tab of media/session with the real shared scripts. */
type Handler = (event: Record<string, unknown>) => void;

class FakeText {
  public constructor(public text: string) {}
}

class FakeElement {
  public children: (FakeElement | FakeText)[] = [];
  public attrs: Record<string, string> = {};
  public dataset: Record<string, string> = {};
  public placeholder = '';
  public title = '';
  public rows = 0;
  public readOnly = false;
  public selected = false;
  public listeners: Record<string, Handler[]> = {};
  public id = '';
  public className = '';
  public type = '';
  public name = '';
  public htmlFor = '';
  public checked = false;
  public disabled = false;
  public open = false;
  public hidden = false;
  public value = '';
  public scrollTop = 0;
  public selectionStart = 0;
  public selectionEnd = 0;
  public selectionDirection = 'none';
  public offsetHeight = 0;
  public parentElement: FakeElement | null = null;
  public readonly style: { values: Record<string, string>; setProperty: (name: string, value: string) => void } = {
    values: {},
    setProperty(name: string, value: string): void {
      this.values[name] = value;
    },
  };
  public readonly classList = {
    add: (...names: string[]): void => {
      const current = new Set(this.className.split(' ').filter(Boolean));
      for (const name of names) current.add(name);
      this.className = [...current].join(' ');
    },
    remove: (...names: string[]): void => {
      this.className = this.className
        .split(' ')
        .filter((name) => name !== '' && !names.includes(name))
        .join(' ');
    },
    toggle: (name: string, force?: boolean): void => {
      const names = new Set(this.className.split(' ').filter(Boolean));
      if (force ?? !names.has(name)) names.add(name);
      else names.delete(name);
      this.className = [...names].join(' ');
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
    for (const item of items) {
      if (typeof item !== 'string') item.parentElement = this;
      this.children.push(typeof item === 'string' ? new FakeText(item) : item);
    }
  }

  /** The nearest element, this one included, with the given tag name. */
  public closest(selector: string): FakeElement | null {
    if (this.tagName === selector.toUpperCase()) return this;
    return this.parentElement?.closest(selector) ?? null;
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

  public change(checked: boolean): void {
    this.checked = checked;
    for (const handler of this.listeners.change ?? []) handler({ target: this });
  }

  /** Run the handlers of `type` on this node, then on each ancestor, as a bubbling DOM event does. */
  private dispatch(type: string): void {
    const dispatchTarget = (node: FakeElement | null): void => {
      if (node === null) return;
      for (const handler of node.listeners[type] ?? []) handler({ target: this });
      dispatchTarget(node.parentElement);
    };
    dispatchTarget(this);
  }

  public type_(value: string): void {
    this.value = value;
    this.dispatch('input');
  }

  /** Type a value and commit it, as leaving the field does. */
  public enter(value: string): void {
    this.type_(value);
    this.dispatch('change');
  }

  public focus(): void {
    this.doc.active = this;
  }

  public scrolledTo = false;

  public scrollIntoView(): void {
    this.scrolledTo = true;
  }

  public setSelectionRange(start: number, end: number, direction = 'none'): void {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }

  public descendants(): FakeElement[] {
    return this.children.flatMap((child) => (child instanceof FakeText ? [] : [child, ...child.descendants()]));
  }

  public querySelector(selector: string): FakeElement | null {
    const attr = /^\[data-path="(.*)"\]$/.exec(selector);
    const match = (node: FakeElement): boolean => {
      if (attr !== null) return node.dataset.path === attr[1];
      return selector.startsWith('.')
        ? node.classList.contains(selector.slice(1))
        : node.tagName === selector.toUpperCase();
    };
    return this.descendants().find(match) ?? null;
  }
}

class FakeDocument {
  public active: FakeElement | null = null;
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

  public get activeElement(): FakeElement | null {
    return this.active !== null && this.root.descendants().includes(this.active) ? this.active : null;
  }

  public addEventListener(): void {
    // No document-level listeners are needed by these pages.
  }
}

const HEADER = {
  availability: 'ok',
  sessionId: 's',
  title: 'Session',
  state: 'Completed',
  workflowId: 'wf',
  meta: { stageId: null, createdAt: null, updatedAt: null, isRunning: false, pendingQuestions: 0, canComplete: false },
};

const ZERO_USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: null as number | null,
};

type Rec = Record<string, unknown>;

function execution(overrides: Rec = {}): Rec {
  return {
    id: 'e1',
    order: 1,
    stageId: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'completed',
    decision: null,
    client: 'claude',
    model: 'sonnet',
    wallSeconds: 12,
    verifySeconds: 0,
    turns: 2,
    usage: { ...ZERO_USAGE, costUsd: 0.5 },
    usageMissing: { costUsd: 0 },
    createdAt: null,
    completedAt: null,
    verify: null,
    skipReason: null,
    resumesExecutionId: null,
    routedFrom: null,
    ...overrides,
  };
}

function totals(overrides: Rec = {}): Rec {
  return {
    wallSeconds: 20,
    activeSeconds: 10,
    executions: 1,
    skipped: 0,
    turns: 2,
    uncapturedTurns: 0,
    revisions: 0,
    verifySeconds: 0,
    verifyRed: 0,
    costPartial: false,
    failedExecutions: 0,
    blocked: 0,
    cancelled: 0,
    usage: { ...ZERO_USAGE, costUsd: 0.5 },
    ...overrides,
  };
}

function metricsPage(executions: Rec[], totalOverrides: Rec = {}, stages?: Rec[]): Rec {
  return {
    tab: 'metrics',
    header: HEADER,
    metrics: {
      sessionId: 's',
      workflowId: 'wf',
      completedAt: null,
      metrics: {
        kind: 'ok',
        totals: totals(totalOverrides),
        stages: stages ?? [{ id: 'plan', executions: executions.length, skipped: 0, revisions: 0, failed: 0, blocked: 0 }],
        executions,
      },
    },
  };
}

function load() {
  const doc = new FakeDocument();
  const listeners: Record<string, Handler[]> = {};
  const posted: Rec[] = [];
  const window: Rec = {
    scrollY: 0,
    scrollTo: (): void => undefined,
    addEventListener: (type: string, handler: Handler): void => {
      (listeners[type] ??= []).push(handler);
    },
  };
  const context = vm.createContext({
    window,
    document: doc,
    ResizeObserver: class {
      public observe(): void {}
      public disconnect(): void {}
    },
    acquireVsCodeApi: () => ({ postMessage: (message: Rec) => posted.push(message), setState: () => undefined }),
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
    'shared/agentform.js',
    'shared/draftpage.js',
    'workfloweditor/workflowCopy.js',
    'workfloweditor/workflowModel.js',
    'workfloweditor/workflowForm.js',
    'session/sessionCopy.js',
    'session/overviewCopy.js',
    'session/resultsCopy.js',
    'session/metricsCopy.js',
    'session/sessionWorkflowCopy.js',
    'session/questionsCopy.js',
    'session/sessionHeader.js',
    'session/overviewProgress.js',
    'session/summary.js',
    'session/overview.js',
    'session/results.js',
    'session/metrics.js',
    'session/workflow.js',
    'session/questions.js',
    'session/session.js',
  ]) {
    vm.runInContext(readFileSync(path.join(media, file), 'utf8'), context);
  }
  let revision = 0;
  const deliver = (model: Rec): void => {
    revision += 1;
    for (const handler of listeners.message ?? []) handler({ data: { type: 'model', revision, identity: { a: 1 }, model } });
  };
  const all = (cls: string): FakeElement[] => doc.root.descendants().filter((node) => node.classList.contains(cls));
  const section = (title: string): FakeElement | undefined =>
    all('mg-section').find((node) => node.querySelector('.mg-section-title')?.textContent === title);
  return { doc, posted, deliver, all, section };
}

type Page = ReturnType<typeof load>;

function render(executions: Rec[], totalOverrides: Rec = {}, stages?: Rec[]): Page {
  const page = load();
  page.deliver(metricsPage(executions, totalOverrides, stages));
  return page;
}

const text = (nodes: FakeElement[]): string[] => nodes.map((node) => node.textContent);
const banner = (page: Page): string | undefined => page.all('mg-banner')[0]?.textContent;
const sub = (page: Page): string => page.all('mg-hero-sub')[0]?.textContent ?? '';
const within = (node: FakeElement | undefined, cls: string): FakeElement[] =>
  (node?.descendants() ?? []).filter((child) => child.classList.contains(cls));

const REPORTED = { usage: { ...ZERO_USAGE, costUsd: 1 }, usageMissing: { costUsd: 0 } };
const PARTIAL = { usage: { ...ZERO_USAGE, costUsd: 1 }, usageMissing: { costUsd: 2 } };
const MISSING = { usage: ZERO_USAGE, usageMissing: { costUsd: 3 } };

describe('Metrics tab layout', () => {
  it('keeps the section order', () => {
    const page = render([execution()]);
    const titles = page
      .all('mg-section')
      .filter((node) => !node.classList.contains('mg-section--group'))
      .map((node) => node.querySelector('.mg-section-title')?.textContent);
    expect(titles).toEqual(['Summary', 'Stages', 'Usage', 'Executions', 'Details']);
  });

  it('shows the Details surface with its fields and posts openMetricsFile', () => {
    const page = render([execution()]);
    const details = page.section('Details');
    expect(details?.classList.contains('mg-section--surface')).toBe(true);
    for (const label of ['Session', 'Workflow', 'Record']) expect(details?.textContent).toContain(label);
    const open = details?.descendants().find((node) => node.tagName === 'BUTTON');
    expect(open?.textContent).toBe('Open metrics.json');
    open?.click();
    expect(page.posted.at(-1)).toMatchObject({ type: 'intent', intent: 'openMetricsFile' });
  });
});

describe('Metrics cost classification', () => {
  it('counts reported, partial and missing once, outside skipped executions', () => {
    const page = render(
      [
        execution({ id: 'a', ...REPORTED }),
        execution({ id: 'b', ...PARTIAL, client: 'codex' }),
        execution({ id: 'c', ...MISSING, client: 'codex' }),
        execution({ id: 'd', ...MISSING, client: 'claude' }),
        execution({ id: 'e', ...MISSING, client: null }),
        execution({ id: 'f', status: 'skipped', ...MISSING }),
      ],
      { costPartial: true },
    );
    expect(sub(page)).toBe('1 of 5 executions reported · 1 partial · 3 missing (codex, claude)');
    expect(banner(page)).toContain('3 of 5 executions did not report a cost (codex, claude)');
    expect(banner(page)).toContain('1 of 5 reported only part of their cost');
    expect(page.all('mg-hero-row')[0]?.textContent).toContain('partial');
  });

  it('has no "did not report" line for a partial-only session', () => {
    const page = render([execution(REPORTED), execution({ id: 'b', ...PARTIAL })], { costPartial: true });
    expect(banner(page)).toContain('1 of 2 reported only part of their cost');
    expect(banner(page)).not.toContain('did not report');
  });

  it('keeps a standalone line when the partial flag has no partial or missing rows', () => {
    for (const rows of [[execution(REPORTED)], []]) {
      const page = render(rows, { costPartial: true });
      expect(banner(page)).toContain('Cost is partial.');
      expect(banner(page)).toContain('understates this session.');
      expect(banner(page)).not.toMatch(/\d of \d/);
    }
  });

  it('says no execution ran for an empty denominator', () => {
    expect(sub(render([execution({ status: 'skipped', ...MISSING })]))).toBe('No execution ran');
  });

  it('shows the uncaptured-turns line alone, without a cost line', () => {
    const page = render([execution()], { uncapturedTurns: 2 });
    expect(banner(page)).toBe('2 turn(s) captured no usage at all.');
    expect(render([execution()]).all('mg-banner')).toHaveLength(0);
  });

  it('notes providers by class and mutes a provider with no cost', () => {
    const page = render([
      execution({ id: 'a', ...REPORTED }),
      execution({ id: 'b', ...PARTIAL }),
      execution({ id: 'c', ...MISSING }),
      execution({ id: 'd', ...MISSING, client: 'codex', model: 'gpt' }),
    ]);
    const rows = page.all('mg-value-row');
    expect(rows[0]?.textContent).toContain('claude/sonnet');
    expect(rows[0]?.textContent).toContain('3 executions · 1 partial · 1 missing');
    expect(rows[0]?.textContent).toContain('$2.00');
    expect(rows[1]?.textContent).toContain('1 executions · no cost reported');
    expect(rows[1]?.textContent).toContain('—');
    expect(within(rows[1], 'mg-value-value--muted')).toHaveLength(1);
  });

  it('shows a reported zero cost as $0.00', () => {
    const zero = { ...ZERO_USAGE, costUsd: 0 };
    const page = render([execution({ usage: zero })], { usage: zero });
    expect(page.all('mg-hero-value')[0]?.textContent).toBe('$0.00');
  });
});

describe('Metrics timing and tiles', () => {
  const legend = (page: Page): string => page.all('mg-chart-legend')[0]?.textContent ?? '';
  const thin = (page: Page): FakeElement[] => page.all('mg-stackbar--thin');

  it('draws the bar and percentage from one ratio, with Waiting', () => {
    const page = render([execution()], { wallSeconds: 200, activeSeconds: 50 });
    expect(page.all('mg-hero-value')[1]?.textContent).toBe('3m 20s');
    expect(page.all('mg-hero-unit')[0]?.textContent).toBe('first start to last finish');
    expect(legend(page)).toContain('25% of wall');
    expect(legend(page)).toContain('Waiting');
    expect(thin(page)).toHaveLength(1);
    expect(thin(page)[0]?.descendants()[0]?.style.values['--mg-stack-ratio']).toBe('0.25');
  });

  it('shows a valid zero Active and an Active equal to Wall', () => {
    expect(legend(render([execution()], { wallSeconds: 10, activeSeconds: 0 }))).toContain('0% of wall');
    const equal = render([execution()], { wallSeconds: 10, activeSeconds: 10 });
    expect(legend(equal)).toContain('100% of wall');
    expect(legend(equal)).toContain('Waiting0s');
  });

  it.each([
    ['unknown wall', { wallSeconds: null, activeSeconds: 10 }, '10s'],
    ['zero wall and active', { wallSeconds: 0, activeSeconds: 0 }, '0s'],
    ['unknown active', { wallSeconds: 10, activeSeconds: null }, '—'],
    ['negative active', { wallSeconds: 10, activeSeconds: -5 }, '—'],
    ['active above wall', { wallSeconds: 10, activeSeconds: 30 }, '30s'],
  ])('leaves out the bar, percentage and Waiting for %s', (_name, overrides, active) => {
    const page = render([execution()], overrides);
    expect(thin(page)).toHaveLength(0);
    expect(legend(page)).not.toContain('Waiting');
    expect(legend(page)).not.toContain('%');
    expect(legend(page)).toContain('Active' + active);
  });

  it('shows five tiles with tones and not-recorded notes', () => {
    const page = render([execution()], { uncapturedTurns: 2, verifyRed: 1, failedExecutions: 3 });
    const tiles = page.all('mg-stat-tile');
    expect(tiles.map((tile) => tile.querySelector('.mg-stat-label')?.textContent)).toEqual([
      'Executions',
      'Turns',
      'Revisions',
      'Verify',
      'Failures',
    ]);
    expect(tiles[0]?.textContent).toContain('no skips');
    expect(tiles[1]?.querySelector('.mg-stat-note--warn')?.textContent).toBe('2 uncaptured');
    expect(tiles[3]?.querySelector('.mg-stat-note--warn')?.textContent).toBe('1 red run(s)');
    expect(tiles[4]?.querySelector('.mg-stat-note--error')).not.toBeNull();
    const absent = render([execution()], {
      skipped: null,
      uncapturedTurns: null,
      verifyRed: null,
      failedExecutions: 0,
    });
    const notes = absent.all('mg-stat-tile').map((tile) => tile.querySelector('.mg-stat-note')?.textContent);
    expect(notes[0]).toBe('not recorded');
    expect(notes[1]).toBe('not recorded');
    expect(notes[3]).toBe('not recorded');
    expect(absent.all('mg-stat-tile')[4]?.querySelector('.mg-stat-note--error')).toBeNull();
  });
});

describe('Metrics stages and token mix', () => {
  const ratio = (row: FakeElement | undefined): string | undefined =>
    row?.querySelector('.mg-meter-fill')?.style.values['--mg-meter-ratio'];

  it('scales stage bars to the longest stage and skips skipped time', () => {
    const page = render(
      [
        execution({ id: 'a', stageId: 'plan', wallSeconds: 100 }),
        execution({ id: 'b', stageId: 'plan', wallSeconds: 900, status: 'skipped' }),
        execution({ id: 'c', stageId: 'build', wallSeconds: 50 }),
        execution({ id: 'd', stageId: 'test', wallSeconds: null }),
      ],
      {},
      [
        { id: 'plan', executions: 2, skipped: 1, revisions: 1, failed: 0, blocked: 0 },
        { id: 'build', executions: 1, skipped: 0, revisions: 0, failed: 2, blocked: 1 },
        { id: 'test', executions: 1, skipped: 0, revisions: 0, failed: 0, blocked: 0 },
      ],
    );
    const rows = page.all('mg-meter');
    expect(ratio(rows[0])).toBe('1');
    expect(ratio(rows[1])).toBe('0.5');
    expect(within(rows[2], 'mg-meter-bar--none')).toHaveLength(1);
    expect(rows[2]?.querySelector('.mg-meter-value')?.textContent).toBe('—');
    expect(rows[0]?.querySelector('.mg-meter-value')?.textContent).toBe('1m 40s');
    expect(text(within(rows[0], 'mg-chip'))).toEqual(['2 executions', '1 skipped', '1 revisions']);
    expect(within(rows[0], 'mg-chip--warn')).toHaveLength(1);
    expect(rows[1]?.querySelector('.mg-chip--error')?.textContent).toBe('2 failed');
    expect(within(rows[1], 'mg-chip--error')).toHaveLength(2);
  });

  it('draws empty bars without dividing by zero when every stage is 0 seconds', () => {
    const page = render([execution({ wallSeconds: 0 })]);
    expect(ratio(page.all('mg-meter')[0])).toBe('0');
  });

  const usage = (overrides: Rec): Rec => ({ usage: { ...ZERO_USAGE, costUsd: 0.5, ...overrides } });
  const withUsage = (overrides: Rec): Page => {
    const page = load();
    const base = metricsPage([execution()]);
    const { metrics } = base.metrics as { metrics: { totals: Rec } };
    metrics.totals = totals(usage(overrides));
    page.deliver(base);
    return page;
  };
  const usageSection = (page: Page): FakeElement | undefined => page.section('Usage');
  const entries = (page: Page): string[] => text(within(usageSection(page), 'mg-chart-entry'));
  const stack = (page: Page): FakeElement[] => within(usageSection(page), 'mg-stackbar');

  it('stacks the four kinds and keeps reasoning in the legend only', () => {
    const page = withUsage({
      inputTokens: 100,
      outputTokens: 200,
      reasoningTokens: 50,
      cacheReadTokens: 600,
      cacheWriteTokens: 100,
    });
    const segments = stack(page)[0]?.descendants() ?? [];
    expect(segments.map((seg) => seg.className.split('--').pop())).toEqual(['bar', 'bar-2', 'bar-4', 'muted']);
    expect(segments.map((seg) => seg.style.values['--mg-stack-ratio'])).toEqual(['0.1', '0.2', '0.6', '0.1']);
    const entry = entries(page);
    expect(entry[0]).toContain('10%');
    const reasoning = entry.find((item) => item.startsWith('Reasoning'));
    expect(reasoning).toContain('25% of output');
  });

  it.each([
    ['all zero', { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }],
    [
      'none reported',
      { inputTokens: null, outputTokens: null, reasoningTokens: null, cacheReadTokens: null, cacheWriteTokens: null },
    ],
  ])('draws no stack or share when the counts are %s', (_name, counts) => {
    const page = withUsage(counts);
    expect(stack(page)).toHaveLength(0);
    expect(entries(page).some((entry) => entry.includes('%'))).toBe(false);
  });

  it('shows an unknown count as a dash and omits the reasoning share without output', () => {
    const page = withUsage({ inputTokens: null, outputTokens: 0, reasoningTokens: 5, cacheReadTokens: 10 });
    const entry = entries(page);
    expect(entry[0]).toContain('—');
    expect(entry.find((item) => item.startsWith('Reasoning'))).not.toContain('of output');
    expect(stack(page)).toHaveLength(1);
  });
});

describe('Metrics execution cards', () => {
  it('puts time and cost in the aside, not the summary, and gives a skipped card none', () => {
    const page = render([
      execution({ id: 'a', wallSeconds: 75, usage: { ...ZERO_USAGE, costUsd: 0.5 } }),
      execution({ id: 'b', order: 2, wallSeconds: 5, usage: ZERO_USAGE, usageMissing: { costUsd: 1 } }),
      execution({ id: 'c', order: 3, status: 'skipped', skipReason: 'not needed', client: null, usage: ZERO_USAGE }),
    ]);
    const cards = page.all('mg-collapsible');
    expect(text(within(cards[0], 'mg-item-aside'))).toEqual(['1m 15s$0.50']);
    expect(text(within(cards[1], 'mg-item-aside'))).toEqual(['5s—']);
    expect(within(cards[2], 'mg-item-aside')).toHaveLength(0);
    expect(cards.map((card) => card.open)).toEqual([false, false, true]);
  });
});

const FIXTURE = path.join(__dirname, '../../core/fixtures/sessions/completed');
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The posted model of the completed-session fixture, built by the production reader and model. */
function fixtureModel(edit?: (file: Rec) => void): Rec {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'migent-vscode-metricspage-'));
  temps.push(dir);
  cpSync(path.join(FIXTURE, 'status.json'), path.join(dir, 'status.json'));
  cpSync(path.join(FIXTURE, 'manifest.yaml'), path.join(dir, 'manifest.yaml'));
  const raw = JSON.parse(readFileSync(path.join(FIXTURE, 'plugins/metrics/metrics.json'), 'utf8')) as Rec;
  edit?.(raw);
  mkdirSync(path.join(dir, 'plugins', 'metrics'), { recursive: true });
  writeFileSync(path.join(dir, 'plugins', 'metrics', 'metrics.json'), JSON.stringify(raw));
  const snapshot = snapshotFromDir(FIXTURE);
  const model = buildSessionMetricsModel({ sessionId: snapshot.sessionId, sessionDirPath: dir, snapshots: [snapshot] });
  return { tab: 'metrics', header: { ...HEADER, sessionId: snapshot.sessionId }, metrics: model };
}

describe('Metrics tab from the production model', () => {
  it('shows the completed-session fixture', () => {
    const page = load();
    page.deliver(fixtureModel());
    expect(banner(page)).toContain('Cost is partial.');
    expect(banner(page)).toContain('1 of 2 executions did not report a cost (codex)');
    expect(sub(page)).toBe('1 of 2 executions reported · 1 missing (codex)');
    expect(page.all('mg-hero-value').map((node) => node.textContent)).toEqual(['$0.50', '20m 0s']);
    expect(page.all('mg-chart-legend')[0]?.textContent).toContain('100% of wall');
    expect(text(page.all('mg-meter-name'))).toEqual(['plan', 'review_plan']);
    const cards = page.all('mg-collapsible');
    expect(cards).toHaveLength(2);
    expect(text(within(cards[1], 'mg-item-aside'))).toEqual(['10m 0s—']);
    expect(page.section('Details')?.textContent).toContain('Plan the feature'.slice(0, 0) + 'Completed');
  });

  it('shows the missing, unreadable and invalid files as banners with no sections', () => {
    for (const [kind, expected] of [
      ['missing', 'No metrics recorded for this session.'],
      ['invalid', 'metrics.json cannot be used.'],
    ] as const) {
      const page = load();
      const model = fixtureModel();
      (model.metrics as Rec).metrics = kind === 'missing' ? { kind } : { kind, error: 'bad' };
      page.deliver(model);
      expect(page.all('mg-banner')[0]?.textContent).toContain(expected);
      expect(page.all('mg-section')).toHaveLength(0);
    }
    const page = load();
    const model = fixtureModel();
    (model.metrics as Rec).metrics = { kind: 'unreadable', error: 'EISDIR' };
    page.deliver(model);
    expect(page.all('mg-banner')[0]?.textContent).toContain('metrics.json cannot be read.');
    expect(page.all('mg-banner')[0]?.textContent).toContain('EISDIR');
    expect(page.all('mg-section')).toHaveLength(0);
    page.doc.root
      .descendants()
      .find((node) => node.tagName === 'BUTTON' && node.textContent === 'Open metrics.json')
      ?.click();
    expect(page.posted.at(-1)).toMatchObject({ intent: 'openMetricsFile' });
  });
});

describe('Metrics cost surfaces agree on mixed rows (R2)', () => {
  const rows = (): Rec[] => [
    execution({ id: 'a', ...REPORTED, client: 'claude', model: 'opus' }),
    execution({ id: 'b', ...REPORTED, client: 'claude', model: 'opus', usage: { ...ZERO_USAGE, costUsd: 0 } }),
    execution({ id: 'c', ...PARTIAL, client: 'codex', model: 'gpt' }),
    // Missing with positive missing-usage evidence, with none, and with no client; one client repeats.
    execution({ id: 'd', ...MISSING, client: 'codex', model: 'gpt' }),
    execution({ id: 'e', usage: ZERO_USAGE, usageMissing: { costUsd: 0 }, client: 'gemini', model: 'pro' }),
    execution({ id: 'f', usage: ZERO_USAGE, usageMissing: { costUsd: null }, client: 'gemini', model: 'pro' }),
    execution({ id: 'g', ...MISSING, client: null, model: null }),
    execution({ id: 'h', status: 'skipped', ...MISSING, client: 'skipper' }),
  ];

  it('gives the banner, Summary and providers the same R, P, K and M, with distinct non-null clients', () => {
    const page = render(rows(), { costPartial: true, usage: { ...ZERO_USAGE, costUsd: 2 } });
    // M = 7 (the skipped row is outside). R = 2 (a, and b with a reported zero). P = 1. K = 4 (d, e, f, g).
    expect(sub(page)).toBe('2 of 7 executions reported · 1 partial · 4 missing (codex, gemini)');
    expect(banner(page)).toContain('4 of 7 executions did not report a cost (codex, gemini)');
    expect(banner(page)).toContain('1 of 7 reported only part of their cost');
    expect(banner(page)).toContain('$2.00 understates this session.');
    expect(banner(page)).not.toContain('skipper');
    const providers = page.all('mg-value-row').map((row) => row.textContent);
    expect(providers).toEqual([
      'claude/opus2 executions$1.00',
      'codex/gpt2 executions · 1 partial · 1 missing$1.00',
      'gemini/pro2 executions · no cost reported—',
      'No role1 executions · no cost reported—',
    ]);
    // The provider notes add up to the same denominator and counts.
    const notes = text(page.all('mg-value-note'));
    expect(notes.reduce((total, note) => total + Number(/^(\d+) executions/.exec(note)?.[1]), 0)).toBe(7);
  });

  it('counts a reported zero cost as reported and shows it, not as missing', () => {
    const zero = { ...ZERO_USAGE, costUsd: 0 };
    const page = render([execution({ usage: zero })], { usage: zero });
    expect(sub(page)).toBe('1 of 1 executions reported');
    expect(page.all('mg-value-row')[0]?.textContent).toBe('claude/sonnet1 executions$0.00');
    expect(within(page.all('mg-value-row')[0], 'mg-value-value--muted')).toHaveLength(0);
    expect(page.all('mg-banner')).toHaveLength(0);
  });

  it('notes a provider whose executions all reported with no count clause', () => {
    const page = render([execution({ id: 'a', ...REPORTED }), execution({ id: 'b', ...REPORTED })]);
    expect(page.all('mg-value-note')[0]?.textContent).toBe('2 executions');
    expect(page.all('mg-value-row')[0]?.textContent).toContain('$2.00');
  });

  it('follows the partial flag for the chip, not the row counts', () => {
    const chip = (page: Page): string[] => text(within(page.all('mg-hero-row')[0], 'mg-chip'));
    expect(chip(render([execution(REPORTED)], { costPartial: true }))).toEqual(['partial']);
    expect(chip(render([execution(MISSING)], { costPartial: false }))).toEqual([]);
    expect(chip(render([execution(PARTIAL)], { costPartial: false }))).toEqual([]);
    // With the flag false the banner is absent, though a row is missing.
    expect(render([execution(MISSING)], { costPartial: false }).all('mg-banner')).toHaveLength(0);
  });

  it('shows the cost line and the uncaptured-turns line together, in that order', () => {
    const page = render([execution(MISSING)], { costPartial: true, uncapturedTurns: 3 });
    const paragraphs = (page.all('mg-banner')[0]?.descendants() ?? []).filter((node) => node.tagName === 'P').map((n) => n.textContent);
    expect(paragraphs).toEqual([
      'Cost is partial.',
      '1 of 1 executions did not report a cost (claude), so $0.50 understates this session.',
      '3 turn(s) captured no usage at all.',
    ]);
  });
});

describe('Metrics displayed values and notes (R3)', () => {
  const tileValues = (page: Page): string[] =>
    page.all('mg-stat-tile').map((tile) => tile.querySelector('.mg-stat-value')?.textContent ?? '');
  const tileNotes = (page: Page): (string | undefined)[] =>
    page.all('mg-stat-tile').map((tile) => tile.querySelector('.mg-stat-note')?.textContent);

  it('shows the Active and Waiting durations of a valid split', () => {
    const page = render([execution()], { wallSeconds: 200, activeSeconds: 50 });
    expect(text(page.all('mg-chart-entry'))[0]).toBe('Active50s25% of wall');
    expect(text(page.all('mg-chart-entry'))[1]).toBe('Waiting2m 30s');
  });

  it('shows the five tile values and notes, with explicit zeros', () => {
    const page = render([execution()], {
      executions: 4,
      skipped: 0,
      turns: 0,
      uncapturedTurns: 0,
      revisions: 0,
      verifySeconds: 0,
      verifyRed: 0,
      failedExecutions: 0,
      blocked: 0,
      cancelled: 0,
    });
    expect(tileValues(page)).toEqual(['4', '0', '0', '0s', '0']);
    expect(tileNotes(page)).toEqual(['no skips', 'all captured', 'route backs, not retries', 'no red runs', '0 blocked · 0 cancelled']);
  });

  it('shows absent values as a dash with the not-recorded note, not as zero', () => {
    const page = render([execution()], {
      executions: null,
      skipped: null,
      turns: null,
      uncapturedTurns: null,
      revisions: null,
      verifySeconds: null,
      verifyRed: null,
      failedExecutions: null,
      blocked: null,
      cancelled: null,
    });
    expect(tileValues(page)).toEqual(['—', '—', '—', '—', '—']);
    expect(tileNotes(page)).toEqual(['not recorded', 'not recorded', 'route backs, not retries', 'not recorded', '— blocked · — cancelled']);
  });

  it('shows positive values with their notes', () => {
    const page = render([execution()], {
      executions: 7,
      skipped: 2,
      turns: 12,
      uncapturedTurns: 3,
      revisions: 1,
      verifySeconds: 90,
      verifyRed: 2,
      failedExecutions: 1,
      blocked: 4,
      cancelled: 5,
    });
    expect(tileValues(page)).toEqual(['7', '12', '1', '1m 30s', '1']);
    expect(tileNotes(page)).toEqual(['2 skipped', '3 uncaptured', 'route backs, not retries', '2 red run(s)', '4 blocked · 5 cancelled']);
  });

  it('keeps the one-second floor: a longest stage under 1s is not stretched to a full bar', () => {
    const page = render([execution({ stageId: 'plan', wallSeconds: 0.4 }), execution({ id: 'b', stageId: 'build', wallSeconds: 0.2 })], {}, [
      { id: 'plan', executions: 1, skipped: 0, revisions: 0, failed: 0, blocked: 0 },
      { id: 'build', executions: 1, skipped: 0, revisions: 0, failed: 0, blocked: 0 },
    ]);
    const ratios = page.all('mg-meter').map((row) => row.querySelector('.mg-meter-fill')?.style.values['--mg-meter-ratio']);
    expect(ratios).toEqual(['0.4', '0.2']);
  });

  const withUsage = (usageValues: Rec, executions: Rec[] = [execution()]): Page => {
    const page = load();
    const base = metricsPage(executions);
    const { metrics } = base.metrics as { metrics: { totals: Rec } };
    metrics.totals = totals({ usage: { ...ZERO_USAGE, costUsd: 0.5, ...usageValues } });
    page.deliver(base);
    return page;
  };
  const entries = (page: Page): string[] => text(within(page.section('Usage'), 'mg-chart-entry'));

  it('shows the counts and shares of the stack and the reasoning legend', () => {
    const page = withUsage({
      inputTokens: 100,
      outputTokens: 200,
      reasoningTokens: 50,
      cacheReadTokens: 600,
      cacheWriteTokens: 100,
    });
    expect(entries(page)).toEqual([
      'Input10010%',
      'Output20020%',
      'Reasoning5025% of output',
      'Cache read60060%',
      'Cache write10010%',
    ]);
  });

  it('keeps the stack and shares when output is unknown but another kind is positive', () => {
    const page = withUsage({
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: 5,
      cacheReadTokens: 10,
      cacheWriteTokens: 30,
    });
    expect(entries(page)).toEqual(['Input—', 'Output—', 'Reasoning5', 'Cache read1025%', 'Cache write3075%']);
    const segments = within(page.section('Usage'), 'mg-stackbar')[0]?.descendants() ?? [];
    expect(segments.map((seg) => seg.style.values['--mg-stack-ratio'])).toEqual(['0.25', '0.75']);
  });

  it('shows counts without shares when the stacked kinds sum to zero', () => {
    const page = withUsage({
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 9,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(entries(page)).toEqual(['Input0', 'Output0', 'Reasoning9', 'Cache read0', 'Cache write0']);
    expect(within(page.section('Usage'), 'mg-stackbar')).toHaveLength(0);
  });

  it('keeps the section notes and the empty states', () => {
    const empty = render([], {}, []);
    expect(empty.section('Stages')?.textContent).toContain('No stages recorded.');
    expect(empty.section('Executions')?.textContent).toContain('No executions recorded.');
    expect(empty.section('Usage')?.textContent).toContain('No execution ran.');
    expect(empty.section('Usage')?.querySelector('.mg-section-note')?.textContent).toBe(
      'Input excludes cache reads. Reasoning is reported beside output, not added to it.',
    );
    const page = render([execution()]);
    expect(page.section('Stages')?.querySelector('.mg-section-note')?.textContent).toBe(
      'Bar length is the wall time spent in that stage across all its attempts. Skipped rows add no time.',
    );
    expect(page.section('Executions')?.querySelector('.mg-section-note')?.textContent).toBe(
      'In execution order. Expand a row for timings, tokens and verify results.',
    );
  });
});

describe('Metrics card contract, repost and Details (R4)', () => {
  it('draws the card head and body, with no time or cost in the quiet summary', () => {
    const page = render([
      execution({ id: 'a', order: 3, attempt: 2, stageId: 'plan', status: 'completed', decision: 'revise', wallSeconds: 75 }),
    ]);
    const [card] = page.all('mg-collapsible');
    expect(card?.querySelector('.mg-badge')?.textContent).toBe('3');
    expect(card?.querySelector('.mg-collapsible-title')?.textContent).toBe('plan · attempt 2');
    expect(text(within(card, 'mg-chip'))).toEqual(['Completed · revise']);
    expect(card?.querySelector('.mg-collapsible-summary')?.textContent).toBe('planner · Completed · revise · claude/sonnet');
    expect(card?.querySelector('.mg-collapsible-summary')?.textContent).not.toMatch(/\$|1m 15s/);
    expect(text(within(card, 'mg-item-aside'))).toEqual(['1m 15s$0.50']);
    const body = card?.querySelector('.mg-collapsible-body')?.textContent ?? '';
    for (const part of ['Timing and state', 'Wall / verify1m 15s / 0s', 'Cost$0.50', 'Tokens', 'Input0']) {
      expect(body).toContain(part);
    }
  });

  it('draws a skipped card with its reason, no tokens and no aside', () => {
    const page = render([execution({ status: 'skipped', skipReason: 'not needed', client: null, usage: ZERO_USAGE })]);
    const [card] = page.all('mg-collapsible');
    expect(card?.querySelector('.mg-collapsible-summary')?.textContent).toBe('planner · Skipped · did not run');
    expect(card?.textContent).toContain('not needed');
    expect(card?.textContent).not.toContain('Tokens');
    expect(within(card, 'mg-item-aside')).toHaveLength(0);
  });

  it('keeps disclosure state by execution key when a repost changes the row order', () => {
    const page = load();
    const a = execution({ id: 'a', order: 1 });
    const b = execution({ id: 'b', order: 2 });
    const c = execution({ id: 'c', order: 3 });
    page.deliver(metricsPage([a, b, c]));
    const cards = (): FakeElement[] => page.all('mg-collapsible');
    const toggle = (card: FakeElement | undefined, open: boolean): void => {
      if (!card) throw new Error('no card');
      card.open = open;
      for (const handler of card.listeners.toggle ?? []) handler({ target: card });
    };
    expect(cards().map((card) => card.open)).toEqual([false, false, true]);
    toggle(cards()[0], true);
    toggle(cards()[2], false);
    page.deliver(metricsPage([c, a, b]));
    const titles = cards().map((card) => card.querySelector('.mg-badge')?.textContent);
    expect(titles).toEqual(['3', '1', '2']);
    // `a` stays open and `c` stays closed, by key; `b` was never toggled and is now the last card, so it opens.
    expect(cards().map((card) => card.open)).toEqual([false, true, true]);
  });

  it('shows every Details field with the completion time, then the action row', () => {
    const page = load();
    const model = metricsPage([execution()]);
    (model.metrics as Rec).completedAt = '2026-10-26T09:20:00.000+00:00';
    page.deliver(model);
    const details = page.section('Details');
    const labels = text((details?.descendants() ?? []).filter((node) => node.tagName === 'DT'));
    expect(labels).toEqual(['Session', 'Workflow', 'Completed', 'Record']);
    expect(details?.textContent).toContain('wf');
    expect(details?.textContent).toContain('Written by Migent when the session completed; it does not change afterwards.');
    const order = (details?.descendants() ?? []).map((node) => node.className.split(' ')[0]);
    expect(order.indexOf('mg-kv')).toBeLessThan(order.indexOf('mg-actions'));
    expect(within(details, 'mg-actions')[0]?.textContent).toBe('Open metrics.json');
  });

  it('puts the warning banner before the Summary', () => {
    const page = render([execution(MISSING)], { costPartial: true });
    const nodes = page.doc.root.descendants();
    const banner0 = nodes.find((node) => node.classList.contains('mg-banner'));
    const summary = page.section('Summary');
    expect(banner0).toBeDefined();
    expect(nodes.indexOf(banner0 as FakeElement)).toBeLessThan(nodes.indexOf(summary as FakeElement));
  });
});
