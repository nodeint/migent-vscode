// Configuration page: .migent/config.yaml (Project) and .migent/config.local.yaml (Local) as forms, one draft per tab; YAML
// opens the active tab's real file in the editor. The page keeps each tab's draft and the save intent it started from
// and asks the host to save; the CLI is the only validator. Every string is set with textContent.
// Needs media/shared (the kit, page.js, agentform.js, draftpage.js) and configform.js loaded first (see docs/ui.md).
(function () {
  'use strict';

  const { connect } = window.MigentPage;
  const copy = window.MigentCopy;
  const text = window.MigentConfigCopy;
  const draftPage = window.MigentDraftPage;
  const ui = window.MigentUi;
  const { el, pageHeader, controlOf, revealControl } = ui;
  const configForm = window.MigentConfigForm;
  const root = document.getElementById('root');

  const NO_TRANSIENT = { saving: false, applying: false, error: null };
  const SCOPES = ['project', 'local'];
  const FILES = { project: 'config.yaml', local: 'config.local.yaml' };
  const NO_ISSUES = { errors: [], warnings: [] };

  let model = null;
  let transient = NO_TRANSIENT;
  let active = 'project';
  let nextFocus = null;

  /**
   * Per tab: the draft unit, the save intent (`base`) the draft was started from and the latest disk state the host
   * posted (`disk`). The host reports disk facts only; the page decides whether to keep a draft.
   */
  const tabs = {};
  for (const scope of SCOPES) {
    tabs[scope] = {
      unit: draftPage.createUnit({ empty: configForm.emptyForm, normalize: configForm.normalizeForm }),
      base: { kind: 'create' },
      disk: null,
      /** The diagnostics last shown (as JSON) and the stable draft they describe; a changed draft hides them. */
      shown: null,
      shownDraft: null,
      /** Number of the last save result adopted; a result with a new number is fresh, anything else a repost. */
      resultSeq: 0,
    };
  }

  const post = (type, payload) => page.post({ type, tab: active, ...(payload || {}) });

  const intentOf = (disk) => (disk.exists ? { kind: 'replace', hash: disk.hash } : { kind: 'create' });
  const unitOf = (scope) => tabs[scope].unit;
  const diskOf = (scope) => (model === null ? null : model.tabs[scope]);
  const isDirty = (scope) => model !== null && unitOf(scope).isDirty();

  // ---------- draft transitions ----------

  const hasDiskChanged = (state, disk) => state.disk.exists !== disk.exists || state.disk.hash !== disk.hash;

  /** Start the draft over from the posted disk state: a missing file gives an empty draft with intent `create`. */
  function startFrom(scope, disk) {
    const state = tabs[scope];
    state.base = intentOf(disk);
    state.disk = disk;
    state.unit.adopt(disk.form, false);
  }

  function adoptTab(scope, disk, wasSaved) {
    const state = tabs[scope];
    const unit = state.unit;
    if (state.disk === null) {
      startFrom(scope, disk);
      return;
    }
    if (wasSaved) {
      // Confirmed save: the written file is the new base; edits made after the submit stay as a dirty draft.
      const keep = unit.editedSinceSubmit();
      state.base = intentOf(disk);
      state.disk = disk;
      unit.adopt(disk.form, keep);
      return;
    }
    if (!hasDiskChanged(state, disk)) {
      state.disk = disk;
      return;
    }
    // The file changed under the page: keep the draft and its save intent and offer Reload in a banner, as the
    // workflow page does. A dirty draft's Save then reports a conflict.
    state.disk = disk;
  }

  function adopt(nextModel, nextTransient) {
    const result = nextTransient || NO_TRANSIENT;
    const saved = nextTransient && nextTransient.saved;
    const firstModel = model === null;
    model = nextModel;
    // The host decides which file the page shows (the Project view row that opened it); drafts of the other file stay.
    active = nextModel.tab;
    for (const scope of SCOPES) {
      trackValidation(scope, nextModel.tabs[scope].validation, result.result);
      adoptTab(scope, nextModel.tabs[scope], saved === scope);
    }
    // Only the host's explicit result ends a pending save; a background refresh must not re-enable Save.
    if (nextTransient !== undefined && !nextTransient.saving) for (const scope of SCOPES) tabs[scope].unit.submitted = null;
    transient = { ...result, saving: SCOPES.some((scope) => tabs[scope].unit.submitted !== null) };
    paint();
  }

  /** Reload and Discard both adopt the current disk state of one tab. */
  function adoptDisk(scope) {
    startFrom(scope, tabs[scope].disk);
    tabs[scope].unit.submitted = null;
  }

  function reload() {
    adoptDisk(active);
    post('reload');
    paint();
  }

  function discard() {
    adoptDisk(active);
    paint();
  }

  // ---------- issues ----------

  /** The diagnostics of a tab, only while its draft is the one they were produced for. */
  function validationOf(scope) {
    const state = tabs[scope];
    const validation = model && model.tabs[scope].validation;
    if (!validation || state.shownDraft === null) return NO_ISSUES;
    return state.unit.submittedStable(state.shownDraft) ? validation : NO_ISSUES;
  }

  /**
   * Tie a posted validation to a draft. A save's own result (a new `result.seq` for this tab) belongs to the draft
   * that was submitted, even when its diagnostics equal the last ones. Anything else is a repost: it keeps its
   * binding, and a validation the page has not seen is bound to the draft shown now.
   */
  function trackValidation(scope, validation, result) {
    const state = tabs[scope];
    const key = JSON.stringify(validation);
    const hasAny = validation.errors.length > 0 || validation.warnings.length > 0;
    const isFresh = result !== undefined && result.tab === scope && result.seq > state.resultSeq;
    if (isFresh) state.resultSeq = result.seq;
    else if (key === state.shown) return;
    state.shown = key;
    if (!hasAny) state.shownDraft = null;
    else state.shownDraft = isFresh && state.unit.submitted !== null ? state.unit.submitted : draftPage.stable(state.unit.form);
  }

  /** Map a CLI path (by name) onto a control path (by index). */
  function controlPath(scope, cliPath) {
    const form = unitOf(scope).form;
    const parts = cliPath.split('.');
    const kind = parts[0];
    if (kind !== 'agents' && kind !== 'roles') return cliPath;
    const index = form[kind].findIndex((entry) => entry.name === parts[1]);
    if (index < 0) return cliPath;
    const base = kind + '.' + index;
    const rest = parts.slice(2);
    if (rest.length === 0) return base + '.name';
    if (kind === 'agents') {
      if (rest[0] === 'client' && rest[1] === 'options') return base + '.clientOptions';
      if (rest[0] === 'client' || rest[0] === 'model') return base + '.model';
      return base + '.' + rest[0];
    }
    if (rest[0] === 'agent' && rest.length === 1) return base + '.agentMode';
    if (rest[0] === 'agent') {
      if (rest[1] === 'client' && rest[2] === 'options') return base + '.agent.clientOptions';
      return base + '.agent.' + (rest[1] === 'effort' ? 'effort' : 'model');
    }
    return base + '.' + rest[0];
  }

  /** The diagnostic of the current layer for a control; one from the other file never marks a control. */
  function issueOf(path) {
    const tab = validationOf(active);
    for (const [list, warning] of [[tab.errors, false], [tab.warnings, true]]) {
      const hit = list.find((item) => !item.file && controlPath(active, item.path) === path);
      if (hit) return { message: hit.message, warning };
    }
    return undefined;
  }

  const controlAt = (path) => root.querySelector('[data-path="' + String(path).replaceAll('"', '') + '"]');

  // ---------- forms ----------

  function markEdited() {
    // Diagnostics describe the draft that was saved; `validationOf` hides them once the draft differs.
    chrome.refresh();
  }

  function repaint(focusPath) {
    nextFocus = focusPath || null;
    paint();
  }

  const forms = {};
  for (const scope of SCOPES) {
    forms[scope] = configForm.create({
      scope,
      getModel: () => model,
      getForm: () => unitOf(scope).form,
      getProjectForm: () => unitOf('project').saved,
      // The Project tab marks a unit config.local.yaml overrides: the saved local file, not its draft.
      getLocalForm: () => unitOf('local').saved,
      issueOf,
      onEdit: markEdited,
      repaint,
      pickModel: (token) => picker.request({ scope, token }),
    });
  }

  const picker = draftPage.createPicker(post, (pending, message) => {
    forms[pending.scope].applyModelPick(pending.token, message.client, message.model);
  });

  // ---------- header ----------

  function renderHeader() {
    const hasFile = model.tabs[active].exists;
    const path = model.tabs[active].path;
    // The one fact is the active file's path, a link that opens it; a file that does not exist yet is plain text.
    const fact = hasFile ? { text: path, title: text.yaml.open, onClick: () => post('openFile') } : { text: path, title: text.yaml.noLocal };
    // Reload is offered by the changed-on-disk banner, not the menu; a file that does not exist has no menu.
    // The groups are those of the Project view's context menu.
    const send = (type) => () => post(type);
    const items = [
      { label: text.menu.openFile, onSelect: send('openFile') },
      { separator: true },
      { label: copy.menu.revealInOs, onSelect: send('reveal') },
      { label: copy.menu.revealInExplorerView, onSelect: send('revealInExplorerView') },
      { separator: true },
      { label: text.menu.copy, onSelect: send('copyFile') },
      { label: text.menu.copyPath, onSelect: send('copyPath') },
      { label: text.menu.copyRelativePath, onSelect: send('copyRelativePath') },
    ];
    return pageHeader({
      title: FILES[active],
      facts: [fact],
      menu: hasFile ? { label: text.menuLabel, items } : undefined,
    });
  }

  // ---------- notices ----------

  function changedNotice() {
    const state = tabs[active];
    const disk = state.disk;
    if (state.base.kind === 'replace' ? disk.exists && disk.hash === state.base.hash : !disk.exists) return null;
    // Wording follows whether Reload would discard edits.
    const notice = isDirty(active) ? text.notice : text.notice.clean;
    let message = notice.changed;
    if (state.base.kind === 'replace' && !disk.exists) message = notice.deleted;
    else if (state.base.kind === 'create') message = notice.created;
    return ui.banner({
      tone: 'warn',
      lines: [message],
      actions: [ui.button(text.notice.reload, { kind: 'secondary', onClick: reload })],
    });
  }

  /**
   * How a diagnostic is shown. One from the other file is text labelled with it. Any other is a link only when the
   * mounted form drew a control for it, and plain text otherwise.
   */
  function resolveIssue(item) {
    if (item.file) return { text: text.notice.otherFile(item.file, item.message) };
    const path = controlPath(active, item.path);
    if (controlOf(root, path) === null) return { text: item.message };
    return {
      text: item.message,
      activate: () => {
        const node = controlOf(root, path);
        if (node) revealControl(node);
      },
    };
  }

  function renderNotices() {
    const nodes = [];
    const tab = model.tabs[active];
    const file = FILES[active];
    if (transient.error) nodes.push(ui.alertLine(transient.error, { tone: 'error', role: 'alert' }));
    if (tab.state === 'invalid') nodes.push(ui.alertLine(text.notice.invalid(file, tab.readError || 'unknown error'), { tone: 'error', role: 'alert' }));
    if (tab.state === 'unreadable') nodes.push(ui.alertLine(text.notice.unreadable(file, tab.readError || 'unknown error'), { tone: 'error', role: 'alert' }));
    if (tab.state === 'unsupported') {
      nodes.push(ui.alertLine(text.notice.unsupported(file, tab.schemaVersion === null ? 'unknown' : tab.schemaVersion), { tone: 'warn' }));
    }
    if (tab.state === 'missing') nodes.push(ui.alertLine(active === 'local' ? text.notice.missingLocal : text.notice.missingProject, { tone: 'warn' }));
    const changed = changedNotice();
    if (changed) nodes.push(changed);
    const validation = validationOf(active);
    if (validation.errors.length > 0) nodes.push(ui.issueBanner({ tone: 'error', summary: text.notice.problems(validation.errors.length), issues: validation.errors, resolve: resolveIssue }));
    if (validation.warnings.length > 0) nodes.push(ui.issueBanner({ tone: 'warn', summary: text.notice.warnings(validation.warnings.length), issues: validation.warnings, resolve: resolveIssue }));
    return nodes;
  }

  // ---------- footer ----------

  function save() {
    const unit = unitOf(active);
    if (unit.submitted !== null) return;
    unit.markSubmitted();
    post('saveForm', { form: unit.form, base: tabs[active].base });
  }

  function footerOptions() {
    const dirty = isDirty(active);
    const isNew = tabs[active].base.kind === 'create';
    const validation = validationOf(active);
    return {
      stateLabel: dirty ? copy.unsavedChanges : isNew ? text.notSavedYet : '',
      saving: transient.saving,
      saveLabel: text.saveLabel,
      canDiscard: dirty,
      // config.yaml is never created from the page: a project without it is outside this page's scope.
      canSave:
        model.tabs[active].canSave &&
        (dirty || isNew) &&
        (active === 'local' || !isNew) &&
        validation.errors.filter((item) => !item.file).length === 0,
      onDiscard: discard,
      onSave: save,
    };
  }

  const chrome = draftPage.createChrome({ renderNotices, footerOptions });

  // ---------- paint ----------

  function paint() {
    root.replaceChildren();
    chrome.reset();
    if (model === null) {
      root.append(el('p', text.loading, 'mg-muted'));
      return;
    }
    const tab = model.tabs[active];
    root.append(renderHeader(), chrome.notices());
    // A missing Project file has no form of its own, but a draft started from it keeps its form until Reload.
    const hasForm = tab.state === 'ok' || (tab.state === 'missing' && (active === 'local' || isDirty(active)));
    if (hasForm) root.append(...forms[active].render());
    // The notices are filled once the form is mounted, so an issue is a link only when its control was drawn.
    chrome.fillNotices();
    if (hasForm) root.append(chrome.footer());
    if (nextFocus) {
      const node = controlAt(nextFocus);
      if (node) {
        // A new item starts closed; open the cards around its first control so the reader can type into it.
        ui.openAround(node);
        node.focus();
      }
      nextFocus = null;
    }
    window.MigentPage.trackFooter();
  }

  paint();
  const page = connect({ render: (nextModel, nextTransient) => adopt(nextModel, nextTransient) });
})();
