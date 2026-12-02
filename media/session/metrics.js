// Metrics tab of the Session page. Read-only: it renders the model the extension posts and sends intents that carry
// identity only (a closed action name), never a path, a command or argv. Every string is set with
// textContent; bars are kit components sized through CSSOM. The shared helpers in
// media/shared load first (see docs/ui.md).
(function () {
  'use strict';

  const ui = window.MigentUi;
  const { el } = ui;
  const copy = window.MigentCopy;
  const text = window.MigentSessionMetricsCopy;
  const numberFormat = new Intl.NumberFormat('en-US');
  const NONE = '—';

  let page = null;

  const action = (label, intent, kind) => page.action(label, intent, kind);

  const SECONDS_PER_MINUTE = 60;
  const SECONDS_PER_HOUR = 3600;
  const PERCENT = 100;

  function isNumber(value) {
    return typeof value === 'number';
  }

  function count(value) {
    return isNumber(value) ? numberFormat.format(value) : NONE;
  }

  function formatSeconds(seconds) {
    if (!isNumber(seconds)) return NONE;
    const total = Math.max(0, Math.round(seconds));
    const hours = Math.floor(total / SECONDS_PER_HOUR);
    const minutes = Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
    const rest = total % SECONDS_PER_MINUTE;
    if (hours > 0) return hours + 'h ' + minutes + 'm';
    if (minutes > 0) return minutes + 'm ' + rest + 's';
    return rest + 's';
  }

  function money(usd) {
    if (!isNumber(usd)) return NONE;
    if (usd > 0 && usd < 0.01) return '<$0.01';
    return '$' + usd.toFixed(2);
  }

  function parsedDate(iso) {
    if (!iso) return null;
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatDateTime(iso) {
    const date = parsedDate(iso);
    return date === null ? null : date.toLocaleString();
  }

  function formatTime(iso) {
    const date = parsedDate(iso);
    return date === null ? null : date.toLocaleTimeString();
  }

  function renderUnavailableMetrics(metrics) {
    if (metrics.kind === 'missing') {
      return ui.banner({ tone: 'warn', lines: [text.unavailable.missingTitle, text.unavailable.missingBody] });
    }
    const title = metrics.kind === 'unreadable' ? text.unavailable.unreadable : text.unavailable.unusable;
    return ui.banner({
      tone: 'error',
      lines: [title, { text: metrics.error, className: 'mg-muted mg-mono' }, text.unavailable.stays],
      actions: [action(text.openFile, { intent: 'openMetricsFile' }, 'secondary')],
    });
  }

  function isSkipped(execution) {
    return execution.status === 'skipped';
  }

  /**
   * One cost classification, shared by the banner, the Summary and the provider notes. Skipped executions never ran:
   * they are outside the denominator. Each execution that ran is reported, partial (a cost with missing turns) or
   * missing (no cost), so the three counts add up to `total`.
   */
  function costClass(execution) {
    if (!isNumber(execution.usage.costUsd)) return 'missing';
    return isNumber(execution.usageMissing.costUsd) && execution.usageMissing.costUsd > 0 ? 'partial' : 'reported';
  }

  function costCounts(metrics) {
    const ran = metrics.executions.filter((execution) => !isSkipped(execution));
    const missing = ran.filter((execution) => costClass(execution) === 'missing');
    return {
      total: ran.length,
      reported: ran.filter((execution) => costClass(execution) === 'reported').length,
      partial: ran.filter((execution) => costClass(execution) === 'partial').length,
      missing: missing.length,
      clients: [...new Set(missing.map((execution) => execution.client).filter((name) => name))],
    };
  }

  function costWarning(metrics) {
    const totals = metrics.totals;
    const uncaptured = isNumber(totals.uncapturedTurns) && totals.uncapturedTurns > 0;
    if (totals.costPartial !== true && !uncaptured) return null;
    const lines = [];
    if (totals.costPartial === true) {
      lines.push(text.costWarning.title, text.costWarning.detail(costCounts(metrics), money(totals.usage.costUsd)));
    }
    if (uncaptured) lines.push({ text: text.costWarning.uncaptured(totals.uncapturedTurns), className: 'mg-warn' });
    return ui.banner({ tone: 'warn', lines });
  }

  /** A note for a counter: a zero claim only for an explicit 0, "not recorded" for an absent value. */
  function counted(value, zeroText, some) {
    if (!isNumber(value)) return text.notRecorded;
    return value > 0 ? some(value) : zeroText;
  }

  function isPositive(value) {
    return isNumber(value) && value > 0;
  }

  /** Active over wall, or null unless both are known, active is not negative, wall is above 0 and active <= wall. */
  function activeShare(totals) {
    const active = totals.activeSeconds;
    const wall = totals.wallSeconds;
    if (!isNumber(active) || !isNumber(wall) || active < 0 || wall <= 0 || active > wall) return null;
    return active / wall;
  }

  function costPanel(metrics) {
    const t = metrics.totals;
    const counts = costCounts(metrics);
    const sub = [];
    if (counts.total === 0) {
      sub.push(text.summary.noExecution);
    } else {
      sub.push(text.summary.reported(counts.reported, counts.total));
      if (counts.partial > 0) sub.push(text.summary.partialCount(counts.partial));
      if (counts.missing > 0) sub.push(text.summary.missingCount(counts.missing, counts.clients));
    }
    return {
      label: text.summary.knownCost,
      value: money(t.usage.costUsd),
      alerts: t.costPartial === true ? [ui.chip(text.summary.partial, { tone: 'warn' })] : [],
      sub,
    };
  }

  function wallPanel(metrics) {
    const t = metrics.totals;
    const share = activeShare(t);
    const active = isNumber(t.activeSeconds) && t.activeSeconds >= 0 ? t.activeSeconds : null;
    const legend = [
      {
        label: text.summary.active,
        color: 'bar',
        value: formatSeconds(active) + (share === null ? '' : ' · ' + Math.round(share * PERCENT) + '%'),
      },
    ];
    if (share !== null) {
      legend.push({ label: text.summary.waiting, color: 'muted', value: formatSeconds(t.wallSeconds - t.activeSeconds) });
    }
    const children = [];
    if (share !== null) children.push(ui.stackedBar([{ ratio: share, color: 'bar' }], { size: 'thin' }));
    children.push(ui.chartLegend(legend));
    return { label: text.summary.wallTime, value: formatSeconds(t.wallSeconds), unit: text.summary.wallNote, children };
  }

  function tiles(metrics) {
    const t = metrics.totals;
    const verifyRed = isPositive(t.verifyRed);
    return [
      { label: text.stats.executions, value: count(t.executions), note: counted(t.skipped, text.stats.skippedNone, text.stats.skipped) },
      {
        label: text.stats.turns,
        value: count(t.turns),
        note: counted(t.uncapturedTurns, text.stats.uncapturedNone, text.stats.uncaptured),
        tone: isPositive(t.uncapturedTurns) ? 'warn' : null,
      },
      { label: text.stats.revisions, value: count(t.revisions), note: text.stats.revisionsNote },
      {
        label: text.stats.verify,
        value: formatSeconds(t.verifySeconds),
        note: counted(t.verifyRed, text.stats.redRunsNone, text.stats.redRuns),
        tone: verifyRed ? 'warn' : null,
      },
      {
        label: text.stats.failures,
        value: count(t.failedExecutions),
        note: text.stats.failuresNote(count(t.blocked), count(t.cancelled)),
        tone: isPositive(t.failedExecutions) ? 'error' : null,
      },
    ];
  }

  function renderSummary(metrics) {
    return ui.section(text.summary.title, {
      children: [ui.hero([costPanel(metrics), wallPanel(metrics)]), ui.statTiles(tiles(metrics))],
    });
  }

  /** Wall time of a stage: the sum over its executions that ran; null when none is known. */
  function stageSeconds(metrics, stageId) {
    let known = null;
    for (const execution of metrics.executions) {
      if (execution.stageId !== stageId || isSkipped(execution) || !isNumber(execution.wallSeconds)) continue;
      known = (known === null ? 0 : known) + execution.wallSeconds;
    }
    return known;
  }

  function stageChips(stage) {
    const chips = [ui.chip(text.stages.executions(count(stage.executions)))];
    if (isPositive(stage.skipped)) chips.push(ui.chip(text.stages.skipped(stage.skipped)));
    if (isPositive(stage.revisions)) chips.push(ui.chip(text.stages.revisions(stage.revisions), { tone: 'warn' }));
    if (isPositive(stage.failed)) chips.push(ui.chip(text.stages.failed(stage.failed), { tone: 'error' }));
    if (isPositive(stage.blocked)) chips.push(ui.chip(text.stages.blocked(stage.blocked), { tone: 'error' }));
    return chips;
  }

  function renderStages(metrics) {
    if (metrics.stages.length === 0) return ui.section(text.stages.title, { children: [ui.empty(text.stages.empty)] });
    const seconds = metrics.stages.map((stage) => stageSeconds(metrics, stage.id));
    const longest = Math.max(1, ...seconds.map((value) => (value === null ? 0 : value)));
    const rows = metrics.stages.map((stage, index) => ({
      name: stage.id,
      ratio: seconds[index] === null ? null : seconds[index] / longest,
      value: formatSeconds(seconds[index]),
      chips: stageChips(stage),
    }));
    return ui.section(text.stages.title, {
      count: String(metrics.stages.length),
      note: text.stages.note,
      children: [ui.meterList(rows)],
    });
  }

  const TOKEN_FIELDS = Object.keys(text.usage.tokens);
  // The four kinds in the stacked bar and their colors; reasoning is a legend entry only.
  const STACK_COLORS = {
    inputTokens: 'bar',
    outputTokens: 'bar-2',
    cacheReadTokens: 'bar-4',
    cacheWriteTokens: 'muted',
  };

  function clientKey(execution) {
    return execution.client === null ? text.usage.noRole : execution.client + '/' + (execution.model || NONE);
  }

  function clientRows(metrics) {
    const byProvider = new Map();
    for (const execution of metrics.executions) {
      if (isSkipped(execution)) continue;
      const key = clientKey(execution);
      const entry = byProvider.get(key) || { executions: 0, known: 0, reported: 0, partial: 0, missing: 0 };
      entry.executions += 1;
      const kind = costClass(execution);
      entry[kind] += 1;
      if (kind !== 'missing') entry.known += execution.usage.costUsd;
      byProvider.set(key, entry);
    }
    return byProvider;
  }

  function providerRow([name, entry]) {
    const hasCost = entry.reported + entry.partial > 0;
    return {
      name,
      mono: true,
      note: text.usage.provider.note(entry.executions, entry.partial, entry.missing, !hasCost),
      value: hasCost ? money(entry.known) : NONE,
      muted: !hasCost,
    };
  }

  function usageChart(usage) {
    const stacked = Object.keys(STACK_COLORS).filter((field) => isNumber(usage[field]));
    const sum = stacked.reduce((total, field) => total + usage[field], 0);
    const hasStack = sum > 0;
    const items = TOKEN_FIELDS.map((field) => {
      const value = usage[field];
      let note = null;
      if (field === 'reasoningTokens') {
        if (isNumber(value) && isPositive(usage.outputTokens)) {
          note = text.usage.ofOutput(Math.round((value / usage.outputTokens) * PERCENT));
        }
      } else if (hasStack && isNumber(value)) {
        note = Math.round((value / sum) * PERCENT) + '%';
      }
      return { label: text.usage.tokens[field], color: STACK_COLORS[field] || 'bar-3', value: count(value), note };
    });
    const nodes = [];
    if (hasStack) {
      nodes.push(ui.stackedBar(stacked.map((field) => ({ ratio: usage[field] / sum, color: STACK_COLORS[field] }))));
    }
    nodes.push(ui.chartLegend(items));
    return nodes;
  }

  function renderUsage(metrics) {
    const rows = clientRows(metrics);
    const providers = rows.size === 0 ? [ui.empty(text.usage.noProviders)] : [ui.valueTable([...rows].map(providerRow))];
    return ui.section(text.usage.title, {
      surface: true,
      note: text.usage.note,
      children: [...usageChart(metrics.totals.usage), ui.group(text.usage.providers, { children: providers })],
    });
  }

  function statusLabel(execution) {
    const status = text.executions.status;
    if (execution.status === 'failed') return { label: status.failed, tone: 'mg-error' };
    if (execution.status === 'cancelled') return { label: status.cancelled, tone: 'mg-warn' };
    if (execution.status === 'skipped') return { label: status.skipped, tone: 'mg-muted' };
    if (execution.status === 'completed') {
      return { label: status.completed(execution.decision), tone: execution.decision === 'revise' ? 'mg-warn' : '' };
    }
    return { label: execution.status.charAt(0).toUpperCase() + execution.status.slice(1), tone: '' };
  }

  /** The tone that needs attention, from the same rule as `statusLabel`; null for a neutral state (skipped too). */
  function attentionTone(execution) {
    if (execution.status === 'failed') return 'error';
    if (execution.status === 'cancelled' || (execution.status === 'completed' && execution.decision === 'revise')) return 'warn';
    return null;
  }

  /** The quiet summary of a card: role, status and client. Time and cost sit in the aside. A skipped execution never ran. */
  function executionSummary(execution) {
    const parts = [execution.role || '', statusLabel(execution).label];
    if (isSkipped(execution)) {
      parts.push(text.executions.didNotRun);
      return parts;
    }
    parts.push(execution.client === null ? text.executions.noRole : clientKey(execution));
    return parts;
  }

  function costFact(execution) {
    const missing = execution.usageMissing.costUsd;
    if (!isNumber(execution.usage.costUsd)) {
      if (!isNumber(missing)) return text.execution.costFact.notRecorded;
      return missing > 0 ? text.execution.costFact.notReported(missing) : text.execution.costFact.none;
    }
    const cost = money(execution.usage.costUsd);
    return isNumber(missing) && missing > 0 ? text.execution.costFact.partial(cost, missing) : cost;
  }

  function renderVerify(verify) {
    const pairs = [
      { label: text.verify.runs, value: count(verify.runs) },
      { label: text.verify.redRuns, value: count(verify.red) },
      {
        label: text.verify.firstPass,
        value: verify.firstPass === null ? NONE : verify.firstPass ? text.verify.yes : text.verify.no,
      },
    ];
    if (verify.failedCommands.length > 0) {
      pairs.push({ label: text.verify.failedCommands, value: ui.plainList(verify.failedCommands, { mono: true }) });
    }
    return ui.group(text.verify.title, { children: [ui.keyValues(pairs)] });
  }

  function executionBody(execution) {
    const pairs = [
      { label: text.execution.status, value: text.execution.withDecision(execution.status, execution.decision) },
    ];
    if (isSkipped(execution)) {
      pairs.push({ label: text.execution.skipReason, value: execution.skipReason || text.execution.noSkipReason });
    } else {
      pairs.push({
        label: text.execution.client,
        value: execution.client === null ? text.execution.noRoleClient : clientKey(execution),
      });
    }
    const started = formatTime(execution.createdAt);
    const finished = formatTime(execution.completedAt);
    if (started) pairs.push({ label: text.execution.started, value: started });
    if (finished) pairs.push({ label: text.execution.finished, value: finished });
    if (!isSkipped(execution)) {
      pairs.push(
        {
          label: text.execution.wallVerify,
          value: formatSeconds(execution.wallSeconds) + ' / ' + formatSeconds(execution.verifySeconds),
        },
        { label: text.execution.turns, value: count(execution.turns) },
        { label: text.execution.cost, value: costFact(execution) },
      );
    }
    if (execution.resumesExecutionId) pairs.push({ label: text.execution.resumes, value: execution.resumesExecutionId });
    if (execution.routedFrom) pairs.push({ label: text.execution.routedFrom, value: execution.routedFrom });
    const body = [ui.group(text.execution.timing, { children: [ui.keyValues(pairs)] })];
    if (isSkipped(execution)) return body;
    const tokens = TOKEN_FIELDS.map((field) => ({ label: text.usage.tokens[field], value: count(execution.usage[field]) }));
    body.push(ui.group(text.execution.tokens, { children: [ui.keyValues(tokens)] }));
    if (execution.verify) body.push(renderVerify(execution.verify));
    return body;
  }

  /** The framed chips of a card header: the status that needs attention, and a cost the execution did not report. */
  function executionAlerts(execution) {
    const alerts = [];
    const tone = attentionTone(execution);
    if (tone !== null) alerts.push(ui.chip(statusLabel(execution).label, { tone }));
    if (!isSkipped(execution) && !isNumber(execution.usage.costUsd)) {
      alerts.push(ui.chip(text.executions.noCost, { tone: 'warn' }));
    }
    return alerts;
  }

  function executionCard(execution, isLast) {
    const tone = attentionTone(execution);
    return ui.collapsibleCard({
      key: 'execution:' + execution.id,
      number: execution.order,
      title: text.executions.heading(execution.stageId, execution.attempt),
      summary: executionSummary(execution),
      alerts: executionAlerts(execution),
      aside: isSkipped(execution)
        ? undefined
        : { value: formatSeconds(execution.wallSeconds), note: money(execution.usage.costUsd) },
      warn: tone !== null,
      tone: tone === null ? undefined : tone,
      open: isLast,
      columns: true,
      body: executionBody(execution),
    });
  }

  function renderExecutions(metrics) {
    const executions = metrics.executions;
    if (executions.length === 0) {
      return ui.section(text.executions.title, { children: [ui.empty(text.executions.empty)] });
    }
    return ui.section(text.executions.title, {
      count: String(executions.length),
      note: text.executions.hint,
      children: executions.map((execution, index) => executionCard(execution, index === executions.length - 1)),
    });
  }

  function renderDetails(model) {
    const pairs = [{ label: text.details.session, value: model.sessionId }];
    if (model.workflowId) pairs.push({ label: text.details.workflow, value: model.workflowId });
    const completed = formatDateTime(model.completedAt);
    if (completed) pairs.push({ label: text.details.completed, value: completed });
    pairs.push({ label: text.details.record, value: text.details.recordNote });
    const open = action(text.openFile, { intent: 'openMetricsFile' }, 'secondary');
    return ui.section(copy.details, { surface: true, children: [ui.keyValues(pairs), ui.actions([open])] });
  }

  function render(root, model, host) {
    page = host;
    root.replaceChildren();
    const metrics = model.metrics;
    if (metrics.kind !== 'ok') {
      root.append(renderUnavailableMetrics(metrics));
      return;
    }
    const warning = costWarning(metrics);
    if (warning) root.append(warning);
    root.append(renderSummary(metrics), renderStages(metrics), renderUsage(metrics), renderExecutions(metrics), renderDetails(model));
  }

  window.MigentSessionMetrics = { render };
})();
