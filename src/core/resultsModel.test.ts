import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { SessionSnapshot } from './model';
import { previewNextStep } from './nextStep';
import {
  buildResultsModel,
  resolveHandoffPath,
  resolveHandoffValue,
  resolveOutputPath,
  type ResultsInput,
} from './resultsModel';
import { capturedDir, executionEntry, snapshotFromDir } from './testHelpers';
import type { WorkflowEntry } from './workflows';

const SOURCE = '00000000-0000-4000-8000-0000000000b1';
const TARGET = '00000000-0000-4000-8000-0000000000b2';

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'migent-vscode-results-'));
  temps.push(dir);
  return dir;
}

/** The captured directories are named for the fixture; the sessions carry the captured ids. */
function captured(name: 'handoff-source' | 'handoff-target'): SessionSnapshot {
  return { ...snapshotFromDir(capturedDir(name)), sessionId: name === 'handoff-source' ? SOURCE : TARGET };
}

function workflow(id: string, extra: Partial<WorkflowEntry> = {}): WorkflowEntry {
  return { id, file: `${id}.yaml`, state: 'ok', error: null, title: null, stages: [], duplicate: false, ...extra };
}

function sourceInput(workflows: WorkflowEntry[] = []): ResultsInput {
  const source = captured('handoff-source');
  const target = captured('handoff-target');
  return {
    sessionId: source.sessionId,
    sessionDirPath: capturedDir('handoff-source'),
    snapshots: [source, target],
    eligibleIds: [source.sessionId, target.sessionId],
    workflows,
  };
}

function targetInput(): ResultsInput {
  const source = captured('handoff-source');
  const target = captured('handoff-target');
  return {
    sessionId: TARGET,
    sessionDirPath: capturedDir('handoff-target'),
    snapshots: [source, target],
    eligibleIds: [SOURCE, TARGET],
    workflows: [],
  };
}

