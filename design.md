# Feature: Work well with the Migent 0.12.0 autotitle plugin and CLI 0.12.0

## Outcome and scope

The goal is for the extension to show session titles that the opt-in `autotitle` plugin generates
(Migent CLI v0.12.0). The extension also moves to the 0.12.0 contracts, so that the stage `ask` change in
that release does not silently alter a user's workflows.

Decisions recorded in the human answers to attempt 1:

- Branch: continue on `feat/sessions-time-window`. This is a deliberate exception to the one-feature-per-branch
  rule in CONTRIBUTING.md, approved by the human.
- Autotitle: no change to how titles are shown. The existing behavior is locked with tests and docs.
- CLI: raise the minimum to 0.12.0 and fix `ask: never` in this design.

Decisions recorded in the human answers to session 50 (the autotitle eligibility review):

- Prepared sessions: tell the user at launch, when autotitle is on, that the typed title is kept and autotitle will
  not run. Also file an upstream Migent CLI issue (answer 1C).
- Compose in editor: keep the current behavior, with no new note (answer 2A).
- A rename before the generated title arrives: no change (answer 3A).
- Autotitle outcomes (failed, rejected, disabled): not surfaced (answer 4A).
- This work stays in this design and on `feat/sessions-time-window` (answer 5A).

Non-goals:

- Showing where a title came from (`source`, `plugin`, `history`).
- Making a prepared session eligible for autotitle. Only the CLI can do this (see the upstream issue below).
- Letting the user leave the Prepare title empty. CLI 0.12.0 requires the `<title>` argument.
- Any change to Compose in editor, to rename, or to how autotitle failures and rejections are reported.
- Exposing the autotitle plugin call logs (`plugins/autotitle/calls/`).
- Editing `plugins.autotitle` in the config form. The form keeps passing `plugins` through unchanged
  (`ROOT_PASSTHROUGH_KEYS`).
- Any per-feature version gate. The single-minimum rule in `src/cli/version.ts` still applies.

Acceptance criteria:

- AC1: A session whose `title.json` the CLI wrote for autotitle shows that title everywhere the session title
  appears: the Sessions tree label and tooltip, the session panel header and tab title, and notifications.
  The extra fields do not affect parsing: `source: "generated"`, `plugin`, `invocation_id` and a `history`
  entry with `source: "manifest"`.
- AC2: When `title.json` appears after the session is first shown, the shown title changes to the generated
  title with no reload. This happens because autotitle runs asynchronously after `session.started`.
  A session with no `title.json`, for example a prepared session, which autotitle skips, keeps its manifest title.
- AC3: `MINIMUM_CLI_VERSION` and `@nodeint/migent-contracts` are both `0.12.0`. A 0.11.x CLI reports the `old`
  capability state, which asks the user to upgrade.
- AC4: The workflow form round-trips every stage `ask` state without loss:
  - `ask: never` loads as "never" and saves as `ask: never`.
  - An explicit `ask: human` stays explicit.
  - An omitted `ask` stays omitted.
  - A stage without a role always saves with `ask` omitted, because CLI 0.12.0 rejects any explicit `ask`
    there.
- AC5: The form's `ask` choices and hint describe 0.12.0 behavior accurately:
  - An omitted `ask` uses the CLI default: under 0.12.0 a **role** stage may ask a human. The wording names this
    condition and does not claim every stage asks.
  - `never` disables questions.
  - No choice says "No questions" for an omitted value.
- AC5b: The upgrade impact is documented in the CHANGELOG entry for the 0.12.0 requirement:
  - After the upgrade, existing role stages with no `ask` key can pause for input (Question state).
  - Setting `ask: never` keeps them non-interactive.
