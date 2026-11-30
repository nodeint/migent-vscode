// Results blocks of the Overview tab. Read-only: it renders the model the extension posts and sends intents that carry
// identity only (a key, a name or a closed action name), never a path or a command. Every string is set with
// textContent. It builds the sections; `overview.js` owns their order. The shared helpers in media/shared load first
// (see docs/ui.md).
(function () {
  'use strict';

  const ui = window.MigentUi;
  const { el } = ui;
  const header = window.MigentSessionHeader;
  const utils = window.MigentUtils;
  const text = window.MigentSessionResultsCopy;

  /** A step shows at most this many sessions that ran it; the rest are counted. */
  const MAX_CHILDREN = 3;

  let page = null;

  const action = (label, intent, kind) => page.action(label, intent, kind);

  /** A section shows its count chip only when it holds two or more items. */
  const countOf = (count) => (count >= 2 ? String(count) : undefined);

  /** A quiet relative time with the absolute time in the tooltip; null when the time is unknown. */
  function timeNode(iso) {
    const described = utils.describeTime(iso);
    if (described === null) return null;
    const node = el('span', described.text);
    node.setAttribute('data-tip', described.title);
    return node;
  }

  /** The path of an output adds information only when it is not `outputs/<name>.<ext>`. */
  function pathAddsInfo(row) {
    if (!row.path.startsWith('outputs/')) return true;
    const rest = row.path.slice('outputs/'.length);
    return rest !== row.label && rest.replace(/\.[^/.]+$/, '') !== row.label;
  }

  function outputMeta(row) {
    const meta = [];
    if (row.state !== 'ok' || pathAddsInfo(row)) meta.push({ text: row.path, mono: true });
    if (row.stage !== null && row.attempt !== null) meta.push(text.outputs.publishedBy(row.stage, row.attempt));
    const time = timeNode(row.publishedAt);
    if (time !== null) meta.push(time);
    return meta;
  }

  function outputCard(row) {
    const base = { leading: 'file', title: row.label, meta: outputMeta(row) };
    if (row.state === 'ok') {
      return ui.itemCard({ ...base, onClick: () => page.send({ intent: 'openOutput', name: row.key }) });
    }
    return ui.itemCard({ ...base, alerts: [ui.chip(text.outputs.state[row.state], { tone: 'warn' })] });
  }

  function renderOutputs(model) {
    const rows = model.outputs.rows;
    const children = [];
    if (rows.length === 0 && !model.outputs.directoryError) {
      children.push(ui.empty(text.outputs.empty));
    } else if (rows.length > 0) {
      children.push(ui.stack(rows.map(outputCard), { gap: 'card' }));
    }
    if (model.outputs.directoryError) {
      children.push(ui.alertLine(text.outputs.unreadable(model.outputs.directoryError), { tone: 'error' }));
    }
    return ui.section(text.outputs.title, { note: text.outputs.note, count: countOf(rows.length), children });
  }

  /** The plain text of a list of meta parts, for an accessible name. */
  const metaText = (parts) => parts.map((part) => (typeof part === 'string' ? part : part.textContent)).filter(Boolean).join(' · ');

  /**
   * One framed block for a step the reader can run, with everything about it inside. The head is one button (static
   * without `onClick`): the icon column, the title, the alert chips and the `action` text at the end, then the
   * description on its own line. `reasons` (`{ tag, text }`) and `rows` (nodes) follow, each under a rule and a heading.
   */
  function stepCard(settings) {
    const link = typeof settings.onClick === 'function';
    const node = el('div', null, 'ov-step' + (settings.tone ? ' ov-step--' + settings.tone : ''));
    const top = el('span', null, 'ov-step-top');
    // The icon column is always there, empty for a step that cannot run, so every line below shares the title's edge.
    const lead = el('span', null, 'ov-step-lead');
    if (settings.leading) lead.append(ui.icon(settings.leading));
    top.append(lead, el('span', settings.title, 'ov-step-title'));
    if (settings.alerts.length > 0) {
      const chips = el('span', null, 'ov-step-alerts');
      chips.append(...settings.alerts);
      top.append(chips);
    }
    if (link && settings.action) top.append(el('span', settings.action, 'ov-step-action'));
    const head = el(link ? 'button' : 'div', null, 'ov-step-head' + (link ? ' ov-step-head--link' : ''));
    if (link) {
      head.type = 'button';
      head.setAttribute('aria-label', [settings.title, settings.description].filter(Boolean).join(' — '));
      head.addEventListener('click', settings.onClick);
    }
    head.append(top);
    if (settings.description) head.append(el('span', settings.description, 'ov-step-desc'));
    node.append(head);
    if (settings.reasons.length > 0) {
      const part = el('div', null, 'ov-step-part');
      part.append(el('div', settings.reasonsTitle, 'ov-step-part-title'));
      for (const reason of settings.reasons) {
        const line = el('div', null, 'ov-step-reason');
        line.append(el('span', reason.tag, 'ov-step-tag'), el('span', reason.text));
        part.append(line);
      }
      node.append(part);
    }
    if (settings.rows.length > 0) {
      const part = el('div', null, 'ov-step-part');
      part.append(el('div', settings.rowsTitle, 'ov-step-part-title'), ...settings.rows);
      node.append(part);
    }
    return node;
  }

  /** One flat line under a step card: the state icon, the title, quiet facts and a chevron; the whole line opens it. */
  function stepRow(settings) {
    const row = el('button', null, 'ov-step-row');
    row.type = 'button';
    row.addEventListener('click', settings.onClick);
    row.append(ui.statusIndicator({ ...settings.status, compact: true }), el('span', settings.title, 'ov-step-row-title'));
    const meta = el('span', null, 'ov-step-row-meta');
    settings.meta.forEach((part, index) => {
      if (index > 0) meta.append(' · ');
      meta.append(part);
    });
    const afford = el('span', null, 'ov-step-row-afford');
    afford.append(ui.icon('chevron-right'));
    row.append(meta, afford);
    row.setAttribute('aria-label', [settings.title, metaText(settings.meta)].filter(Boolean).join(' — '));
    return row;
  }

  /**
   * One suggestion as a step card. A launchable step runs on click; an invalid or duplicate target opens its workflow
   * file; any other blocked step is static with its reason chip. The sessions that already ran it sit inside the card.
   * `showWhy` adds the stages' reasons, which only help when the reader must choose between recommended steps.
   */
  function suggestionCard(suggestion, showWhy) {
    const launch = suggestion.launch;
    const recommended = suggestion.recommendedBy.length > 0;
    const alerts = recommended ? [ui.chip(text.recommendation.recommended, { tone: 'ok' })] : [];
    const options = {
      title: suggestion.workflow,
      description: suggestion.task || '',
      alerts,
      tone: recommended ? 'ok' : undefined,
      rowsTitle: text.next.ran(suggestion.children.length),
      rows: childRows(suggestion.children),
      reasons: [],
    };
    if (showWhy && recommended) {
      options.reasonsTitle = text.recommendation.why;
      options.reasons = suggestion.recommendedBy.map((by) => ({ tag: by.stageId, text: by.reason }));
    }
    if (launch.state === 'ready') {
      return stepCard({
        ...options,
        leading: 'play',
        action: text.next.run,
        onClick: () => page.send({ intent: 'openNextStep', workflow: suggestion.workflow }),
      });
    }
    options.alerts = [...alerts, ui.chip(text.suggestion.block[launch.reason], { tone: 'warn' })];
    if (suggestion.target === 'invalid' || suggestion.target === 'duplicate') {
      return stepCard({
        ...options,
        action: text.next.openWorkflow,
        onClick: () => page.send({ intent: 'openTargetWorkflow', workflow: suggestion.workflow }),
      });
    }
    return stepCard(options);
  }

  /** One note line for a recommendation entry no card shows; a flagged entry adds its warning in the warn tone. */
  function recommendationNote(note) {
    const workflow = note.workflow === null ? text.recommendation.none : note.workflow;
    const line = text.recommendation.note(note.stageId, workflow, note.reason);
    if (note.warning === null) return ui.alertLine(line, { tone: 'info' });
    return ui.alertLine(text.recommendation.warned(line, note.warning), { tone: 'warn' });
  }

  /** The recommendations beside the cards: entry notes, or one warning line when the file cannot be used. */
  function recommendationNodes(recommendations) {
    if (recommendations.state === 'missing') return [];
    if (recommendations.state !== 'ok') {
      const line = text.recommendation.state[recommendations.state];
      return [ui.alertLine(text.next.withDetail(line, recommendations.detail), { tone: 'warn' })];
    }
    return recommendations.notes.map(recommendationNote);
  }

  /** The sessions that already ran a step, newest first, cut after `MAX_CHILDREN` with a count of the rest. */
  function childRows(children) {
    const rows = children.slice(0, MAX_CHILDREN).map(childLine);
    if (children.length > MAX_CHILDREN) rows.push(el('p', text.next.more(children.length - MAX_CHILDREN), 'mg-muted'));
    return rows;
  }

  /**
   * The steps in order: recommended first, then the others with blocked ones last, each group in file order. Reasons
   * show only when two or more steps are recommended, because that is when the reader must choose between them.
   */
  function suggestionNodes(suggestions) {
    const recommended = suggestions.filter((item) => item.recommendedBy.length > 0);
    const others = suggestions.filter((item) => item.recommendedBy.length === 0);
    const rank = (item) => (item.launch.state === 'ready' ? 0 : 1);
    others.sort((a, b) => rank(a) - rank(b));
    const showWhy = recommended.length >= 2;
    const nodes = recommended.map((item) => suggestionCard(item, showWhy));
    const rest = others.map((item) => suggestionCard(item, false));
    if (rest.length === 0) return nodes;
    if (recommended.length === 0) return rest;
    nodes.push(ui.group(text.next.others, { children: [ui.stack(rest, { gap: 'card' })] }));
    return nodes;
  }

  /**
   * Next steps show with suggestions, an unusable next.json or any recommendation content; otherwise there is
   * nothing to say. Recommendations are informational: they mark cards and add notes, never a card action.
   */
  function renderNext(model) {
    const next = model.next;
    const recommendations = recommendationNodes(next.recommendations);
    const hasCards = next.state === 'ok' && next.suggestions.length > 0;
    const others = model.otherChildren;
    const unusable = next.state !== 'ok' && next.state !== 'missing';
    if (!hasCards && !unusable && recommendations.length === 0 && others.length === 0) return null;
    const children = [];
    if (hasCards) {
      children.push(ui.stack(suggestionNodes(next.suggestions), { gap: 'card' }));
    } else if (unusable) {
      const lines = [text.next.state[next.state]];
      if (next.detail !== null) lines.push({ text: next.detail, className: 'mg-muted mg-mono' });
      children.push(
        ui.banner({
          tone: 'warn',
          lines,
          actions: [action(text.next.openFile, { intent: 'openNextFile' }, 'secondary')],
        }),
      );
    }
    if (recommendations.length > 0) children.push(ui.stack(recommendations, { gap: 'card' }));
    if (others.length > 0) {
      children.push(ui.group(text.next.otherChildren, { children: [ui.stack(others.map(childRow), { gap: 'card' })] }));
    }
    const count = next.state === 'ok' ? countOf(next.suggestions.length) : undefined;
    return ui.section(text.next.title, { note: text.next.note, count, children });
  }

  /** The shared state icon and tone for a child state, named by the state the host reports. */
  function childStatus(state) {
    const key = String(state).toLowerCase();
    return { ...(header.sessionStates[key] || header.sessionStates.unknown), text: state };
  }

  /** The quiet facts of a child: its id, its stage and when it started. */
  function childMeta(child) {
    const meta = [ui.refValue(child.sessionId, { kind: 'id' })];
    if (child.stageId) meta.push(child.stageId);
    const time = timeNode(child.createdAt);
    if (time !== null) meta.push(time);
    return meta;
  }

  /** A session under its step's card: one flat line with its state, task and facts. */
  function childLine(child) {
    return stepRow({
      title: child.task || child.title,
      status: childStatus(child.state),
      meta: childMeta(child),
      onClick: () => page.send({ intent: 'openSession', sessionId: child.sessionId }),
    });
  }

  function childRow(child) {
    return ui.itemCard({
      title: child.task || child.title,
      titleLines: 2,
      meta: childMeta(child),
      status: childStatus(child.state),
      onClick: () => page.send({ intent: 'openSession', sessionId: child.sessionId }),
    });
  }

  /** A link-style button that opens what a Details value names. */
  function linkValue(label, message) {
    return ui.button(label, { kind: 'link', size: 'md', onClick: () => page.send(message) });
  }

  /** The parent session row: a link to it while it is retained, else its title and why it cannot be opened. */
  function parentPair(source) {
    const title = source.title || text.fromSession.untitled;
    if (source.availability === 'retained') {
      return { label: text.fromSession.upstream, value: linkValue(title, { intent: 'openSession', sessionId: source.sessionId }) };
    }
    const reason = source.availability === 'hidden' ? text.fromSession.hidden : text.fromSession.notFound;
    return { label: text.fromSession.upstream, value: title + ' — ' + reason };
  }

  /** One handed-over file: its path opens the local copy, or a warning chip says why it cannot. */
  function artifactPair(artifact) {
    if (artifact.localState === 'ok') {
      return { label: artifact.name, value: linkValue(artifact.path, { intent: 'openHandoffFile', name: artifact.name }) };
    }
    const file = el('span');
    file.append(ui.refValue(artifact.path, { kind: 'path' }), ' ', ui.chip(text.fromSession.state[artifact.localState], { tone: 'warn' }));
    return { label: artifact.name, value: file };
  }

  /**
   * The parent session and the files it handed over, as one Details grid of label and value at the end of the page
   * (no section; open until the reader closes it), with links for what opens.
   */
  function renderFromSession(source) {
    const provenance = source.provenance;
    const pairs = [parentPair(source)];
    if (provenance.state === 'ok') pairs.push(...provenance.artifacts.map(artifactPair));
    const details = ui.details(text.fromSession.details, { key: 'from-session-details', open: true, ruled: true });
    details.append(ui.keyValues(pairs));
    if (provenance.state !== 'invalid') return details;
    const children = [details];
    if (provenance.state === 'invalid') {
      children.push(
        ui.banner({
          tone: 'warn',
          lines: [text.fromSession.invalid(provenance.reason)],
          actions: [action(text.fromSession.openManifest, { intent: 'openManifest' }, 'secondary')],
        }),
      );
    }
    return ui.stack(children);
  }

  /** The sections by name; `overview.js` places them. A section with nothing to show is null. */
  function sections(model, host) {
    page = host;
    return {
      outputs: renderOutputs(model),
      next: renderNext(model),
      fromSession: model.source ? renderFromSession(model.source) : null,
    };
  }

  window.MigentSessionResults = { sections };
})();
