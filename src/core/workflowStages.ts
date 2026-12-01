import { readFileSync } from 'node:fs';

import { parse } from 'yaml';

import { text as describe } from '../text';
import type { CoreStage, CoreWorkflow } from './contractCore';
import { wireOf } from './contractRead';
import { frozenWorkflowPath, workflowDraftPath } from './paths';
import { isRecord } from './record';

/** One declared stage: its id and the role it names, null when the role is absent, blank or not a string. */
export interface PlannedStage {
  readonly id: string;
  readonly role: string | null;
}

/**
 * The stages a session's workflow declares, in order. `missing` means neither the
 * frozen copy nor the draft exists; `unreadable` and `invalid` carry the first
 * error so a page can explain why it fell back to executions.
 */
export type SessionStagePlan =
  | { kind: 'ok'; stages: readonly PlannedStage[] }
  | { kind: 'missing' }
  | { kind: 'unreadable'; error: string }
  | { kind: 'invalid'; error: string };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : describe('states.unknownError');
}

/** `stages[].id` and `stages[].role` in declaration order; entries without an id are skipped. */
function plannedStages(parsed: unknown): PlannedStage[] {
  if (!isRecord(parsed)) return [];
  // A frozen workflow wraps the body under `workflow`; a draft has the body at the top level.
  const stages = wireOf<CoreWorkflow>(isRecord(parsed.workflow) ? parsed.workflow : parsed)?.stages;
  if (!Array.isArray(stages)) return [];
  const planned: PlannedStage[] = [];
  for (const stage of stages) {
    const { id, role } = wireOf<CoreStage>(stage) ?? {};
    if (typeof id === 'string' && id !== '') planned.push({ id, role: typeof role === 'string' && role.trim() !== '' ? role : null });
  }
  return planned;
}

function readStages(filePath: string): SessionStagePlan {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (error) {
    const code = isRecord(error) ? error.code : undefined;
    if (code === 'ENOENT') return { kind: 'missing' };
    return { kind: 'unreadable', error: errorText(error) };
  }
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch (error) {
    return { kind: 'invalid', error: errorText(error) };
  }
  return { kind: 'ok', stages: plannedStages(parsed) };
}

/**
 * Read only the stage ids and roles of a session's workflow: the frozen copy written by
 * `session run` first, else the editable draft. Parsing is limited to
 * `stages[].id` and `stages[].role`, so the page does not load the full workflow form, clients or
 * configuration just to draw progress.
 */
export function readSessionStagePlan(projectRoot: string, sessionId: string): SessionStagePlan {
  const frozen = readStages(frozenWorkflowPath(projectRoot, sessionId));
  if (frozen.kind !== 'missing') return frozen;
  return readStages(workflowDraftPath(projectRoot, sessionId));
}
