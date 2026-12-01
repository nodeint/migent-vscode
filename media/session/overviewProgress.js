// Progress and Latest activity of the Overview tab. Progress is a timeline (no control, no intent): one entry per
// attempt of every stage, in the order they ran, then the stages that never ran. The shared kit in media/shared
// loads first; this file loads after `overviewCopy.js`.
(function () {
  'use strict';

  const ui = window.MigentUi;
  const { el } = ui;
  const utils = window.MigentUtils;
  const text = window.MigentSessionOverviewCopy;

  function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function durationText(seconds) {
    return isNumber(seconds) ? utils.formatDuration(seconds * 1000) : null;
  }

  function costText(amount) {
    return isNumber(amount) ? text.progress.cost(amount.toFixed(2)) : null;
  }

  const PLAIN_DOT = { tone: 'muted', shape: 'solid' };

  /** The pill of a completed attempt's decision: two known labels, `revise`, else the decision text verbatim. */
  function decisionLook(decision) {
    if (decision === null || decision === undefined || decision === '') return { dot: { tone: 'ok', shape: 'solid' }, pill: null };
    if (decision === 'revise') return { dot: { tone: 'warn', shape: 'solid' }, pill: { text: text.progress.pill.revise, tone: 'warn' } };
    if (decision === 'approved') return { dot: { tone: 'ok', shape: 'solid' }, pill: { text: text.progress.pill.approved, tone: 'ok' } };
    if (decision === 'approved-with-comments') {
      return { dot: { tone: 'ok', shape: 'solid' }, pill: { text: text.progress.pill['approved-with-comments'], tone: 'ok' } };
    }
    return { dot: { tone: 'ok', shape: 'solid' }, pill: { text: String(decision), tone: 'muted' } };
  }

  /** The look of a state that has no decision: the dot, the pill (or null) and the state's name key. */
  const STATE_LOOKS = {
    running: { dot: { tone: 'info', shape: 'solid' }, pill: () => ({ text: text.progress.pill.running, tone: 'info' }) },
    failed: { dot: { tone: 'error', shape: 'solid' }, pill: () => ({ text: text.progress.pill.failed, tone: 'error', variant: 'soft' }) },
    blocked: { dot: { tone: 'error', shape: 'dashed' }, pill: () => ({ text: text.progress.pill.blocked, tone: 'error' }) },
    stopped: { dot: PLAIN_DOT, pill: () => ({ text: text.progress.pill.paused, tone: 'muted', tip: text.progress.state.stopped }) },
    cancelled: { dot: PLAIN_DOT, pill: () => ({ text: text.progress.pill.paused, tone: 'muted', tip: text.progress.state.cancelled }) },
    skipped: { dot: PLAIN_DOT, pill: () => ({ text: text.progress.pill.unknown, tone: 'muted' }) },
  };

  /**
   * The dot, the pill and the state name of an attempt (the approved state table). The shape plus the pill text carry
   * the state, never color alone. An asked attempt wins over its run state.
   */
  function appearance(entry) {
    if (entry.asked) {
      return { state: 'question', dot: { tone: 'warn', shape: 'hollow' }, pill: { text: text.progress.pill.asked, tone: 'warn' } };
    }
    if (entry.state === 'completed') return { state: 'completed', ...decisionLook(entry.decision) };
    if (Object.prototype.hasOwnProperty.call(STATE_LOOKS, entry.state)) {
      const look = STATE_LOOKS[entry.state];
      return { state: entry.state, dot: look.dot, pill: look.pill() };
    }
    return { state: 'unknown', dot: PLAIN_DOT, pill: { text: text.progress.pill.unknown, tone: 'muted' } };
  }

  /** The dot tooltip: the state name and the absolute times; the state name also reaches assistive technology. */
  function dotTip(name, entry) {
    const parts = [name];
    const started = entry.createdAt ? utils.describeTime(entry.createdAt) : null;
    const finished = entry.completedAt ? utils.describeTime(entry.completedAt) : null;
    if (started !== null) parts.push(text.progress.started(started.title));
    if (finished !== null) parts.push(text.progress.finished(finished.title));
    return parts.join(' · ');
  }

  /** One relation line: after an answer, revise, routed, else retry; never more than one. */
  function relationText(entry) {
    const reason = entry.reason;
    if (reason) {
      if (reason.kind === 'answer') return text.progress.afterAnswer;
      if (reason.kind === 'revise') return text.progress.reviseFrom(reason.from.stage, reason.from.attempt);
      return text.progress.routedFrom(reason.from.stage, reason.from.attempt);
    }
    return entry.retryOf ? text.progress.retryOf(entry.retryOf.stage, entry.retryOf.attempt) : null;
  }

  /** The expanded detail: Role, Model, Cost, Answers (asking attempt) and Reply. */
  function detailPairs(entry) {
    const model = [entry.model, entry.effort].filter(Boolean).join(' · ');
    const pairs = [
      { label: text.progress.detail.role, value: entry.role || null },
      { label: text.progress.detail.model, value: model || text.progress.noValue },
      { label: text.progress.detail.cost, value: costText(entry.costUsd) || text.progress.noValue },
    ];
    if (isNumber(entry.answerCount) && entry.answerCount >= 1) {
      pairs.push({ label: text.progress.detail.answers, value: text.progress.answers(entry.answerCount) });
    }
    if (entry.reply) {
      const label = entry.reply.origin === 'cut_off' ? text.progress.detail.cutOffReply : text.progress.detail.reply;
      pairs.push({ label, value: entry.reply.text || text.progress.noValue });
    }
    return pairs;
  }

  /** One ran attempt as a row. `scale` is the longest duration of the rows, so a bar is a share of it. */
  function attemptItem(entry, name, tone, scale, key) {
    const look = appearance(entry);
    const stateName = text.progress.state[look.state];
    const seconds = isNumber(entry.wallSeconds) ? entry.wallSeconds : null;
    const duration = seconds === null ? null : durationText(seconds);
    const number = text.progress.attemptNumber(entry.attempt);
    const stateText = look.pill ? look.pill.text : stateName;
    return ui.timeline.item({
      key,
      tone,
      label: [name + ' ' + number, stateText, duration].filter(Boolean).join(', '),
      stateDetail: look.pill && look.pill.text !== stateName ? stateName : null,
      dot: { ...look.dot, label: stateName, tip: dotTip(stateName, entry) },
      name,
      number,
      pill: look.pill,
      relation: relationText(entry),
      summary: entry.summary,
      duration: seconds === null ? null : { text: duration, ratio: scale > 0 ? seconds / scale : 0 },
      detail: detailPairs(entry),
    });
  }

  /** A stage that never ran, or only skipped: a static muted row with an empty dot. */
  function notRunItem(row) {
    const stateName = row.state === 'skipped' ? text.progress.state.skipped : text.progress.state['not-run'];
    return ui.timeline.item({
      tone: 'muted',
      dot: { tone: 'muted', shape: 'hollow', label: stateName, tip: stateName },
      name: row.id,
      duration: null,
    });
  }

  function longest(entries) {
    return entries.reduce((max, entry) => (isNumber(entry.wallSeconds) && entry.wallSeconds > max ? entry.wallSeconds : max), 0);
  }

  /**
   * The attempts in the order they ran (by execution order), then the stages that never ran in workflow order. The
   * current stage tones its latest attempt. Returns the rows and the attempts they show.
   */
  function stageItems(rows, sessionId) {
    const ran = [];
    const notRun = [];
    for (const row of rows) {
      if (row.history.length === 0) {
        notRun.push(notRunItem(row));
        continue;
      }
      const last = row.history.length - 1;
      row.history.forEach((entry, index) => ran.push({
        order: entry.order,
        entry,
        stage: row.id,
        tone: row.isCurrent && index === last ? 'info' : undefined,
      }));
    }
    ran.sort((left, right) => left.order - right.order);
    const scale = longest(ran.map((one) => one.entry));
    return {
      items: [
        ...ran.map((one) => attemptItem(one.entry, one.stage, one.tone, scale, sessionId + ':' + one.entry.executionId)),
        ...notRun,
      ],
      attempts: ran.length,
    };
  }

  function executionItems(rows, sessionId) {
    const scale = longest(rows);
    return {
      items: rows.map((row) => attemptItem(row, row.stage || row.executionId, row.isCurrent ? 'info' : undefined, scale, sessionId + ':' + row.executionId)),
      attempts: rows.length,
    };
  }

  /**
   * The section note `N attempts · <run time> · $<cost>`. Each part is left out when unknown; the time's tooltip adds the
   * session's active time and the cost's names the attempts without cost data. Null when nothing is known.
   */
  function headerNode(totals) {
    const parts = [];
    if (totals.attempts >= 1) parts.push(el('span', text.progress.attempts(totals.attempts)));
    const run = durationText(totals.runSeconds);
    if (run !== null) {
      const active = durationText(totals.activeSeconds);
      const tip = active === null ? text.progress.runTimeTip : text.progress.runTimeTip + ' · ' + text.progress.activeTip(active);
      parts.push(ui.timeline.tipped(run, tip));
    }
    const cost = costText(totals.costUsd);
    if (cost !== null) {
      parts.push(ui.timeline.tipped(cost, totals.costMissing > 0 ? text.progress.costTip(totals.costMissing) : null));
    }
    if (parts.length === 0) return null;
    const node = el('span');
    parts.forEach((part, index) => {
      if (index > 0) node.append(el('span', ' · '));
      node.append(part);
    });
    return node;
  }

  function renderProgress(model) {
    const progress = model.progress;
    if (progress.kind === 'empty') {
      return ui.section(text.progress.title, {
        note: text.progress.note,
        children: [ui.empty(text.progress.empty)],
      });
    }
    const sessionId = model.sessionId || '';
    const built = progress.kind === 'stages' ? stageItems(progress.rows, sessionId) : executionItems(progress.rows, sessionId);
    const children = built.items.length === 0 ? [ui.empty(text.progress.empty)] : [ui.timeline(built.items)];
    const totals = headerNode(progress.totals || {});
    return ui.section(text.progress.title, {
      note: totals || (progress.kind === 'stages' ? text.progress.note : text.progress.roleNote),
      children,
    });
  }

  /** The block is absent unless the host read events, which it does only while the session is Running. */
  function renderActivity(model) {
    if (!model.activity.visible) return null;
    const children = model.activity.lines.length === 0
      ? [ui.empty(text.activity.empty)]
      : [ui.plainList(model.activity.lines, { mono: true })];
    return ui.section(text.activity.title, { note: text.activity.note, surface: true, children });
  }

  window.MigentSessionOverviewProgress = { renderProgress, renderActivity };
})();