- AC6: The fixture CLI, the contract conformance test, README and docs state CLI 0.12.0 as the minimum.
- AC7: When autotitle is enabled for the project, every session title prompt (`askTitle`) says that the typed
  title is kept and autotitle does not run for a prepared session. These entry points reach it:
  - **Prepare Session…** (`migent.session.prepare`), which goes straight to `prepareWorkflow`;
  - **New session** (`migent.session.new`) and **New Session from Workflow** (`migent.workflow.run`), when the user
    picks Prepare in the mode pick (`launchWorkflow`);
  - **Next step → Prepare** (`#askPrepare` in `nextStep/flow.ts`).

  **Run Workflow…** (`migent.session.run`) opens task entry directly (`runWorkflow`) and never shows the title
  prompt. Its Compose in editor branch is unchanged (answer 2A).

  The prompt still requires a non-empty title. When autotitle is not enabled, or the config cannot be read, the
  prompt is unchanged.
- AC8: Run paths never fix a title: Run now (`session run --workflow --task`) and Next step Run
  (`session run --workflow --prior [--task]`) pass no title argument and never call `session rename`. A fresh
  run therefore stays eligible for autotitle.
- AC9: An upstream issue is filed in the Migent CLI repository. It asks for a prepared session that can still
  get a generated title. The extension's docs list the autotitle eligibility rules in one place.

## Current state

Facts, from code and files read for this design:

- Title path:
  - `src/core/sessionTitle.ts` `parseTitleRecord` reads only `title`. The value must be a string, is trimmed,
    and must be non-empty and single-line. Other keys are ignored.
  - `src/core/store.ts` puts the result into `SessionSnapshot.titleOverride`.
  - `src/core/sessionPresentation.ts` `sessionTitle` puts the override first, then the manifest title, the
    status title, the workflow id and the short id.
  - `title.json` is one of the watched session files (`SNAPSHOT_FILES` in `src/core/watchPlan.ts`).
  - The test `src/core/store.test.ts` "emits updated when only title.json changes" covers live refresh.
  - `docs/core.md` describes `title.json` as the CLI's rename overlay that "only the CLI writes".
- Observed in this session (`.migent/sessions/49`, CLI 0.12.0):
  - `title.json` holds `title`, `updated_at`, `history` (one entry with `source: "manifest"`),
    `source: "generated"`, `plugin: "autotitle"` and `invocation_id`.
  - The file was written about 10 s after `session.created`.
  - The plugin wrote prompt and output files under `plugins/autotitle/calls/`.
  - `events.jsonl` has `plugin.hook_invoked` and `plugin.decision` events, and `agent_calls[]` carries the new
    `input_path`.

  The current parser accepts this record unchanged. AC1 and AC2 already hold. What is missing is evidence that
  keeps them true.
- Plugin watching: `watchPlan.ts` watches only `plugins/next` and `plugins/summarizer`. Autotitle call files
  therefore trigger no refresh and no summary read. Plugin event summaries are shown as-is in Latest activity.
- Contract diff, 0.11.0 to 0.12.0, from comparing the packed `dist/` of both versions:
  - Plugin API 1.4: `uses.title` and a `{ kind: "title", title }` proposal.
  - `input_path` on the plugin `agent_calls` event schema.
  - Stage `ask` accepts `"human" | "never"`.
  - Updated description text on the `get workflow` stage view.

  Nothing else changed.
- CLI 0.12.0 release notes: role stages now ask a human by default. Setting `ask: never` restores the earlier
  non-interactive behavior.
- The `ask` defect, which happens today:
  - `src/core/workflowForm.ts` has `WorkflowAsk = '' | 'human'`.
  - `src/core/workflowEditor.ts` `askValue` maps anything except `human` to `''`, and `stageBody` writes `ask`
    only when it is `human`.
  - `media/workfloweditor/workflowForm.js` `ASK_OPTIONS` offers "No questions" (`''`) and "Ask a human".
  - The hint in `media/workfloweditor/workflowCopy.js` reads "Ask a human before the stage runs."

  Loading and then saving a stage with `ask: never` therefore deletes the key, and under 0.12.0 that stage starts
  asking a human. The extension does not read the `ask` field of `get workflow --json`.
- Version pins:
  - `MINIMUM_CLI_VERSION` is `'0.11.0'` (`src/cli/version.ts`), and `package.json` pins the contracts at `0.11.0`.
  - The fixture CLI (`src/integration/fixtures/workspace/fake-migent.js`) reports `migent 0.11.0`.
  - `src/integration/fixtureConformance.test.ts` is titled for the 0.11.0 contracts.
  - README and `docs/testing.md` state 0.11.0.
