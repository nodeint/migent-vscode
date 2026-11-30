import { describe, expect, it } from 'vitest';

import { formatBytes, isDuration, parsePruneOutcome, pruneArgs } from './sessionPrune';

describe('pruneArgs', () => {
  const filter = { olderThan: '30d', statuses: ['completed', 'cancelled'] };

  it('previews with --dry-run and repeats --status', () => {
    expect(pruneArgs(filter, 'preview')).toEqual([
      'session', 'delete', '--older-than', '30d', '--status', 'completed', '--status', 'cancelled', '--dry-run', '--json',
    ]);
  });

  it('deletes with --yes and never --dry-run', () => {
    const args = pruneArgs(filter, 'delete');
    expect(args).toContain('--yes');
    expect(args).not.toContain('--dry-run');
  });
});

describe('isDuration', () => {
  it.each(['30d', '1w', '90m', '12h'])('accepts %s', (value) => {
    expect(isDuration(value)).toBe(true);
  });
  it.each(['', '0d', '-1d', '30', 'd', '1.5d', '30 d', '30y'])('rejects "%s"', (value) => {
    expect(isDuration(value)).toBe(false);
  });
});

describe('parsePruneOutcome', () => {
  it('counts each list and reads total_bytes', () => {
    expect(
      parsePruneOutcome({ planned: [{}, {}, {}], deleted: [{}, {}], failed: [{}], refused: [], total_bytes: 2048 }),
    ).toEqual({ planned: 3, deleted: 2, failed: 1, refused: 0, totalBytes: 2048 });
  });

  it('treats a dry run (no deleted list) as zero deleted', () => {
    expect(parsePruneOutcome({ planned: [{}], total_bytes: 5 })?.deleted).toBe(0);
  });

  it.each([null, 'x', 3, [], {}, { planned: 'no' }])('rejects %j', (value) => {
    expect(parsePruneOutcome(value)).toBeNull();
  });
});

describe('formatBytes', () => {
  it('scales B, KB and MB', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
