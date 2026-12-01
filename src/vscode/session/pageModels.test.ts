import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SessionSnapshot } from '../../core/model';
import type { OverviewModel } from '../../core/overviewModel';
import { capturedDir, executionJson, snapshotFromDir } from '../../core/testHelpers';
import type { ProjectRegistry } from '../projects';
import { buildOverviewPage } from './pageModels';

const SESSION = '00000000-0000-4000-8000-0000000000b1';
const PROJECT = 'project';
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'migent-overview-page-'));
  const target = path.join(root, '.migent', 'sessions', SESSION);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(capturedDir('handoff-source'), target, { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function snapshot(state: 'running' | 'completed'): SessionSnapshot {
  const base = snapshotFromDir(path.join(root, '.migent', 'sessions', SESSION));
  return {
    ...base,
    sessionId: SESSION,
    displayState: { ...base.displayState, state, icon: 'x', writable: true },
  };
}

function registryOf(snapshots: readonly SessionSnapshot[]): ProjectRegistry {
  const context = {
    root,
    store: {
      all: () => snapshots,
      snapshot: (sessionId: string) => snapshots.find((candidate) => candidate.sessionId === sessionId),
      scanOutcome: { eligible: snapshots.map((candidate) => candidate.sessionId) },
    },
    catalog: { workflows: () => ({ entries: [] }) },
  };
  return { project: () => context } as unknown as ProjectRegistry;
}

function overviewOf(snapshots: readonly SessionSnapshot[]): OverviewModel {
  const entry = { project: PROJECT, sessionId: SESSION };
  const page = buildOverviewPage(entry, registryOf(snapshots));
  if (page.tab !== 'overview') throw new Error('expected the overview tab');
  return page.overview as OverviewModel;
}

describe('buildOverviewPage', () => {
  it('reads the stage plan for a Running session', () => {
    const model = overviewOf([snapshot('running')]);

    expect(model.progress).toMatchObject({
      kind: 'stages',
      // B6: running_stages is not read, so no stage is marked current.
      rows: [{ id: 'draft', state: 'not-run', isCurrent: false }],
    });
  });

  it('reads the stage plan for a completed session', () => {
    const model = overviewOf([snapshot('completed')]);

    expect(model.progress).toMatchObject({ kind: 'stages', rows: [{ id: 'draft' }] });
  });

  it('carries the human input an attempt opened with for a completed session', () => {
    const executions = path.join(root, '.migent', 'sessions', SESSION, 'executions');
    const first = '0001-draft--attempt-01';
    const second = '0002-draft--attempt-02';
    for (const id of [first, second]) {
      mkdirSync(path.join(executions, id), { recursive: true });
      writeFileSync(path.join(executions, id, 'execution.json'), JSON.stringify(executionJson(id)));
    }
    writeFileSync(
      path.join(executions, second, 'input.json'),
      JSON.stringify({ schema_version: 1, execution_id: second, stage_id: 'draft', kind: 'reply', responds_to_execution_id: first, recorded_at: '2026-11-01T11:00:00.000Z', sent: 's', input: 'keep going' }),
    );

    const model = overviewOf([snapshot('completed')]);

    expect(model.progress).toMatchObject({
      kind: 'stages',
      rows: [{ id: 'draft', history: [{ reply: null }, { reply: { text: 'keep going', origin: 'human' } }] }],
    });
  });

  it('reads the handoff summary and the asking attempt answer count, and ignores an unusable handoff', () => {
    const executions = path.join(root, '.migent', 'sessions', SESSION, 'executions');
    const first = '0001-draft--attempt-01';
    const second = '0002-draft--attempt-02';
    const third = '0003-draft--attempt-03';
    for (const id of [first, second, third]) {
      mkdirSync(path.join(executions, id), { recursive: true });
      const extra = id === first ? { outcome: { status: 'question' } } : {};
      writeFileSync(path.join(executions, id, 'execution.json'), JSON.stringify(executionJson(id, extra)));
    }
    writeFileSync(path.join(executions, first, 'handoff.json'), '﻿' + JSON.stringify({ schema_version: 1, status: 'complete', summary: 'Asked.', next: { workflow: null, reason: 'x' } }));
    writeFileSync(path.join(executions, third, 'handoff.json'), '{ not json');
    writeFileSync(
      path.join(executions, second, 'input.json'),
      JSON.stringify({
        schema_version: 1, execution_id: second, stage_id: 'draft', kind: 'answers', responds_to_execution_id: first,
        recorded_at: '2026-11-01T11:00:00.000Z', sent: 's',
        answers: [{ question_id: 'q1', selected: ['A'] }, { question_id: 'q2', selected: ['B'] }],
      }),
    );

    const model = overviewOf([snapshot('completed')]);

    const {progress} = model;
    if (progress.kind !== 'stages') throw new Error('expected stages');
    const [row] = progress.rows;
    expect(row?.history.map((attempt) => [attempt.summary, attempt.answerCount])).toEqual([
      ['Asked.', 2],
      [null, null],
      [null, null],
    ]);
    // Raw answers never reach the webview payload.
    expect(JSON.stringify(model)).not.toContain('"selected"');
  });
});
