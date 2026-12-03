// Display components of the Migent UI kit: buttons, banners, chips, rows, sections, cards, the page header. Kit group
// (see docs/ui.md): a component takes data through its parameters, returns a node and reports interaction only
// through the callbacks the caller passes. It reads no model and talks to no host.
// Needs dom.js, copy.js and icons.js loaded first. Contributes to `window.MigentUi`. Every string is set with
// textContent.
//
// Calling convention: at most one positional parameter, the main content (a label or a title); everything else is
// one options object. Shared option names: `path`, `disabled`, `tone`, `kind`, `size`, `onClick`, `children`,
// `actions`, `tip` (the shared `data-tip` tooltip), `title` (the native `title` attribute), `role`.
// `tone` (`ok`, `warn`, `error`, `info`, `muted`) is presentation only. The announcement semantics are the separate
// `role` option (`alert`, `status` or `none`).
(function () {
  'use strict';

  const { el, icon } = window.MigentUi;
  const copy = window.MigentCopy;

  // ---------- buttons ----------

  /**
   * A button. `kind` is primary, secondary, quiet, link or danger; `size` is `'sm'` (compact, 24px), `'md'`
   * (standard, 28px) or `'icon'` (a 28px square for one icon or glyph, as the more menu's trigger). A quiet or danger
   * button is compact unless `size` says otherwise. `tip` is the shared tooltip; `title` the native one; `className` adds a class.
   */
  function button(label, options) {
    const settings = options || {};
    const compact = settings.size ? settings.size === 'sm' : settings.kind === 'quiet' || settings.kind === 'danger';
    const node = el(
      'button',
      label,
      'mg-btn' + (settings.kind ? ' mg-btn--' + settings.kind : '') + (compact ? ' mg-btn--sm' : '') + (settings.size === 'icon' ? ' mg-btn--icon' : ''),
    );
    node.type = 'button';
    node.disabled = settings.disabled === true;
    if (settings.tip) node.setAttribute('data-tip', settings.tip);
    if (settings.title) node.title = settings.title;
    if (settings.className) node.className += ' ' + settings.className;
    node.addEventListener('click', settings.onClick || (() => undefined));
    return node;
  }

  /** A compact link-style action with a plus icon that adds an item to a list. `options`: `onClick`, `disabled`. */
  function addButton(label, options) {
    const node = button('', options);
    node.classList.add('mg-add');
    node.append(icon('add'), label);
    return node;
  }

  /**
   * The add action of a whole section list: a wide button with a dashed outline and a plus icon, placed at the
   * bottom of the list so it is a big target right where the new item appears. `options`: `onClick`, `disabled` and
   * `empty`, the message to show when the list is empty: the block then becomes one dashed frame that holds the
   * message and, under it, the same button without an outline of its own.
   */
  function addBlockButton(label, options) {
    const settings = options || {};
    const node = button('', settings);
    node.classList.add('mg-add-block');
    node.append(icon('add'), label);
    return settings.empty ? empty(settings.empty, { action: node }) : node;
  }

  /**
   * A quiet icon-only action (move up, move down). `label` is its accessible name and tooltip (`data-tip`); the
   * button shows no text. `options`: `icon` (the codicon id), `onClick`, `disabled`, `path` (a `data-path`, so a
   * repaint can put the focus back on it).
   */
  function iconButton(label, options) {
    const settings = options || {};
    const node = button('', { kind: 'quiet', onClick: settings.onClick, disabled: settings.disabled });
    if (settings.path) node.dataset.path = settings.path;
    node.classList.add('mg-btn--icon');
    node.append(icon(settings.icon));
    node.setAttribute('aria-label', label);
    node.setAttribute('data-tip', label);
    return node;
  }

  /**
   * A destructive row action drawn as a trash icon. `label` is its accessible name and tooltip (`data-tip`), so
   * name the row it removes ("Remove decision 2"); the button shows no text. `options`: `onClick`, `disabled`.
   */
  function removeButton(label, options) {
    const settings = options || {};
    const node = button('', { kind: 'danger', onClick: settings.onClick, disabled: settings.disabled });
    node.classList.add('mg-btn--icon');
    node.append(icon('trash'));
    node.setAttribute('aria-label', label);
    node.setAttribute('data-tip', label);
    return node;
  }

  // ---------- messages ----------

  /**
   * One line of a notice: a `mg-alert` in a `tone` (`error` or `warn`). `role` is `alert`, `status` or `none`
   * (the default: no `role`).
   */
  function alertLine(message, options) {
    const settings = options || {};
    const node = el('p', message, 'mg-alert mg-' + (settings.tone || 'error'));
    if (settings.role === 'alert' || settings.role === 'status') node.setAttribute('role', settings.role);
    return node;
  }

  /**
   * The one banner: three columns under a left edge in the tone of the message: the icon, the body (it takes the
   * free width) and the actions (at the end of the row; no column without actions). `options`: `tone` (`ok`, `info`, `warn` or
   * `error`), `icon` (defaults by tone), `lines` (the first is the message, the rest are quieter; a line is a string
   * or `{ text, className }`), `children` (nodes under the lines in the body), `actions` (nodes in the end column) and `role`
   * (`alert`, `status` or `none`; the default follows the tone: `alert` for an error, `status` otherwise).
   */
  function banner(options) {
    const tone = options.tone || 'info';
    const node = el('div', null, 'mg-banner mg-banner--' + tone);
    const role = options.role || (tone === 'error' ? 'alert' : 'status');
    if (role !== 'none') node.setAttribute('role', role);
    const defaults = { ok: 'pass', info: 'info', warn: 'warning', error: 'error' };
    const mark = el('span', null, 'mg-banner__icon');
    mark.append(icon(options.icon || defaults[tone] || 'info'));
    const body = el('div', null, 'mg-banner__body');
    (options.lines || []).forEach((line, index) => {
      const spec = typeof line === 'string' ? { text: line } : line;
      body.append(el('p', spec.text, spec.className || (index === 0 ? '' : 'mg-muted')));
    });
    for (const child of options.children || []) body.append(child);
    node.append(mark, body);
    if (options.actions && options.actions.length > 0) {
      const actions = el('div', null, 'mg-banner__actions');
      actions.append(...options.actions);
      node.append(actions);
    }
    return node;
  }

  /**
   * A banner with a summary and an issue list. `options.issues` is a list of issues and `options.resolve(issue)`,
   * given by the page, returns `{ text, activate }` (a link that calls `activate`) or `{ text }` (plain text). The
   * kit reads no DOM and knows no path, so what an issue points at stays the page's decision.
   */
  function issueBanner(options) {
    const items = el('ul', null, 'mg-list mg-issue-list');
    for (const issue of options.issues) {
      const target = options.resolve(issue);
      const item = el('li');
      if (typeof target.activate === 'function') {
        item.append(button(target.text, { kind: 'link', size: 'md', onClick: target.activate }));
      } else {
        item.append(el('span', target.text));
      }
      items.append(item);
    }
    return banner({ tone: options.tone, lines: [options.summary], children: [items] });
  }

  /** The area under the page header that holds banners and issue lists. */
  function notices(children) {
    const node = el('div', null, 'mg-notices');
    node.append(...children);
    return node;
  }

  /** A short, quiet value such as a role or a count. `options`: `tone` (`ok`, `info`, `warn` or `error`). */
  function chip(label, options) {
    const tone = options && options.tone;
    return el('span', label, 'mg-chip' + (tone ? ' mg-chip--' + tone : ''));
  }

  /** A badge-colored label, such as a state or an artifact name. */
  function pill(label) {
    return el('span', label, 'mg-pill');
  }

  /**
   * A block that states what is missing instead of leaving a blank area. With `options.action` (a node) it is one
   * dashed frame that holds the message and, under it, the action; `options.icon` puts a codicon above the message.
   */
  function empty(message, options) {
    const settings = options || {};
    const action = settings.action;
    if (!action && !settings.icon) return el('p', message, 'mg-empty');
    const frame = el('div', null, 'mg-empty');
    if (settings.icon) {
      const mark = el('span', null, 'mg-empty-icon');
      mark.append(icon(settings.icon));
      frame.append(mark);
    }
    frame.append(el('p', message, 'mg-empty-text'));
    if (action) frame.append(action);
    return frame;
  }

  /**
   * The status badge: an icon and a text, tinted by `tone`. `state` is `{ icon, tone, text, spin?, compact? }`. The
   * text is always rendered too, so color is never the only signal; `compact` hides it visually but keeps it for
   * assistive technology and puts it in the tooltip.
   */
  function statusIndicator(state) {
    const node = el('span', null, 'mg-status mg-status--' + state.tone);
    node.append(icon(state.icon, state.spin));
    if (state.compact) {
      node.classList.add('mg-status--compact');
      node.setAttribute('data-tip', state.text);
      node.append(el('span', state.text, 'mg-visually-hidden'));
    } else {
      node.append(el('span', state.text));
    }
    return node;
  }

  // ---------- lists ----------

  /**
   * One row of a `mg-list` (the `li` to append to a `ul.mg-list`): `main` on the left and `meta` on the right, each a
   * string or a list of nodes. With `onClick` the row is a button. `options`: `main`, `meta`, `onClick`, `title`
   * (native tooltip of the row), `mainClass`, `metaClass`.
   */
  function listRow(options) {
    const row = el(options.onClick ? 'button' : 'div', null, 'mg-row');
    if (options.onClick) {
      row.type = 'button';
      row.addEventListener('click', options.onClick);
    }
    if (options.title) row.title = options.title;
    const part = (content, className) => {
      const node = el('span', typeof content === 'string' ? content : null, className);
      if (Array.isArray(content)) node.append(...content);
      return node;
    };
    row.append(
      part(options.main, 'mg-row-main' + (options.mainClass ? ' ' + options.mainClass : '')),
      part(options.meta, 'mg-row-meta' + (options.metaClass ? ' ' + options.metaClass : '')),
    );
    const item = el('li');
    item.append(row);
    return item;
  }

  /**
   * A dense list (`ul.mg-list`): the tabular rows a page appends one per line, separated by the kit's divider.
   * `items` are nodes (usually `listRow` results), strings or `{ text, className }` specs.
   */
  function denseList(items) {
    const node = el('ul', null, 'mg-list');
    for (const item of items || []) {
      if (typeof item === 'string') node.append(el('li', item));
      else if (isNode(item)) node.append(item);
      else if (item) node.append(el('li', item.text, item.className));
    }
    return node;
  }

  /**
   * A plain list of lines without dividers: activity, commands, inherited options. `items` are strings or nodes;
   * `options.mono` puts the string lines in the mono font.
   */
  function plainList(items, options) {
    const settings = options || {};
    const node = el('ul', null, 'mg-list--plain');
    for (const item of items || []) {
      const line = el('li');
      if (typeof item === 'string') {
        line.textContent = item;
        if (settings.mono) line.classList.add('mg-mono');
      } else if (item) {
        line.append(item);
      }
      node.append(line);
    }
    return node;
  }

  /**
   * A stack of blocks with one rhythm between them: `gap` is `'card'` (the gap between item cards) or `'block'`
   * (the gap between blocks in a body). `children` are the nodes to stack.
   */
  function stack(children, options) {
    const gap = options && options.gap === 'card' ? 'card' : 'block';
    const node = el('div', null, gap === 'card' ? 'mg-card-stack' : 'mg-block-stack');
    node.append(...(children || []));
    return node;
  }

  /** A row of actions: one flex line whose items are buttons or other controls. */
  function actions(children) {
    const node = el('div', null, 'mg-actions');
    node.append(...(children || []));
    return node;
  }

  // ---------- values ----------

  /**
   * A reference value: an id, a hash or a path. Display only: mono, cut at the end (`id`, `hash`) or wrapped
   * (`path`) by CSS, with the full value in the DOM and in the tooltip. The copy action is a separate tool
   * (`refValue.copyButton`), never part of this node, so it can sit outside a link button.
   */
  function refValue(value, options) {
    const kind = options && options.kind;
    const node = el('span', String(value), 'mg-ref' + (kind ? ' mg-ref--' + kind : ''));
    node.dataset.tip = String(value);
    return node;
  }

  /** The copy tool of a reference value: an icon button named by `label` (accessible name and tooltip). */
  refValue.copyButton = function copyButton(label, onCopy) {
    return iconButton(label, { icon: 'copy', onClick: onCopy });
  };

  /**
   * A key-value grid (`dl.mg-kv`): each pair is a quiet label and its value, with an optional tool at the end of
   * the row. `pairs` is `[{ label, value, tone?, mono?, tools? }]`; `value` is a string or a node, and `tools` a
   * list of nodes. `options.dense` tightens the column gap.
   */
  function keyValues(pairs, options) {
    const settings = options || {};
    const list = el('dl', null, 'mg-kv' + (settings.dense ? ' mg-kv--dense' : ''));
    for (const pair of pairs || []) {
      list.append(el('dt', pair.label));
      const cell = el('dd');
      const value = el('div', null, 'mg-kv-value');
      if (typeof pair.value === 'string') value.textContent = pair.value;
      else if (pair.value) value.append(pair.value);
      if (pair.mono) value.classList.add('mg-mono');
      const tone = toneClass(pair.tone);
      if (tone) value.classList.add(tone);
      cell.append(value);
      if (pair.tools && pair.tools.length > 0) {
        const tools = el('span', null, 'mg-kv-tools');
        tools.append(...pair.tools);
        cell.append(tools);
      }
      list.append(cell);
    }
    return list;
  }

  // ---------- collapsibles and menus ----------

  // Open/closed state of <details>, kept in memory so a model re-render does not collapse them.
  const detailsOpen = new Map();

  /**
   * A collapsible block (<details>/<summary>) that stays as the user left it across re-renders.
   * The shared chevron has a box of its own, so a header with chips or a wrapped title keeps the arrow on the
   * first line. `summary` is a string, or a node when the header needs a badge and metadata chips.
   * `options`: `key` (keeps the open state across repaints), `className`, `open` (starts open unless the reader
   * has toggled it), `path` (a `data-path` on the summary, so a repaint can focus the header without opening
   * the block), `facts` (strings shown as a quiet summary beside a string title) and `ruled` (a top rule and the
   * block gap above it).
   */
  function details(summary, options) {
    const settings = options || {};
    const className = ['mg-details', settings.ruled ? 'mg-details--ruled' : '', settings.className || '']
      .filter(Boolean)
      .join(' ');
    const node = el('details', null, className);
    node.open = detailsOpen.has(settings.key) ? detailsOpen.get(settings.key) === true : settings.open === true;
    const head = el('summary', null, 'mg-details-summary');
    if (settings.path) head.dataset.path = settings.path;
    const arrow = el('span', null, 'mg-details-arrow');
    arrow.append(icon('chevron-down'));
    head.append(arrow);
    const heading = el('div', null, 'mg-details-heading');
    if (typeof summary === 'string') heading.textContent = summary;
    else if (summary) heading.append(summary);
    const facts = (settings.facts || []).filter((fact) => fact !== '');
    if (facts.length > 0) heading.append(el('span', facts.join(', '), 'mg-summary'));
    head.append(heading);
    node.append(head);
    node.addEventListener('toggle', () => detailsOpen.set(settings.key, node.open));
    return node;
  }

  // ---------- item cards ----------

  const TITLE_LINES = { 1: ' mg-item-title--clamp-1', 2: ' mg-item-title--clamp-2', 3: ' mg-item-title--clamp-3' };

  function titleClass(base, lines) {
    return base + (TITLE_LINES[lines] || '');
  }

  function isNode(value) {
    return Boolean(value) && typeof value.tagName === 'string';
  }

  function toneClass(tone) {
    if (!tone) return '';
    if (tone === 'muted' || tone === 'warn' || tone === 'error') return 'mg-' + tone;
    return 'mg-status--' + tone;
  }

  function leadingNode(name) {
    const node = el('span', null, 'mg-item-leading');
    node.append(icon(name));
    return node;
  }

  /** The plain text of a list of metadata segments, for the tooltip and the accessible name. */
  function metaText(segments) {
    return segments
      .map((segment) => {
        if (typeof segment === 'string') return segment;
        if (isNode(segment)) return segment.textContent;
        return segment && typeof segment.text === 'string' ? segment.text : '';
      })
      .filter((part) => part !== '')
      .join(' · ');
  }

  /** The rich metadata line: strings and kit nodes separated by the same middle dot as a plain summary. */
  function metaLine(segments) {
    const line = el('span', null, 'mg-item-meta');
    segments.forEach((segment, index) => {
      if (index > 0) line.append(' · ');
      if (typeof segment === 'string') {
        line.append(el('span', segment));
      } else if (isNode(segment)) {
        line.append(segment);
      } else if (segment) {
        const value = el('span', segment.text || '');
        if (segment.mono) value.classList.add('mg-mono');
        const tone = toneClass(segment.tone);
        if (tone) value.classList.add(tone);
        line.append(value);
      }
    });
    return line;
  }

  /** The plain text of a card: its title and metadata, in the same shape as the visible head. */
  function descriptorText(settings, segments, parts) {
    const base = segments.length > 0 ? metaText(segments) : parts.join(' · ');
    const detail = [base, asideText(settings.aside)].filter((part) => part !== '').join(' · ');
    if (settings.title && detail) return settings.title + ' — ' + detail;
    return settings.title || detail;
  }

  /** The plain text of a card's trailing value slot: its value, then its note. */
  function asideText(aside) {
    if (!aside) return '';
    return [aside.value, aside.note].filter((part) => typeof part === 'string' && part !== '').join(' · ');
  }

  /** The trailing value slot of a card head: a strong `value` over a muted `note`; null without either. */
  function asideNode(aside) {
    if (!aside || (!aside.value && !aside.note)) return null;
    const node = el('span', null, 'mg-item-aside');
    if (aside.value) node.append(el('span', aside.value, 'mg-item-aside-value'));
    if (aside.note) node.append(el('span', aside.note, 'mg-item-aside-note'));
    return node;
  }

  /** The accessible name of a link card: its title and metadata. */
  function accessibleName(settings, segments, parts) {
    return descriptorText(settings, segments, parts) || '';
  }


  function itemMain(settings, segments, parts, titleLines, leadingStatus) {
    const main = el('span', null, 'mg-item-main');
    if (leadingStatus) main.append(leadingStatus);
    main.append(el('span', settings.title, titleClass('mg-item-title', titleLines)));
    const alerts = el('span', null, 'mg-item-alerts');
    alerts.append(...(settings.alerts || []));
    if (alerts.children.length > 0) main.append(alerts);
    if (segments.length > 0) main.append(metaLine(segments));
    else if (parts.length > 0) main.append(el('span', parts.join(' · '), 'mg-item-summary'));
    return main;
  }

  function collapsibleItem(settings, segments, parts, titleLines, tone) {
    const tools = settings.tools && settings.tools.length > 0 ? el('span', null, 'mg-collapsible-tools') : null;
    if (tools) tools.append(...settings.tools);
    // Actions are real buttons with a text label, always visible; the hover-only tools stay a separate group.
    const actions = settings.actions && settings.actions.length > 0 ? el('span', null, 'mg-collapsible-actions') : null;
    if (actions) actions.append(...settings.actions);
    const head = el('div', null, 'mg-collapsible-head');
    // The badge and the main region are redrawn by `refresh`; the tools are the same nodes throughout, so a button
    // that holds the focus keeps it.
    const fill = (state) => {
      const lines = TITLE_LINES[state.titleLines] ? state.titleLines : titleLines;
      const rich = Array.isArray(state.meta) ? state.meta : segments;
      const summary = (state.summary || []).filter((part) => part !== '');
      const leadNode = state.number !== undefined
        ? el('span', String(state.number), 'mg-badge' + (state.warn ? ' mg-badge--warn' : ''))
        : state.leading ? leadingNode(state.leading) : null;
      const main = el('span', null, 'mg-collapsible-main');
      // `leadStatus` puts the status before the title, as a static row does, so a list mixing both reads alike.
      const status = state.status ? statusIndicator(state.status) : null;
      if (status && state.leadStatus) main.append(status);
      main.append(el('span', state.title, titleClass('mg-collapsible-title', lines)));
      const alerts = el('span', null, 'mg-collapsible-alerts');
      alerts.append(...(state.alerts || []));
      if (alerts.children.length > 0) main.append(alerts);
      if (rich.length > 0) main.append(metaLine(rich));
      else if (summary.length > 0) main.append(el('span', summary.join(' · '), 'mg-collapsible-summary'));
      const children = [];
      if (leadNode) children.push(leadNode);
      children.push(main);
      const aside = asideNode(state.aside);
      if (aside) children.push(aside);
      const endStatus = state.leadStatus ? null : status;
      const trailing = [endStatus, actions, tools].filter(Boolean);
      if (endStatus || (actions && tools)) {
        const end = el('span', null, 'mg-item-end');
        end.append(...trailing);
        children.push(end);
      } else if (trailing.length > 0) {
        children.push(trailing[0]);
      }
      const ends = children.length > (leadNode ? 1 : 0) + 1 + (aside ? 1 : 0);
      head.className = 'mg-collapsible-head'
        + (leadNode ? '' : ' mg-collapsible-head--no-lead')
        + (aside ? ' mg-collapsible-head--aside' : '')
        + (aside && ends ? ' mg-collapsible-head--end' : '');
      head.replaceChildren(...children);
    };
    fill(settings);
    const node = details(head, {
      key: settings.key,
      className: 'mg-collapsible' + tone,
      open: settings.open,
      path: settings.path,
    });
    const body = el('div', null, 'mg-collapsible-body' + (settings.columns ? ' mg-collapsible-body--columns' : ''));
    body.append(...(settings.body || []));
    node.append(body);
    node.refresh = () => {
      if (typeof settings.describe === 'function') fill({ ...settings, ...settings.describe() });
    };
    return node;
  }

  /**
   * One bordered item card, with three modes decided by the options: collapsible when `body` is given (a `<details>`
   * head that keeps its open state by `key`), link when `onClick` is given (one `<button>` holding the lead, the
   * main region, the `status` and, always last, the chevron; it holds no other control, so `tools` are ignored), and
   * static otherwise (a plain frame: no head band, no hover, no chevron; its `status` sits right after the title).
   * `options`: `title`, `titleLines` (1-3 clamps the title by CSS; the full text stays in the DOM),
   * `number` (index badge) or `leading` (a codicon before the title), `summary` (plain strings joined by ` · `),
   * `meta` (rich segments: strings, `{ text, mono?, tone? }` or kit nodes; replaces `summary`), `status`
   * (`{ icon, tone, text, spin?, compact? }`), `alerts` (warning chips), `tools` (hover-only icon buttons of a
   * collapsible head), `actions` (always-visible kit buttons of a collapsible head), `aside` (`{ value, note }`: a right-aligned value slot after the main region in every mode; in link mode it is part of the accessible name), `tone` (`info`, `warn` or `error` edge), `affordance` (the link mode's trailing icon, default
   * `chevron-right`), `key`, `path`, `open`, `leadStatus` (a collapsible head shows its `status` before the title instead of at the end), `describe`/`refresh`
   * (collapsible header redraw).
   */
  function itemCard(options) {
    const settings = options || {};
    const segments = Array.isArray(settings.meta) ? settings.meta : [];
    const parts = (settings.summary || []).filter((part) => part !== '');
    const titleLines = TITLE_LINES[settings.titleLines] ? settings.titleLines : null;
    const tone = settings.tone ? ' mg-item--' + settings.tone : '';
    if (Array.isArray(settings.body)) return collapsibleItem(settings, segments, parts, titleLines, tone);

    const lead = settings.number !== undefined
      ? el('span', String(settings.number), 'mg-badge' + (settings.warn ? ' mg-badge--warn' : ''))
      : settings.leading ? leadingNode(settings.leading) : null;
    const link = typeof settings.onClick === 'function';
    const status = settings.status ? statusIndicator(settings.status) : null;
    // A static row shows its status at the leading edge, beside the title; a link row keeps it before the chevron.
    const main = itemMain(settings, segments, parts, titleLines, link ? null : status);
    const name = accessibleName(settings, segments, parts);
    const aside = asideNode(settings.aside);
    const head = el('div', null, 'mg-item-head' + (link ? '' : lead ? ' mg-item-head--lead' : '') + (aside && !link ? ' mg-item-head--aside' : ''));
    if (settings.path) head.dataset.path = settings.path;
    if (link) {
      const button = el('button', null, 'mg-item-link' + (aside ? ' mg-item-link--aside' : ''));
      button.type = 'button';
      if (lead) button.append(lead);
      button.append(main);
      if (aside) button.append(aside);
      if (status) button.append(status);
      const afford = el('span', null, 'mg-item-afford');
      afford.append(icon(settings.affordance || 'chevron-right'));
      button.append(afford);
      if (name) button.setAttribute('aria-label', name);
      button.addEventListener('click', settings.onClick);
      head.append(button);
    } else {
      if (lead) head.append(lead);
      head.append(main);
      if (aside) head.append(aside);
    }
    const node = el('div', null, 'mg-item mg-item--' + (link ? 'link' : 'static') + tone);
    node.append(head);
    return node;
  }

  /**
   * A collapsible card on top of `itemCard`'s collapsible mode. It never passes `titleLines` or `meta`, so the title
   * stays uncut and the summary stays the plain joined string; the `mg-collapsible*` head and class names are kept
   * for the pages and tests that already depend on them.
   * `options`: `key`, `number`, `title`, `summary`, `alerts`, `warn`, `open`, `path`, `tools`, `aside`, `body`, `columns`, `describe`.
   * `columns` lays the body blocks out in an auto-fit grid (one column when narrow) instead of stacking them.
   */
  function collapsibleCard(options) {
    const settings = { ...(options || {}) };
    delete settings.titleLines;
    delete settings.meta;
    return itemCard({ ...settings, body: settings.body || [] });
  }

  let closeOpenMenu = null;
  let menuCount = 0;

  /**
   * A menu button following the WAI-ARIA menu-button pattern, for any list of actions.
   * - `items`: `{ label, onSelect }` entries; `{ separator: true }` starts a new group. A separator at either end or
   *   next to another is dropped, so a caller can leave a whole group out without leaving a stray line.
   * - `align`: which edge of the trigger the popup lines up with. `start` (default) opens toward the end of the page,
   *   `end` right-aligns the popup so it opens inward; use `end` for a trigger at the right edge.
   * - `outline`: draw the trigger as an outlined button on the page background instead of a filled one.
   * - `size`: `'icon'` makes the trigger a square, for a glyph label such as `⋯`.
   * - `label` is the trigger text and `ariaLabel` names the trigger and the menu.
   * Enter, Space and ArrowDown open the menu; arrows, Home and End move focus (separators are skipped); Escape closes it
   * and returns focus to the trigger; Tab and an outside click close it.
   */
  function menuButton(options) {
    menuCount += 1;
    const menuId = 'mg-menu-' + menuCount;
    const wrapper = el('div', null, 'mg-menu');
    const trigger = el('button', options.label, 'mg-btn mg-btn--secondary' + (options.size === 'icon' ? ' mg-btn--icon' : '') + (options.outline ? ' mg-btn--outline' : ''));
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', menuId);
    if (options.ariaLabel) trigger.setAttribute('aria-label', options.ariaLabel);
    const list = el('div', null, 'mg-menu-list' + (options.align === 'end' ? ' mg-menu-list--end' : ''));
    list.id = menuId;
    list.setAttribute('role', 'menu');
    if (options.ariaLabel) list.setAttribute('aria-label', options.ariaLabel);
    list.hidden = true;

    const entries = [];
    let pendingSeparator = false;
    for (const item of options.items) {
      if (item.separator) {
        pendingSeparator = entries.length > 0;
        continue;
      }
      if (pendingSeparator) {
        const rule = el('div', null, 'mg-menu-separator');
        rule.setAttribute('role', 'separator');
        list.append(rule);
        pendingSeparator = false;
      }
      const entry = el('button', item.label, 'mg-menu-item');
      entry.type = 'button';
      entry.tabIndex = -1;
      entry.setAttribute('role', 'menuitem');
      entry.addEventListener('click', () => {
        close(true);
        item.onSelect();
      });
      list.append(entry);
      entries.push(entry);
    }

    function onDocumentClick(event) {
      if (!wrapper.contains(event.target)) close(false);
    }

    function close(shouldRestoreFocus) {
      if (list.hidden) return;
      list.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', onDocumentClick, true);
      if (closeOpenMenu === close) closeOpenMenu = null;
      if (shouldRestoreFocus) trigger.focus();
    }

    function open(focusIndex) {
      if (closeOpenMenu) closeOpenMenu(false);
      list.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      closeOpenMenu = close;
      document.addEventListener('click', onDocumentClick, true);
      const target = entries[focusIndex < 0 ? entries.length - 1 : focusIndex];
      if (target) target.focus();
    }

    trigger.addEventListener('click', () => {
      if (list.hidden) open(0);
      else close(true);
    });
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        open(0);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        open(-1);
      } else if (event.key === 'Escape') {
        close(true);
      }
    });
    list.addEventListener('keydown', (event) => {
      const index = entries.indexOf(document.activeElement);
      let next = null;
      if (event.key === 'ArrowDown') next = (index + 1) % entries.length;
      else if (event.key === 'ArrowUp') next = (index - 1 + entries.length) % entries.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = entries.length - 1;
      if (next !== null) {
        event.preventDefault();
        entries[next].focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      } else if (event.key === 'Tab') {
        close(false);
      }
    });

    wrapper.append(trigger, list);
    return wrapper;
  }

  // ---------- page header ----------

  /**
   * The page tabs: a `nav` of `mg-tab` buttons, the current one marked with `aria-current`.
   * `tabs` is `[{ key, label, onSelect, disabled, title }]`; the current tab is not clickable.
   */
  function pageTabs(options) {
    const tabs = el('nav', null, 'mg-tabs');
    tabs.setAttribute('aria-label', options.label);
    for (const tab of options.tabs) {
      const node = el('button', tab.label, 'mg-tab');
      node.type = 'button';
      if (tab.title) node.title = tab.title;
      // A count beside the label (such as questions waiting); `badgeLabel` names the tab with it for assistive
      // technology, so the number is never read on its own.
      if (tab.badge) {
        node.append(el('span', String(tab.badge), 'mg-pill mg-tab-badge'));
        if (tab.badgeLabel) node.setAttribute('aria-label', tab.badgeLabel);
      }
      if (tab.key === options.current) node.setAttribute('aria-current', 'page');
      else if (tab.disabled) node.disabled = true;
      else node.addEventListener('click', tab.onSelect);
      tabs.append(node);
    }
    return tabs;
  }

  // Header chips that follow the clock: [{ node, text() }], refreshed twice a minute while the page is open.
  const REFRESH_MS = 30 * 1000;
  let liveChips = [];
  let refreshTimer = null;

  function refreshLiveChips() {
    for (const chipNode of liveChips) chipNode.node.textContent = chipNode.text();
  }

  function keepFresh() {
    if (refreshTimer === null && typeof setInterval === 'function') refreshTimer = setInterval(refreshLiveChips, REFRESH_MS);
  }

  /**
   * The header every page shares, in four tiers (without `tabs` it is two columns, the first three tiers then the actions and menu): the identity row, the title, the facts and one row with the page
   * tabs and the page's own actions; the more menu is a button at the end of the top block, as on a page without tabs.
   * - `options.state`: `{ icon, tone, text }` for the status badge; or `options.eyebrow`, a plain label for a page
   *   that has no state; or `options.id`, a plain muted identifier. `options.label` is an optional secondary label (the workflow id).
   * - `options.title`; `options.clamp` limits it to two lines and puts the full text in its tooltip.
   * - `options.facts`: `[{ icon?, label?, text, mono?, title?, tone?, live?, onClick? }]`; `onClick` makes the text a link button; `label` renders `<label>: <text>` with the
   *   label muted, `icon` is optional, `live` re-computes the text twice a minute. `options.separators` joins identity items and facts with a middle dot and tightens their spacing (the Session header).
   * - `options.tabs`: `{ label, tabs, current }` as for `pageTabs`. `options.actions`: nodes after the tabs.
   * - `options.menu`: `{ label, items }` for the more menu; its popup is `align: 'end'` so it opens inward from the right edge.
   */
  /** The decorative middle dot between header items; hidden from assistive technology. */
  function separator() {
    const node = el('span', '·', 'mg-sep');
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  function pageHeader(options) {
    const header = el('header', null, 'mg-header mg-header--session' + (options.separators ? ' mg-header--dotted' : ''));

    const identity = el('div', null, 'mg-header-row');
    if (options.state) identity.append(statusIndicator(options.state));
    else if (options.eyebrow) identity.append(el('span', options.eyebrow, 'mg-eyebrow'));
    else if (options.id) identity.append(el('span', options.id, 'mg-workflow'));
    if (options.label) {
      if (options.separators && (options.state || options.eyebrow || options.id)) identity.append(separator());
      identity.append(el('span', options.label, 'mg-workflow'));
    }

    const title = el('h1', options.title, 'mg-title' + (options.clamp ? ' mg-title--clamp' : ''));
    if (options.clamp) title.title = options.title;

    const meta = el('p', null, 'mg-subtitle mg-meta');
    liveChips = [];
    let first = true;
    for (const fact of options.facts || []) {
      if (options.separators && !first) meta.append(separator());
      first = false;
      const factNode = el('span', null, 'mg-meta-item' + (fact.tone ? ' mg-status mg-status--' + fact.tone : ''));
      if (fact.title) factNode.title = fact.title;
      // A fact with `onClick` is a link that does something (open a file); its text is the link.
      const text = typeof fact.onClick === 'function'
        ? button(fact.text, { kind: 'link', size: 'md', onClick: fact.onClick })
        : el('span', fact.text, fact.mono ? 'mg-mono' : undefined);
      if (fact.icon) factNode.append(icon(fact.icon));
      if (fact.label) factNode.append(el('span', fact.label + ':', 'mg-meta-label'));
      factNode.append(text);
      meta.append(factNode);
      if (fact.live) liveChips.push({ node: text, text: fact.live });
    }
    if (liveChips.length > 0) keepFresh();

    // The more menu is always at the end of the top block (identity, title, facts); a tab row holds only tabs and actions.
    const menu = options.menu
      ? menuButton({ label: copy.kit.menuTrigger, ariaLabel: options.menu.label, items: options.menu.items, align: options.menu.align || 'end', size: 'icon', outline: options.menu.outline === undefined && options.tabs ? true : options.menu.outline })
      : null;
    const bar = el('div', null, options.tabs ? 'mg-tabbar' : 'mg-header__side');
    if (options.tabs) bar.append(pageTabs(options.tabs));
    bar.append(...(options.actions || []));
    if (menu && !options.tabs) bar.append(menu);

    const hasIdentity = options.state || options.eyebrow || options.id || options.label;
    if (options.tabs) {      // The menu ends the first row, so a header with a menu always has that row.
      if (menu) identity.append(menu);
      if (hasIdentity || menu) header.append(identity);
      header.append(title, meta, bar);
      return header;
    }
    // Without tabs the header is two columns: the identity, title and facts, then the actions and menu at the end.
    header.classList.add('mg-header--split');
    const main = el('div', null, 'mg-header__main');
    if (hasIdentity) main.append(identity);
    main.append(title, meta);
    header.append(main);
    if (bar.children.length > 0) header.append(bar);
    return header;
  }

  // ---------- timeline ----------

  // Expanded rows of every timeline, kept in memory by `options.key` so a model repost does not collapse them.
  const timelineOpen = new Set();
  let timelineRowCount = 0;

  /**
   * A vertical timeline: an ordered list whose rows hang on a rail. `items` are `timeline.item` nodes. The kit owns the
   * rail, dot, pill, duration bar, summary clamp, detail grid and expand state; the page owns every word.
   */
  function timeline(items) {
    const list = el('ol', null, 'mg-tl');
    for (const item of items || []) list.append(item);
    return list;
  }

  function timelineDot(dot) {
    const node = el('span', null, 'mg-tl-dot mg-tl-dot--' + dot.tone + ' mg-tl-dot--' + (dot.shape || 'solid'));
    if (dot.tip) node.setAttribute('data-tip', dot.tip);
    if (dot.label) node.append(el('span', dot.label, 'mg-visually-hidden'));
    return node;
  }

  function timelinePill(pill) {
    const node = el('span', pill.text, 'mg-tl-pill mg-tl-pill--' + pill.tone + (pill.variant ? ' mg-tl-pill--' + pill.variant : ''));
    if (pill.tip) node.setAttribute('data-tip', pill.tip);
    return node;
  }

  function timelineDuration(duration) {
    const node = el('span', null, 'mg-tl-duration');
    node.append(el('span', duration ? duration.text : '—', 'mg-tl-duration-text'));
    if (duration && typeof duration.ratio === 'number') {
      const bar = el('span', null, 'mg-tl-bar');
      const fill = el('span', null, 'mg-tl-bar-fill');
      // CSSOM, not a style attribute: the page policy has no inline style.
      fill.style.setProperty('--mg-tl-ratio', String(Math.max(0, Math.min(1, duration.ratio))));
      bar.append(fill);
      node.append(bar);
    }
    return node;
  }

  /** Inline text with a tooltip and a dotted underline that marks it; without `tip` it is plain text. */
  timeline.tipped = function tipped(label, tip) {
    const node = el('span', label);
    if (tip) {
      node.setAttribute('data-tip', tip);
      node.className = 'mg-tl-tipped';
    }
    return node;
  };

  /**
   * One row. `options`:
   * - `dot`: `{ tone, shape: 'solid' | 'hollow' | 'dashed', tip?, label? }`; `label` is the state name for assistive technology.
   * - `name`, `number`, `pill` (`{ text, tone, variant?: 'soft', tip? }` or null), `relation`, `summary` (strings; empty ones
   *   are left out) and `duration` (`{ text, ratio? }` or null, which draws a placeholder).
   * - `tone`: `info` marks the current row, `muted` one that has not run.
   * - `detail`: `[{ label, value }]`. With `key` and `detail` the row is one native `<button>` that toggles the linked
   *   detail list sibling (`aria-expanded`, `aria-controls`); without them the row is static.
   * - `label` (a short accessible name for the button: stage, number, state and duration) and `stateDetail` (a state
   *   name the pill does not say). The relation, summary and state detail describe the button instead of naming it.
   */
  timeline.item = function item(options) {
    const settings = options || {};
    const baseClass = 'mg-tl-item' + (settings.tone ? ' mg-tl-item--' + settings.tone : '');
    const detail = (settings.detail || []).filter((pair) => pair && pair.value);
    const toggles = settings.key !== undefined && settings.key !== null && detail.length > 0;
    const node = el('li', null, baseClass);
    const row = el(toggles ? 'button' : 'div', null, 'mg-tl-row');
    if (toggles) row.type = 'button';
    timelineRowCount += 1;
    const base = 'mg-tl-' + timelineRowCount;
    const described = [];

    row.append(timelineDot(settings.dot));
    const main = el('span', null, 'mg-tl-main');
    const head = el('span', null, 'mg-tl-head');
    head.append(el('span', settings.name, 'mg-tl-name'));
    if (settings.number) head.append(el('span', settings.number, 'mg-tl-number'));
    if (settings.pill) head.append(timelinePill(settings.pill));
    if (toggles) {
      const chevron = el('span', null, 'mg-tl-chevron');
      chevron.append(icon('chevron-right'));
      head.append(chevron);
    }
    main.append(head);
    if (toggles && settings.stateDetail) {
      const state = el('span', settings.stateDetail, 'mg-visually-hidden');
      state.id = base + '-state';
      described.push(state.id);
      main.append(state);
    }
    if (settings.relation) {
      const relation = el('span', settings.relation, 'mg-tl-relation');
      relation.id = base + '-relation';
      described.push(relation.id);
      main.append(relation);
    }
    if (settings.summary) {
      const summary = el('span', settings.summary, 'mg-tl-summary');
      summary.id = base + '-summary';
      described.push(summary.id);
      main.append(summary);
    }
    row.append(main, timelineDuration(settings.duration));
    if (toggles) {
      if (settings.label) row.setAttribute('aria-label', settings.label);
      if (described.length > 0) row.setAttribute('aria-describedby', described.join(' '));
    }
    node.append(row);
    if (!toggles) return node;

    const list = el('dl', null, 'mg-tl-detail');
    list.id = base + '-detail';
    for (const pair of detail) list.append(el('dt', pair.label), el('dd', pair.value));
    row.setAttribute('aria-controls', list.id);
    const paint = () => {
      const open = timelineOpen.has(settings.key);
      row.setAttribute('aria-expanded', open ? 'true' : 'false');
      list.hidden = !open;
      node.className = baseClass + (open ? ' mg-tl-item--open' : '');
    };
    row.addEventListener('click', () => {
      if (timelineOpen.has(settings.key)) timelineOpen.delete(settings.key);
      else timelineOpen.add(settings.key);
      paint();
    });
    paint();
    node.append(list);
    return node;
  };

  // ---------- charts and layout blocks ----------

  // The closed set of chart colors: a name maps to a class, never to a style value. An unknown name is `bar`.
  const CHART_COLORS = ['bar', 'bar-2', 'bar-3', 'bar-4', 'muted'];

  function chartColor(name) {
    return CHART_COLORS.includes(name) ? name : 'bar';
  }

  function clampRatio(value) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null;
  }

  /**
   * A card split into panels that stack below 640px. `panels`: `[{ label, value, unit?, alerts?, sub?, children? }]`:
   * the uppercase `label`, the large `value`, a small muted `unit` after it, `alerts` (nodes after the value), `sub`
   * (strings joined by a middle dot; empty ones are left out) and `children` (nodes under them, such as a bar).
   */
  function hero(panels) {
    const node = el('div', null, 'mg-hero');
    for (const panel of panels || []) {
      const part = el('div', null, 'mg-hero-panel');
      part.append(el('p', panel.label, 'mg-hero-label'));
      const row = el('div', null, 'mg-hero-row');
      row.append(el('span', panel.value, 'mg-hero-value'));
      if (panel.unit) row.append(el('span', panel.unit, 'mg-hero-unit'));
      row.append(...(panel.alerts || []));
      part.append(row);
      const sub = (panel.sub || []).filter((text) => text !== '');
      if (sub.length > 0) part.append(el('p', sub.join(' · '), 'mg-hero-sub'));
      part.append(...(panel.children || []));
      node.append(part);
    }
    return node;
  }

  /**
   * An auto-fit grid of stat tiles. `tiles`: `[{ label, value, note?, tone? }]`; `tone` (`warn` or `error`) tones the
   * note. The page decides how to say "not recorded": a `value` is shown as given, including 0.
   */
  function statTiles(tiles) {
    const node = el('div', null, 'mg-stat-tiles');
    for (const tile of tiles || []) {
      const part = el('div', null, 'mg-stat-tile');
      part.append(el('span', tile.label, 'mg-stat-label'));
      part.append(el('span', tile.value === undefined || tile.value === null ? '' : String(tile.value), 'mg-stat-value'));
      if (tile.note) {
        const tone = tile.tone === 'warn' || tile.tone === 'error' ? ' mg-stat-note--' + tile.tone : '';
        part.append(el('span', tile.note, 'mg-stat-note' + tone));
      }
      node.append(part);
    }
    return node;
  }

  /**
   * One rounded track of colored segments. `segments`: `[{ ratio, color }]`; `ratio` is clamped to 0-1 and a segment
   * with no width is left out; `color` is `bar`, `bar-2`, `bar-3`, `bar-4` or `muted` (anything else is `bar`).
   * `options.size`: `thin` (8px) or the default (12px). The bar is decorative (`aria-hidden`): its numbers sit in a
   * legend beside it. The width is set through CSSOM (`--mg-stack-ratio`), never a style attribute.
   */
  function stackedBar(segments, options) {
    const node = el('div', null, 'mg-stackbar' + (options && options.size === 'thin' ? ' mg-stackbar--thin' : ''));
    node.setAttribute('aria-hidden', 'true');
    for (const segment of segments || []) {
      const ratio = clampRatio(segment.ratio);
      if (ratio === null || ratio <= 0) continue;
      const part = el('span', null, 'mg-stackbar-seg mg-stackbar-seg--' + chartColor(segment.color));
      part.style.setProperty('--mg-stack-ratio', String(ratio));
      node.append(part);
    }
    return node;
  }

  /**
   * The legend of a chart: an auto-fit grid of entries. `items`: `[{ label, color, value, note? }]`. The swatch is
   * decorative. It is not `mg-legend`, which styles form fieldset legends.
   */
  function chartLegend(items) {
    const node = el('ul', null, 'mg-chart-legend');
    for (const item of items || []) {
      const entry = el('li', null, 'mg-chart-entry');
      const swatch = el('span', null, 'mg-chart-swatch mg-chart-swatch--' + chartColor(item.color));
      swatch.setAttribute('aria-hidden', 'true');
      entry.append(swatch, el('span', item.label, 'mg-chart-label'), el('span', item.value, 'mg-chart-value'));
      if (item.note) entry.append(el('span', item.note, 'mg-chart-note'));
      node.append(entry);
    }
    return node;
  }

  /**
   * A list whose rows share three grid columns (name, note, value), so they line up across rows. `rows`:
   * `[{ name, mono?, note?, value, muted? }]`. Name and note wrap; the value does not; `muted` mutes the value.
   * Below 640px a row is two lines: the name, then the note and the value.
   */
  function valueTable(rows) {
    const node = el('ul', null, 'mg-value-table');
    for (const row of rows || []) {
      const item = el('li', null, 'mg-value-row');
      item.append(el('span', row.name, 'mg-value-name' + (row.mono ? ' mg-mono' : '')));
      item.append(el('span', row.note || '', 'mg-value-note'));
      item.append(el('span', row.value, 'mg-value-value' + (row.muted ? ' mg-value-value--muted' : '')));
      node.append(item);
    }
    return node;
  }

  /**
   * A card of meter rows: the name, a bar, the value, then chips. `rows`: `[{ name, ratio?, value, chips? }]`; `name` is
   * mono, `ratio` (0-1, clamped; null or absent for no bar) sizes the bar through CSSOM (`--mg-meter-ratio`) in one
   * shared column, so every bar is the same share of the same width, and `chips` are kit `chip` nodes. The bar is
   * decorative: the value sits beside it.
   */
  function meterList(rows) {
    const node = el('div', null, 'mg-meters');
    for (const row of rows || []) {
      const item = el('div', null, 'mg-meter');
      item.append(el('span', row.name, 'mg-meter-name mg-mono'));
      const track = el('span', null, 'mg-meter-bar');
      track.setAttribute('aria-hidden', 'true');
      const ratio = clampRatio(row.ratio);
      if (ratio === null) {
        track.classList.add('mg-meter-bar--none');
      } else {
        const fill = el('span', null, 'mg-meter-fill');
        fill.style.setProperty('--mg-meter-ratio', String(ratio));
        track.append(fill);
      }
      item.append(track, el('span', row.value, 'mg-meter-value'));
      if ((row.chips || []).length > 0) {
        const chips = el('span', null, 'mg-meter-chips');
        chips.append(...row.chips);
        item.append(chips);
      }
      node.append(item);
    }
    return node;
  }

  // ---------- sections ----------

  /** A section heading: title, an optional count chip, a note (text or a node) and trailing actions. */
  function sectionHead(title, options) {
    const settings = options || {};
    const head = el('div', null, 'mg-section-head');
    const body = el('div', null, 'mg-section-heading');
    const row = el('div', null, 'mg-section-title-row');
    row.append(el(settings.level === 3 ? 'h3' : 'h2', title, 'mg-section-title'));
    if (settings.count) row.append(chip(settings.count));
    body.append(row);
    if (typeof settings.note === 'string') body.append(el('p', settings.note, 'mg-section-note'));
    else if (settings.note) {
      const note = el('p', null, 'mg-section-note');
      note.append(settings.note);
      body.append(note);
    }
    head.append(body);
    const actions = el('div', null, 'mg-section-actions');
    for (const action of settings.actions || []) actions.append(action);
    head.append(actions);
    return head;
  }

  /**
   * A section: one head band that titles it, then one body that holds the content. `options.level` picks the
   * heading level (2 for a page section, 3 for a block inside one). `options.variant` selects the surface:
   * `group` sits inline on the page and `card` is a bordered item such as an output or a decision route.
   * `options.surface` puts a page section's body on a card, for a section whose content has no items of its own.
   * Also `count`, `note`, `actions`, `accent` and `children`.
   */
  function section(title, options) {
    const settings = options || {};
    let className = 'mg-section';
    if (settings.variant) className += ' mg-section--' + settings.variant;
    if (settings.accent === 'warn') className += ' mg-section--accent-warn';
    else if (settings.accent === 'error') className += ' mg-section--accent-error';
    else if (settings.accent) className += ' mg-section--accent';
    if (settings.surface) className += ' mg-section--surface';
    const node = el('section', null, className);
    node.append(sectionHead(title, settings));
    const body = el('div', null, 'mg-section-body');
    for (const child of settings.children || []) body.append(child);
    node.append(body);
    return node;
  }

  /**
   * A named block inside a section: the same head and body as a page section, sized down. `options`: `note`,
   * `actions`, `accent`, `children`, and `card`, which renders it as a bordered item instead, for a repeated
   * output, suggestion or decision route.
   */
  function group(title, options) {
    const settings = options || {};
    return section(title, {
      level: 3,
      note: settings.note,
      variant: settings.card ? 'card' : 'group',
      accent: settings.accent,
      actions: settings.actions,
      children: settings.children,
    });
  }

  // ---------- footers ----------

  /**
   * A sticky action footer (`mg-footer`): one row whose items are vertically centred and whose buttons sit on the
   * right. `options`: `children` (nodes) and `className` (an extra class). Pass `into` (an earlier footer) to
   * replace its children in place.
   */
  function footer(options) {
    const settings = options || {};
    const node = settings.into || el('footer', null, 'mg-footer' + (settings.className ? ' ' + settings.className : ''));
    if (settings.children) node.replaceChildren(...settings.children);
    return node;
  }

  /**
   * The sticky save footer: the save state on the left, Discard and Save on the right. Pass `into` (an earlier
   * result) to refill it in place. `options`: `stateLabel` (empty shows nothing), `saving`, `busy`, `canDiscard`,
   * `canSave`, `onDiscard`, `onSave`, optional `saveLabel` and `discardLabel`. Save and Discard are disabled while
   * `saving` (the Save label then reads the saving text) or `busy` (disabled, label unchanged).
   */
  function saveFooter(options) {
    const node = footer({ into: options.into, className: 'mg-save-footer' });
    // A refill keeps the same nodes. A field's `change` event fires when Save takes the focus, in the middle of the
    // press; replacing the button then would drop the click, since it needs the press and the release on one node.
    if (!node.mgParts) {
      const state = el('span', null, 'mg-save-state');
      const actions = el('div', null, 'mg-footer-actions');
      const parts = { state, handlers: {} };
      parts.discard = button(copy.kit.discard, { kind: 'secondary', onClick: (event) => parts.handlers.onDiscard(event) });
      parts.save = button(copy.kit.save, { kind: 'primary', onClick: (event) => parts.handlers.onSave(event) });
      actions.append(parts.discard, parts.save);
      node.replaceChildren(state, actions);
      node.mgParts = parts;
    }
    const parts = node.mgParts;
    parts.handlers.onDiscard = options.onDiscard || (() => undefined);
    parts.handlers.onSave = options.onSave || (() => undefined);
    parts.state.replaceChildren();
    if (options.stateLabel) parts.state.append(icon('circle'), options.stateLabel);
    const locked = options.saving === true || options.busy === true;
    parts.discard.disabled = locked || options.canDiscard !== true;
    parts.discard.textContent = options.discardLabel || copy.kit.discard;
    parts.save.disabled = locked || options.canSave !== true;
    parts.save.textContent = options.saving ? copy.kit.saving : options.saveLabel || copy.kit.save;
    return node;
  }

  window.MigentUi = Object.assign(window.MigentUi || {}, {
    button,
    addButton,
    addBlockButton,
    iconButton,
    removeButton,
    alertLine,
    banner,
    issueBanner,
    notices,
    chip,
    pill,
    empty,
    statusIndicator,
    listRow,
    denseList,
    plainList,
    stack,
    actions,
    refValue,
    keyValues,
    details,
    itemCard,
    timeline,
    hero,
    statTiles,
    stackedBar,
    chartLegend,
    valueTable,
    meterList,
    collapsibleCard,
    menuButton,
    pageTabs,
    pageHeader,
    section,
    group,
    footer,
    saveFooter,
  });
})();
