import { describe, expect, it } from 'vitest';

import { type BatchStateInput, canContinueRecorded, refreshBatchState } from './answerState';
import { batchFingerprint } from './questionAnswers';
import { questionEntry, questionItem } from './testHelpers';

const pending = questionItem('1', {
  question: 'Q?',
  options: [
    { id: 'A', label: 'a' },
    { id: 'B', label: 'b' },
  ],
  recommended: [],
  execution_id: '0001-plan--attempt-01',
});

function input(overrides: Partial<BatchStateInput> = {}): BatchStateInput {
  return {
    state: 'editing',
    fingerprint: batchFingerprint([pending]),
    current: [pending],
    history: null,
    target: { executionId: '0001-plan--attempt-01', stageId: 'plan' },
    executions: [{ id: '0001-plan--attempt-01', stage: 'plan' }],
    ...overrides,
  };
}

const answered = questionEntry(pending, { status: 'answered', answer: { selected: ['A'], text: null } });

describe('refreshBatchState', () => {
  it('leaves an unchanged batch alone', () => {
    expect(refreshBatchState(input())).toBeNull();
  });

  it('marks a changed batch stale and recovers when it returns to the same content', () => {
    const changed = { ...pending, question: 'Different?' };
    expect(refreshBatchState(input({ current: [changed] }))?.state).toBe('stale');
    expect(refreshBatchState(input({ state: 'stale' }))?.state).toBe('editing');
  });

  it('returns an unavailable panel to editing once its batch is present again', () => {
    expect(refreshBatchState(input({ state: 'unavailable' }))?.state).toBe('editing');
  });

  it('treats a vanished batch as answered elsewhere only with an answered record', () => {
    expect(refreshBatchState(input({ current: [], history: [answered] }))?.state).toBe('answered-elsewhere');
    expect(refreshBatchState(input({ current: [], history: [{ ...answered, status: 'superseded' }] }))?.state).toBe('unavailable');
    expect(refreshBatchState(input({ current: [], history: [{ ...answered, item: { ...answered.item, execution_id: 'e2' } }] }))?.state).toBe('unavailable');
  });

  it('separates recorded answers from a continuation of this stage', () => {
    const base = { state: 'recorded' as const };
    expect(refreshBatchState(input(base))?.state).toBe('recorded-waiting');
    const later = [{ id: '0001-plan--attempt-01', stage: 'plan' }, { id: '0002-plan--attempt-02', stage: 'plan' }];
    expect(refreshBatchState(input({ ...base, executions: later }))?.state).toBe('continuing');
    expect(refreshBatchState(input({ state: 'recorded-waiting', executions: later }))?.state).toBe('continuing');
  });

  it('ignores another branch executing while this stage did not continue', () => {
    const other = [{ id: '0001-plan--attempt-01', stage: 'plan' }, { id: '0002-test--attempt-01', stage: 'test' }];
    expect(refreshBatchState(input({ state: 'recorded', executions: other }))?.state).toBe('recorded-waiting');
  });

  it('does not move a submission in flight or uncertain', () => {
    expect(refreshBatchState(input({ state: 'sending', current: [] }))).toBeNull();
    expect(refreshBatchState(input({ state: 'unconfirmed', current: [] }))).toBeNull();
  });
});

describe('canContinueRecorded', () => {
  const recorded = (overrides: Partial<BatchStateInput> = {}): BatchStateInput =>
    input({ state: 'recorded-waiting', current: [], history: [answered], ...overrides });

  it('is true while the answers are recorded and the stage has not continued', () => {
    expect(canContinueRecorded(recorded())).toBe(true);
  });

  it('is false once the stage continued', () => {
    const later = [
      { id: '0001-plan--attempt-01', stage: 'plan' },
      { id: '0002-plan--attempt-02', stage: 'plan' },
    ];
    expect(canContinueRecorded(recorded({ executions: later }))).toBe(false);
  });

  it('is false when a record of a larger batch is lost, though the surviving ones are answered', () => {
    const second = questionItem('2', { ...pending, question: 'Second?' });
    const batch = [pending, second];
    const whole = (history: ReturnType<typeof questionEntry>[]): BatchStateInput =>
      recorded({ fingerprint: batchFingerprint(batch), history });
    const entries = batch.map((item) => questionEntry(item, { status: 'answered', answer: { selected: ['A'], text: null } }));
    expect(canContinueRecorded(whole(entries))).toBe(true);
    expect(canContinueRecorded(whole(entries.slice(0, 1)))).toBe(false);
    expect(canContinueRecorded(whole(entries.slice(1)))).toBe(false);
  });

  it('is false when the records are missing, unreadable, pending or for another batch', () => {
    expect(canContinueRecorded(recorded({ history: null }))).toBe(false);
    expect(canContinueRecorded(recorded({ history: [] }))).toBe(false);
    expect(canContinueRecorded(recorded({ history: [{ ...answered, status: 'pending' }] }))).toBe(false);
    const other = questionEntry({ ...pending, execution_id: '0009-x--attempt-01' }, { status: 'answered', answer: { selected: ['A'], text: null } });
    expect(canContinueRecorded(recorded({ history: [other] }))).toBe(false);
  });
});
