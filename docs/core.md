# Core behavior

This guide explains core's state derivation, file reads, and cache lifecycle.
See [Architecture](architecture.md) for module ownership and the upstream
file-format contract.

## How is a session's display state chosen?

[deriveDisplayState](../src/core/displayState.ts) uses the first matching rule:

| Priority | Condition | State |
| :--- | :--- | :--- |
| 1 | Manifest missing, unparsable or matching neither contract member, manifest schema unsupported, status read failed, status failing the contract (no `session_id` or `status`), or status absent | Unknown |
| 2 | Status is `prepared` | Prepared |
| 3 | Lock is alive | Running |
| 4 | Status is `blocked` | Blocked |
| 5 | Status is `question` | Question |
| 6 | Status is `active` and latest execution status is `failed` | Failed |
| 7 | Status is `active` | Stopped |
| 8 | Status is `cancelled` | Cancelled |
| 9 | Status is `completed` | Completed |
| 10 | Anything else | Unknown |

Thus a live lock overrides Completed, Blocked or Question, but does not override
Prepared or invalid input. `active` alone does not imply Running.

Unknown carries an `unknownReason`, chosen in rule order: `invalid-manifest`,
`unsupported-schema`, `unreadable-status` (the file could not be read),
`invalid-status` (it did not parse after retries, or lacks a string `session_id` or `status`), `missing-status`, or
`unrecognized-status` (rule 10). Known states carry none.

`DisplayState.writable` is false only for an alive lock marked `foreignHost`.
It is calculated independently of the state: Unknown can still have
`writable: true`. It is not a complete compatibility or command-authorization
check.

Evidence: [displayState.test.ts](../src/core/displayState.test.ts).

## When is a lock alive?

[probeLock](../src/core/lockProbe.ts) observes the file and local process:

- A lock that cannot be statted yields `none`.
- A parsed local lock requires a live PID and a heartbeat no older than 30 seconds
  by default. A successful PID probe or `EPERM` counts as alive; other probe errors
  count as dead.
- A parsed foreign-host lock skips the PID probe but still requires a fresh
  heartbeat. An invalid heartbeat is stale.
- A lock is parsed only when `pid`, `host`, `started_at`, `heartbeat_at` and `nonce` are all present with the
  contract's types (`SessionLockFile`). A lock missing or mistyping any of them is unparsable.
- An unparsable lock uses file mtime. A fresh file counts as alive with unknown
  identity and `foreignHost: true`; an old file is stale.

The result is an observation, not a lock acquisition. Nothing here reserves the
session or guarantees that a later write remains safe.

Evidence: [lockProbe.test.ts](../src/core/lockProbe.test.ts).

## Which files are read, and what happens on failure?

All current readers use synchronous filesystem calls. The store does not schedule
background work; its caller chooses when to scan, refresh, and load details.

