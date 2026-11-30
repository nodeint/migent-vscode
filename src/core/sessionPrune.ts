/** `migent session delete` filters and its JSON outcome. No `vscode` import. */

export interface PruneFilter {
  /** Positive integer and unit, for example `30d`. */
  olderThan: string;
  statuses: readonly string[];
}

/** Statuses the Clear command offers, all picked by default; running sessions are never deleted by the CLI. */
export const PRUNE_STATUSES = ['active', 'prepared', 'completed', 'blocked', 'question', 'expired', 'cancelled'] as const;

const DURATION = /^[1-9]\d*[mhdw]$/;

export function isDuration(value: string): boolean {
  return DURATION.test(value);
}

/** Arguments of a preview (`--dry-run`) or of the confirmed delete (`--yes`). */
export function pruneArgs(filter: PruneFilter, mode: 'preview' | 'delete'): string[] {
  return [
    'session',
    'delete',
    '--older-than',
    filter.olderThan,
    ...filter.statuses.flatMap((status) => ['--status', status]),
    mode === 'preview' ? '--dry-run' : '--yes',
    '--json',
  ];
}

export interface PruneOutcome {
  planned: number;
  deleted: number;
  failed: number;
  refused: number;
  totalBytes: number;
}

function count(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** The counts of the CLI's JSON object, or null when the output is not that object. */
export function parsePruneOutcome(value: unknown): PruneOutcome | null {
  if (typeof value !== 'object' || value === null) return null;
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  if (!Array.isArray(record.planned)) return null;
  return {
    planned: count(record.planned),
    deleted: count(record.deleted),
    failed: count(record.failed),
    refused: count(record.refused),
    totalBytes: typeof record.total_bytes === 'number' ? record.total_bytes : 0,
  };
}

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;

export function formatBytes(bytes: number): string {
  if (bytes < BYTES_PER_KB) return `${bytes} B`;
  if (bytes < BYTES_PER_MB) return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
  return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
}