- Branch state (refreshed for this revision):
  - The merge of `origin/next` into `feat/sessions-time-window` is complete as commit `9699e65`.
  - `git status` shows no unmerged paths.
- `ask` needs a role. A local CLI 0.12.0 run of `migent workflow validate` gave these results for a stage with
  no `role`:
  - No `ask`: valid.
  - `ask: never` or `ask: human`: `stages.a.ask requires a role. [workflow-invalid]`.

  The contract schema does not encode this rule; it is a CLI validation rule. The current form shows the `ask`
  select on every stage, whatever its role (`media/workfloweditor/workflowForm.js`).
- Question state without a reply target (existing limitation):
  - `status.json` declares no questions (B6, `docs/core.md`), so pending questions come only from
    `executions/<id>/questions.json`.
  - `questions.integration.test.ts` covers a session whose status is `question` but which has no
    per-execution question file. It displays as Question with no reply targets.
  - The extension has no other answer path for such a session. Answering requires the CLI.
  - CLI 0.12.0 writes per-execution question files for stage questions, as seen in `executions/` of this
    session's earlier question attempt. The limitation therefore applies only to unusual or legacy states.

### Autotitle eligibility (session 50 review)

Facts, read from the installed CLI 0.12.0 (`@nodeint/migent` and its bundled `migent-plugins`, `migent-engine`
and `migent-session` packages):

- The plugin (`migent-plugins/dist/autotitle/index.js`):
  - It is opt-in and advisory (no `defaultEnabled`).
  - It runs once on `session.started`.
  - It returns no proposal when:
    - the trigger is `session.activated`, which is a prepared session being started;
    - the task is blank.
  - An agent error or an empty cleaned title is a plugin failure. The session continues.
- The core (`migent-engine/dist/plugin-host/apply-proposals.js` `applyTitle` and
  `migent-session/dist/session-title.js` `writeGeneratedTitle`) rejects the proposal:
  - with `explicit_title` when `session.created` has `prepared: true`;
  - with `user_title` when a user `title.json` exists, for example a rename made before the proposal arrives;
  - with `already_generated` when a generated title exists.

  For a prepared session, two separate CLI checks act in sequence:
  1. The plugin skip: when the session is activated, the trigger is `session.activated`, so the plugin returns
     `none`. No agent call is made and no proposal is produced.
  2. The core guard: `explicit_title` would reject any title proposal for a session created as prepared,
     including one from another title plugin. With autotitle, step 1 already ends the run, so this guard does
     not run.
- The CLI's own title rules:
  - `session prepare <title>` requires the title.
  - `session run --task` rejects a multi-line task with "Task must be one line", and points to `prepare` instead.
- `session.started` fires only for a session that the run creates or activates (`migent-engine/dist/execute.js`,
  `role-scope.js`).

The cases that block autotitle, mapped to extension paths:

| Case | Extension path | Who decides | Handling in this design |
| :--- | :--- | :--- | :--- |
| Prepared session (plugin skip on `session.activated`, then the core `explicit_title` guard) | Prepare Session…; New session and New Session from Workflow → Prepare (`prepareWorkflow` through `launchWorkflow` in `controlCommands.ts`); Next step → Prepare (`#askPrepare` in `nextStep/flow.ts`) | CLI plugin and core | AC7 note, plus the upstream issue (AC9) |
| Prepared session through Compose in editor, with the first task line as the title (`titleOf`) | Run now's task box in Run Workflow…, New session and New Session from Workflow (`runWorkflow`); Next step → Run now (`#askRun`) | CLI plugin and core, and the one-line task rule | Unchanged (answer 2A). Covered by the upstream issue |
| User title written first (`user_title`) | Rename (`replyCommands.ts` `rename`, `controlHelpers.ts`) | CLI core | Unchanged (answer 3A). Documented |
| Blank task, agent failure, empty title, plugin off or not configured | None: the CLI's plugin config and agent | CLI plugin | Not surfaced (answer 4A). Documented |
| A generated title already exists | None | CLI core | Expected. Documented |

