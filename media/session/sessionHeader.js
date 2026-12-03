// The session domain of the page header: which icon and tone each session state gets, the facts every session page
// shows, and the menu of the session. It maps session data onto the kit's `pageHeader`; the kit
// itself knows nothing about sessions. Loaded before session.js (see docs/ui.md). Exposes `MigentSessionHeader`.
(function () {
  'use strict';

  const ui = window.MigentUi;
  const copy = window.MigentCopy;
  const { formatDuration, formatAgo, parseTime } = window.MigentUtils;

  /**
   * Icon, tone and text per session display state. The icon ids are the ones of the Sessions view
   * (DISPLAY_STATE_ICONS), the tones its colors: running blue, question and blocked yellow, failed red,
   * completed green, the rest neutral. The text is always shown too, so color is never the only signal.
   */
  const SESSION_STATES = {
    'not-run': { icon: 'circle-outline', tone: 'muted' },
    skipped: { icon: 'skip', tone: 'muted' },
    prepared: { icon: 'circle', tone: 'muted' },
    running: { icon: 'sync', tone: 'info', spin: true },
    blocked: { icon: 'warning', tone: 'warn' },
    question: { icon: 'comment-discussion', tone: 'warn' },
    failed: { icon: 'error', tone: 'error' },
    stopped: { icon: 'debug-pause', tone: 'muted' },
    cancelled: { icon: 'circle-slash', tone: 'muted' },
    completed: { icon: 'pass', tone: 'ok' },
    unknown: { icon: 'question', tone: 'muted' },
  };

  /** The status badge of a decision: `approved` and `approved-with-comments` ok, `revise` warn, anything else neutral. */
  function decisionTone(decision) {
    if (decision === 'approved' || decision === 'approved-with-comments') return { icon: 'check', tone: 'ok' };
    if (decision === 'revise') return { icon: 'edit', tone: 'warn' };
    return { icon: 'circle', tone: 'muted' };
  }

  /** `state` is a session state name, or `{ icon, tone, text }` for a page with its own states. */
  function stateBadge(state) {
    if (typeof state !== 'string') return state;
    return { ...(SESSION_STATES[state.toLowerCase()] || SESSION_STATES.unknown), text: state };
  }

  function sessionAction(name) {
    return { intent: 'sessionAction', action: name };
  }

  /**
   * The session facts every session page's header shows, in a fixed order and hidden when unknown: the stage, the
   * duration (to now while running), the time since the last update. Pending questions are the Questions tab's badge.
   * `meta` is the model's `SessionMeta`. Returns `[{ label, text, mono?, title?, live? }]`; `live` re-computes the text.
   */
  function sessionFacts(meta) {
    const created = parseTime(meta.createdAt);
    const updated = parseTime(meta.updatedAt);
    const facts = [];
    if (meta.stageId) facts.push({ label: copy.facts.stage, text: meta.stageId, mono: true });
    if (created !== null && (meta.isRunning || updated !== null)) {
      const duration = () => formatDuration((meta.isRunning ? Date.now() : updated) - created);
      facts.push({ label: copy.facts.elapsed, text: duration(), live: meta.isRunning ? duration : null });
    }
    if (updated !== null) {
      const ago = () => formatAgo(Date.now() - updated);
      facts.push({ label: copy.facts.lastUpdated, text: ago(), title: new Date(updated).toLocaleString(), live: ago });
    }
    return facts;
  }

  /**
   * The session page header, `pageHeader` over the session's data, in four tiers: status badge with the workflow id
   * (`options.workflowId`), the title (at most two lines, full text in its tooltip), metadata and one row with the
   * page tabs; the more menu is a button at the end of the top block, the same on every tab (see below).
   * - `options.state`: a session state name, or `{ icon, tone, text }` for a page with its own states.
   * - Metadata is `options.meta`, the model's `SessionMeta`, and the same on every page (see `sessionFacts`).
   * - `options.tabs` is `[{ key, label, onSelect }]`; the tab whose key is `options.current` is underlined and
   *   needs no `onSelect`.
   * - The more menu has three groups: View log, Open metrics.json, Open workflow.yaml; the OS reveal and Reveal in
   *   Explorer View; Rename session… and, when `meta.canComplete`, Complete session…
   * - `options.sendAction(name)` runs a session action; it defaults to `page.send` of a `sessionAction` intent.
   */
  function sessionHeader(page, options) {
    const send = (name) => () => (options.sendAction ? options.sendAction(name) : page.send(sessionAction(name)));
    // The status leads the metadata row; the identity row names the session by its id and workflow.
    const badge = stateBadge(options.state);
    return ui.pageHeader({
      id: options.sessionId ? '#' + options.sessionId : undefined,
      label: options.workflowId,
      title: options.title,
      clamp: true,
      separators: true,
      facts: [{ icon: badge.icon, tone: badge.tone, text: badge.text }, ...sessionFacts(options.meta)],
      tabs: { label: copy.tabsLabel, tabs: options.tabs, current: options.current },
      menu: {
        label: copy.menu.label,
        // One menu for every tab, in groups: the session's files, then what can be done to the session. The kit drops
        // the separator of a group that is left out.
        items: [
          { label: copy.menu.viewLog, onSelect: send('showLog') },
          { label: copy.menu.openMetricsFile, onSelect: () => page.send({ intent: 'openMetricsFile' }) },
          { label: copy.menu.openWorkflowFile, onSelect: () => page.post({ type: 'openFile' }) },
          { separator: true },
          { label: copy.menu.revealInOs, onSelect: send('revealInExplorer') },
          { label: copy.menu.revealInExplorerView, onSelect: send('revealInExplorerView') },
          { separator: true },
          { label: copy.menu.renameSession, onSelect: send('renameSession') },
          ...(options.meta && options.meta.canComplete ? [{ label: copy.menu.completeSession, onSelect: send('completeSession') }] : []),
        ],
      },
    });
  }

  window.MigentSessionHeader = { sessionHeader, sessionStates: SESSION_STATES, decisionTone };
})();