describe('buildResultsModel', () => {
  it('shows outputs, a declared suggestion and the observed child of the captured source session', () => {
    const model = buildResultsModel(sourceInput([workflow('probe-target')]));
    expect(model).toMatchObject({
      availability: 'ok',
      sessionId: SOURCE,
      title: 'Probe: handoff fixture source',
      state: 'Completed',
      workflowId: 'probe-source',
      source: null,
    });
    // The captured sample does not include outputs/note.md.
    expect(model.outputs.rows).toEqual([
      { key: 'name:note', label: 'note', path: 'outputs/note.md', state: 'missing', stage: null, attempt: null, publishedAt: null },
    ]);
    expect(model.next).toMatchObject({ state: 'ok' });
    expect(model.next.suggestions).toEqual([
      {
        workflow: 'probe-target',
        task: 'Acknowledge the note.',
        declared: true,
        target: 'available',
        launch: { state: 'ready' },
        children: [
          { sessionId: TARGET, title: 'Acknowledge the note.', state: 'Completed', stageId: 'ack', createdAt: expect.any(String) },
        ],
        artifacts: [{ name: 'context_note', output: 'note', path: 'outputs/note.md', availability: 'missing' }],
        recommendedBy: [],
      },
    ]);
    // The child ran a suggested workflow, so it shows under that step and not in `otherChildren`.
    expect(model.otherChildren).toEqual([]);
    expect(JSON.stringify(model)).not.toContain('argv');
  });

  it('marks a suggestion launchable exactly when the Next step flow reports no block', () => {
    const cases: WorkflowEntry[][] = [
      [workflow('probe-target')],
      [],
      [workflow('probe-target'), workflow('probe-target', { file: 'other.yaml' })],
      [workflow('probe-target', { state: 'invalid' })],
    ];
    for (const workflows of cases) {
      const input = sourceInput(workflows);
      const [row] = buildResultsModel(input).next.suggestions;
      const preview = previewNextStep({
        sourceId: input.sessionId,
        sessionDirPath: input.sessionDirPath,
        snapshots: input.snapshots,
        workflows,
        targetWorkflow: 'probe-target',
      });
      expect(row?.launch.state === 'ready').toBe(preview.launchBlock === null);
    }
    // A source that is not Completed blocks both.
    const input = sourceInput([workflow('probe-target')]);
    const source = { ...input.snapshots[0], displayState: { ...input.snapshots[0].displayState, state: 'running' as const } };
    const snapshots = [source, input.snapshots[1]];
    const [row] = buildResultsModel({ ...input, snapshots }).next.suggestions;
    const preview = previewNextStep({
      sourceId: input.sessionId,
      sessionDirPath: input.sessionDirPath,
      snapshots,
      workflows: input.workflows,
      targetWorkflow: 'probe-target',
    });
    expect(row?.launch).toEqual({ state: 'blocked', reason: 'sourceNotCompleted' });
    expect(preview.launchBlock).not.toBeNull();
  });

  it('resolves who published an output from the session executions', () => {
    const input = sourceInput([workflow('probe-target')]);
    const [{ status }] = input.snapshots;
    if (status === null) throw new Error('fixture has no status');
    const snapshots = [
      {
        ...input.snapshots[0],
        status: {
          ...status,
          outputs: { note: { path: 'outputs/note.md', source_execution_id: 'e1', published_by_execution_id: 'e1' } },
        },
      },
      input.snapshots[1],
    ];
    const executions = [
      executionEntry({ id: 'e1', order: 1, stage: 'draft', attempt: 2, status: 'completed', completedAt: '2026-11-01T11:00:00Z' }),
    ];
    expect(buildResultsModel({ ...input, snapshots, executions }).outputs.rows[0]).toMatchObject({
      stage: 'draft',
      attempt: 2,
      publishedAt: '2026-11-01T11:00:00Z',
    });
  });

  it('gives a child the stage selection policy of the header: the latest stage', () => {
    const input = sourceInput([workflow('probe-target')]);
    const [source, target] = input.snapshots;
    if (target.status === null) throw new Error('fixture has no status');
    const withStage = (state: 'blocked' | 'running', latestStageId: string) => ({
      ...target,
      displayState: { ...target.displayState, state },
      status: { ...target.status!, latest_stage_id: latestStageId },
    });
    const stageOfChild = (child: SessionSnapshot): string | null =>
      buildResultsModel({ ...input, snapshots: [source, child] }).next.suggestions[0]?.children[0]?.stageId ?? null;
    // B6: `running_stages` is not read, so a running child shows its latest stage like any other state.
    expect(stageOfChild(withStage('blocked', 'review'))).toBe('review');
    expect(stageOfChild(withStage('running', 'review'))).toBe('review');
    expect(stageOfChild(withStage('running', 'build'))).toBe('build');
  });

  it('reports the target workflow as not found, duplicate or invalid', () => {
    const states = (workflows: WorkflowEntry[]): string[] =>
      buildResultsModel(sourceInput(workflows)).next.suggestions.map((suggestion) => suggestion.target);
    expect(states([])).toEqual(['not-found']);
    expect(states([workflow('probe-target'), workflow('probe-target', { file: 'other.yaml' })])).toEqual(['duplicate']);
    expect(states([workflow('probe-target', { state: 'invalid' })])).toEqual(['invalid']);
  });

  it('shows the source link and handoff provenance of the captured target session', () => {
    const input = targetInput();
    const model = buildResultsModel(input);
    expect(model.source).toMatchObject({ sessionId: SOURCE, availability: 'retained' });
    expect(model.source?.provenance).toMatchObject({
      state: 'ok',
      artifacts: [
        {
          name: 'context_note',
          output: 'note',
          path: 'handoff/1/note.md',
          // The captured sample does not include handoff/1/note.md.
          localState: 'missing',
          sha256: '02edbc066ee4147972f6aa6d611524c74135a06528ec94a2450cc84dd3bf084b',
        },
      ],
    });
    expect(model.next.state).toBe('missing');

    const target = input.snapshots.filter((snapshot) => snapshot.sessionId === TARGET);
    expect(buildResultsModel({ ...input, snapshots: target }).source).toMatchObject({
      sessionId: SOURCE,
      availability: 'hidden',
      title: null,
    });
    expect(buildResultsModel({ ...input, snapshots: target, eligibleIds: [TARGET] }).source?.availability).toBe(
      'missing',
    );
  });

  it('keeps the session Completed with outputs when next.json is invalid or unsupported', () => {
    const dir = tempDir();
    const snapshot = captured('handoff-source');
    const build = (): ReturnType<typeof buildResultsModel> =>
      buildResultsModel({
        sessionId: snapshot.sessionId,
        sessionDirPath: dir,
        snapshots: [snapshot],
        eligibleIds: [],
        workflows: [],
      });
    expect(build().next).toMatchObject({ state: 'missing' });
    writeFileSync(path.join(dir, 'next.json'), '{ nope');
    expect(build().next.state).toBe('invalid');
    writeFileSync(path.join(dir, 'next.json'), '{"schema_version": 9}');
    expect(build().next).toMatchObject({ state: 'unsupported', detail: 'schema_version 9' });
    expect(build().state).toBe('Completed');
    expect(build().outputs.rows).toHaveLength(1);
  });

  it('is unavailable for a session that is not retained', () => {
    const model = buildResultsModel({ ...sourceInput(), snapshots: [], sessionId: 'gone' });
    expect(model).toMatchObject({ availability: 'unavailable', sessionId: 'gone', state: 'Unavailable' });
  });

  it('flags a handoff that does not match the observed shape but keeps the source link', () => {
    const target = captured('handoff-target');
    const manifest = target.manifest === null ? null : { ...target.manifest, handoff: { artifacts: {} } };
    const model = buildResultsModel({
      sessionId: TARGET,
      sessionDirPath: tempDir(),
      snapshots: [{ ...target, manifest }],
      eligibleIds: [],
      workflows: [],
    });
    expect(model.source).toMatchObject({ sessionId: SOURCE, provenance: { state: 'invalid' } });
  });
});