The extension already passes no title on the run paths:

- `runNewArgs` and `runDownstreamArgs` in `src/core/controlArgs.ts` build no title argument.
- `askTask` requires a non-blank task.

The case "fixed title on run" therefore does not occur in the extension today. AC8 locks this.

Config facts:

- `readProjectConfig` (`src/core/projectConfig.ts`) reads only `config.yaml`, for display.
- `ProjectCatalog` already reloads on a change to either config file, and `configStamp` counts a `plugins:`
  edit.
- The contract `PluginsField` says each entry takes `enabled`, default `true`, and that a local layer may set
  `enabled: false`.
- `migent config --json` printed the merged `plugins` section with `autotitle.enabled: true` for this repository.

## Solution

### Autotitle titles (AC1, AC2): evidence only, no production change

- A new unit case in the existing `sessionTitle.test.ts`. It checks that a captured autotitle record parses to
  its title and that the generated-record fields are ignored.
- A store test extending the existing `title.json` pattern:
  - A snapshot first shows the manifest title.
  - A generated `title.json` is then written.
  - The store emits `updated`, and `sessionTitle` returns the generated title.

  A session without `title.json` keeps the manifest title.
- `docs/core.md`, `title.json` row, gets three changes:
  - The file is written by `session rename` and by the CLI when a title plugin proposes a title
    (autotitle, CLI 0.12.0).
  - The file may appear after the session is first shown.
  - `source`, `plugin`, `invocation_id` and `history` are not read.

  "Only the CLI writes it" stays true, because the CLI core applies the plugin's proposal.

### Autotitle eligibility at launch (AC7, AC8, AC9)

The extension cannot make a prepared session eligible: the CLI core rejects the title. The design therefore
tells the user at the one point where they choose a fixed title, and asks the CLI to change.

**Autotitle enabled state (new, core).**

- Owner: `ProjectCatalog`, which already reloads both config files and emits `config` changes. It gains one more
  read-only fact: autotitle enabled, as `true`, `false` or `null` (unknown).
- Source: the `plugins` section of `config.yaml` and `config.local.yaml`, read for display like
  `readProjectConfig`. Nothing is validated or written.
- Rule, following the contract (`enabled` defaults to `true`; the local layer is merged over the project layer):
  - `true` when the effective `plugins.autotitle` entry exists and its effective `enabled` is not `false`;
  - `false` when no layer has the entry, or the effective `enabled` is `false`;
  - `null` when a file that exists cannot be read or parsed.
- `ProjectConfig` keeps its current shape. The new fact sits beside it, so the Configuration page, the workflow
  editor suggestions and `ROOT_PASSTHROUGH_KEYS` are unaffected.

**Prepare title prompt (changed, VS Code layer).**

- `askTitle` (`src/vscode/launchPrompts.ts`) takes an option that adds the autotitle note.
- Both callers pass it from the project's enabled fact, which covers every AC7 entry point:
  - `prepareWorkflow` in `src/vscode/commands/controlCommands.ts`, reached from Prepare Session… and from the
    Prepare branch of `launchWorkflow` (New session, New Session from Workflow);
  - `#askPrepare` in `src/vscode/nextStep/flow.ts`, through its `ui.askTitle` seam.
- With the note, the Input Box prompt reads, for example: "Session title. A prepared session keeps this title:
  autotitle does not run for it." The text lives in the host catalog `src/text/prompts.ts`.
- The validation stays: a blank title is still rejected, because `session prepare` requires one.
- A `false` or `null` fact shows the current prompt.

**Run paths (unchanged, locked by AC8).**

- No title argument and no rename on Run now or Next step Run.
- Compose in editor keeps preparing with the first task line as the title (answer 2A). It gets no note.

**Upstream CLI issue (new, external).**

The issue is filed in the Migent CLI repository during implementation, with the human's approval from
answer 1C. It records:

