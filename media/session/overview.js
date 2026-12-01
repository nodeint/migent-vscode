// Overview tab of the Session page. It composes the fixed section order and owns the Status block; the results
// blocks keep their renderer in `results.js`. Read-only: it sends closed session actions only, never a path or a
// command. Every string is set with textContent. The shared kit in media/shared loads first.
(function () {
  'use strict';

  const ui = window.MigentUi;
  const { el } = ui;
  const copy = window.MigentCopy;
  const text = window.MigentSessionOverviewCopy;

  let page = null;

  /** The label of an action, from the shared copy when it already names it. */
  function actionLabel(name) {
    if (name === 'showLog') return copy.menu.viewLog;
    if (name === 'completeSession') return copy.menu.completeSession;
    return text.actions[name] || name;
  }

  function actionButton(name, kind) {
    const hint = text.actionHints[name];
    return ui.button(actionLabel(name), {
      kind,
      size: 'md',
      ...(hint ? { title: hint } : {}),
      onClick: () => page.send({ intent: 'sessionAction', action: name }),
    });
  }

  /** The Completed session's next-step line; `null` when the host found no next-step facts. */
  function nextStepLine(nextStep) {
    const words = text.status.nextStep;
    if (!nextStep) return null;
    if (nextStep.kind === 'run') return words.run;
    if (nextStep.kind === 'choose') return words.choose(nextStep.count);
    if (nextStep.kind === 'blocked') return words.blocked;
    return words.done;
  }

  /**
   * The message part of the Status card: what the state means, when the header badge does not already say it.
   * Question leads with the pending count; Blocked, Failed and Unknown with their reason; Completed with its next step.
   */
  function messageOf(summary, nextStep) {
    const pending = summary.pendingQuestions > 0 ? text.status.pending(summary.pendingQuestions) : null;
    const parts = [];
    if (summary.state === 'unknown') {
      parts.push((summary.unknownReason !== null && text.status.unknown[summary.unknownReason]) || text.status.reason.unknown);
    } else if (summary.state === 'question') {
      parts.push(pending || text.status.reason.question);
      return parts.join(' ');
    } else if (summary.state === 'blocked' || summary.state === 'failed') {
      parts.push(text.status.reason[summary.state]);
    } else if (summary.state === 'completed') {
      const line = nextStepLine(nextStep);
      if (line !== null) parts.push(line);
    }
    if (pending !== null) parts.push(pending);
    return parts.length > 0 ? parts.join(' ') : null;
  }

  /** `HH:MM` in UTC, so the page shows one clock whatever the reader's zone. */
  function utcTime(ms) {
    return Number.isFinite(ms) ? new Date(ms).toISOString().slice(11, 16) : null;
  }

  /** The quiet facts of the Status block, as one key-value grid. */
  function pairsOf(summary) {
    // The latest execution and its decision are shown by Progress, so they are not repeated here.
    const pairs = [];
    for (const blocked of summary.blocked) {
      pairs.push({
        label: text.status.labels.blockedIn,
        value: text.status.execution(blocked.stageId, blocked.attempt),
      });
      if (blocked.blocker !== null) {
        pairs.push({ label: text.status.labels.blocker, value: blocked.blocker, tone: 'warn' });
      }
    }
    if (summary.quotaResetAt !== null) {
      const time = utcTime(summary.quotaResetAt);
      if (time !== null) {
        pairs.push({ label: text.status.labels.quotaResets, value: text.status.quotaReset(time) });
      }
    }
    if (summary.state === 'running' && summary.runningStage !== null) {
      pairs.push({ label: text.status.labels.stage, value: summary.runningStage, mono: true });
    }
    if (summary.runningSummary !== null) {
      pairs.push({ label: text.status.labels.providerUpdate, value: summary.runningSummary });
    }
    return pairs;
  }

  /** The edge tone of an attention state; a calm state keeps the plain surface. */
  function accentOf(state) {
    if (state === 'failed') return 'error';
    if (state === 'blocked' || state === 'question' || state === 'unknown') return 'warn';
    return undefined;
  }

  /** The Status card: an optional message, an optional details grid, an optional action row, in that order. */
  function renderStatus(model) {
    const { summary, actions, nextStep } = model;
    const children = [];
    const message = messageOf(summary, nextStep);
    if (message !== null) children.push(el('p', message, 'mg-muted'));
    const pairs = pairsOf(summary);
    if (pairs.length > 0) children.push(ui.keyValues(pairs));
    const buttons = [];
    if (actions.primary !== null) buttons.push(actionButton(actions.primary, 'primary'));
    for (const name of actions.secondary) buttons.push(actionButton(name, 'secondary'));
    // A Status card with nothing to act on only repeats the header, so it is hidden.
    if (buttons.length === 0) return null;
    children.push(ui.actions(buttons));
    return ui.section(text.status.title, {
      surface: true,
      accent: accentOf(summary.state),
      children,
    });
  }

  /** The stored session summary, after Status; absent without one. Notes say Stale and plugin off. */
  function renderDigest(model) {
    const { digest } = model;
    const words = text.summary;
    if (!digest) {
      // The first read is still pending: reserve the section so the page does not shift when the summary arrives.
      if (!model.isDigestLoading) return null;
      const placeholder = el('div', null, 'summary-placeholder');
      placeholder.setAttribute('aria-busy', 'true');
      placeholder.append(el('p', words.loading, 'mg-muted'));
      return ui.section(words.title, { surface: true, children: [placeholder] });
    }
    const children = [];
    if (digest.stale) children.push(el('p', words.stale, 'mg-muted'));
    if (digest.pluginOff) children.push(el('p', words.pluginOff, 'mg-muted'));
    children.push(window.MigentSessionSummary.render(digest.blocks));
    return ui.section(words.title, { surface: true, children });
  }

  function render(root, model, host) {
    page = host;
    const progress = window.MigentSessionOverviewProgress;
    const results = window.MigentSessionResults.sections(model, page);
    // The one section order: Status, Summary, Outputs, Next steps, Progress, then Upstream (the source session and its files).
    // Outputs and Next steps only describe a finished run, so they stay hidden until the session is Completed.
    const completed = model.summary.state === 'completed';
    const parts = [
      renderStatus(model),
      renderDigest(model),
      completed ? results.outputs : null,
      completed ? results.next : null,
      progress.renderProgress(model),
      results.fromSession,
    ].filter((part) => part !== null);
    root.replaceChildren(ui.stack(parts));
  }

  window.MigentSessionOverview = { render };
})();
