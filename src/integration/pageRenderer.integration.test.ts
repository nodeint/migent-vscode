/**
 * Renders the production Session page (the real `media/` scripts) in a small fake DOM, so a host integration scenario
 * can deliver the model the host posted and use the rendered controls: find a section, read a button, click it and
 * receive the message the page emits. The host never sees a webview in these runs; this is the closest stand-in.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

import { repoRoot } from './harness';

type Handler = (event: Record<string, unknown>) => void;

class FakeText {
  public constructor(public text: string) {}
}

export class FakeElement {
  public children: (FakeElement | FakeText)[] = [];
  public attrs: Record<string, string> = {};
  public dataset: Record<string, string> = {};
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
  public readonly classList = {
    toggle: (name: string, force?: boolean): void => {
      const names = new Set(this.className.split(' ').filter(Boolean));
      if (force ?? !names.has(name)) names.add(name);
      else names.delete(name);
      this.className = [...names].join(' ');
    },
    contains: (name: string): boolean => this.className.split(' ').includes(name),
    add: (name: string): void => {
      if (!this.className.split(' ').includes(name)) this.className = `${this.className} ${name}`.trim();
    },
    remove: (name: string): void => {
      this.className = this.className.split(' ').filter((part) => part !== name).join(' ');
    },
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

  /** Click like the user: a disabled control does nothing. */
  public click(): void {
    if (this.disabled) return;
    for (const handler of this.listeners.click ?? []) handler({ target: this });
  }

  public focus(): void {
    this.doc.active = this;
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
    const match = (node: FakeElement): boolean =>
      selector.startsWith('.') ? node.classList.contains(selector.slice(1)) : node.tagName === selector.toUpperCase();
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

/** The page's scripts in load order: the shared kit, then the Session page's own (mirrors the page descriptor). */
const SCRIPTS = [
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
];

export interface RenderedPage {
  /** What the page posted to the host, in order (the page's own `ready` message first). */
  posted: Record<string, unknown>[];
  /** Deliver a host model message, as the panel posts it. */
  deliver: (message: { revision: number; model: unknown; identity?: unknown; transient?: unknown }) => void;
  /** The titles of the rendered page sections, in order. */
  titles: () => string[];
  byId: (id: string) => FakeElement | null;
  root: FakeElement;
}

/** Load the production page scripts into a fresh fake document. */
export function renderPage(): RenderedPage {
  const doc = new FakeDocument();
  const listeners: Record<string, Handler[]> = {};
  const posted: Record<string, unknown>[] = [];
  const window = {
    scrollY: 0,
    scrollTo: (): void => undefined,
    addEventListener: (type: string, handler: Handler): void => {
      (listeners[type] ??= []).push(handler);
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
  const media = path.join(repoRoot(), 'media');
  for (const file of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(media, file), 'utf8'), context);
  const sections = (): FakeElement[] => doc.root.descendants().filter((node) => node.className.split(' ').includes('mg-section'));
  return {
    posted,
    root: doc.root,
    byId: (id) => doc.getElementById(id),
    deliver: (message) => {
      for (const handler of listeners.message ?? []) {
        handler({ data: { type: 'model', identity: { a: 1 }, ...message } });
      }
    },
    titles: () => sections().map((section) => section.querySelector('.mg-section-title')?.textContent ?? ''),
  };
}

/** The buttons of the page whose visible text is exactly `label`. */
export function buttonsLabelled(page: RenderedPage, label: string): FakeElement[] {
  return page.root.descendants().filter((node) => node.tagName === 'BUTTON' && node.textContent === label);
}