- The problem:
  - `session prepare` requires a title.
  - A prepared session is blocked twice:
    - the autotitle plugin skips `session.activated` (`proposeTitle`) and makes no proposal;
    - the core `applyTitle` would reject any title proposal with `explicit_title`.
  - A multi-line task can only start through prepare.
  - So a long task can never get a generated title.
- The request: a prepared session that can still get a generated title. A fix must change both checks: the plugin
  must propose on activation, and the core must accept that proposal. Two possible shapes:
  - `session prepare` accepts no title. The plugin then proposes on `session.activated` from `task.md`, and the
    core accepts the proposal because no explicit title was recorded.
  - Or a flag that marks the prepare title as provisional. Both checks then treat the session as eligible.
- The evidence: the `proposeTitle` and `applyTitle` code paths cited in Current state, and the CLI 0.12.0
  release notes.

The issue link is recorded in the PR description. The extension adopts a CLI change only after it ships, under the
single-minimum rule.

**Docs.** `docs/core.md`, `title.json` row or a short note next to it, lists the eligibility rules:

- only a fresh run with a non-blank task;
- never a prepared session;
- a user rename made first wins;
- failures are the CLI's and are not shown.

`docs/ui.md` describes the Prepare title note.

### Minimum CLI and contracts 0.12.0 (AC3, AC6)

As CONTRIBUTING.md requires, these change together in one step:

- `MINIMUM_CLI_VERSION`, the contracts pin, the fixture CLI's reported version and the version tests.
- The existing `old` capability path is reused unchanged.
- Type errors surfaced by the 0.12.0 contract types are fixed. The known one is stage `ask`, handled below.
- The fixture CLI is updated only where 0.12.0 output differs in a field the extension reads. The only
  difference found is `get workflow` reporting `ask: "human"` for an omitted `ask`, a field the extension does
  not consume.
- The conformance test then runs against the 0.12.0 contracts.
- Statements of the *minimum* version in README and `docs/testing.md` are updated.
- Historical annotations such as "(CLI 0.11.0 and later)" on the summarizer stay, because they record when a
  feature appeared.

### Stage `ask` in the workflow form (AC4, AC5)

`WorkflowAsk` becomes `'' | 'human' | 'never'`, with three distinct states:

| Value | Meaning under 0.12.0, stage with a role | Stage without a role |
| :--- | :--- | :--- |
| `''` | Omitted: the CLI default, so the stage may ask a human | The only valid state: the stage cannot ask |
| `human` | Explicit: may ask a human | Rejected by the CLI |
| `never` | Explicit: never asks | Rejected by the CLI |

- Core read: `askValue` serves both the file reader and the page-message reader. It keeps `human` and `never`.
  An unknown value still reads as `''`, the existing behavior, and the CLI validates on save.
- Core write: `stageBody` writes `ask` whenever the value is not `''`. Omitted stays omitted, so a save never
  turns the implicit default into an explicit value.
- Page:
  - `ASK_OPTIONS` gets three choices worded for 0.12.0. The default choice says it follows the CLI default and
    does not promise that every stage asks. Example wording: "Default (role stages may ask)", "Ask a human" and
    "Never ask".
  - The hint names the default for role stages and says that `never` keeps the stage non-interactive.
  - This copy lives in the `media/` page copy (`workflowCopy.js`), outside the host text catalog.
- Role restriction:
  - Page: while a stage's role is empty, the `ask` select is disabled, and its hint says that `ask` needs a
    role. The stage's draft value stays in memory unchanged. If a role is chosen again during the same edit,
    the earlier choice comes back.
  - Core write: `stageBody` writes `ask` only when the stage has a non-empty role and the value is not `''`.
    A stage without a role therefore always saves with `ask` omitted. This covers both cases:
    - the user clearing a role;
    - an imported invalid file that has `ask` but no role. Here the save drops the invalid key instead of being
      rejected.
  - Clearing the role is the user's own edit, and `ask` is meaningless without a role. Dropping the key is the
    one consequence of that edit, not a rewrite of a valid imported value (see D5).
- New stages still start at `''`, matching the CLI default.
- No new failure paths. Saving still goes through `migent workflow save`, which validates against 0.12.0.
- `docs/ui.md` is updated only if it describes the ask choices.