const NL = String.fromCharCode(10);
const BLANK_TASK = ['   ', '', ''].join(NL);
const LONG_TASK = ['', '# Heading', '', 'Do the thing.', '  second line  ', '', ''].join(NL);

describe('recommendations in the Next steps model', () => {
  /** The captured source session (workflow `probe-target` suggested) copied with a recommendations file. */
  function withRecommendations(content: string | null): ResultsInput {
    const dir = tempDir();
    cpSync(capturedDir('handoff-source'), dir, { recursive: true });
    if (content !== null) {
      mkdirSync(path.join(dir, 'plugins', 'next'), { recursive: true });
      writeFileSync(path.join(dir, 'plugins', 'next', 'recommendations.json'), content);
    }
    return { ...sourceInput([workflow('probe-target')]), sessionDirPath: dir };
  }
  const file = (recommendations: unknown[]): string => JSON.stringify({ schema_version: 1, recommendations });
  const rec = (overrides: Record<string, unknown>): Record<string, unknown> => ({
    stage_id: 's',
    execution_id: 'e',
    workflow: 'probe-target',
    reason: 'r',
    ...overrides,
  });

  it('marks the matching suggestion with each recommending stage and keeps its launch policy', () => {
    const plain = buildResultsModel(withRecommendations(null)).next;
    const model = buildResultsModel(
      withRecommendations(file([rec({ stage_id: 'a', reason: 'one' }), rec({ stage_id: 'b', reason: 'two' })])),
    ).next;
    expect(model.suggestions[0]?.recommendedBy).toEqual([
      { stageId: 'a', reason: 'one' },
      { stageId: 'b', reason: 'two' },
    ]);
    expect(model.recommendations).toMatchObject({ state: 'ok', notes: [], count: 2 });
    expect({ ...model.suggestions[0], recommendedBy: [] }).toEqual(plain.suggestions[0]);
  });

  it('lists an abstention, a warning entry and an unmatched workflow as notes without marking a card', () => {
    const model = buildResultsModel(
      withRecommendations(
        file([
          rec({ stage_id: 'a', workflow: null }),
          rec({ stage_id: 'b', warning: 'not downstream' }),
          rec({ stage_id: 'c', workflow: 'elsewhere' }),
        ]),
      ),
    ).next;
    expect(model.suggestions[0]?.recommendedBy).toEqual([]);
    expect(model.recommendations.notes.map((note) => [note.stageId, note.workflow, note.warning])).toEqual([
      ['a', null, null],
      ['b', 'probe-target', 'not downstream'],
      ['c', 'elsewhere', null],
    ]);
  });

  it('shows recommendations without next.json, as in a running session', () => {
    const input = withRecommendations(file([rec({})]));
    rmSync(path.join(input.sessionDirPath, 'next.json'), { force: true });
    const model = buildResultsModel(input).next;
    expect(model).toMatchObject({ state: 'missing', suggestions: [] });
    expect(model.recommendations.notes).toHaveLength(1);
  });

  it('reports a missing file as nothing and other states as a detail, never touching the suggestions', () => {
    expect(buildResultsModel(withRecommendations(null)).next.recommendations).toEqual({
      state: 'missing',
      detail: null,
      notes: [],
      count: 0,
    });
    for (const [content, state] of [['{', 'invalid'], [JSON.stringify({ schema_version: 2 }), 'unsupported']] as const) {
      const {next} = buildResultsModel(withRecommendations(content));
      expect(next.recommendations.state).toBe(state);
      expect(next.recommendations.detail).not.toBeNull();
      expect(next.suggestions).toHaveLength(1);
    }
  });
});

