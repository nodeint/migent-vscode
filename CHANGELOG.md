# Changelog

## Unreleased

## 0.1.18

- The Session page header is redesigned: the top row shows the session id and the workflow, and the status leads the
  metadata row. The editor tab shows the solid Migent logo, colored by the session state, on every tab. A disabled
  Questions tab no longer highlights on hover. The more menu drops Copy session ID and Open questions, names the OS
  file manager for the platform (File Explorer, Finder or Containing Folder) and adds Reveal in Explorer View. Session
  tabs are restored when VS Code restarts.
  ([#109](https://github.com/nodeint/migent-vscode/pull/109))

- The commands `migent.session.showTimeline` (Show Session Timeline) and `migent.session.copyId` (Copy Session ID) are
  removed, along with their menu entries; update keybindings or other integrations that invoke them. The progress
  timeline remains on the Session Overview. The Sessions view context menu gains Reveal in File Explorer and Reveal in
  Explorer View, also on each attempt row, where they reveal the attempt folder. The files and folders of the Files tree
  get an Explorer-style menu: Reveal in File Explorer, Reveal in Explorer View, Open in Integrated Terminal (folders),
  Copy (puts the file on the system clipboard on Windows and macOS), Copy Path and Copy Relative Path; Copy, Copy Path
  and Copy Relative Path are also on attempt and session rows. The Files folder no longer shows the session menu, so
  Delete Session is only on session rows. Workflow and Configuration rows get Reveal in File Explorer, Reveal in
  Explorer View, Copy, Copy Path and Copy Relative Path. Project and Local configuration open from separate rows in the
  Project view, and a change on disk prompts for Reload. The Workflow Editor validates drafts while you edit, groups
  related warnings and offers Reload when the file changes on disk; its menu and the Configuration menu gain the same
  file actions. A session's Workflow tab shows the read-only frozen workflow when its draft is gone.
  ([#110](https://github.com/nodeint/migent-vscode/pull/110))

- **Requires VS Code 1.145.0 or later.** The minimum version is raised from 1.93.0; older VS Code versions cannot
  install this update. ([#108](https://github.com/nodeint/migent-vscode/pull/108))

- The Session Questions tab matches Overview and Metrics: the attempt bar sits on a card surface and each question
  card leads with its number and lines its options up with its title. The Questions tab now shows a badge in the warning
  tone with the number of questions waiting for an answer, on every Session tab. The read-only previous draft is no longer
  shown. ([#108](https://github.com/nodeint/migent-vscode/pull/108))

- The Session Metrics tab is redesigned: a Summary with the known cost and the active and waiting split, stat tiles,
  stage meters, a token mix bar with a legend, a provider table and execution cards that show time and cost at the end of
  the head. The partial-cost counts are corrected: an execution with only part of its cost is no longer counted as one that
  reported none.
  ([#107](https://github.com/nodeint/migent-vscode/pull/107))

## 0.1.17

- The Session Overview hides the Status card when it has no action. The Summary section stays hidden until a summary is
  available, and `summary.md` is shown at once when present.
  ([#105](https://github.com/nodeint/migent-vscode/pull/105))
- The Session Overview shows Outputs as one card in the style of Upstream: each file with its path (which opens the
  text editor) and a Preview action that shows a Markdown output in the Markdown preview.
  ([#105](https://github.com/nodeint/migent-vscode/pull/105))
- The Session Overview shows the source of a child session as an Upstream section instead of a Details grid: one card
  with the upstream session (View opens it) and the files it handed over, each with a readable name, its path and a
  Ready or warning chip. An upstream that is hidden or not found shows Not retained.
  ([#104](https://github.com/nodeint/migent-vscode/pull/104))
- The Overview no longer shows the Latest activity block while a session runs.
  ([#104](https://github.com/nodeint/migent-vscode/pull/104))
- The Overview Progress block is a compact timeline. Each attempt shows its state, stage, result and duration, and a
  click expands the role, model, cost, answers and reply. The header shows the attempts, total run time and cost, with
  the active time and any missing cost data in tooltips. A resumed failed attempt shows `retry of`.
  ([#103](https://github.com/nodeint/migent-vscode/pull/103))
- Require Migent CLI 0.12.0 or newer; the contracts pin and the fixture CLI now model 0.12.0. Upgrade the CLI to keep
  running workflows and controlling sessions.
  ([#102](https://github.com/nodeint/migent-vscode/pull/102))
- The workflow form's stage question setting now has three choices: Default (the key is not written), Ask a human and
  Never ask. A stage with an explicit `never` is no longer rewritten as omitted. Since CLI 0.12.0 an omitted `ask`
  lets a role stage ask a human, so choose Never ask to keep a stage non-interactive; with no reply target a Question session
  falls back to the CLI's own handling. The control is disabled, and `ask` is not written, for a stage without a role.
  ([#102](https://github.com/nodeint/migent-vscode/pull/102))
- A title generated by the CLI autotitle plugin replaces the manifest title in the Sessions tree, session panel header,
  editor tab and completed notification without a reload. A prepared session keeps its manifest title.
  ([#102](https://github.com/nodeint/migent-vscode/pull/102))
- The Prepare title prompt notes that a prepared session keeps the typed title and autotitle does not run for it, when
  the autotitle plugin is enabled for the project.
  ([#102](https://github.com/nodeint/migent-vscode/pull/102))
- The Sessions view shows the sessions created in the last 30 days. Show more widens the window to 90, 180 and 365
  days, then 2 and 3 years, then everything, instead of loading a fixed number of sessions and dropping the group.
  The `migent.sessions.limit` setting is removed. Running sessions, sessions needing attention and prepared sessions
  are always shown.
  ([#101](https://github.com/nodeint/migent-vscode/pull/101))
- The Sessions view opens only Running, Needs attention and Today after a reload; Prepared and the older periods start
  collapsed.
  ([#101](https://github.com/nodeint/migent-vscode/pull/101))
- A session loaded by Show more no longer raises a completed notification for each older session.
  ([#101](https://github.com/nodeint/migent-vscode/pull/101))
- A Clear Old Sessions button on the Sessions view title runs `migent session delete` for an age and statuses you
  pick, shows how many sessions and how much space it will delete, and asks once before deleting permanently.
  ([#101](https://github.com/nodeint/migent-vscode/pull/101))
- The Session Overview Next steps are redesigned: each step is one card with its description, a Run action and the
  sessions that already ran it, and the Child sessions section is gone. The recommended steps come first, the others
  follow under Other options, and sessions no step claims are listed under Other child sessions. Why (each stage's
  reason) shows only when two or more steps are recommended. A session is tied to a step by its workflow id.
  ([#100](https://github.com/nodeint/migent-vscode/pull/100))

## 0.1.16

- The Session header now shows the status and workflow id, the session title, and labeled facts (Stage, Elapsed,
  Last updated); the Overview Status card drops its duplicate badge and shows a message, facts and actions.
  ([#96](https://github.com/nodeint/migent-vscode/pull/96))
- The Session Overview shows the summary the Migent summarizer plugin stored for the session, right after Status, as
  Markdown, with a Stale marker when the session changed after it was written and a note when the plugin is off. It
  is read through `migent session show --json --summary`. Starting a Continue, Reply, Answer or another action while
  the read runs now waits for it instead of being refused; the session may briefly show as Running during a read.
  ([#98](https://github.com/nodeint/migent-vscode/pull/98))
- Require Migent CLI 0.11.0 or newer; the contracts pin and the fixture CLI now model 0.11.0.
  ([#98](https://github.com/nodeint/migent-vscode/pull/98))
- The Session Overview Status card of a blocked session now shows the recorded blocker with its stage and attempt.
  ([#95](https://github.com/nodeint/migent-vscode/pull/95))

## 0.1.15

- Require Migent CLI 0.10.1 or newer and schema version 8 for config and workflow files; run `migent migrate` on
  older projects (schema 7 files open read-only as unsupported). Saving the Config page keeps agent
  `prompt_cache_ttl` and the root `plugins:` section. Saving a workflow from the Workflow editor or the Session
  Workflow tab removes a stage's `prompt_cache_ttl`; edit that key in YAML. ([#91](https://github.com/nodeint/migent-vscode/pull/91))
- Session Overview Next steps show the recommendations the next plugin writes to `plugins/next/recommendations.json`:
  a Recommended chip and a `stage — reason` line on matching cards, and notes for abstentions, warnings and unmatched
  workflows. They are informational and do not change what can run. ([#91](https://github.com/nodeint/migent-vscode/pull/91))
- The Metrics tab and the duration, token
  and cost figures of Overview Progress are now read from `plugins/metrics/metrics.json`, and "Open metrics.json"
  opens that file. Sessions completed before 0.9.0 keep their metrics in the root `metrics.json`, which is no longer
  read, so they show no metrics. Saving the Config page keeps the new `plugins:` section unchanged, and `plugin.*`
  events show as ordinary events in the timeline and log. ([#89](https://github.com/nodeint/migent-vscode/pull/89))

## 0.1.14

- The Migent status bar item is now the only status bar entry while a job runs. The separate "continues after
  closing VS Code" progress is removed; the item spins only while a session is running (a static icon shows when
  sessions only need attention), and its tooltip notes that runs continue after closing VS Code.
  ([#87](https://github.com/nodeint/migent-vscode/pull/87))
- Continue and Continue without reply always use the session's own workflow and no longer ask whether to adopt an
  updated workflow. The extension no longer sends `--refresh-workflow`; sessions prepared before CLI 0.3.5 can no
  longer adopt an updated workflow from the extension. ([#84](https://github.com/nodeint/migent-vscode/pull/84))
- A blocked workflow session shows Reply and Continue without reply again. The blocker reply target is the session's
  latest execution (`latest_execution_id`), since `blocked_by_execution_ids` is not part of the contract. ([#86](https://github.com/nodeint/migent-vscode/pull/86))

## 0.1.13

- The Questions tab can answer again: an execution that ended by asking, with no answer and no later attempt of its
  stage, is now treated as waiting, so its options can be selected and the Send footer is shown. ([#80](https://github.com/nodeint/migent-vscode/pull/80))
- A `session.lock` missing `started_at` or `nonce` (or with a wrong-typed field) is now treated as unparsable, so
  its liveness follows the file's age instead of its heartbeat. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- Require Migent CLI 0.8.0 or newer; users on earlier versions must upgrade. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- A session whose `status.json` lacks a valid `session_id` (a string or a non-negative integer) or a nonempty string
  `status` is now shown as Unknown (invalid status) instead of being read with defaults. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- A session whose `manifest.yaml` matches neither the schema 2 nor the legacy contract shape is now shown as Unknown
  (invalid manifest) instead of being read with defaults. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- Pending questions, `running_stages` and blocker reply targets are no longer read from `status.json`, because the
  Migent 0.8.0 contract does not declare them. Until the CLI provides them another way, the Sessions view and the
  question notification show no pending questions and a blocked session offers no blocker reply target. Progress
  still marks the current stage from the session's running execution records. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- Questions now read the per-execution files written by Migent 0.8.0 (questions, answers and replies), so questions
  and answers still show once the session-level file is gone, and the Progress timeline notes each attempt's reply or
  answers. ([#76](https://github.com/nodeint/migent-vscode/pull/76))
- An execution whose `execution.json` lacks a required field of the Migent 0.8.0 contract (or has a wrong-typed one) is
  now omitted from the session instead of being shown with defaults. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- A question missing a required field of the Migent 0.8.0 contract is now skipped and reported as a malformed record
  instead of being read with defaults; an unrecognized question status no longer shows as its own state. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- Lines of `events.jsonl` that do not match the Migent 0.8.0 event shape are now shown as unrecognized lines in the
  timeline instead of being read with defaults. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- A `next.json` suggestion missing a required field of the Migent 0.8.0 contract is now skipped, and a `next.json`
  without `source_session_id` is shown as invalid, instead of being read with defaults. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- Completing a session with warnings no longer opens a notification; the warnings stay in the Migent log. ([#78](https://github.com/nodeint/migent-vscode/pull/78))
- Answer questions (Overview and Sessions view) now opens the Questions tab on the attempt awaiting answers instead of
  keeping a previously selected answered attempt. ([#77](https://github.com/nodeint/migent-vscode/pull/77))

## 0.1.12

- Session rows in the Sessions view now lead with the id and a short workflow tag, the Recent heading is gone (its
  periods sit beside the other groups), and the description shows only elapsed time and pending questions.
- The Questions tab now sits after Overview and is always there (disabled until the session asks a question), with a
  badge counting the questions waiting. Pick any attempt to see its questions and answers, and the Sessions view's
  Answer button opens Questions directly. Pending questions are no longer a header fact.
- The Overview now shows a Progress timeline of the session's stages with effort, errors and usage metrics, and the
  session layout and metrics display are tidier.

## 0.1.11

- Require Migent CLI 0.6.0 or newer; users on 0.5.x must upgrade.
- Initialize Project asks for one model per template agent (`planning`, `review`, `coding`), or one for all, and
  passes `--agent` as CLI 0.6.0 requires; the removed role flags are no longer sent.

## 0.1.10

- Overview rows now look like what they do: plain facts, links with a chevron, and expandable rows. Next steps come
  after Outputs as simple cards you click to run, Progress is a flat list with one row per attempt, and a child
  session links back to its parent.
- Redesign the session Overview with shared item cards, clearer progress and status, and copy actions for session
  ids.
- Require Migent CLI 0.5.6 or newer; users on 0.5.5 must upgrade.
- Support the short numeric session ids of CLI 0.5.6 (and unquoted integer ids in manifests) next to older ids.
- Add Rename Session… to the Sessions row menu and the session page's More actions menu. The new title shows at once
  in the Sessions view and the open session page.
- Notification wording, buttons and progress titles now come from one catalog, so the same action reads the same everywhere.

## 0.1.9

- A failure caused by an unusable handoff file now offers an Open handoff button for `handoff.json`.
- Require Migent CLI 0.5.5 or newer; users on 0.5.4 must upgrade. The extension's types for CLI output, exit codes
  and editable drafts are now checked at build time against the CLI's published contracts, so an upstream change
  surfaces as a build failure.

## 0.1.8

- Replace the session page's Results tab with an Overview tab: Status, Progress, Latest activity, Outputs,
  Next steps, child sessions, source and handoff in one fixed order, with one primary action for the current state.

## 0.1.7

- Synchronize session page UI components and styles with the configuration page for consistent visual appearance and
  user experience.

## 0.1.6

- Replace the Next step page with VS Code pickers: a suggestion on Results (or `migent.session.openNextStep`) asks
  the way New session does: a quick pick for Run now or Prepare, then the task (with a Compose in
  editor button) for Run now or the title for Prepare. An edited task is remembered, and a Prepared or Running
  child is offered as Open existing session. The commands `migent.session.runDownstream` and
  `prepareDownstream` and the page's artifact mapping are removed.
- Open a session in one Session editor tab instead of four separate panels. A single header carries the state, the
  more menu and the tabs Questions, Results, Metrics, Workflow and Task; each tab loads when it is opened. The commands
  `migent.session.openResult`, `openMetrics`, `openWorkflow` and `answerQuestions` are replaced by `migent.session.open`.
  When several question batches are pending, a chip row picks the batch.

## 0.1.5

- Reply to a stopped session wherever Migent CLI 0.5.2 accepts a reply, not only a blocked one: an interrupted
  (cancelled) workflow stage and any role session that is stopped, failed, blocked, cancelled or completed (a reply
  to a completed role session starts a new turn). Reply opens a quick input box for short text, with an Open in
  editor button that moves the typed text into the Markdown draft; a session that already has a draft opens the
  draft instead. It is an inline action in the Sessions view and a Reply button in the header of the session
  page. Continue and Reply stay separate actions on a cancelled session, and a workflow keeps running after the
  reply. A failed or limit-stopped workflow session still has Continue only.

## 0.1.4

- Add a Configuration page for `.migent/config.yaml` and `.migent/config.local.yaml` (schema 7). Project and Local tabs
  edit agents and roles as forms and save through `migent config save --preserve-comments`; the YAML tab opens the
  active file in the editor. Keys the form does not edit are kept, an empty value stays an explicit value, and on the
  Local tab each setting can inherit from or override `config.yaml`. A first Save creates `config.local.yaml`, and an
  edit made while the file changed on disk is kept and reported as a conflict instead of overwriting. Open it with
  `Migent: Open Configuration`, or by clicking the config row in the Configuration view.
- Share one agent editor, draft handling and save runner between the workflow pages and the Configuration page. The workflow
  editor and the Session workflow page look and save as before.
- Watch `config.local.yaml` next to `config.yaml`.
- Require Migent CLI 0.5.2 and add Complete Session, which runs `migent session complete` on a stopped, failed,
  cancelled, blocked or waiting session after a confirmation. It is in the Sessions view row menu and the More Actions
  menu of the session page.
- Create, duplicate and delete workflows. New Workflow opens an unsaved starter draft that Save creates, Duplicate
  copies a workflow's saved file under a new id, and Delete moves it to the Trash after a confirmation. They are in
  the Workflows view title and row menu, the Command Palette, and the editor page.
- Require Migent CLI 0.5.1. A client quota failure is now an ordinary failed stage that Continue reruns at once, so the
  Retry After Quota Wait command, its expiry reminders and the `migent.notifications.quota` setting are removed. The
  failed notification and the session tooltip name the reset time when the CLI recorded one. A stopped session with a
  quota event from an older CLI shows as an ordinary stopped session.
- Edit and save workflow schema 7 in the workflow editor and on the Session workflow page: a top-level Artifacts
  registry replaces stage `produces` and `outputs`, stages and decisions list artifact ids (a decision may define its
  own artifacts), and a downstream suggestion may omit its artifact mapping. Workflows on any other schema are shown
  read-only with a pointer to `migent migrate`, and both pages refuse to save them.
- Confirm a downstream suggestion against the session's own published outputs when the frozen workflow omits
  `artifacts` or maps an optional artifact that was not published, so those launches are no longer blocked.
- Add a workflow editor page whose Design form edits and saves schema 5 workflows. A stage chooses the role's agent, a
  named agent, or a complete inline agent, and Save validates and writes through
  `migent workflow save --preserve-comments` with a base hash. CLI diagnostics are shown on the page, and an invalid
  draft or a file that changed on disk keeps the draft.
- Make the workflow editor's references closed lists: a stage's named agent, dependencies, resumed session, decision
  destinations, output source and artifact, and downstream workflow and artifact names. A decision chooses exactly one
  destination and never its own stage; an imported route to several stages or to itself stays visible with a warning.
  Changing a stage id updates the references in the draft, and an unknown imported value stays visible instead of
  being rewritten.
- Edit an inline agent's model with one searchable, client-grouped picker shared with initialization, which writes
  the client and model together. Effort stays beside it, native option keys are suggested from
  `migent get options --client <id> --native`, and an imported value the list does not cover stays visible.
- Redesign the workflow editor's Design view around a clearer hierarchy: numbered stage cards whose header shows role,
  agent and instruction chips, with named groups (Identity, Inline agent, Dependencies, Instructions, Decisions,
  Advanced), quiet row actions, and one full-width dashed button to add a row.
- Add a shared form kit, `media/shared/form.js` (`MigentForm`), and matching `base.css` components: fields, grids,
  sections, checkbox lists, string and key/value list editors, compact `hint` tooltips and `button`. Every block uses
  one `mg-section` structure (`mg-section-head`, `mg-section-body`, with `--group`, `--card` and `--surface`
  variants), page section heads stay in view while scrolling, and `MigentPage.details` is the single collapsible
  component with its own chevron. The workflow editor is its first consumer.
- Add the Session workflow page, with a Workflow and Task tab on every session page.
- Require Migent CLI 0.5.0 or newer. Migent 0.5.0 replaced providers with clients: Initialize now lists the
  clients on `PATH` and their models with `get clients` and `get models`, and passes `--client` and
  `--planner-client`/`--reviewer-client`, because 0.5.0 removed `get providers` and the `--provider` flags. Session,
  Results and Session Metrics pages read `client` instead of `provider` from `execution.json`, `status.json` and
  `metrics.json`; sessions written by older Migent versions show no client. The extension supports one minimum CLI
  version: a newer feature bumps that minimum in its release, and an older CLI shows the existing Update Migent CLI
  action instead of a per-feature guard. After upgrading an existing project, run `migent migrate` once:
  `doctor`, `session run`, and `session continue` refuse an older workflow schema (now version 6). The migration
  turns an agent's `provider` into `client.type`.
- Browse every attempt’s full on-disk directory tree in the Sessions view, including arbitrary files and nested
  folders, with live updates while expanded. Remove the attempt context menu; open files directly from the tree.
- Simplify the session context menu by removing Open Result, Open Task, Open Metrics and Reveal Session in File Explorer.

- Require Migent CLI 0.4.0 or newer. The extension supports one minimum CLI version: a newer feature bumps that
  minimum in its release, and an older CLI shows the existing Update Migent CLI action instead of a per-feature
  guard. After upgrading an existing project, run `migent migrate` once: `doctor`, `session run`, and
  `session continue` refuse an older workflow schema. The migration replaces a stage's `model` with `agent` and
  deletes stage `options`, so recreate any needed option as an inline `agent` on that stage.
- Open the `failure.md` report of a failed execution from its attempt in the Sessions view or from the failure
  notification. The report opens read-only and the action appears only when the file exists; `failure.md` and
  `diagnostics.json` are also listed under the attempt.
- Show the editor title actions for reply drafts, session tasks and workflows on Windows too: their resource path
  masks now match both separators, so Send Reply appears for a reply draft and Start or Run for the related files.

## 0.1.3

- Report a failed pre-run check of Migent CLI 0.3.6 (`Preflight failed: ...`, exit 2) as such and point to the log,
  which lists the problems, instead of blaming the session's `workflow.yaml`.
- Show one onboarding action at a time in the Sessions view when no folder has a Migent project: Install or Update
  Migent CLI when the CLI is missing or older than required, Initialize project when it is usable. The CLI is now
  checked for the window, so this works before any project exists.
- Add Install or Update CLI, which runs `npm install -g @nodeint/migent@latest` in a "Migent: Install CLI" terminal and
  rechecks the CLI when it ends.
- Speed up Initialize project: progress shows right after the folder is chosen, the CLI is not probed twice, and one
  model pick covers every role (or choose per role). The success message offers Run workflow.
- When the CLI is missing, the Sessions view shows the install onboarding even in a folder that already has `.migent`.
  While installing, the Install action is replaced by a progress message, and the view updates by itself once the CLI
  works (the CLI is rechecked every few seconds while the install runs).
- Clarify the extension's focus on workflow execution and AI agent orchestration in its description and README,
  update getting-started instructions, commands and settings, and exclude the README screenshot from the VSIX.
- Show only Files and the stage attempts under each session in the Sessions view. The Outputs, Questions and History
  branches are gone: outputs stay on Results, questions are answered from the Questions page, the session's Answer
  Questions action and notifications, and `outputs/` and `questions.json` remain browsable under Files.
- Open the Results page when clicking any session in the Sessions view, whatever its state, and offer Open Result in
  every session's context menu. Remove the Reload suggestions button; existing next-step suggestions are unchanged.
- Add a New session action to the Sessions view title bar: pick the project and workflow once, then Run now (task
  input with Compose in editor) or Prepare (title input, opens `task.md`).
  The workflow picker no longer lists each workflow's stages, and Prepare Session no longer shows a "Session prepared"
  notification.

## 0.1.2

- Support Migent CLI 0.3.5 session drafts: Prepare offers to open the session's `workflow.yaml`, Continue no longer
  reports a workflow change or sends `--refresh-workflow` for a session started from its draft, Save & Run refuses to
  start while `workflow.yaml` has unsaved edits, and a rejected draft is reported against `workflow.yaml` and can be
  fixed and run again.
- Give Results, Session Metrics and Questions one session header (state, workflow, title, session facts, page tabs),
  one set of VS Code icons shared with the Sessions view, and colored editor-tab icons that follow the session state.
- Release the session after a reply once the blocked execution is resumed, instead of waiting for the reply text in
  the conversation, so a changed CLI prompt no longer leaves Submit disabled until the window is reloaded.
- Settle a sent reply or a submitted answer as soon as the session shows it was received, instead of when the CLI
  finishes running the stage.
- Remove the `migent.cli.path` setting and the Open CLI Settings command. The extension now finds `migent` on `PATH`,
  including the npm and pnpm `.cmd` launchers on Windows, whose JavaScript entry it runs with `node`.
- Redesign the Results page with an in-page header (Results and Metrics buttons, more actions), output rows,
  next-step cards and a collapsed Details block.
- Show a read-only Session Metrics page for a completed session, with timing, token usage, cost caveats,
  stage and execution details, opened from Results or the Sessions view.

## 0.1.1

- Browse session files in their directory structure with the active file icon theme.
- Simplify commands and notifications, group recent sessions by date, and allow deleting a session from its context menu.

## 0.1.0

- Add read-only monitoring of Migent sessions, workflows, project configuration, timelines, logs, and results.
- Run, prepare, continue and stop Migent sessions from VS Code, including a Run action on each workflow.
- Answer questions that Migent sessions ask from VS Code, with notifications and a question panel that keeps drafts.
- Start or prepare a new workflow session from a completed session's outputs using suggested next steps on Results and
  a Next step page.
- Reply to blocked sessions with drafts that survive a reload, get notified when a session blocks, fails, waits for
  provider quota or completes, and run the next stage once, continue without a reply, repair a session, run Doctor and
  initialize a project.