### Changelog

Unreleased entries cover four changes:

- The CLI 0.12.0 requirement, with the upgrade impact from AC5b:
  - Role stages with no `ask` key may now pause for questions.
  - Add `ask: never` (in the form: "Never ask") to keep a stage non-interactive.
- `ask: never` support in the workflow editor, which fixes the silent loss of the value.
- Generated titles from the autotitle plugin. The entry says that prepared sessions keep their typed title.
- The Prepare title note shown when autotitle is enabled.

## Decisions and trade-offs

- D6: Tell the user about prepared-session autotitle at the title prompt, and file an upstream issue
  (session 50, answer 1C). Rejected alternatives:
  - document only;
  - the note without the issue.

  Further scope from the other answers: no Compose in editor note (2A), no rename guard (3A), no outcome
  reporting (4A). Remaining cost: Compose in editor still loses autotitle silently until the CLI changes.
- D7: Read the enabled state from the two config files in `ProjectCatalog`, not from `migent config --json` when
  the prompt opens.
  - The catalog already owns and watches both files, so the prompt needs no process and opens with no delay.
  - Trade-off: the merge rule (local over project, `enabled` default `true`) is reimplemented for one key. A
    wrong read only shows or hides an advisory note.
  - An unknown state shows no note, so a read error never misleads.
  - This applies the approved note and adds no new owner, so it reuses the approval of D6.
- D1: Titles are shown the same way. The behavior is locked with tests and docs (human answer 2A). D6 adds a launch
  note only. It does not change how a title is displayed.
  The rejected alternative was a provenance marker in the tooltip or header. It would need new parsing and
  catalog text, and nobody asked for it.
- D2: Raise the minimum CLI to 0.12.0 and fix `ask` in this work (human answer 3C).
  - Cost: users on 0.11.x must upgrade.
  - Reason: the single-minimum rule in `version.ts` forbids version-dependent `ask` handling, and under 0.12.0
    the current form loses data.
- D3: `ask` keeps three states, preserving whether a value was written explicitly.
  The rejected alternative was two states (default and never), which would fold an explicit `human` into an
  omitted value. That rewrites users' files on save, against the form's rule that imported values are never
  rewritten (`docs/ui.md`: a select keeps a value its choices do not know).
- D5: When a stage has no role, the `ask` control is disabled and `ask` is omitted on save.
  - Rejected alternative: keep the select enabled and let CLI validation report `ask requires a role` on
    save. That leaves a control that can only produce an error.
  - Rejected alternative: clear the draft value when the role is cleared. That loses the user's choice if they
    pick a role again.
  - Trade-off: an imported file with `ask` but no role loses the invalid key on the next form save.
    Accepted, because the CLI rejects such a file anyway, and the YAML editor remains available for anyone who
    wants to keep it.
  - This applies the CLI's validation rule and adds no new structure, so it reuses the approval given for D2
    and D3.
- D4: Work continues on `feat/sessions-time-window` (human answer 1B). This is an approved exception to the
  branch rule in CONTRIBUTING.md. The resulting PR mixes this work with the time-window feature.

## Verification strategy

- AC1:
  - New case in `sessionTitle.test.ts`: the captured autotitle record parses to its title.
  - The existing priority test in `sessionPresentation.test.ts` still passes. Every surface reads the title
    through `sessionTitle` or `sessionLabel`, so this test plus the store test cover the shared source.
- AC2:
  - Store test: a late generated `title.json` emits `updated` with the new title.
  - A session without `title.json` keeps its manifest title.
  - Manual VSIX check with a real CLI 0.12.0 and autotitle enabled.
    - Start a **fresh** session directly with New session, Run now and a task (`session run --workflow --task`).
      Do not use a prepared session: autotitle skips prepared sessions.
    - Open its panel from the Sessions tree right away, before the generated title arrives (about 10 s in the
      observed run). The tree and panel first show the task-based manifest title.
    - Confirm each surface switches to the generated title without a reload:
    - the Sessions tree label;
    - the tree tooltip;
    - the open session panel header;
    - the editor tab title;
    - the completion notification (`notify.completed`, "Session <label> completed."). Use a workflow whose run
      takes clearly longer than the title, so the completion is raised after the generated title appears.
      Confirm the label is the generated title.

    Do not use the Question notification. It depends on `BatchWatch` (`src/core/batchWatch.ts`), whose
    pending-question source (`pendingQuestions()`) always returns an empty list, so it never fires. The
    Questions tab is a separate path: it reads the per-execution `questions.json` records and can still show
    and submit answers (`questions.integration.test.ts`). This check does not depend on it.

    Record the result for each surface. Any surface that keeps the old title is a defect to fix in this work,
    not an accepted limitation.
