// Workflow editor page. The page edits the workflow as a form (YAML opens the file in the editor); it keeps a local draft and asks the
// host to validate, apply or save it. The Design view's controls live in workflowForm.js. Every string is set with
// textContent. The shared UI kit in media/shared and workflowForm.js load first (see docs/ui.md).
(function () {
  'use strict';

  const { connect, trackFooter } = window.MigentPage;
  const copy = window.MigentCopy;
  const text = window.MigentWorkflowCopy.page;
  const ui = window.MigentUi;
  const { el, pageHeader, controlOf, revealControl } = ui;
  const { emptyForm, normalizeForm } = window.MigentWorkflowForm;
  const draftPage = window.MigentDraftPage;
  const root = document.getElementById('root');

  const NO_TRANSIENT = { saving: false, applying: false, error: null };

  let model = null;
  let transient = NO_TRANSIENT;
  const unit = draftPage.createUnit({ empty: emptyForm, normalize: normalizeForm });
  let nextFocus = null;
  // The hash of the disk file the draft started from, and the newer disk model when the file has changed since.
  let baseHash = '';
  let external = null;

  const post = (type, payload) => page.post({ type, ...(payload || {}) });

  // ---------- plain data ----------

  const isDirty = () => model !== null && unit.isDirty();

  function issues(kind) {
    return (model && model.validation && model.validation[kind]) || [];
  }

  // ---------- model and repaint ----------

  function adopt(nextModel, nextTransient) {
    const first = model === null;
    transient = nextTransient || NO_TRANSIENT;
    if (first || nextModel.savedHash === baseHash) {
      // This page keeps a dirty draft only while the file on disk is the one the draft was started from.
      const keepDraft = !first && isDirty();
      model = nextModel;
      baseHash = nextModel.savedHash;
      external = null;
      unit.adopt(nextModel.form, keepDraft);
    } else if (draftPage.stable(window.MigentWorkflowForm.normalizeForm(nextModel.form)) === draftPage.stable(unit.form)) {
      // The disk now holds what the page shows (its own save): follow it silently.
      model = nextModel;
      baseHash = nextModel.savedHash;
      external = null;
      unit.adopt(nextModel.form, false);
    } else {
      // The file changed under the page: keep the draft and offer to reload instead of replacing it.
      model = nextModel;
      external = nextModel;
    }
    paint();
  }

  function reloadFromDisk() {
    if (external === null) return;
    baseHash = external.savedHash;
    unit.adopt(external.form, false);
    external = null;
    post('reload');
    paint();
  }

  function repaint(focusPath) {
    nextFocus = focusPath || null;
    paint();
  }

  function paint() {
    const previous = captureFocus();
    root.replaceChildren();
    chrome.reset();
    if (model === null) {
      root.append(el('p', copy.loadingWorkflow, 'mg-muted'));
      return;
    }
    root.append(renderHeader());
    root.append(chrome.notices());
    root.append(...designForm.render());
    // The notices are filled once the form is mounted, so an issue is a link only when its control was drawn.
    chrome.fillNotices();
    root.append(chrome.footer());
    restoreFocus(nextFocus !== null ? { path: nextFocus } : previous);
    nextFocus = null;
    trackFooter();
  }

  // ---------- live validation ----------

  const VALIDATE_DELAY_MS = 500;
  let validateTimer = null;
  let validateToken = 0;

  /** Ask the host to check the draft after a pause in typing; a reply for an older draft is dropped by its token. */
  function scheduleValidation() {
    if (validateTimer !== null) clearTimeout(validateTimer);
    validateToken += 1;
    validateTimer = setTimeout(() => {
      validateTimer = null;
      if (model !== null) post('validateForm', { form: unit.form, token: validateToken });
    }, VALIDATE_DELAY_MS);
  }

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || message.type !== 'validation' || message.token !== validateToken || model === null) return;
    model.validation = message.validation;
    chrome.refresh();
  });

  function markEdited() {
    // The diagnostics on screen stay until the check of this draft answers, so an alert does not blink away mid-edit.
    chrome.refresh();
    scheduleValidation();
  }

  const designForm = window.MigentWorkflowForm.create({
    getModel: () => model,
    getForm: () => unit.form,
    issues,
    onEdit: markEdited,
    repaint,
    pickModel: (index) => picker.request(index),
  });

  const picker = draftPage.createPicker(post, (index, message) => {
    designForm.applyModelPick(index, message.client, message.model);
  });

  function captureFocus() {
    const active = document.activeElement;
    if (!active || !active.dataset || !active.dataset.path) return null;
    return { path: active.dataset.path, start: active.selectionStart, end: active.selectionEnd };
  }

  function controlAt(path) {
    return root.querySelector('[data-path="' + String(path).replaceAll('"', '') + '"]');
  }

  function restoreFocus(target) {
    if (!target) return;
    const node = controlAt(target.path);
    if (!node) return;
    // A control in a closed card cannot take focus, so the cards around it open first (a new item starts closed).
    ui.openAround(node);
    node.focus();
    if (typeof node.setSelectionRange === 'function' && typeof target.start === 'number') {
      node.setSelectionRange(target.start, target.end);
    }
  }

  // ---------- header ----------

  /** The workflow's more menu, in the groups of its context menu in the Workflows view. A new workflow has no file yet. */
  function workflowMenu() {
    if (!model.file || model.mode === 'new') return undefined;
    const send = (type) => () => post(type);
    const items = [
      { label: text.menu.openFile, onSelect: send('openFile') },
      { separator: true },
      { label: text.menu.duplicate, onSelect: send('duplicate') },
      { label: text.menu.delete, onSelect: send('delete') },
      { separator: true },
      { label: copy.menu.revealInOs, onSelect: send('reveal') },
      { label: copy.menu.revealInExplorerView, onSelect: send('revealInExplorerView') },
      { separator: true },
      { label: text.menu.copy, onSelect: send('copyFile') },
      { label: text.menu.copyPath, onSelect: send('copyPath') },
      { label: text.menu.copyRelativePath, onSelect: send('copyRelativePath') },
    ];
    return { label: text.menuLabel, items, align: 'end', outline: true };
  }

  function renderHeader() {
    const hasFile = Boolean(model.file) && model.mode !== 'new';
    // The one fact is the workflow file as a link that opens it; a workflow with no file yet has none.
    const facts = hasFile
      ? [{ text: model.path || model.file, title: text.openFileTip, onClick: () => post('openFile') }]
      : [];
    return pageHeader({
      title: model.mode === 'new' ? text.newTitle : model.id || text.fallbackTitle,
      facts,
      actions: hasFile ? [ui.button(text.newSession, { kind: 'primary', onClick: () => post('run') })] : [],
      menu: workflowMenu(),
    });
  }

  // ---------- notices ----------

  /**
   * How an issue is shown. `yaml` opens the file; any other issue is a link only when the form drew a control for
   * it, looked up in the mounted form, and plain text otherwise (a role, say).
   */
  function resolveIssue(issue) {
    if (issue.path === 'yaml') return { text: issue.message, activate: () => post('openFile') };
    const path = window.MigentWorkflowModel.formPathOf(unit.form, issue.path);
    if (controlOf(root, path) === null) return { text: issue.message };
    return {
      text: issue.message,
      activate: () => {
        const node = controlOf(root, path);
        if (node) revealControl(node);
      },
    };
  }

  function renderNotices() {
    const nodes = [];
    const unknownError = text.notice.unknownError;
    if (transient.error) nodes.push(ui.alertLine(transient.error, { tone: 'error', role: 'alert' }));
    if (model.state === 'invalid') nodes.push(ui.alertLine(text.notice.invalid(model.readError || unknownError), { tone: 'error', role: 'alert' }));
    if (model.state === 'unreadable') nodes.push(ui.alertLine(text.notice.unreadable(model.readError || unknownError), { tone: 'error', role: 'alert' }));
    if (model.state === 'unsupported') {
      nodes.push(ui.alertLine(text.notice.unsupported(model.schemaVersion === null ? text.notice.unknownSchema : model.schemaVersion), { tone: 'warn' }));
    }
    if (model.duplicateOf && model.duplicateOf.length > 0) nodes.push(ui.alertLine(text.notice.duplicate(model.id), { tone: 'warn' }));
    if (external !== null) {
      nodes.push(
        ui.banner({
          tone: 'warn',
          lines: [isDirty() ? text.notice.changedDirty : text.notice.changed],
          actions: [ui.button(text.notice.reload, { kind: 'secondary', onClick: reloadFromDisk })],
        }),
      );
    }
    const errors = issues('errors');
    if (errors.length > 0) {
      nodes.push(ui.issueBanner({ tone: 'error', summary: copy.issues.problems(errors.length), issues: errors, resolve: resolveIssue }));
    }
    const warnings = issues('warnings');
    if (warnings.length > 0) {
      nodes.push(ui.issueBanner({ tone: 'warn', summary: copy.issues.warnings(warnings.length), issues: warnings, resolve: resolveIssue }));
    }
    return nodes;
  }

  // ---------- footer ----------

  function saveWorkflow() {
    post('saveForm', { form: unit.form, baseHash });
  }

  function discardChanges() {
    unit.discard();
    paint();
    scheduleValidation();
  }

  function action(label, kind, onClick, isDisabled) {
    return ui.button(label, { kind, onClick, disabled: Boolean(isDisabled) });
  }

  function footerOptions() {
    const dirty = isDirty();
    return {
      // A clean, saved workflow shows nothing; only unsaved or never-saved states are worth a label.
      stateLabel: dirty ? copy.unsavedChanges : model.mode === 'new' ? text.notSavedYet : '',
      saving: transient.saving,
      busy: transient.applying,
      canDiscard: dirty,
      canSave: (dirty || model.mode === 'new') && issues('errors').length === 0 && external === null,
      onDiscard: discardChanges,
      onSave: saveWorkflow,
    };
  }

  const chrome = draftPage.createChrome({ renderNotices, footerOptions });

  // ---------- start ----------

  paint();
  const page = connect({
    render(nextModel, nextTransient) {
      adopt(nextModel, nextTransient);
    },
  });
})();
