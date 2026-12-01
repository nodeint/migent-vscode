// Copy of the Overview tab: the Status block's words and the action labels, in one place. Loaded before
// `overview.js` (see docs/ui.md). Exposes one global, `MigentSessionOverviewCopy`.
// Text that several pages show lives in `MigentCopy`; every value with a number or name is a function.
(function () {
  'use strict';

  window.MigentSessionOverviewCopy = {
    summary: {
      title: 'Summary',
      note: 'Written by the summarizer plugin.',
      stale: 'The session changed after this summary was written.',
      pluginOff: 'The summarizer plugin is off, so this summary will not update.',
    },
    status: {
      title: 'Status',
      /** The leading message of the states that need one. */
      reason: {
        blocked: 'The session waits on an external blocker.',
        question: 'The session waits for an answer.',
        failed: 'The last execution failed.',
        unknown: 'The session state cannot be read.',
      },
      /** Why the state is Unknown, by the reason the host reports. */
      unknown: {
        'missing-status': 'status.json is missing.',
        'unreadable-status': 'status.json cannot be read.',
        'invalid-status': 'status.json is invalid.',
        'unsupported-schema': 'status.json uses an unsupported schema version.',
        'invalid-manifest': 'manifest.yaml is invalid.',
        'unrecognized-status': 'status.json names an unrecognized state.',
      },
      pending: (count) => count + (count === 1 ? ' question pending.' : ' questions pending.'),
      /** `HH:MM` in UTC, prefixed with the day, so the page names one clock. */
      quotaReset: (time) => time + ' UTC',
      /** A stage and attempt, as a quiet value in the key-value grid. */
      execution: (stage, attempt) => stage + ' · attempt ' + attempt,
      /** The next action of a Completed session, by what the host found launchable. */
      nextStep: {
        choose: (count) => count + ' next steps can run. Pick one under Next steps.',
        run: 'A next step can run. Start it under Next steps.',
        blocked: 'The next steps are blocked. See Next steps for each reason.',
        done: 'Nothing left to run.',
      },
      /** Shown when the state offers no action at all. */
      noAction: 'No action is available.',
      /** The labels of the Status key-value grid. */
      labels: {
        blockedIn: 'Blocked in',
        blocker: 'Blocker',
        quotaResets: 'Quota resets',
        stage: 'Stage',
        providerUpdate: 'Provider update',
      },
      unknownExecution: 'unknown',
    },

    /** The Progress block: one row per attempt of every workflow stage, or per execution for a role session. */
    progress: {
      title: 'Progress',
      note: 'Every attempt, in the order it ran.',
      roleNote: 'Executions of this role session.',
      empty: 'No stages or executions to list.',
      /** The short attempt number of a row. */
      attemptNumber: (count) => '#' + count,
      /** The header summary: attempts, run time and cost, each left out when unknown. */
      attempts: (count) => count + (count === 1 ? ' attempt' : ' attempts'),
      cost: (amount) => '$' + amount,
      runTimeTip: 'Total run time of the attempts',
      activeTip: (time) => 'Active ' + time,
      costTip: (count) => 'Excludes ' + count + (count === 1 ? ' attempt' : ' attempts') + ' without cost data',
      /** Why an attempt ran; the labels follow the data (`turn_kind`, `routed_from`, a resumed failed attempt). */
      afterAnswer: '↳ after your answer',
      reviseFrom: (stage, attempt) => '↳ revise from ' + stage + ' #' + attempt,
      routedFrom: (stage, attempt) => '↳ routed from ' + stage + ' #' + attempt,
      retryOf: (stage, attempt) => '↳ retry of ' + stage + ' #' + attempt,
      /** The labels of the expanded detail. */
      detail: {
        role: 'Role',
        model: 'Model',
        cost: 'Cost',
        answers: 'Answers',
        reply: 'Reply',
        cutOffReply: 'Cut-off reply written by Migent',
      },
      noValue: '—',
      answers: (count) => count + (count === 1 ? ' answer' : ' answers'),
      /** The marker's tooltip: the state, then the absolute times that are known. */
      started: (time) => 'started ' + time,
      finished: (time) => 'finished ' + time,
      /** The pill of a state, and the pill of a decision that has its own words. */
      pill: {
        asked: 'Asked',
        paused: 'Paused',
        running: 'Running',
        failed: 'Failed',
        blocked: 'Blocked',
        unknown: 'Unknown',
        revise: 'Revise',
        approved: 'Approved',
        'approved-with-comments': 'Approved with comments',
      },
      /** The state name for assistive technology and the tooltip of a dot. */
      state: {
        question: 'Asked a question',
        'not-run': 'Not run',
        running: 'Running',
        blocked: 'Blocked',
        failed: 'Failed',
        stopped: 'Stopped',
        cancelled: 'Cancelled',
        completed: 'Completed',
        skipped: 'Skipped',
        unknown: 'Unknown',
      },
    },

    /** The Latest activity block; the host shows it only while the session is Running. */
    activity: {
      title: 'Latest activity',
      note: 'Newest events while the session runs.',
      empty: 'No activity recorded yet.',
    },

    /** The label of an action the shared copy does not name. */
    actions: {
      answerQuestions: 'Answer questions',
      reply: 'Reply…',
      continueWithoutReply: 'Continue without reply',
      stop: 'Stop',
      continue: 'Continue',
      openFailure: 'Open failure report',
      start: 'Start',
      openTask: 'Open task',
    },

    /** A short tooltip for an action whose effect is not obvious from its label. */
    actionHints: {
      stop: 'Stop the running execution.',
    },
  };
})();
