import { readFileSync } from 'node:fs';
import path from 'node:path';

import { listExecutions } from './executions';
import { EXECUTIONS_DIRNAME } from './paths';
import { isRecord } from './record';

/** The display text an execution's `handoff.json` carries. */
export type HandoffSummary =
  | { readonly summary: string; readonly blocker: null }
  | { readonly summary: null; readonly blocker: string };

const HANDOFF_FILENAME = 'handoff.json';
const SUPPORTED_SCHEMA_VERSION = 1;
const BYTE_ORDER_MARK = '﻿';

function nonBlank(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * Read the summary and blocker of one execution directory's `handoff.json`. Only the
 * fields read are checked: a JSON object with `schema_version: 1` and a string
 * `status`. Stage response extensions such as `next` are legal and ignored, so the
 * closed contract validator is not used. Null for a missing, unreadable or unparsable
 * file, another schema version, or a document with neither field.
 */
export function readHandoffSummary(executionDirPath: string): HandoffSummary | null {
  let text: string;
  try {
    text = readFileSync(path.join(executionDirPath, HANDOFF_FILENAME), 'utf8');
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.schema_version !== SUPPORTED_SCHEMA_VERSION || typeof parsed.status !== 'string') {
    return null;
  }
  const summary = parsed.status === 'complete' ? nonBlank(parsed.summary) : null;
  const blocker = parsed.status === 'blocked' ? nonBlank(parsed.blocker) : null;
  if (summary !== null) return { summary, blocker: null };
  if (blocker !== null) return { summary: null, blocker };
  return null;
}

/**
 * The handoff summaries of a session's indexed executions, keyed by execution id.
 * An execution whose file is unusable has no entry and does not affect the others.
 */
export function readHandoffIndex(sessionDirPath: string): ReadonlyMap<string, HandoffSummary> {
  const index = new Map<string, HandoffSummary>();
  for (const entry of listExecutions(sessionDirPath)) {
    const summary = readHandoffSummary(path.join(sessionDirPath, EXECUTIONS_DIRNAME, entry.id));
    if (summary !== null) index.set(entry.id, summary);
  }
  return index;
}