- AC3: `version.test.ts` updated to 0.12.0, including `old` for 0.11.x, then `pnpm typecheck`.
- AC4:
  - New `workflowEditor.test.ts` round-trip cases for omitted, `human` and `never` on a stage with a role.
    They cover the file read, the page-message read and `stageBody`.
  - New `stageBody` cases for a stage without a role: `human` and `never` drafts both save with `ask` omitted.
  - Manual check that the `ask` select is disabled while the role is empty. Picking a role again restores the
    earlier choice.
  - Manual check against the real CLI 0.12.0, because the fixture CLI does not keep saved content. Use a stage
    with each of the three states, plus a stage without a role, save, then reopen the file and confirm it
    still has the same YAML (key
    absent, `ask: human`, `ask: never`, and no `ask` on the stage without a role). The save must be accepted by
    the CLI. Do this through both editing paths:
    - the project Workflow editor, which saves `.migent/workflows/<id>.yaml` with `workflow save`;
    - a prepared session's Workflow tab, which uses `workflow save --session` in
      `src/vscode/session/workflowSave.ts`.
- AC5: an existing page test of the ask select if there is one. Otherwise a manual check of the Workflow tab's
  choices and hint.
- AC5b: review of the CHANGELOG entry for the upgrade note and the `ask: never` advice.
- AC6: `fixtureConformance.test.ts` against 0.12.0, then `pnpm lint:md` and `pnpm lint:md:links`.
- AC7:
  - New core unit cases for the enabled fact:
    - project entry only;
    - local `enabled: false` over a project entry;
    - an entry with no `enabled` key, which counts as enabled;
    - no `plugins` section;
    - an unparsable local file, which gives `null`.
  - A catalog case: a `plugins:` edit in `config.local.yaml` changes the fact.
  - A `nextStep/flow.ts` test through the `askTitle` seam: the note is requested only when the fact is `true`.
  - Manual VSIX check, with autotitle on and with it off, of each entry point:
    - Prepare Session…;
    - New session → Prepare;
    - New Session from Workflow → Prepare;
    - Next step → Prepare.

    Also confirm that Run Workflow… shows no title prompt.
- AC8: verified at the command boundary, the argv the fixture CLI records (`fake-argv.log`), so that a separate
  rename call would also be caught. Extend the existing integration scenarios:
  - `control.integration.test.ts`, "New session: Run now with a short task…": after the run, the recorded argv
    lines are exactly one `session run --workflow review --task …` line plus read-only calls. No line has
    `rename`, and the run line has no title argument.
  - `nextStep.integration.test.ts`:
    - "S3b: Run creates one child with --prior, no --task…" covers the inherited default task.
    - A Next step Run with an explicit or remembered task, such as the edited-task case, covers the
      `--task` override.
    - Both assert that no argv line has `rename` and that the run line is
      `session run --workflow <id> --prior <source> [--task <task>]` with no title.

  Argument-builder tests in `controlArgs.test.ts` stay as supporting evidence only.
  Live check: the AC2 manual check covers Run now. Add one Next step → Run from a Completed source with real
  CLI 0.12.0 and autotitle on, and confirm the child session gets a generated title.
- AC9: the issue URL is in the PR description. Review of the `docs/core.md` eligibility note.
- Preserved behavior: the full CONTRIBUTING.md check sequence.
  - `pnpm typecheck`
  - `pnpm build`
  - `pnpm test`
  - `pnpm test:integration`
  - `pnpm lint`
  - `pnpm package`