| Source | Read trigger | Missing or invalid input |
| :--- | :--- | :--- |
| `manifest.yaml` | Snapshot construction | Read as the contract's `SessionManifest`, a union: the schema 2 member needs `session_id`, `created_at`, `schema_version: 2` and `workflow_id`; the legacy member needs `session_id`, `created_at` and `status`, with `schema_version` absent or 1. A record matching neither is invalid and gives Unknown `invalid-manifest`; an unknown `schema_version` is unsupported (`unsupported-schema`). A wrong-typed optional field is dropped. `session_id`, `prior_session_id` and the handoff `source_session_id` may be quoted strings or unquoted non-negative integers (CLI 0.5.6 ids such as `3`); both read as the decimal string |
| `status.json` | Snapshot construction | Read as the contract's `SessionStatusFile`: a record without a string `session_id` and `status` is invalid (Unknown `invalid-status`), and a wrong-typed optional field is dropped. Missing is distinct from error; both result in Unknown display state |
| `session.lock` | Snapshot construction | Uses the lock rules above |
| `title.json` | Snapshot construction (`titleOverride`); changes refresh the snapshot through the session watcher | The CLI's title overlay, written by a rename or by the autotitle plugin (generated records add `source`, `plugin` and `invocation_id`). It can appear after the session starts; the watcher then refreshes the snapshot and every surface switches from the manifest title without a reload. A prepared session keeps its manifest title until an overlay exists. Missing, unreadable, invalid, empty or multi-line input gives no override; `history`, `source`, `plugin` and `invocation_id` are not read. Only the CLI writes it |
| `executions/*/execution.json` | Explicit `listExecutions` call by the consumer; the store does not hold it | Missing directory yields an empty list. A record missing a required contract field (`session_id`, `execution_id`, `execution_order`, `stage_id`, `stage_attempt`, `status`, `created_at`) or with a wrong-typed one is omitted (B4); a wrong-typed optional field is dropped. The entry holds the contract record beside the id, order and attempt the extension derives from the directory name |
| `events.jsonl` | Explicit `EventTail.poll()` by the consumer; the store does not hold it | Open failure yields no events and preserves the offset; a file smaller than the offset resets the tail (see below) |
| `events.jsonl` (bounded recent read) | `readRecentEvents(file, limit)` on demand by the Overview tab, only while the session is Running | Missing, empty or unreadable input yields no lines; it reads the newest newline-terminated lines and keeps at most `limit` |
| `workflow.frozen.yaml`, `workflow.yaml` | `readSessionStagePlan(projectRoot, sessionId)` on demand by the Overview tab | The frozen copy first, else the draft; `missing` when neither exists, `unreadable` and `invalid` keep the first error. Only `stages[].id` and `stages[].role` are parsed, so no full workflow is built. `ok` carries `stages: { id, role }[]` in declaration order; an entry without an id is skipped and `role` is null when missing, blank or not a string. Overview Progress reads the ids and the roles (a stage's role shows while it runs, before metrics exist) |
| `.migent/workflows/*.{yaml,yml}` | Explicit `scanWorkflows`, or `readWorkflowFile` for one file | Missing, empty and unreadable directories are distinct outcomes; an unparsable or unreadable file stays listed as `invalid` or `unreadable` with its error |
| `.migent/config.yaml` | `readProjectConfig` | `missing`, `ok`, `invalid` (unparsable or not a mapping) or `unreadable`; raw integer `schema_version` or null; no defaults |
| `status.json` `outputs` | Snapshot construction (it comes with the status read) | Entries without a string `path` are skipped; an absent key gives no outputs. The contract's status declares no `questions`, `running_stages` or `blocked_by_execution_ids`, so they are not read: no pending questions or running stages come from the status (B6). The blocker reply target of a blocked workflow session is its `latest_execution_id` |
| Question history: `questions.json` (session, Migent up to 0.7), `executions/<id>/questions.json` (0.7 and later), `executions/<id>/input.json` and the answer events (0.8) | `readQuestions(sessionDir)` on demand; `status.json` lists no pending questions (B6), so an execution's own questions are `pending` when it ended by asking (`outcome.status` `question`), has no persisted answer and no later attempt of its stage exists; `pendingOf(read)` returns them | `missing` (no source), `unreadable`, `invalid`, `unsupported` (a legacy file with schema other than 1) or `ok`. Each entry holds the contract question item beside the extension's state (`pending`, `answered`, `superseded`) and parsed answer. An item missing or mistyping a required contract field (`id`, `execution_id`, `stage_id`, `recipient`, `status`; `answer` must be `null` or an object) is skipped and listed in `malformed` (B5); an execution file needs `execution_id`, `stage_id` and `recipient` in its header, else the whole file is malformed. Question text is optional in the contract but the answer flow needs it, so an item without it is skipped and listed too. Definitions come from the session file for the executions it lists, otherwise from the execution's own file; a bad execution file is a malformed record of that execution only, so only its batch is refused for sending. Per record, first match wins: a legacy answer; a persisted answer (`answered`); a legacy record's own status; the waiting rule above (`pending`); otherwise `superseded`. A persisted answer always outranks a stale pending row. The source is chosen from the files on disk, never from the CLI version |
| Persisted human input (`humanInput.ts`) | `readAnswerIndex(sessionDir, undecided)` for the history and `readInputIndex(sessionDir)` for Overview Progress, on demand | Answer per asking execution: a `kind: answers` `input.json` that responds to it, then the latest `session.active` event with `data.answers`. Input per opened execution: `input.json` (kind, text) with the origin (`human` or `cut_off`) joined from the `cancelled_reply` event it responds to (the latest at or before `recorded_at`; `human` without such an event); an attempt without `input.json` is joined from the event to the first later attempt of its stage created at or after it, with no origin before Migent 0.8. `events.jsonl` is read once, in full, and only when `input.json` and the legacy file cannot decide: an asking execution without an answer, an input that responds to a cancelled execution, or an attempt after a cancelled or asking one without `input.json`. An invalid `input.json`, other schema version or torn event line is ignored, never acceptance |
| `outputs/` | `listOutputs(sessionDir, published)` on demand | Published rows are `ok`, `missing` or `rejected` (path leaves the session directory); unnamed files in `outputs/` get path-only rows; a missing directory is normal and an unlistable one sets `directoryError` |
| `next.json`, `workflow.frozen.yaml` | `readNext`, `readFrozenDownstream` on demand | Independent outcomes (`missing`, `unreadable`, `invalid`, `unsupported` or `ok`; `absent` for the frozen declaration). Artifact paths are checked against the session directory. `declared` is true only when workflow and artifact mapping match the frozen declaration, null when it was not read. `argv` is data, never an action. `readNext` returns the contract's `SessionNext` plus `availability` by entry index and `markDeclared` returns the `declared` flags by index. The envelope needs `schema_version`, `source_session_id` and a `next` list, otherwise the file is `invalid`; an entry missing a required field (`workflow`, `task`, `artifacts`, `argv`) is skipped. `plugins/metrics/metrics.json` (CLI 0.9.0 and later; a root `metrics.json` is ignored) is read the same way into a sanitized projection of `totals`, `stages` and `executions` with the contract's field names, without `argv`, `agent_id`, `cli_version`, `git_head` or `git_dirty`. `plugins/next/recommendations.json` (CLI 0.10.1) is read by `readRecommendations` into `missing`, `unreadable`, `invalid` (bad JSON, or no `recommendations` list), `unsupported` (a `schema_version` other than 1) or `ok` with entries `{stage_id, execution_id, workflow, reason, warning}`; a malformed entry is skipped and the frozen workflow is not read. It is informational: it never changes the next action or launch eligibility |
| Manifest `handoff` | `readHandoff(manifest, sessionDir)` | `absent`, `invalid` (outside the observed shape) or `ok`; `path` is confined to the target session, `source_path` is text only |
| Execution `handoff.json` | `readHandoffSummary(executionDir)`, `readHandoffIndex(sessionDir)` | Checks only `schema_version: 1` and a string `status`, strips a UTF-8 BOM and ignores other keys such as `next`. Gives `summary` for a `complete` document and `blocker` for a `blocked` one when non-blank, else nothing. A missing, unreadable, unparsable or unsupported file gives no entry and does not affect other executions |
| `executions/<id>/` contents | `listExecutionFiles(executionDir)` on demand | Lists only files that exist: `task.md`, `prompt.md`, `response.md`, `failure.md`, `diagnostics.json`, `questions.json`, `input.json` (0.8), `stream.jsonl`, `turns/*/verify.md`, `artifacts/*`. `failure.md` (CLI 0.3.6+) is offered as a failure report; older executions have none and show no extra action |
| Session Files and attempt trees | `listSessionDirectory` on expansion | Lists each directory level; symbolic links are shown as files and are not traversed |

The status reader keeps only the small scalar fields of `latest_provider_event`
(`event`, `summary`, `stage_id`, `execution_id`, `client`, `timestamp`) and drops
the rest of the object: its `details` and `usage` can be very large.

[readStatus](../src/core/statusReader.ts) makes at most three attempts with 100 ms
between attempts after errors. Missing files return immediately. The wait is
synchronous. JSON syntax errors, non-object roots, and non-ENOENT read failures
use the retry path; nullable/missing fields in a parsed object do not.

[Manifest parsing](../src/core/manifest.ts) retains unsupported numeric schema
versions but marks them unsupported. An absent or non-integer schema version is
normalized to null and currently treated as supported legacy input. Status parsing
does not perform a separate schema-version compatibility check. Consult
[model.ts](../src/core/model.ts) for supported manifest/event versions. Each
file format's version is independent: manifest support is listed on its own and
does not follow the event envelope version.

[Execution summaries](../src/core/executions.ts) are ordered oldest first.
[Workflow entries](../src/core/workflows.ts) are ordered by id, then file name,
and fall back to the filename for a missing id. Successfully parsed YAML with no
usable object body can still produce a filename-based entry; this is not full
workflow validation. Every `ok` entry whose id is shared with another is flagged
`duplicate`; no file wins. [ProjectCatalog](../src/core/projectCatalog.ts) holds
the workflow scan and config for one project, separate from `SessionStore`, and
emits `workflows` or `config` only when a re-read value differs.

### Autotitle eligibility

`ProjectCatalog.autotitleEnabled()` reports, for display only, whether the `autotitle` plugin is on: `true` when the
merged `plugins.autotitle` entry exists and its `enabled` is not `false` (the default is `true`; the local layer is
merged over the project layer), `false` when no layer has the entry or it is disabled, and `null` when an existing
config file cannot be read, parsed or is not a mapping (an empty file included), or when the effective
configuration is invalid: a layer that sets `plugins` or `autotitle` to a non-mapping value replaces what the earlier
layer set, and an omitted key inherits. A later `plugins` mapping without `autotitle` over an invalid
`plugins` therefore gives `false`. The Prepare title prompt uses it. The CLI decides eligibility:

- Only a fresh run with a non-blank, one-line task gets a generated title. Run now and Next step Run send no title
  and never rename.
- A prepared session never does, including Compose in editor: the plugin skips activation and the core rejects the
  proposal for an explicit title.
- A rename made before the proposal arrives wins, and an existing generated title is kept.
- A disabled plugin, a blank task, an agent failure or a rejected proposal gives no title and is not shown.

Evidence: [manifest tests](../src/core/manifest.test.ts),
[status tests](../src/core/statusReader.test.ts),
[execution tests](../src/core/executions.test.ts), and
[workflow tests](../src/core/workflows.test.ts).

## What does SessionStore own?

One [SessionStore](../src/core/store.ts) holds one snapshot per session for one
`projectRoot`: manifest, status, lock and display state only. It is an in-memory
projection of the sessions created within a window of days (30 by default). There is no persistence or
automatic watcher subscription. Executions, events and other per-session files
are not cached by the store; their readers are called on demand.

| Operation | Effect |
| :--- | :--- |
| `load()` | Scans the sessions directory; adds/refreshes snapshots of directories containing a manifest or status marker, removes unseen entries, then applies the window. A missing or unreadable directory removes every cached snapshot; `scanOutcome` tells the two apart |
| `rescanDirectories()` | Re-lists the sessions directory (names and marker presence) without reading any session; for a directory created or deleted. `refreshSession` keeps the scan lists in step for a single session, so a pending directory becomes eligible when its marker appears |
| `scanOutcome` | Last scan: `missing`, `empty`, `unreadable` or `ok`, with `discovered` directories split into `eligible` (marker present) and `pending` (no marker yet). A change emits `scan` on `onDidChangeProject` |
| `refreshSession(id)` | Builds a snapshot; adds it if absent or replaces it when the compared body changes. Returns the snapshot it built, before any listener ran (`undefined` when the session is removed or stays hidden), so a caller never reads the store after a refresh whose listeners may have replaced it |
| `all()` / `snapshot(id)` | Returns current cached snapshots; does not refresh disk data |
| `removeSession(id)` | Removes the snapshot, then emits `removed` |

Sessions are ordered by manifest creation time, falling back to status creation
time, then session id. The window is applied after a full scan and when refresh
adds a session, not before disk reads. It limits retained snapshots rather than
the cost of the initial scan.

Retained sessions are those created within `windowDays` of now, those with no
readable creation time, and every retention-exempt one
([isRetentionExempt](../src/core/attention.ts)): Running, Prepared, Question,
Blocked, or with pending questions. A `windowDays` of `null` retains every session.
`hiddenCount` is eligible sessions minus retained; pending directories are not
counted, and a change of the count emits `scan`. The store keeps ids only for
hidden sessions. `refreshSession` on a hidden id rebuilds its snapshot just to
decide exemption (for example a resumed session) and stays silent while it is
not exempt. A session with neither marker is removed on refresh. `setWindow(days)`
changes the effective window and rescans (same cost as `load()`). "Show more"
moves through `SESSION_WINDOW_STEPS` (30, 90, 180, 365, 730, 1095 days) with
`nextSessionWindow`, then to `null`.

[attention.ts](../src/core/attention.ts) holds the pure grouping: `groupOf`
(Running; Needs attention for Question, Blocked, Failed, Stopped, Unknown;
Prepared; Recent for Completed and Cancelled), `isCounted` (Blocked, Failed, Question or pending
questions, never Unknown) and `summarize` (unique counts).

[childrenOf](../src/core/handoff.ts) derives lineage children from the retained
snapshots' `prior_session_id`; nothing is cached, and a source outside the
retained set is not resolved.

Change events carry `{project, sessionId, kind}`. Kinds are `added`, `updated`
and `removed`. Subscribing returns an unsubscribe function.
Callers read the resulting snapshot; events do not carry a snapshot payload.

Snapshot comparison uses raw manifest/status content, status-error flag, lock,
display state name, unknown reason, and writable flag. References returned
earlier are not live handles to a replacement snapshot; read `snapshot(id)` again
after an `updated` event.

Evidence: [store.test.ts](../src/core/store.test.ts).

## How are session rows presented?

[sessionPresentation.ts](../src/core/sessionPresentation.ts) holds the plain-text rules for the
Sessions view, so they are tested without VS Code:

- Label: the `title.json` title, else the manifest title, else the status title, workflow id or short id, cut to 60
  characters (the tooltip keeps the full title).
- Description: `workflow · stage · time`, plus `N questions` when questions are pending. Time is the
  elapsed time since start for a Running session and the time since the last update for the others.
  Unknown shows its reason instead (for example `Unsupported schema version 99`).
- Icon: the display state's icon; Unknown uses `question` for an unsupported schema or an unrecognized
  status and `bracket-error` for a missing, unreadable or invalid file.
- Tooltip: state, reason, workflow, stage and attempt, blockers, pending questions, foreign lock, last
  update, the small provider-event fields and, for a failed session whose latest execution hit client quota,
  the failure cause with the reset time when `retry_at` is recorded (`Failed on client quota; resets …`).
  Missing values read "unavailable". Quota is a failure reason, not a wait: since CLI 0.5.1 `session continue`
  reruns the stage at once and ignores `retry_at`.
- `contextValue`: `session.<state>` then `;questions`, `;foreign`, `;outputs`, `;role`, `;reason-<reason>`.
- Node ids never include state, and two projects with the same session id get distinct ids.
- A project shows "No sessions yet" for a missing, empty or marker-less sessions folder, and an error row
  for an unreadable one.

Evidence: [sessionPresentation.test.ts](../src/core/sessionPresentation.test.ts).

## When does the liveness timer run?

[Liveness](../src/core/liveness.ts) is one timer for every project. `update()`
starts a 10-second interval while any store has a Running session and clears it
when none remain; with nothing Running there is no timer. Each tick calls
`refreshSession` for the Running sessions only, so a hard-killed runner leaves
Running once its lock goes stale (30 seconds plus one interval). Callers invoke
`update()` after any session change; `onDidTick` lets a view refresh time-dependent text.

Evidence: [liveness.test.ts](../src/core/liveness.test.ts).

## How does incremental event reading work?

[tailEvents](../src/core/eventTail.ts) accepts a byte offset and returns events
plus the next offset. It consumes only newline-terminated lines. A partial final
line remains in the file and is read again from its beginning on the next call;
there is no separate in-memory remainder buffer.

Each entry holds the contract's `SessionEvent` (the v2 record with `v`, `seq`, `event`,
`timestamp` and `data`, or an older line with `event` and an optional `v: 1`) beside
the fields the extension reads from the line. A line that is not JSON, or lacks or
mistypes a required field, has no event and is returned through `rawLine`; a line
whose `v` is above the supported maximum also sets `isUnknownVersion`. Such lines
are not silently dropped. A `session.active` line, whose `data` the extension reads as
human-input evidence, also needs a string `timestamp` and an object `data`, in the legacy shape as well;
otherwise it is a raw line. Its wrong-typed optional envelope fields and `data` members are
dropped and the rest of the event is kept.

