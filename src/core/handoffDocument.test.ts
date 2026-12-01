import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readHandoffIndex, readHandoffSummary } from './handoffDocument';
import { executionJson } from './testHelpers';

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function dir(): string {
  const created = mkdtempSync(path.join(os.tmpdir(), 'migent-vscode-handoff-'));
  temps.push(created);
  return created;
}

function withHandoff(content: string | object): string {
  const root = dir();
  writeFileSync(path.join(root, 'handoff.json'), typeof content === 'string' ? content : JSON.stringify(content));
  return root;
}

describe('readHandoffSummary', () => {
  it('reads the summary of a complete document and ignores extension keys', () => {
    const root = withHandoff({
      schema_version: 1,
      status: 'complete',
      summary: 'Done.',
      next: { workflow: 'pr', reason: 'ready' },
    });
    expect(readHandoffSummary(root)).toEqual({ summary: 'Done.', blocker: null });
  });

  it('strips a UTF-8 BOM', () => {
    const root = withHandoff('﻿' + JSON.stringify({ schema_version: 1, status: 'complete', summary: 'Bom.' }));
    expect(readHandoffSummary(root)).toEqual({ summary: 'Bom.', blocker: null });
  });

  it('reads the blocker of a blocked document', () => {
    const root = withHandoff({ schema_version: 1, status: 'blocked', blocker: 'No access.', summary: 'ignored' });
    expect(readHandoffSummary(root)).toEqual({ summary: null, blocker: 'No access.' });
  });

  it('gives nothing for question and other statuses', () => {
    const question = { schema_version: 1, status: 'question', questions: [], summary: 'x' };
    expect(readHandoffSummary(withHandoff(question))).toBeNull();
    const other = { schema_version: 1, status: 'other', summary: 'x', blocker: 'y' };
    expect(readHandoffSummary(withHandoff(other))).toBeNull();
  });

  it('gives nothing for blank or wrong-typed fields', () => {
    expect(readHandoffSummary(withHandoff({ schema_version: 1, status: 'complete', summary: '  ' }))).toBeNull();
    expect(readHandoffSummary(withHandoff({ schema_version: 1, status: 'complete', summary: 4 }))).toBeNull();
    expect(readHandoffSummary(withHandoff({ schema_version: 1, status: 'blocked', blocker: '' }))).toBeNull();
    expect(readHandoffSummary(withHandoff({ schema_version: 1, status: 'blocked', blocker: ['x'] }))).toBeNull();
    expect(readHandoffSummary(withHandoff({ schema_version: 1, status: 7, summary: 'x' }))).toBeNull();
  });

  it('gives nothing for an unsupported schema version', () => {
    expect(readHandoffSummary(withHandoff({ schema_version: 2, status: 'complete', summary: 'x' }))).toBeNull();
    expect(readHandoffSummary(withHandoff({ status: 'complete', summary: 'x' }))).toBeNull();
  });

  it('gives nothing for non-object and invalid JSON', () => {
    expect(readHandoffSummary(withHandoff('[1]'))).toBeNull();
    expect(readHandoffSummary(withHandoff('"text"'))).toBeNull();
    expect(readHandoffSummary(withHandoff('null'))).toBeNull();
    expect(readHandoffSummary(withHandoff('{ nope'))).toBeNull();
  });

  it('gives nothing for an absent or unreadable file', () => {
    expect(readHandoffSummary(dir())).toBeNull();
    const root = dir();
    mkdirSync(path.join(root, 'handoff.json'));
    expect(readHandoffSummary(root)).toBeNull();
    expect(readHandoffSummary(path.join(root, 'missing'))).toBeNull();
  });
});

describe('readHandoffIndex', () => {
  it('keys summaries by execution id and skips unusable files without affecting the rest', () => {
    const session = dir();
    const make = (name: string, handoff: string | null): void => {
      const execution = path.join(session, 'executions', name);
      mkdirSync(execution, { recursive: true });
      writeFileSync(path.join(execution, 'execution.json'), JSON.stringify(executionJson(name)));
      if (handoff !== null) writeFileSync(path.join(execution, 'handoff.json'), handoff);
    };
    make('0001-plan--attempt-01', JSON.stringify({ schema_version: 1, status: 'complete', summary: 'First.' }));
    make('0002-plan--attempt-02', '{ broken');
    make('0003-plan--attempt-03', null);
    make('0004-plan--attempt-04', JSON.stringify({ schema_version: 1, status: 'blocked', blocker: 'Stuck.' }));

    const index = readHandoffIndex(session);

    expect([...index.keys()].sort()).toEqual(['0001-plan--attempt-01', '0004-plan--attempt-04']);
    expect(index.get('0001-plan--attempt-01')).toEqual({ summary: 'First.', blocker: null });
    expect(index.get('0004-plan--attempt-04')).toEqual({ summary: null, blocker: 'Stuck.' });
    expect(readHandoffIndex(path.join(session, 'nope')).size).toBe(0);
  });
});
