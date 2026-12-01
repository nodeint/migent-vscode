import { describe, expect, it } from 'vitest';

import { parseSummaryOutput, summaryArgs, summaryFileText } from './sessionSummaryRead';

const summary = { path: 'p', basis_seq: 1, stale: false, text: '# Hi' };
const row = (id: string, enabled: boolean) => ({ id, version: '1', enabled, advisory: false });

describe('summaryArgs', () => {
  it('builds the host-owned argv', () => {
    expect(summaryArgs('s1')).toEqual(['session', 'show', 's1', '--json', '--summary']);
  });
});

describe('parseSummaryOutput', () => {
  it('gives none for null, absent or malformed summaries', () => {
    for (const value of [null, 'x', [], {}, { summary: null }, { summary: { stale: true } }, { summary: { text: 'a' } }, { summary: { text: 1, stale: true } }]) {
      expect(parseSummaryOutput(value)).toEqual({ kind: 'none' });
    }
  });

  it('passes text and stale through', () => {
    expect(parseSummaryOutput({ summary: { ...summary, stale: true } })).toMatchObject({ kind: 'ok', text: '# Hi', stale: true });
  });

  it('reports the plugin as enabled, disabled or unknown only on clear evidence', () => {
    const read = (plugins: unknown) => parseSummaryOutput({ summary, plugins });
    expect(read({ live_unavailable: null, active: [row('summarizer', true)] })).toMatchObject({ pluginEnabled: true });
    expect(read({ live_unavailable: null, active: [row('summarizer', false)] })).toMatchObject({ pluginEnabled: false });
    expect(read({ live_unavailable: null, active: [row('next', true)] })).toMatchObject({ pluginEnabled: false });
    expect(read({ live_unavailable: null, active: [] })).toMatchObject({ pluginEnabled: false });
    expect(read({ live_unavailable: 'bad', active: [] })).toMatchObject({ pluginEnabled: null });
    expect(read({ live_unavailable: null })).toMatchObject({ pluginEnabled: null });
    expect(read({ live_unavailable: null, active: 'x' })).toMatchObject({ pluginEnabled: null });
    expect(read({ live_unavailable: null, active: [{ id: 'a' }] })).toMatchObject({ pluginEnabled: null });
    expect(read(undefined)).toMatchObject({ pluginEnabled: null });
    expect(read('x')).toMatchObject({ pluginEnabled: null });
  });

  it('keeps nothing else', () => {
    expect(Object.keys(parseSummaryOutput({ summary, plugins: undefined, extra: 1 })).sort()).toEqual(['kind', 'pluginEnabled', 'stale', 'text']);
  });
});

describe('summaryFileText', () => {
  it('drops the marker comment line, as the CLI does', () => {
    expect(summaryFileText('<!-- migent-summary v1 basis_seq=34 -->\n# Hi\n')).toBe('# Hi\n');
    expect(summaryFileText('<!-- migent-summary v1 basis_seq=34 -->\r\n# Hi')).toBe('# Hi');
  });

  it('keeps text without a marker and rejects an empty file', () => {
    expect(summaryFileText('# Hi')).toBe('# Hi');
    expect(summaryFileText('<!-- migent-summary v1 basis_seq=1 -->\n  \n')).toBeNull();
    expect(summaryFileText('')).toBeNull();
  });
});
