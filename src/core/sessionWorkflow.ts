import { existsSync } from 'node:fs';

import type { ClientChoice } from './controlArgs';
import { listExecutions } from './executions';
import type { SessionSnapshot } from './model';
import { FROZEN_WORKFLOW_FILENAME, frozenWorkflowPath, sessionDir, workflowDraftPath } from './paths';
import type { ProjectConfig } from './projectConfig';
import { titleCase } from './resultsModel';
import { buildSessionMeta, NO_SESSION_META, type SessionMeta } from './sessionMeta';
import { sessionTitle } from './sessionPresentation';
import { readWorkflowEditor, type WorkflowEditorModel } from './workflowEditor';
import type { WorkflowScan } from './workflows';

/** The editor model of one session's `workflow.yaml`, locked once any stage has run. */
export interface SessionWorkflowModel extends WorkflowEditorModel {
  sessionId: string;
  /** True when a stage has already run; the page then disables every field. */
  isLocked: boolean;
  /** Ids of the stages that have an execution, in run order. */
  ranStages: string[];
  /** Session header data, the same on every session page. */
  title: string;
  sessionState: string;
  workflowId: string | null;
  meta: SessionMeta;
}

export interface SessionWorkflowInput {
  projectRoot: string;
  projectName: string;
  projectKey: string;
  sessionId: string;
  scan: WorkflowScan;
  config: ProjectConfig;
  clients?: ClientChoice[];
  snapshot?: SessionSnapshot;
}

export function readSessionWorkflow(input: SessionWorkflowInput): SessionWorkflowModel {
  // Once the session has run, migent may delete workflow.yaml; the frozen copy is what the session uses.
  const frozenPath = frozenWorkflowPath(input.projectRoot, input.sessionId);
  const isFrozen = !existsSync(workflowDraftPath(input.projectRoot, input.sessionId)) && existsSync(frozenPath);
  const base = readWorkflowEditor({
    projectKey: input.projectKey,
    projectName: input.projectName,
    projectRoot: input.projectRoot,
    file: isFrozen ? FROZEN_WORKFLOW_FILENAME : 'workflow.yaml',
    filePath: isFrozen ? frozenPath : workflowDraftPath(input.projectRoot, input.sessionId),
    isFrozen,
    scan: input.scan,
    config: input.config,
    clients: input.clients,
  });
  const executions = listExecutions(sessionDir(input.projectRoot, input.sessionId));
  const ranStages = [...new Set(executions.map((e) => e.execution.stage_id))];
  const { snapshot } = input;
  return {
    ...base,
    canSave: base.canSave && ranStages.length === 0 && !isFrozen,
    sessionId: input.sessionId,
    isLocked: ranStages.length > 0,
    ranStages,
    title: snapshot === undefined ? input.sessionId : sessionTitle(snapshot),
    sessionState: snapshot === undefined ? 'Unavailable' : titleCase(snapshot.displayState.state),
    workflowId: snapshot?.status?.workflow_id ?? snapshot?.manifest?.workflow_id ?? null,
    meta: snapshot === undefined ? NO_SESSION_META : buildSessionMeta(snapshot),
  };
}
