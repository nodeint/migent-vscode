import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

const media = path.join(__dirname, '../../../media');
const KIT = ['shared/utils.js', 'shared/icons.js', 'shared/copy.js', 'shared/dom.js', 'shared/components.js', 'shared/form.js'];

/** A minimal element: enough to build the kit's components and read back what a page can observe. */
class FakeElement {
  public children: FakeElement[] = [];
  public attrs: Record<string, string> = {};
  public className = '';
  public dataset: Record<string, string> = {};
  public disabled = false;
  public checked = false;
  public tabIndex = 0;
  public open = false;
  public title = '';
  public type = '';
  public id = '';
  public hidden = false;
  public handlers: Record<string, ((event?: unknown) => void)[]> = {};
  public style: { values: Record<string, string>; setProperty: (name: string, value: string) => void } = {
    values: {},
    setProperty(name: string, value: string): void {
      this.values[name] = value;
    },
  };
  private text = '';

  public constructor(public readonly tagName: string) {}

  public get classList(): { add: (name: string) => void; contains: (name: string) => boolean } {
    return {
      add: (name) => {
        this.className = this.className ? `${this.className} ${name}` : name;
      },
      contains: (name) => this.className.split(' ').includes(name),
    };
  }

  public set textContent(value: string) {
    this.text = value;
    this.children = [];
  }

  public get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  public append(...items: (FakeElement | string)[]): void {
    for (const item of items) {
      if (typeof item === 'string') this.text += item;
      else this.children.push(item);
    }
  }

  public replaceChildren(...items: FakeElement[]): void {
    this.children = [];
    this.text = '';
    this.append(...items);
  }

  public setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }

  public getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  public addEventListener(type: string, handler: (event?: unknown) => void): void {
    (this.handlers[type] ??= []).push(handler);
  }

  public click(): void {
    for (const handler of this.handlers.click ?? []) handler();
  }

  public descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

interface Ui {
  [name: string]: (...args: never[]) => FakeElement;
}

function load(files: string[] = KIT, extra: Record<string, unknown> = {}) {
  const listeners: string[] = [];
  const window: Record<string, unknown> = {
    addEventListener: (type: string) => listeners.push(type),
  };
  const context = vm.createContext({
    window,
    document: {
      createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
      createElementNS: (_ns: string, tag: string) => new FakeElement(tag.toUpperCase()),
      addEventListener: (type: string) => listeners.push(type),
    },
    ...extra,
  });
  for (const file of files) vm.runInContext(readFileSync(path.join(media, file), 'utf8'), context);
  return { window, listeners, ui: window.MigentUi as Ui };
}

const call = (fn: unknown, ...args: unknown[]): FakeElement => (fn as (...a: unknown[]) => FakeElement)(...args);

describe('UI kit module groups', () => {
  it('loads and builds components without a host: no VS Code API, no message listener, no host adapter', () => {
    const { window, listeners, ui } = load();
    expect(window.MigentPage).toBeUndefined();
    expect(window.MigentDraftPage).toBeUndefined();
    expect(listeners).not.toContain('message');
    expect(call(ui.button, 'Go', { kind: 'primary' }).tagName).toBe('BUTTON');
  });

  it('keeps the kit files free of host calls and of the retired globals', () => {
    for (const file of ['dom.js', 'components.js', 'form.js']) {
      const source = readFileSync(path.join(media, 'shared', file), 'utf8');
      expect(source, file).not.toMatch(/acquireVsCodeApi|postMessage|MigentPage|MigentForm|MigentDraftPage/);
    }
  });

  it('loads in the order the page lists and leaves no retired global behind', () => {
    const source = readFileSync(path.join(__dirname, 'page.ts'), 'utf8');
    const list = /const SHARED_SCRIPTS = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
    const files = [...list.matchAll(/'([^']+\.js)'/g)].map((match) => `shared/${match[1]}`);
    expect(files.slice(0, 3)).toEqual(['shared/utils.js', 'shared/icons.js', 'shared/copy.js']);
    const api = { postMessage: () => undefined, setState: () => undefined };
    const { window } = load(files, { acquireVsCodeApi: () => api });
    expect(window.MigentForm).toBeUndefined();
    expect(Object.keys(window.MigentPage as object).sort()).toEqual(['connect', 'trackFooter']);
    expect(window.MigentUi).toBeDefined();
  });

  it('reads only kit copy keys that exist', () => {
    const { window } = load();
    const { kit } = window.MigentCopy as { kit: Record<string, string> };
    for (const file of ['components.js', 'form.js']) {
      const source = readFileSync(path.join(media, 'shared', file), 'utf8');
      for (const match of source.matchAll(/copy\.kit\.(\w+)/g)) expect(kit, `${file}: ${match[1]}`).toHaveProperty(match[1]);
    }
  });
});