[EventTail](../src/core/eventTail.ts) wraps it for one `events.jsonl`. It owns the
byte offset and the sequence watermark, independent of any session snapshot. Each
`read()` filters numeric sequences against the watermark at the start of the
read, then advances the watermark to the maximum returned sequence. Records
without a sequence are retained. This does not remove duplicate sequence numbers
within the same read batch. Reading events does not update status or display
state; those require a session refresh.

`readRecentEvents(file, limit)` is the Overview tab's stateless read: it opens the
file, reads the newest complete lines and returns at most `limit` events, oldest
first. It keeps no offset and takes no part in the tail lifecycle. The Overview
host calls it only while the session is Running; every other state has no activity
block and reads no events.

`EventTail` also keeps a bounded history (the most recent 5000 events by
default, oldest first); older events are dropped and counted in `droppedCount`
for a "not shown" marker. `poll()` returns the new events and `truncated`.
When the file is smaller than the offset (a repair rewrote the log), the tail
resets offset, watermark and history, re-reads from byte 0 and reports
`truncated: true` so the consumer re-renders from the start. A failure to open
the file is not truncation. A rewrite that leaves the file at least as large as
the offset is not detectable and is not recovered.

[formatTimelineLine](../src/core/timelineFormat.ts) turns an event into
`10:15:30 plan#1 started · claude/sonnet`. A malformed line or unknown version is
passed through as `[unrecognized] <line>`.