describe('session meta and child task', () => {
  const withStatus = (patch: { createdAt?: string | null; updatedAt?: string | null }): ResultsInput => {
    const input = sourceInput();
    const source = captured('handoff-source');
    const status = source.status && { ...source.status, ...patch };
    return { ...input, snapshots: [{ ...source, status }, captured('handoff-target')] };
  };

  it('carries the session meta the header shows, for any state', () => {
    expect(buildResultsModel(withStatus({})).meta).toMatchObject({
      createdAt: '2026-11-01T11:17:47.350+00:00',
      updatedAt: '2026-11-01T11:17:52.960+00:00',
      isRunning: false,
      pendingQuestions: 0,
    });
    expect(buildResultsModel({ ...sourceInput(), snapshots: [], sessionId: 'gone' }).meta.updatedAt).toBeNull();
    const running = captured('handoff-source');
    const live = { ...running, displayState: { ...running.displayState, state: 'running' as const } };
    expect(buildResultsModel({ ...sourceInput(), snapshots: [live] }).meta.isRunning).toBe(true);
  });

  it('returns the whole child task.md trimmed, and null when it is missing or blank', () => {
    const root = tempDir();
    const sourceDir = path.join(root, SOURCE);
    cpSync(capturedDir('handoff-source'), sourceDir, { recursive: true });
    // Without next.json no step claims the child, so it is listed under the other child sessions.
    rmSync(path.join(sourceDir, 'next.json'));
    const input: ResultsInput = { ...sourceInput(), sessionDirPath: sourceDir };
    const childTask = (): string | null | undefined => buildResultsModel(input).otherChildren[0]?.task;
    expect(childTask()).toBeNull();
    const targetDir = path.join(root, TARGET);
    mkdirSync(targetDir);
    writeFileSync(path.join(targetDir, 'task.md'), BLANK_TASK);
    expect(childTask()).toBeNull();
    writeFileSync(path.join(targetDir, 'task.md'), LONG_TASK);
    expect(childTask()).toBe(LONG_TASK.trim());
  });
});

describe('intent resolution', () => {
  it('resolves an output key to an existing file only', () => {
    const dir = tempDir();
    mkdirSync(path.join(dir, 'outputs'));
    writeFileSync(path.join(dir, 'outputs', 'loose.md'), 'x');
    const snapshot = captured('handoff-source');
    const input = {
      sessionId: snapshot.sessionId,
      sessionDirPath: dir,
      snapshots: [snapshot],
      eligibleIds: [],
      workflows: [],
    };
    expect(resolveOutputPath(input, 'path:outputs/loose.md')).toBe(path.join(dir, 'outputs', 'loose.md'));
    expect(resolveOutputPath(input, 'name:note')).toBeNull();
    expect(resolveOutputPath(input, 'path:../../etc/passwd')).toBeNull();
    writeFileSync(path.join(dir, 'outputs', 'note.md'), 'n');
    expect(resolveOutputPath(input, 'name:note')).toBe(path.join(dir, 'outputs', 'note.md'));
  });

  it('keeps a published name and an unnamed path with the same text apart', () => {
    const dir = tempDir();
    mkdirSync(path.join(dir, 'outputs'));
    writeFileSync(path.join(dir, 'outputs', 'published.md'), 'p');
    writeFileSync(path.join(dir, 'outputs', 'loose.md'), 'l');
    const base = snapshotFromDir(capturedDir('handoff-source'));
    const status = base.status && {
      ...base.status,
      outputs: { 'outputs/loose.md': { path: 'outputs/published.md' } },
    };
    const snapshot = { ...base, status };
    const input = {
      sessionId: snapshot.sessionId,
      sessionDirPath: dir,
      snapshots: [snapshot],
      eligibleIds: [],
      workflows: [],
    };
    const keys = buildResultsModel(input).outputs.rows.map((row) => row.key);
    expect(new Set(keys).size).toBe(2);
    expect(resolveOutputPath(input, 'name:outputs/loose.md')).toBe(path.join(dir, 'outputs', 'published.md'));
    expect(resolveOutputPath(input, 'path:outputs/loose.md')).toBe(path.join(dir, 'outputs', 'loose.md'));
  });

  it('resolves a handoff artifact name to its confined local copy', () => {
    const dir = tempDir();
    const target = captured('handoff-target');
    const input = { sessionId: TARGET, sessionDirPath: dir, snapshots: [target], eligibleIds: [], workflows: [] };
    expect(resolveHandoffPath(input, 'context_note')).toBeNull();
    mkdirSync(path.join(dir, 'handoff', '1'), { recursive: true });
    writeFileSync(path.join(dir, 'handoff', '1', 'note.md'), 'n');
    expect(resolveHandoffPath(input, 'context_note')).toBe(path.join(dir, 'handoff', '1', 'note.md'));
    expect(resolveHandoffPath(input, 'other')).toBeNull();
  });

  it('resolves a handoff artifact name to its hash or its source path only', () => {
    const input = targetInput();
    expect(resolveHandoffValue(input, 'context_note', 'hash')).toBe(
      '02edbc066ee4147972f6aa6d611524c74135a06528ec94a2450cc84dd3bf084b',
    );
    expect(resolveHandoffValue(input, 'context_note', 'sourcePath')).toBe(
      'C:\\project\\.migent\\sessions\\00000000-0000-4000-8000-0000000000b1\\outputs\\note.md',
    );
    expect(resolveHandoffValue(input, 'other', 'hash')).toBeNull();
    expect(resolveHandoffValue({ ...input, snapshots: [] }, 'context_note', 'hash')).toBeNull();
  });
});