## Risks and mitigations

- Users on CLI 0.11.x lose run and control until they upgrade. Accepted under D2. The existing `old` capability
  message tells them what to do.
- CLI 0.12.0 may change output the fixture does not model.
  - The conformance test runs against the 0.12.0 contracts.
  - The manual check uses a real 0.12.0 CLI, which is installed locally: `migent --version` printed `0.12.0`.
- Behavior change on upgrade: under CLI 0.12.0, existing role stages without `ask` may start pausing for
  questions. This is CLI behavior, and the extension cannot prevent it without rewriting user workflows.
  The extension must not add `ask` keys silently, per D3.
  - The CHANGELOG upgrade note (AC5b) tells users to set `ask: never` to stay non-interactive.
  - The form wording (AC5) shows the default and the "Never ask" choice.
- A session can show the Question state with no reply target, the existing limitation in Current state. The
  0.12.0 default makes question pauses more common, so users may hit it more often.
  - Accepted, with no new extension behavior. The Questions tab works whenever the CLI writes per-execution
    questions, which is the normal 0.12.0 path.
  - For the rare state without them, users answer through the CLI: `migent session show <id>` to read the
    question, then `migent session continue` with a reply.
  - The upgrade note mentions this fallback. A first-class fix is out of scope and can be a separate issue.
- Two features on one branch (D4) make review and revert harder. Accepted by the human. Keep the autotitle tests,
  the version bump and the `ask` fix in separate commits.
- `title.json` has no guaranteed contract schema, only an observed shape. The parser reads only `title` and
  tolerates other keys, and the captured-record test detects shape drift.

- Prepared sessions and Compose in editor still get no generated title. Accepted by the human (answers 1C and
  2A), with the prompt note, the docs and the upstream issue as mitigation. The extension cannot remove this
  without a CLI change.
- The enabled-fact read can drift from the CLI's config merge, for example if a future plugin-level merge rule
  changes.
  - Mitigation: the fact controls only an advisory note.
  - Its tests pin the contract's stated defaults.
  - An unreadable file gives no note.
- Autotitle failures stay invisible in the extension (answer 4A). Accepted. Latest activity still shows the plugin
  event summaries while a session runs.
- Filing the upstream issue is an outward-facing action. The human approved it in answer 1C. Its text follows
  the outline above and includes no private project data.

## References

- `.migent/sessions/50/task.md`: the review request this revision answers.
- Installed CLI 0.12.0, `@nodeint/migent` bundled packages:
  - `migent-plugins/dist/autotitle/index.js`;
  - `migent-engine/dist/plugin-host/apply-proposals.js`, `dispatch.js`, `execute.js`;
  - `migent-session/dist/session-title.js`, `task-file.js`;
  - `migent-contracts/dist/config.js` (`PluginsField`).
- Launch paths: `src/vscode/commands/controlCommands.ts`, `src/vscode/nextStep/flow.ts`,
  `src/vscode/launchPrompts.ts`, `src/core/projectCatalog.ts` and `src/core/projectConfig.ts`.

- `.migent/sessions/49/title.json`, `.migent/sessions/49/events.jsonl` and
  `.migent/sessions/49/plugins/autotitle/calls/`: observed autotitle output from CLI 0.12.0.
- <https://github.com/nodeint/migent/releases/tag/v0.12.0>: release notes covering autotitle, plugin API 1.4
  and the new `ask` default.
- Title path: `src/core/sessionTitle.ts`, `src/core/sessionPresentation.ts`, `src/core/store.ts` and
  `src/core/watchPlan.ts`.
- `ask` handling: `src/core/workflowForm.ts`, `src/core/workflowEditor.ts`,
  `media/workfloweditor/workflowForm.js` and `media/workfloweditor/workflowCopy.js`.
- Version pin: `src/cli/version.ts`, `package.json`, `src/integration/fixtures/workspace/fake-migent.js` and
  `src/integration/fixtureConformance.test.ts`.
- Rules and docs to update: `CONTRIBUTING.md`, `docs/core.md`, `docs/ui.md`, `docs/testing.md` and `README.md`.