## How is the watcher set planned?

[watchPlan.ts](../src/core/watchPlan.ts) is pure; core creates no watcher.
`desiredWatches` returns one non-recursive watcher per folder (a folder and a
pattern without path separators): `.migent/` (whose pattern covers `config.yaml` and
`config.local.yaml`), `workflows/`, `sessions/`, every
discovered session directory (eligible, hidden or pending) and, only for
retained targets whose folder exists, `executions/`, one execution directory
with its `artifacts/`, `turns/` and each `turns/<turn>/` (`verify.md`), and
`outputs/`, and `plugins/` with `plugins/next/` and `plugins/summarizer/` (the retained `plugins`
target; the recommendations file classifies as `next`, `summary.md` as `summary`, and the `plugins/` folder
itself as `session-plugins`, which reports both).
A `missing` scan drops that folder's watcher; without `.migent/`
the set is empty. `anchorWatch` is the registry-owned watcher on the workspace
root. `diffWatches` compares the set with live watchers.

`classifyPath` maps a changed path to a project, workflow, config (`config.yaml` or
`config.local.yaml`, both a `config` change) or session
target, or null for paths nobody displays. `routeSessionChanges` reduces the
changes the [Coalescer](../src/core/coalescer.ts) collected for one session to
"refresh the snapshot" (manifest, status, lock, cancel request) plus distinct
file targets. The coalescer is a per-key trailing debounce with a maximum wait
and an injectable clock.

