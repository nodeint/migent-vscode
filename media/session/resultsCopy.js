// Copy of the Overview tab's results blocks: every heading, note and message they show, in one place. Loaded before `results.js`
// (see docs/ui.md). Exposes one global, `MigentSessionResultsCopy`.
// Grouped by what the text is about (outputs, next steps, child sessions...). A text with a value in it is a function.
// Text that several pages show lives in `MigentCopy`.
(function () {
  'use strict';

  window.MigentSessionResultsCopy = {
    outputs: {
      title: 'Outputs',
      note: 'Files this session published.',
      empty: 'No published outputs.',
      /** The action word at the end of an output row: a Markdown file opens as a preview, any other file in its editor. */
      open: 'Preview',
      openLabel: (name) => 'Preview ' + name,
      unreadable: (error) => 'Cannot read outputs/ (' + error + ')',
      /** Which execution published an output. */
      publishedBy: (stage, attempt) => stage + ' · attempt ' + attempt,
      /** A warning chip on an output whose file cannot be opened. */
      state: {
        missing: 'missing',
        rejected: 'outside session',
      },
    },

    next: {
      title: 'Next steps',
      note: 'Workflows this session suggests running next.',
      /** Why next.json cannot be used, by the state the host reports. */
      state: {
        missing: 'No next-step suggestions.',
        unreadable: 'Next steps cannot be read',
        invalid: 'Next steps are invalid',
        unsupported: 'Next steps use an unsupported schema version',
      },
      withDetail: (text, detail) => text + (detail ? ' (' + detail + ')' : ''),
      openFile: 'Open next.json',
      /** The end of a runnable step's head, and of one whose workflow file opens instead. */
      run: 'Run',
      openWorkflow: 'Open workflow',
      /** The heading of the sessions that already ran a step. */
      ran: (count) => 'Already ran · ' + count,
      /** The group of steps that no stage recommended, shown under the recommended ones. */
      others: 'Other options',
      /** The sessions started from this one that no suggestion claims. */
      otherChildren: 'Other child sessions',
      more: (count) => '+' + count + ' more',
    },

    /** Recommendations from the next plugin (plugins/next/recommendations.json); informational only. */
    recommendation: {
      recommended: 'Recommended',
      /** The heading over each stage's reason, shown when several steps are recommended. */
      why: 'Why',
      none: 'no recommendation',
      /** A note line for an entry no card shows. */
      note: (stage, workflow, reason) => stage + ': ' + workflow + ' — ' + reason,
      /** The note line of an entry the plugin flagged, with its warning appended. */
      warned: (line, warning) => line + ' (' + warning + ')',
      /** Why the file cannot be used, by the state the host reports. */
      state: {
        unreadable: 'Recommendations cannot be read',
        invalid: 'Recommendations are invalid',
        unsupported: 'Recommendations use an unsupported schema version',
      },
    },

    suggestion: {
      /** A warning chip with the reason a suggestion cannot launch, by the reason the host reports. */
      block: {
        sourceNotCompleted: 'source not completed',
        notDeclared: 'not declared',
        declarationUnreadable: 'declaration unreadable',
        targetNotFound: 'target not found',
        targetInvalid: 'target invalid',
        targetDuplicate: 'target duplicate',
      },
    },

    fromSession: {
      hidden: 'Show more in the Sessions view to load the source.',
      notFound: 'The source session was not found.',
      untitled: 'Untitled source session',
      invalid: (reason) => 'Handoff details are not in the expected shape (' + reason + ').',
      openManifest: 'Open manifest',
      title: 'Upstream',
      note: 'The session that started this one, and the files it handed over.',
      parentKind: 'Upstream session',
      files: 'Handed-over files',
      /** A warning chip on the upstream card when the session cannot be opened (hidden or not found). */
      notRetained: 'Not retained',
      /** An ok chip on a handed-over file whose local copy opens. */
      ready: 'Ready',
      /** The action word at the end of the upstream row, which opens the session. */
      view: 'View',
      /** A warning chip on an artifact whose local copy cannot be opened. */
      state: {
        missing: 'local copy missing',
        rejected: 'local copy outside session',
      },
    },
  };
})();
