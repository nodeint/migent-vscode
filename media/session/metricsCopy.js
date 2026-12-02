// Copy of the Metrics tab: every label, note and message the tab shows, in one place. Loaded before `metrics.js`
// (see docs/ui.md). Exposes one global, `MigentSessionMetricsCopy`.
// Grouped by what the text is about (the totals, the stages, one execution...). A text with a value in it is a
// function. Text that several pages show lives in `MigentCopy`.
(function () {
  'use strict';

  const withDecision = (text, decision) => text + (decision ? ' · ' + decision : '');

  window.MigentSessionMetricsCopy = {
    notRecorded: 'not recorded',
    openFile: 'Open metrics.json',

    /** The banner shown instead of the page when metrics.json cannot be shown. */
    unavailable: {
      missingTitle: 'No metrics recorded for this session.',
      missingBody:
        'Migent writes metrics.json when a workflow session completes. Sessions completed before metrics existed, or agent sessions, have none.',
      unreadable: 'metrics.json cannot be read.',
      unusable: 'metrics.json cannot be used.',
      stays: 'The file stays on disk. The session state above comes from status.json.',
    },

    costWarning: {
      title: 'Cost is partial.',
      /** `counts`: `{ total, partial, missing, clients }`. With no partial or missing execution there is no count clause. */
      detail: (counts, cost) => {
        const groups = [];
        if (counts.missing > 0) {
          groups.push(
            counts.missing +
              ' of ' +
              counts.total +
              ' executions did not report a cost' +
              (counts.clients.length > 0 ? ' (' + counts.clients.join(', ') + ')' : ''),
          );
        }
        if (counts.partial > 0) groups.push(counts.partial + ' of ' + counts.total + ' reported only part of their cost');
        if (groups.length === 0) return cost + ' understates this session.';
        return groups.join(' and ') + ', so ' + cost + ' understates this session.';
      },
      uncaptured: (count) => count + ' turn(s) captured no usage at all.',
    },

    /** The Summary hero: known cost and wall time. */
    summary: {
      title: 'Summary',
      knownCost: 'Known cost',
      partial: 'partial',
      noExecution: 'No execution ran',
      reported: (reported, total) => reported + ' of ' + total + ' executions reported',
      partialCount: (count) => count + ' partial',
      missingCount: (count, clients) => count + ' missing' + (clients.length > 0 ? ' (' + clients.join(', ') + ')' : ''),
      wallTime: 'Wall time',
      wallNote: 'first start to last finish',
      active: 'Active',
      waiting: 'Waiting',
    },

    /** The stat tiles under the hero. */
    stats: {
      executions: 'Executions',
      skippedNone: 'no skips',
      skipped: (count) => count + ' skipped',
      turns: 'Turns',
      uncapturedNone: 'all captured',
      uncaptured: (count) => count + ' uncaptured',
      revisions: 'Revisions',
      revisionsNote: 'route backs, not retries',
      verify: 'Verify',
      redRunsNone: 'no red runs',
      redRuns: (count) => count + ' red run(s)',
      failures: 'Failures',
      failuresNote: (blocked, cancelled) => blocked + ' blocked · ' + cancelled + ' cancelled',
    },

    stages: {
      title: 'Stages',
      empty: 'No stages recorded.',
      executions: (count) => count + (String(count) === '1' ? ' execution' : ' executions'),
      skipped: (count) => count + ' skipped',
      revisions: (count) => count + (count === 1 ? ' revision' : ' revisions'),
      failed: (count) => count + ' failed',
      blocked: (count) => count + ' blocked',
      note: 'Bar length is the wall time spent in that stage across all its attempts. Skipped rows add no time.',
    },

    usage: {
      title: 'Usage',
      /** The label of each token counter, by the field the record carries. */
      tokens: {
        inputTokens: 'Input',
        outputTokens: 'Output',
        reasoningTokens: 'Reasoning',
        cacheReadTokens: 'Cache read',
        cacheWriteTokens: 'Cache write',
      },
      note: 'Input excludes cache reads. Reasoning is reported beside output, not added to it.',
      providers: 'Providers',
      noProviders: 'No execution ran.',
      noRole: 'No role',
      ofOutput: (percent) => percent + '% of output',
      provider: {
        /** `none`: every execution of the provider is missing its cost. */
        note: (executions, partial, missing, none) =>
          executions +
          (executions === 1 ? ' execution' : ' executions') +
          (none
            ? ' · no cost reported'
            : (partial > 0 ? ' · ' + partial + ' partial' : '') + (missing > 0 ? ' · ' + missing + ' missing' : '')),
      },
    },

    executions: {
      title: 'Executions',
      empty: 'No executions recorded.',
      hint: 'In execution order. Expand a row for timings, tokens and verify results.',
      status: {
        failed: 'Failed',
        cancelled: 'Cancelled',
        skipped: 'Skipped',
        completed: (decision) => withDecision('Completed', decision),
      },
      /** The title of one execution card; its number badge carries the order. */
      heading: (stageId, attempt) => stageId + (attempt === null ? '' : ' · attempt ' + attempt),
      didNotRun: 'did not run',
      noRole: 'no role',
      noCost: 'no cost',
    },

    /** The expanded body of one execution. */
    execution: {
      timing: 'Timing and state',
      status: 'Status',
      withDecision,
      skipReason: 'Skip reason',
      noSkipReason: 'No reason recorded',
      client: 'Client',
      noRoleClient: 'No role; Migent runs the verify list',
      started: 'Started',
      finished: 'Finished',
      wallVerify: 'Wall / verify',
      turns: 'Turns',
      cost: 'Cost',
      resumes: 'Resumes',
      routedFrom: 'Routed from',
      tokens: 'Tokens',
      costFact: {
        notRecorded: 'Not recorded',
        notReported: (missing) => 'Not reported (' + missing + ' turn(s) missing)',
        none: 'None (no billable turn)',
        partial: (cost, missing) => cost + ' (partial: ' + missing + ' turn(s) missing)',
      },
    },

    verify: {
      title: 'Verify',
      runs: 'Runs',
      redRuns: 'Red runs',
      firstPass: 'First pass',
      yes: 'yes',
      no: 'no',
      failedCommands: 'Failed commands',
    },

    /** The Details card at the foot of the tab. */
    details: {
      session: 'Session',
      workflow: 'Workflow',
      completed: 'Completed',
      record: 'Record',
      recordNote: 'Written by Migent when the session completed; it does not change afterwards.',
    },
  };
})();