Evidence: [eventTail.test.ts](../src/core/eventTail.test.ts),
[timelineFormat.test.ts](../src/core/timelineFormat.test.ts),
[watchPlan.test.ts](../src/core/watchPlan.test.ts),
[coalescer.test.ts](../src/core/coalescer.test.ts).

`sessionSummaryRead.ts` builds the argv of the summary read (`session show <id> --json --summary`)
and parses its output into `none` or `{ text, stale, pluginEnabled }`. `pluginEnabled` is `false`
only when the live config is readable and a well-formed active list has no enabled `summarizer`,
and `null` whenever the facts are missing or malformed. `markdownBlocks.ts` converts the summary
into a closed, JSON-serializable block tree (HTML is text, links are data, images become alt text,
a table becomes a code block of its source lines).

Evidence: [sessionSummaryRead.test.ts](../src/core/sessionSummaryRead.test.ts),
[markdownBlocks.test.ts](../src/core/markdownBlocks.test.ts).

The Sessions view's Files branch and each attempt also keep one non-recursive watcher per expanded directory,
created through the same backend. Collapsing a directory releases its watcher and those of its descendants.

## Updating this guide

Update the relevant section when changing a state rule, read/error policy, load
trigger, cache lifecycle, or compatibility boundary. Keep exact data shapes in
[model.ts](../src/core/model.ts), detailed edge cases in tests, and upstream file
formats in Migent's contract. Internal refactors need documentation changes only
when these behaviors or links change.