describe('UI kit builders', () => {
  it('button: kind and size classes, tip as data-tip, title as the native title', () => {
    const { ui } = load();
    const quiet = call(ui.button, 'x', { kind: 'quiet' });
    expect(quiet.className).toBe('mg-btn mg-btn--quiet mg-btn--sm');
    expect(call(ui.button, 'x', { kind: 'quiet', size: 'md' }).className).toBe('mg-btn mg-btn--quiet');
    const tipped = call(ui.button, 'x', { tip: 'Tip', title: 'Native', className: 'extra' });
    expect(tipped.attrs['data-tip']).toBe('Tip');
    expect(tipped.title).toBe('Native');
    expect(tipped.className).toContain('extra');
    expect(call(ui.button, 'x', { disabled: true }).disabled).toBe(true);
  });

  it('pageHeader: labeled facts show label then value without an icon, unlabeled facts keep their icon, items join with a hidden dot', () => {
    const { ui } = load();
    const header = call(ui.pageHeader, {
      state: { icon: 'pass', tone: 'ok', text: 'Done' },
      label: 'wf',
      separators: true,
      title: 'Title',
      facts: [
        { label: 'Stage', text: 'plan', mono: true },
        { icon: 'package', text: 'file.yaml' },
      ],
      tabs: { label: 'Views', tabs: [], current: 'x' },
    });
    const [identity, , meta] = header.children;
    expect(identity?.textContent).toBe('Done·wf');
    const dots = (node: FakeElement | undefined) => node?.children.filter((child) => child.className === 'mg-sep') ?? [];
    expect(dots(identity)).toHaveLength(1);
    expect(dots(identity)[0]?.attrs['aria-hidden']).toBe('true');
    expect(dots(meta)).toHaveLength(1);
    const [labeled, , plain] = meta?.children ?? [];
    expect(labeled?.children.map((child) => child.className)).toEqual(['mg-meta-label', 'mg-mono']);
    expect(labeled?.textContent).toBe('Stage:plan');
    expect(labeled?.descendants().some((node) => node.tagName === 'SVG')).toBe(false);
    expect(plain?.descendants().some((node) => node.tagName === 'SVG')).toBe(true);
  });

  it('pageHeader: without separators, several icon-only facts keep their old layout (no dots)', () => {
    const { ui } = load();
    const header = call(ui.pageHeader, {
      eyebrow: 'Workflow',
      title: 'Title',
      facts: [{ icon: 'package', text: 'a.yaml' }, { icon: 'checklist', text: '3 stages' }],
      tabs: { label: 'Views', tabs: [], current: 'x' },
    });
    const [identity, , meta] = header.children;
    expect(header.className).not.toContain('mg-header--dotted');
    expect(identity?.textContent).toBe('Workflow');
    expect(meta?.children).toHaveLength(2);
    expect(meta?.textContent).toBe('a.yaml3 stages');
  });

  it('icon, remove and add buttons name themselves and carry the path', () => {
    const { ui } = load();
    const icon = call(ui.iconButton, 'Move up', { icon: 'arrow-up', path: 'stages.0.move-up', disabled: true });
    expect(icon.attrs['aria-label']).toBe('Move up');
    expect(icon.attrs['data-tip']).toBe('Move up');
    expect(icon.dataset.path).toBe('stages.0.move-up');
    expect(icon.disabled).toBe(true);
    const remove = call(ui.removeButton, 'Remove stage 1', { onClick: () => undefined });
    expect(remove.className).toContain('mg-btn--danger');
    expect(remove.attrs['aria-label']).toBe('Remove stage 1');
    expect(call(ui.addButton, 'Add', {}).className).toContain('mg-add');
    expect(call(ui.addBlockButton, 'Add', {}).className).toContain('mg-add-block');
    const framed = call(ui.addBlockButton, 'Add', { empty: 'Nothing yet' });
    expect(framed.className).toBe('mg-empty');
    expect(framed.children.map((child) => child.className)).toEqual(['mg-empty-text', expect.stringContaining('mg-add-block')]);
  });

  it('banner and alertLine: tone is presentation, role is its own option', () => {
    const { ui } = load();
    expect(call(ui.banner, { tone: 'error', lines: ['x'] }).attrs.role).toBe('alert');
    expect(call(ui.banner, { tone: 'ok', lines: ['x'] }).attrs.role).toBe('status');
    expect(call(ui.banner, { tone: 'error', role: 'status', lines: ['x'] }).attrs.role).toBe('status');
    expect(call(ui.banner, { tone: 'error', role: 'none', lines: ['x'] }).attrs.role).toBeUndefined();
    const line = call(ui.alertLine, 'Bad', { tone: 'warn' });
    expect(line.className).toBe('mg-alert mg-warn');
    expect(line.attrs.role).toBeUndefined();
    expect(call(ui.alertLine, 'Bad', { tone: 'error', role: 'alert' }).attrs.role).toBe('alert');
  });

  it('chip, pill and empty', () => {
    const { ui } = load();
    expect(call(ui.chip, '3').className).toBe('mg-chip');
    expect(call(ui.chip, 'Slow', { tone: 'warn' }).className).toBe('mg-chip mg-chip--warn');
    expect(call(ui.pill, 'done').className).toBe('mg-pill');
    const empty = call(ui.empty, 'Nothing');
    expect(empty.tagName).toBe('P');
    expect(empty.className).toBe('mg-empty');
    expect(empty.textContent).toBe('Nothing');
  });

  it('listRow: a div row, or a button row with a click; classes and title follow the options', () => {
    const { ui } = load();
    const plain = call(ui.listRow, { main: 'Label', meta: 'path', metaClass: 'mg-mono' });
    expect(plain.tagName).toBe('LI');
    const [row] = plain.children;
    expect(row.tagName).toBe('DIV');
    expect(row.className).toBe('mg-row');
    expect(row.children.map((child) => child.className)).toEqual(['mg-row-main', 'mg-row-meta mg-mono']);
    let clicked = 0;
    const action = call(ui.listRow, {
      main: 'Open',
      mainClass: 'mg-mono',
      meta: [call(ui.pill, 'ok')],
      title: 'Whole task',
      onClick: () => (clicked += 1),
    });
    const [button] = action.children;
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.title).toBe('Whole task');
    expect(button.children[0].className).toBe('mg-row-main mg-mono');
    expect(button.children[1].children[0].className).toBe('mg-pill');
    button.click();
    expect(clicked).toBe(1);
  });

  it('footer: one mg-footer row; saveFooter keeps its node and reads its labels from the copy', () => {
    const { ui } = load();
    const plain = call(ui.footer, { children: [call(ui.button, 'A')] });
    expect(plain.tagName).toBe('FOOTER');
    expect(plain.className).toBe('mg-footer');
    const save = call(ui.saveFooter, { canSave: true, saveLabel: 'Save configuration' });
    expect(save.className).toBe('mg-footer mg-save-footer');
    const buttons = save.descendants().filter((node) => node.tagName === 'BUTTON');
    expect(buttons.map((node) => node.textContent)).toEqual(['Discard changes', 'Save configuration']);
    expect(call(ui.saveFooter, { into: save, saving: true })).toBe(save);
    expect(buttons[1].textContent).toBe('Saving…');
  });

  it('details: the open state survives a rebuild by key', () => {
    const { ui } = load();
    const first = call(ui.details, 'Details', { key: 'k', open: true });
    expect(first.open).toBe(true);
    first.open = false;
    first.handlers.toggle[0]();
    expect(call(ui.details, 'Details', { key: 'k', open: true }).open).toBe(false);
  });

  it('select shows the copy for an empty or unknown value', () => {
    const { ui } = load();
    const select = call(ui.select, { value: 'x', options: [], onInput: () => undefined });
    expect(select.children[0].textContent).toBe('x (not in list)');
    const blank = call(ui.select, { value: '', options: [{ value: 'a', label: 'A' }], onInput: () => undefined });
    expect(blank.children[0].textContent).toBe('(none)');
  });

  it('itemCard static: a div with no button, the number badge and the joined summary', () => {
    const { ui } = load();
    const card = call(ui.itemCard, { number: 2, title: 'review', summary: ['attempt 1', ''] });
    expect(card.tagName).toBe('DIV');
    expect(card.className).toBe('mg-item mg-item--static');
    expect(card.descendants().some((node) => node.tagName === 'BUTTON')).toBe(false);
    expect(card.descendants().some((node) => node.className.includes('mg-item-afford'))).toBe(false);
    const [head] = card.children;
    expect(head.className).toBe('mg-item-head mg-item-head--lead');
    const [badge, main] = head.children;
    expect(badge.className).toBe('mg-badge');
    expect(badge.textContent).toBe('2');
    expect(main.className).toBe('mg-item-main');
    const [title, summary] = main.children;
    expect(title.className).toBe('mg-item-title');
    expect(summary.className).toBe('mg-item-summary');
    expect(summary.textContent).toBe('attempt 1');
  });

  it('itemCard static: the status sits at the leading edge of the main region, with no control and no chevron', () => {
    const { ui } = load();
    const card = call(ui.itemCard, {
      title: 'plan',
      status: { icon: 'pass', tone: 'ok', text: 'Completed', compact: true },
    });
    const [[main]] = [card.children[0].children];
    expect(main.children[0].className).toBe('mg-status mg-status--ok mg-status--compact');
    expect(main.children[1].className).toBe('mg-item-title');
    expect(card.descendants().some((node) => node.tagName === 'BUTTON')).toBe(false);
  });

  describe('timeline', () => {
    type Item = (options: Record<string, unknown>) => FakeElement;
    const kit = () => {
      const { ui } = load();
      const timeline = ui.timeline as unknown as ((items: FakeElement[]) => FakeElement) & { item: Item };
      return timeline;
    };
    const find = (root: FakeElement, name: string): FakeElement | undefined =>
      root.descendants().find((node) => node.className.split(' ').includes(name));
    const row = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
      key: 's:plan:1',
      dot: { tone: 'ok', shape: 'solid', label: 'Completed', tip: 'Completed · now' },
      name: 'plan',
      number: '#1',
      pill: { text: 'Approved', tone: 'ok' },
      relation: '↳ after your answer',
      summary: 'Done.',
      duration: { text: '1m 2s', ratio: 0.5 },
      detail: [{ label: 'Model', value: 'sonnet' }, { label: 'Role', value: null }],
      ...extra,
    });

    it('builds an ordered list of rows with a dot, name, number, pill, relation, summary and duration bar', () => {
      const timeline = kit();
      const item = timeline.item(row({ tone: 'info' }));
      const list = timeline([item]);
      expect(list.tagName).toBe('OL');
      expect(list.className).toBe('mg-tl');
      expect(item.tagName).toBe('LI');
      expect(item.className).toContain('mg-tl-item--info');
      const dot = find(item, 'mg-tl-dot');
      expect(dot?.className).toBe('mg-tl-dot mg-tl-dot--ok mg-tl-dot--solid');
      expect(dot?.attrs['data-tip']).toBe('Completed · now');
      expect(dot && find(dot, 'mg-visually-hidden')?.textContent).toBe('Completed');
      expect(find(item, 'mg-tl-name')?.textContent).toBe('plan');
      expect(find(item, 'mg-tl-number')?.textContent).toBe('#1');
      expect(find(item, 'mg-tl-pill')?.className).toBe('mg-tl-pill mg-tl-pill--ok');
      expect(find(item, 'mg-tl-relation')?.textContent).toBe('↳ after your answer');
      expect(find(item, 'mg-tl-summary')?.textContent).toBe('Done.');
      expect(find(item, 'mg-tl-duration-text')?.textContent).toBe('1m 2s');
      expect(find(item, 'mg-tl-bar-fill')?.style.values['--mg-tl-ratio']).toBe('0.5');
    });

    it('leaves out an absent pill, relation, summary and number, and draws a placeholder without a duration', () => {
      const item = kit().item(row({ pill: null, relation: null, summary: null, number: null, duration: null }));
      for (const name of ['mg-tl-pill', 'mg-tl-relation', 'mg-tl-summary', 'mg-tl-number', 'mg-tl-bar']) {
        expect(find(item, name)).toBeUndefined();
      }
      expect(find(item, 'mg-tl-duration-text')?.textContent).toBe('—');
    });

    it('toggles through one native button that holds the dot, main text and duration, linked to a sibling detail', () => {
      const item = kit().item(row());
      const [button, detail] = item.children;
      expect(button.tagName).toBe('BUTTON');
      expect(button.type).toBe('button');
      expect(button.className).toBe('mg-tl-row');
      expect(find(button, 'mg-tl-dot')).toBeDefined();
      expect(find(button, 'mg-tl-name')).toBeDefined();
      expect(find(button, 'mg-tl-duration')).toBeDefined();
      expect(button.descendants().some((node) => node.tagName === 'DL')).toBe(false);
      expect(detail.tagName).toBe('DL');
      expect(button.getAttribute('aria-controls')).toBe(detail.id);
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(detail.hidden).toBe(true);
      // A pair without a value is left out.
      expect(detail.children.map((node) => node.textContent)).toEqual(['Model', 'sonnet']);

      button.click();
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(detail.hidden).toBe(false);
      expect(item.className).toContain('mg-tl-item--open');
      button.click();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(detail.hidden).toBe(true);
    });

    it('names the button from its label and describes it with the state detail, relation and summary', () => {
      const [button] = kit().item(row({ label: 'plan #1, Approved, 1m 2s', stateDetail: 'Completed' })).children;
      expect(button.getAttribute('aria-label')).toBe('plan #1, Approved, 1m 2s');
      const described = (button.getAttribute('aria-describedby') ?? '').split(' ');
      expect(described).toHaveLength(3);
      const root = button.descendants();
      const texts = described.map((id) => root.find((node) => node.id === id)?.textContent);
      expect(texts).toEqual(['Completed', '↳ after your answer', 'Done.']);
    });

    it('sets no label or description on a button without them, and none on a static row', () => {
      const [button] = kit().item(row({ summary: null, relation: null })).children;
      expect(button.getAttribute('aria-label')).toBeNull();
      expect(button.getAttribute('aria-describedby')).toBeNull();
      const [plain] = kit().item(row({ key: undefined, label: 'x', summary: 'y' })).children;
      expect(plain.getAttribute('aria-label')).toBeNull();
      expect(plain.getAttribute('aria-describedby')).toBeNull();
    });

    it('keeps a row open across a rebuild with the same key, and isolates other keys', () => {
      const timeline = kit();
      timeline.item(row({ key: 'a' })).children[0].click();
      const again = timeline.item(row({ key: 'a' }));
      const other = timeline.item(row({ key: 'b' }));
      expect(again.children[0].getAttribute('aria-expanded')).toBe('true');
      expect(again.children[1].hidden).toBe(false);
      expect(other.children[0].getAttribute('aria-expanded')).toBe('false');
    });

    it('draws a static row with no button, no detail and no chevron without a key or detail', () => {
      const timeline = kit();
      for (const extra of [{ key: undefined }, { detail: [] }]) {
        const item = timeline.item(row(extra));
        expect(item.descendants().some((node) => node.tagName === 'BUTTON' || node.tagName === 'DL')).toBe(false);
        expect(find(item, 'mg-tl-chevron')).toBeUndefined();
        expect(item.children[0].getAttribute('aria-expanded')).toBeNull();
      }
    });
  });

  it('itemCard link: one button holds everything, the chevron is last, and tools are ignored', () => {
    const { ui } = load();
    let clicked = 0;
    const statusState = { icon: 'pass', tone: 'ok', text: 'Completed', compact: true };
    const tool = call(ui.iconButton, 'Copy', { icon: 'copy', onClick: () => undefined });
    const card = call(ui.itemCard, {
      leading: 'file',
      title: 'plan.md',
      meta: [{ text: 'outputs/plan.md', mono: true }],
      status: statusState,
      tools: [tool],
      onClick: () => (clicked += 1),
    });
    expect(card.className).toBe('mg-item mg-item--link');
    const [head] = card.children;
    expect(head.className).toBe('mg-item-head');
    expect(head.children).toHaveLength(1);
    const [link] = head.children;
    expect(link.tagName).toBe('BUTTON');
    expect(link.type).toBe('button');
    expect(link.className).toBe('mg-item-link');
    expect(link.children.map((child) => child.className)).toEqual([
      'mg-item-leading',
      'mg-item-main',
      'mg-status mg-status--ok mg-status--compact',
      'mg-item-afford',
    ]);
    expect(link.attrs['aria-label']).toBe('plan.md — outputs/plan.md');
    expect(card.descendants().some((node) => node === tool)).toBe(false);
    link.click();
    expect(clicked).toBe(1);
  });

  it('itemCard collapsible: leadStatus puts the status before the title instead of in the end slot', () => {
    const { ui } = load();
    const status = { icon: 'pass', tone: 'ok', text: 'Completed' };
    const end = call(ui.itemCard, { key: 'card:e', title: 'plan', status, body: [] });
    const lead = call(ui.itemCard, { key: 'card:l', title: 'plan', status, leadStatus: true, body: [] });
    const headOf = (card: ReturnType<typeof call>) => card.children[0].children[1].children[0];
    expect(headOf(end).children.map((child) => child.className)).toEqual(['mg-collapsible-main', 'mg-item-end']);
    const [main] = headOf(lead).children;
    expect(headOf(lead).children).toHaveLength(1);
    expect(main.children[0].className).toBe('mg-status mg-status--ok');
    expect(main.children[1].className).toBe('mg-collapsible-title');
  });

  it('itemCard collapsible: actions are always-visible buttons, apart from the hover-only tools', () => {
    const { ui } = load();
    const action = call(ui.button, 'Run again', { kind: 'secondary', onClick: () => undefined });
    const tool = call(ui.iconButton, 'Open', { icon: 'go-to-file', onClick: () => undefined });
    const card = call(ui.itemCard, { key: 'card:a', title: 'next', actions: [action], tools: [tool], body: [] });
    const [summary] = card.children;
    const [head] = summary.children[1].children;
    const trailing = head.children[head.children.length - 1];
    expect(trailing.className).toBe('mg-item-end');
    expect(trailing.children.map((child) => child.className)).toEqual(['mg-collapsible-actions', 'mg-collapsible-tools']);
    expect(trailing.children[0].children[0]).toBe(action);
  });

  it('itemCard link: no tooltip; the accessible name carries the title and metadata', () => {
    const { ui } = load();
    const card = call(ui.itemCard, {
      leading: 'file',
      title: 'note.md',
      meta: [{ text: 'outputs/note.md', mono: true }],
      onClick: () => undefined,
    });
    const [head] = card.children;
    const [link] = head.children;
    expect(link.textContent).toContain('note.md');
    expect(link.attrs['aria-label']).toBe('note.md — outputs/note.md');
    expect(link.attrs['data-tip']).toBeUndefined();
  });

  it('itemCard collapsible keeps its open state by key and appends the body', () => {
    const { ui } = load();
    const first = call(ui.itemCard, { key: 'card:k', title: 'next', body: ['content'] });
    expect(first.tagName).toBe('DETAILS');
    expect(first.className).toBe('mg-details mg-collapsible');
    expect(first.open).toBe(false);
    expect(first.children[1].className).toBe('mg-collapsible-body');
    first.open = true;
    first.handlers.toggle[0]();
    const second = call(ui.itemCard, { key: 'card:k', title: 'next', body: [] });
    expect(second.open).toBe(true);
  });

  it('collapsibleCard columns: the body lays its blocks out in a grid only when asked', () => {
    const { ui } = load();
    const bodyOf = (options: Record<string, unknown>): FakeElement => {
      const card = call(ui.collapsibleCard, { key: 'card:cols', title: 'plan', body: [], ...options });
      return card.children[1];
    };
    expect(bodyOf({ columns: true }).className).toBe('mg-collapsible-body mg-collapsible-body--columns');
    expect(bodyOf({}).className).toBe('mg-collapsible-body');
    const css = readFileSync(path.join(media, 'shared/base.css'), 'utf8');
    expect(css).toMatch(/\.mg-collapsible-body--columns \{\s+display: grid;/);
  });

  it('collapsibleCard alias keeps the previous head DOM: badge, uncut title, joined summary, tools', () => {
    const { ui } = load();
    const tool = call(ui.iconButton, 'Open', { icon: 'go-to-file', onClick: () => undefined });
    const card = call(ui.collapsibleCard, {
      key: 'card:wf',
      number: 1,
      title: 'next-wf',
      summary: ['Do the next task', ''],
      tools: [tool],
      body: [],
    });
    expect(card.className).toBe('mg-details mg-collapsible');
    const [summary] = card.children;
    const [, heading] = summary.children;
    const [head] = heading.children;
    expect(head.className).toBe('mg-collapsible-head');
    const [badge, main, tools] = head.children;
    expect(badge.className).toBe('mg-badge');
    expect(main.children[0].className).toBe('mg-collapsible-title');
    expect(main.children[0].textContent).toBe('next-wf');
    expect(main.children[1].className).toBe('mg-collapsible-summary');
    expect(main.children[1].textContent).toBe('Do the next task');
    expect(main.attrs['data-tip']).toBeUndefined();
    expect(tools.className).toBe('mg-collapsible-tools');
    expect(tools.children[0]).toBe(tool);
  });

  it('itemCard titleLines and meta: the clamp class keeps the full text; a refValue carries its value in data-tip', () => {
    const { ui } = load();
    const full = 'A child task long enough that two lines cannot hold all of it';
    const ref = call(ui.refValue, '123e4567-e89b-12d3-a456-426614174000', { kind: 'id' });
    const card = call(ui.itemCard, { title: full, titleLines: 2, meta: ['first', { text: 'path', mono: true }, ref] });
    const [head] = card.children;
    const [main] = head.children;
    const [title, meta] = main.children;
    expect(title.className).toBe('mg-item-title mg-item-title--clamp-2');
    expect(title.textContent).toBe(full);
    expect(head.attrs['data-tip']).toBeUndefined();
    expect(meta.className).toBe('mg-item-meta');
    expect(meta.children[1].className).toBe('mg-mono');
    expect(ref.className).toBe('mg-ref mg-ref--id');
    expect(ref.dataset.tip).toBe('123e4567-e89b-12d3-a456-426614174000');
  });

  it('refValue.copyButton is a named icon button, separate from the value', () => {
    const { ui } = load();
    let copied = 0;
    const refValue = ui.refValue as unknown as {
      copyButton: (label: string, onCopy: () => void) => FakeElement;
    };
    const button = refValue.copyButton('Copy session ID', () => (copied += 1));
    expect(button.tagName).toBe('BUTTON');
    expect(button.className).toContain('mg-btn--icon');
    expect(button.attrs['aria-label']).toBe('Copy session ID');
    expect(button.attrs['data-tip']).toBe('Copy session ID');
    button.click();
    expect(copied).toBe(1);
  });

  it('menuButton: groups items with separators, drops stray ones, and aligns the popup to either edge', () => {
    const { ui } = load();
    const menuButton = ui.menuButton as unknown as (options: Record<string, unknown>) => FakeElement;
    const noop = (): void => undefined;
    const menu = menuButton({
      label: '⋯',
      items: [
        { separator: true },
        { label: 'A', onSelect: noop },
        { separator: true },
        { separator: true },
        { label: 'B', onSelect: noop },
        { separator: true },
      ],
    });
    const [, list] = menu.children;
    expect(list.children.map((child) => child.attrs.role)).toEqual(['menuitem', 'separator', 'menuitem']);
    expect(list.className).toBe('mg-menu-list');
    const aligned = menuButton({ label: '⋯', align: 'end', items: [{ label: 'A', onSelect: noop }] });
    expect(aligned.children[1].className).toBe('mg-menu-list mg-menu-list--end');
  });

  it('details facts and ruled: a quiet summary beside the heading and the top rule', () => {
    const { ui } = load();
    const node = call(ui.details, 'Advanced', { facts: ['a', '', 'b'], ruled: true });
    expect(node.className).toBe('mg-details mg-details--ruled');
    const [summary] = node.children;
    const [, heading] = summary.children;
    expect(heading.textContent).toBe('Advanceda, b');
    const [facts] = heading.children;
    expect(facts.className).toBe('mg-summary');
    expect(facts.textContent).toBe('a, b');
  });

  it('stack, actions, denseList and plainList build the kit wrappers', () => {
    const { ui } = load();
    expect(call(ui.stack, [call(ui.itemCard, { title: 'a' })], { gap: 'card' }).className).toBe('mg-card-stack');
    expect(call(ui.stack, [call(ui.itemCard, { title: 'a' })]).className).toBe('mg-block-stack');
    expect(call(ui.actions, [call(ui.button, 'A')]).className).toBe('mg-actions');
    const dense = call(ui.denseList, ['a', { text: 'b', className: 'mg-muted' }]);
    expect(dense.tagName).toBe('UL');
    expect(dense.className).toBe('mg-list');
    expect(dense.children.map((child) => [child.tagName, child.textContent, child.className])).toEqual([
      ['LI', 'a', ''],
      ['LI', 'b', 'mg-muted'],
    ]);
    const plain = call(ui.plainList, ['x', 'y'], { mono: true });
    expect(plain.tagName).toBe('UL');
    expect(plain.className).toBe('mg-list--plain');
    expect(plain.children.map((child) => child.className)).toEqual(['mg-mono', 'mg-mono']);
  });

  it('keyValues: label/value pairs, a tone and a tool at the end of the row', () => {
    const { ui } = load();
    const tool = call(ui.iconButton, 'Copy', { icon: 'copy', onClick: () => undefined });
    const list = call(ui.keyValues, [
      { label: 'Latest execution', value: 'draft · attempt 1' },
      { label: 'Blocker', value: 'needs a token', tone: 'warn', tools: [tool] },
      { label: 'Hash', value: 'abc', mono: true },
    ]);
    expect(list.tagName).toBe('DL');
    expect(list.className).toBe('mg-kv');
    const [first, firstValue, , secondValue, , thirdValue] = list.children;
    expect(first.tagName).toBe('DT');
    expect(first.textContent).toBe('Latest execution');
    expect(firstValue.tagName).toBe('DD');
    expect(firstValue.children[0].className).toBe('mg-kv-value');
    expect(firstValue.children[0].textContent).toBe('draft · attempt 1');
    expect(secondValue.children[0].className).toBe('mg-kv-value mg-warn');
    expect(secondValue.children[1].className).toBe('mg-kv-tools');
    expect(secondValue.children[1].children[0]).toBe(tool);
    expect(thirdValue.children[0].className).toBe('mg-kv-value mg-mono');
  });

  it('empty with an icon keeps the message and the icon; statusIndicator compact keeps the hidden text', () => {
    const { ui } = load();
    const empty = call(ui.empty, 'Nothing here', { icon: 'folder' });
    expect(empty.className).toBe('mg-empty');
    expect(empty.children[0].className).toBe('mg-empty-icon');
    expect(empty.children[1].textContent).toBe('Nothing here');
    const status = call(ui.statusIndicator, { icon: 'pass', tone: 'ok', text: 'Completed', compact: true });
    expect(status.className).toBe('mg-status mg-status--ok mg-status--compact');
    expect(status.classList.contains('mg-status--compact')).toBe(true);
    expect(status.attrs['data-tip']).toBe('Completed');
    expect(status.children[1].className).toBe('mg-visually-hidden');
    expect(status.children[1].textContent).toBe('Completed');
  });

  it('fieldTag and fieldToggle: focusable tag with its tooltip, and a checkbox that reports its state', () => {
    const { ui } = load();
    const tag = call(ui.fieldTag, 'Overridden', { icon: 'warning', tip: 'Set in workspace settings' });
    expect(tag.className).toBe('mg-field-tag');
    expect(tag.children[1].textContent).toBe('Overridden');
    expect(tag.dataset.tip).toBe('Set in workspace settings');
    expect(tag.attrs['aria-label']).toBe('Overridden. Set in workspace settings');
    expect(tag.tabIndex).toBe(0);
    const seen: boolean[] = [];
    const toggle = call(ui.fieldToggle, 'Override', {
      checked: true,
      path: 'agents.planner.override',
      ariaLabel: 'Override the role',
      onChange: (checked: boolean) => seen.push(checked),
    });
    expect(toggle.tagName).toBe('LABEL');
    expect(toggle.className).toBe('mg-field-toggle');
    const [box, label] = toggle.children;
    expect(box.tagName).toBe('INPUT');
    expect(box.type).toBe('checkbox');
    expect(box.checked).toBe(true);
    expect(box.dataset.path).toBe('agents.planner.override');
    expect(box.attrs['aria-label']).toBe('Override the role');
    expect(label.textContent).toBe('Override');
    box.checked = false;
    box.handlers.change[0]();
    expect(seen).toEqual([false]);
  });

  it('field and grid density: roomy adds its modifier only when asked', () => {
    const { ui } = load();
    const control = call(ui.text, { value: '', path: 'a', onInput: () => undefined });
    expect(call(ui.field, { label: 'A', path: 'a', control }).className).toBe('mg-field');
    const roomy = call(ui.field, { label: 'A', path: 'a', control, density: 'roomy' });
    expect(roomy.className).toBe('mg-field mg-field--roomy');
    expect(call(ui.grid, []).className).toBe('mg-field-grid');
    expect(call(ui.grid, [], { density: 'roomy' }).className).toBe('mg-field-grid mg-field-grid--roomy');
  });
  describe('chart and layout blocks', () => {
    const cssRule = () => {
      const css = readFileSync(path.join(media, 'shared/base.css'), 'utf8');
      return (selector: string): string => {
        const start = css.indexOf(`\n${selector} {`);
        expect(start, selector).toBeGreaterThan(-1);
        return css.slice(start, css.indexOf('}', start));
      };
    };
    const has = (node: FakeElement, name: string): boolean => node.className.split(' ').includes(name);
    const all = (root: FakeElement, name: string): FakeElement[] =>
      root.descendants().filter((node) => has(node, name));

    it('hero: panels with label, value, unit, alerts, a joined sub line and children', () => {
      const { ui } = load();
      const chip = call(ui.chip, 'partial', { tone: 'warn' });
      const bar = call(ui.stackedBar, []);
      const node = call(ui.hero, [
        { label: 'Known cost', value: '$1.00', alerts: [chip], sub: ['2 of 3 reported', '', '1 missing'] },
        { label: 'Wall time', value: '5m', unit: 'first start to last finish', children: [bar] },
      ]);
      expect(node.className).toBe('mg-hero');
      const [cost, wall] = node.children;
      expect(cost.className).toBe('mg-hero-panel');
      expect(all(cost, 'mg-hero-label')[0].textContent).toBe('Known cost');
      expect(all(cost, 'mg-hero-value')[0].textContent).toBe('$1.00');
      expect(all(cost, 'mg-hero-row')[0].children).toContain(chip);
      expect(all(cost, 'mg-hero-sub')[0].textContent).toBe('2 of 3 reported · 1 missing');
      expect(all(cost, 'mg-hero-unit')).toHaveLength(0);
      expect(all(wall, 'mg-hero-unit')[0].textContent).toBe('first start to last finish');
      expect(all(wall, 'mg-hero-sub')).toHaveLength(0);
      expect(wall.children).toContain(bar);
    });

    it('statTiles: value and note, a zero value, absent note, and warn and error tones', () => {
      const { ui } = load();
      const node = call(ui.statTiles, [
        { label: 'Executions', value: 0, note: 'none' },
        { label: 'Turns', value: '4' },
        { label: 'Failures', value: 2, note: 'red', tone: 'error' },
        { label: 'Verify', value: 1, note: 'uncaptured', tone: 'warn' },
        { label: 'Odd', value: 1, note: 'x', tone: 'bogus' },
      ]);
      expect(node.className).toBe('mg-stat-tiles');
      const tiles = all(node, 'mg-stat-tile');
      expect(tiles).toHaveLength(5);
      expect(all(tiles[0], 'mg-stat-value')[0].textContent).toBe('0');
      expect(all(tiles[1], 'mg-stat-note')).toHaveLength(0);
      expect(all(tiles[2], 'mg-stat-note--error')).toHaveLength(1);
      expect(all(tiles[3], 'mg-stat-note--warn')).toHaveLength(1);
      expect(all(tiles[4], 'mg-stat-note')[0].className).toBe('mg-stat-note');
    });

    it('stackedBar: decorative, clamped ratios through CSSOM, closed colors, thin size, empty segments left out', () => {
      const { ui } = load();
      const node = call(
        ui.stackedBar,
        [
          { ratio: 0.5, color: 'bar-2' },
          { ratio: 3, color: 'nope' },
          { ratio: -1, color: 'bar' },
          { ratio: 0, color: 'bar' },
          { ratio: Number.NaN, color: 'bar' },
          { ratio: 0.25, color: 'muted' },
        ],
        { size: 'thin' },
      );
      expect(node.className).toBe('mg-stackbar mg-stackbar--thin');
      expect(node.getAttribute('aria-hidden')).toBe('true');
      expect(node.children.map((part) => part.className)).toEqual([
        'mg-stackbar-seg mg-stackbar-seg--bar-2',
        'mg-stackbar-seg mg-stackbar-seg--bar',
        'mg-stackbar-seg mg-stackbar-seg--muted',
      ]);
      expect(node.children.map((part) => part.style.values['--mg-stack-ratio'])).toEqual(['0.5', '1', '0.25']);
      expect(node.children.every((part) => part.getAttribute('style') === null)).toBe(true);
      expect(call(ui.stackedBar, []).className).toBe('mg-stackbar');
    });

    it('chartLegend: its own class, decorative swatch, unknown color falls back, and the fieldset legend is unchanged', () => {
      const { ui } = load();
      const node = call(ui.chartLegend, [
        { label: 'Input', color: 'bar', value: '10', note: '50%' },
        { label: 'Other', color: 'zzz', value: '—' },
      ]);
      expect(node.className).toBe('mg-chart-legend');
      expect(node.descendants().some((child) => has(child, 'mg-legend'))).toBe(false);
      const [first, second] = node.children;
      const [swatch] = all(first, 'mg-chart-swatch');
      expect(swatch.className).toBe('mg-chart-swatch mg-chart-swatch--bar');
      expect(swatch.getAttribute('aria-hidden')).toBe('true');
      expect(all(first, 'mg-chart-note')[0].textContent).toBe('50%');
      expect(all(second, 'mg-chart-note')).toHaveLength(0);
      expect(all(second, 'mg-chart-swatch--bar')).toHaveLength(1);
      const css = readFileSync(path.join(media, 'shared/base.css'), 'utf8');
      expect(css).toMatch(/\n\.mg-legend \{/);
      expect(css).not.toMatch(/\.mg-chart-legend[^{]*\.mg-legend|\.mg-legend[^{]*\.mg-chart-legend/);
      expect(readFileSync(path.join(media, 'shared/form.js'), 'utf8')).toContain('mg-legend');
    });

    it('valueTable: three cells per row, mono name, muted value; the CSS shares columns and wraps name and note', () => {
      const { ui } = load();
      const node = call(ui.valueTable, [
        { name: 'claude/opus', mono: true, note: '2 executions', value: '$1.00' },
        { name: 'other/model', note: '· no cost reported', value: '—', muted: true },
      ]);
      expect(node.className).toBe('mg-value-table');
      const [a, b] = node.children;
      expect(a.children.map((cell) => cell.className)).toEqual(['mg-value-name mg-mono', 'mg-value-note', 'mg-value-value']);
      expect(b.children.map((cell) => cell.className)).toEqual(['mg-value-name', 'mg-value-note', 'mg-value-value mg-value-value--muted']);
      const rule = cssRule();
      // The table owns the tracks and each row takes them as a subgrid, so one row's value cannot resize the columns
      // of another row.
      expect(rule('.mg-value-table')).toContain('grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) max-content');
      expect(rule('.mg-value-row')).toContain('grid-template-columns: subgrid');
      expect(rule('.mg-value-row')).toContain('grid-column: 1 / -1');
      expect(rule('.mg-value-row')).not.toContain('max-content');
      expect(rule('.mg-value-note')).toContain('overflow-wrap: anywhere');
      expect(rule('.mg-value-value')).toContain('white-space: nowrap');
    });

    it('meterList: a bar sized through CSSOM and clamped, none without a ratio, and the chips after the value', () => {
      const { ui } = load();
      const chip = call(ui.chip, '2 executions');
      const node = call(ui.meterList, [
        { name: 'plan', ratio: 2, value: '1m', chips: [chip] },
        { name: 'build', ratio: null, value: '—' },
        { name: 'test', ratio: 0, value: '0s' },
      ]);
      expect(node.className).toBe('mg-meters');
      const [plan, build, test] = node.children;
      expect(all(plan, 'mg-meter-name')[0].className).toBe('mg-meter-name mg-mono');
      expect(all(plan, 'mg-meter-bar')[0].getAttribute('aria-hidden')).toBe('true');
      expect(all(plan, 'mg-meter-fill')[0].style.values['--mg-meter-ratio']).toBe('1');
      expect(all(plan, 'mg-meter-chips')[0].children).toContain(chip);
      expect(all(build, 'mg-meter-fill')).toHaveLength(0);
      expect(all(build, 'mg-meter-bar--none')).toHaveLength(1);
      expect(all(build, 'mg-meter-chips')).toHaveLength(0);
      expect(all(test, 'mg-meter-fill')[0].style.values['--mg-meter-ratio']).toBe('0');
      // The list owns the tracks and each row is a subgrid: equal ratios give equal lengths whatever the time label.
      const rule = cssRule();
      expect(rule('.mg-meters')).toContain('grid-template-columns: fit-content(14em) minmax(60px, 1fr) max-content');
      expect(rule('.mg-meter')).toContain('grid-template-columns: subgrid');
      expect(rule('.mg-meter')).toContain('grid-column: 1 / -1');
      expect(rule('.mg-meter')).not.toContain('max-content');
    });

    it('layout: the hero is one column below 640px, the narrow tracks are shared, and the card heads place their parts', () => {
      const css = readFileSync(path.join(media, 'shared/base.css'), 'utf8');
      const rule = cssRule();
      // Above 640px each panel is its own column; the explicit single column below does not depend on a track minimum.
      expect(rule('.mg-hero')).toContain('grid-auto-flow: column');
      expect(rule('.mg-hero')).not.toContain('auto-fit');
      const narrow = css.slice(css.lastIndexOf('@media (max-width: 640px) {'));
      const inNarrow = (selector: string): string => {
        const start = narrow.indexOf(`\n  ${selector} {`);
        expect(start, selector).toBeGreaterThan(-1);
        return narrow.slice(start, narrow.indexOf('}', start));
      };
      expect(inNarrow('.mg-hero')).toContain('grid-template-columns: minmax(0, 1fr)');
      expect(inNarrow('.mg-hero')).toContain('grid-auto-flow: row');
      expect(inNarrow('.mg-meters')).toContain('grid-template-columns: minmax(0, 1fr) max-content');
      expect(inNarrow('.mg-value-table')).toContain('grid-template-columns: minmax(0, 1fr) max-content');
      expect(narrow).not.toContain('\n  .mg-meter {');
      expect(narrow).not.toContain('\n  .mg-value-row {');
      // A collapsible head with an aside and trailing controls has a track for each, so neither is auto-placed.
      expect(rule('.mg-collapsible-head--aside.mg-collapsible-head--end')).toContain(
        'grid-template-columns: auto minmax(0, 1fr) auto auto',
      );
      expect(rule('.mg-collapsible-head--aside.mg-collapsible-head--end.mg-collapsible-head--no-lead')).toContain(
        'grid-template-columns: minmax(0, 1fr) auto auto',
      );
      expect(rule('.mg-collapsible-head--end > .mg-collapsible-tools')).toContain('grid-column: -2 / -1');
      expect(inNarrow('.mg-item-link--aside')).toContain('flex-wrap: wrap');
      expect(inNarrow('.mg-item-link--aside > .mg-item-aside')).toContain('flex: 1 0 100%');
      // The title region claims no width of its own, so a long title wraps inside it and the chevron stays on the
      // first line (checked in headless Chrome at 604px and 834px, with a long title and a trailing status).
      expect(inNarrow('.mg-item-link--aside > .mg-item-main')).toContain('flex: 1 1 0');
      expect(inNarrow('.mg-item-link--aside > .mg-item-main')).toContain('min-width: 0');
    });

    it('stackedBar: segments shrink together, so the gaps of high contrast fit inside the track', () => {
      const rule = cssRule();
      expect(rule('.mg-stackbar-seg')).toContain('flex: 0 1 auto');
      expect(rule('.mg-stackbar-seg')).toContain('min-width: 0');
      expect(rule('.mg-stackbar')).toContain('gap: 2px');
      // The bar does not reuse the layout helper `mg-stack`, whose rule adds a margin between its children.
      const { ui } = load();
      expect(call(ui.stackedBar, []).className.split(' ')).not.toContain('mg-stack');
    });
  });

  describe('card aside', () => {
    const has = (node: FakeElement, name: string): boolean => node.className.split(' ').includes(name);
    const find = (root: FakeElement, name: string): FakeElement | undefined =>
      root.descendants().find((node) => has(node, name));

    it('static: the aside follows the main region and carries a strong value over a muted note', () => {
      const { ui } = load();
      const card = call(ui.itemCard, { title: 'Run', aside: { value: '5m', note: '$1.00' } });
      const [head] = card.children;
      expect(has(head, 'mg-item-head--aside')).toBe(true);
      expect(head.children.map((child) => child.className)).toEqual(['mg-item-main', 'mg-item-aside']);
      expect(find(head, 'mg-item-aside-value')?.textContent).toBe('5m');
      expect(find(head, 'mg-item-aside-note')?.textContent).toBe('$1.00');
    });

    it('link: the aside sits inside the button before the chevron and is part of the accessible name', () => {
      const { ui } = load();
      const card = call(ui.itemCard, { title: 'Run', summary: ['plan'], aside: { value: '5m', note: '—' }, onClick: () => undefined });
      const [[button]] = card.children.map((child) => child.children);
      expect(button.children.map((child) => child.className)).toEqual(['mg-item-main', 'mg-item-aside', 'mg-item-afford']);
      expect(button.getAttribute('aria-label')).toBe('Run — plan · 5m · —');
    });

    it('collapsible: the aside follows the main region and refresh redraws it', () => {
      const { ui } = load();
      let value = '5m';
      const card = call(ui.collapsibleCard, {
        key: 'aside:1',
        number: 1,
        title: 'plan',
        aside: { value, note: '$1.00' },
        body: [],
        describe: () => ({ aside: { value, note: '$2.00' } }),
      });
      const head = find(card, 'mg-collapsible-head') as FakeElement;
      expect(has(head, 'mg-collapsible-head--aside')).toBe(true);
      expect(head.children.map((child) => child.className)).toEqual(['mg-badge', 'mg-collapsible-main', 'mg-item-aside']);
      value = '6m';
      (card as unknown as { refresh: () => void }).refresh();
      const redrawn = find(card, 'mg-collapsible-head') as FakeElement;
      expect(find(redrawn, 'mg-item-aside-value')?.textContent).toBe('6m');
      expect(find(redrawn, 'mg-item-aside-note')?.textContent).toBe('$2.00');
    });

    it('without an aside the head DOM is unchanged in every mode', () => {
      const { ui } = load();
      const stat = call(ui.itemCard, { title: 'Run' });
      expect(stat.children[0].className).toBe('mg-item-head');
      const link = call(ui.itemCard, { title: 'Run', onClick: () => undefined });
      expect(link.children[0].children[0].children.map((child) => child.className)).toEqual(['mg-item-main', 'mg-item-afford']);
      const coll = call(ui.collapsibleCard, { key: 'plain:1', number: 1, title: 'plan', body: [] });
      const head = find(coll, 'mg-collapsible-head') as FakeElement;
      expect(head.className).toBe('mg-collapsible-head');
      expect(find(coll, 'mg-item-aside')).toBeUndefined();
      expect(call(ui.itemCard, { title: 'Run', aside: {} }).children[0].className).toBe('mg-item-head');
    });
  });
});

describe('UI kit boundaries', () => {
  const TEXT_UTILITIES = new Set(['mg-muted', 'mg-warn', 'mg-error', 'mg-mono']);

  it('page scripts write no mg-* class except the text utilities', () => {
    const pages = [
      'config/config.js',
      'config/configform.js',
      'workfloweditor/workflowEditor.js',
      'workfloweditor/workflowForm.js',
      'session/metrics.js',
      'session/overview.js',
      'session/overviewProgress.js',
      'session/summary.js',
      'session/results.js',
    ];
    for (const file of pages) {
      const source = readFileSync(path.join(media, file), 'utf8');
      const found = [...source.matchAll(/\bmg-[a-z0-9-]+/g)].map((match) => match[0]);
      expect(found.filter((name) => !TEXT_UTILITIES.has(name)), file).toEqual([]);
    }
  });

  it('the timeline keeps a shared duration track with a minimum, wraps a long pill, and joins the dots with the rail', () => {
    const css = readFileSync(path.join(media, 'shared/base.css'), 'utf8');
    const rule = (selector: string): string => {
      const start = css.indexOf(`\n${selector} {`);
      expect(start, selector).toBeGreaterThan(-1);
      return css.slice(start, css.indexOf('}', start));
    };
    // One shared duration track, never narrower than 48px, so every bar is the same share of the same width.
    expect(rule('.mg-tl')).toContain('grid-template-columns: 20px minmax(0, 1fr) minmax(48px, max-content)');
    expect(rule('.mg-tl-item')).toContain('grid-template-columns: subgrid');
    expect(rule('.mg-tl-duration')).toContain('min-width: 48px');
    // A decision is shown verbatim, so a long one wraps inside its track instead of widening the list.
    const pill = rule('.mg-tl-pill');
    expect(pill).not.toContain('nowrap');
    expect(pill).toContain('max-width: 100%');
    expect(pill).toContain('overflow-wrap: anywhere');
    // A dot is 10px tall and starts 7px below its item (2px row padding, 5px margin): the rail runs from the bottom of
    // one dot to the top of the next, one row gap (16px) plus 7px below this item.
    expect(rule('.mg-tl-dot')).toContain('margin-top: 5px');
    expect(rule('.mg-tl-row')).toContain('padding: 2px 4px 2px 0');
    const rail = rule('.mg-tl-item:not(:last-child)::before');
    expect(rail).toContain('top: 17px');
    expect(rail).toContain('bottom: calc(-1 * (var(--mg-space-4) + 7px))');
  });

  it('a reference id or hash is a box the layout can cut, so the ellipsis applies in key-value rows too', () => {
    const css = readFileSync(path.join(media, 'shared/base.css'), 'utf8');
    const block = /\.mg-ref--id,\s*\.mg-ref--hash\s*\{([^}]*)\}/.exec(css);
    expect(block, 'the id/hash reference rule').not.toBeNull();
    const [, rules] = block as RegExpExecArray;
    expect(rules).toContain('display: inline-block');
    expect(rules).toContain('max-width: min(22ch, 100%)');
    expect(rules).toContain('overflow: hidden');
    expect(rules).toContain('text-overflow: ellipsis');
    expect(rules).toContain('white-space: nowrap');
  });

  it('no page stylesheet defines an mg-* selector; the two emptied sheets stay empty', () => {
    for (const file of ['session/session.css', 'session/overview.css', 'config/config.css', 'workfloweditor/workflowEditor.css', 'workfloweditor/workflowForm.css']) {
      const source = readFileSync(path.join(media, file), 'utf8').replaceAll(/\/\*[\s\S]*?\*\//g, '');
      expect(source, file).not.toMatch(/\.mg-[a-z]/);
    }
    expect(readFileSync(path.join(media, 'config/config.css'), 'utf8').replaceAll(/\/\*[\s\S]*?\*\//g, '').trim()).toBe('');
    expect(readFileSync(path.join(media, 'workfloweditor/workflowEditor.css'), 'utf8').replaceAll(/\/\*[\s\S]*?\*\//g, '').trim()).toBe('');
    const form = readFileSync(path.join(media, 'workfloweditor/workflowForm.css'), 'utf8');
    expect(form).not.toMatch(/\.mg-[a-z]/);
    expect(form).toContain('scroll-padding-top');
  });
});
