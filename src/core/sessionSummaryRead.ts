import { SUMMARIZER_PLUGIN_ID } from './paths';

/** `session show <id> --json --summary`: the only CLI call that returns the stored summary text (CLI 0.11.0). */
export function summaryArgs(sessionId: string): string[] {
  return ['session', 'show', sessionId, '--json', '--summary'];
}

/** The outcome of one summary read: nothing to show, or the facts the Overview needs. */
export type SummaryRead =
  | { kind: 'none' }
  | { kind: 'ok'; text: string; stale: boolean; pluginEnabled: boolean | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether the summarizer is enabled, from the snapshot's `plugins` field. `false` only on definite evidence: a
 * readable live config and a fully well-formed active list without an enabled summarizer. Otherwise `null`.
 */
function pluginEnabledOf(plugins: unknown): boolean | null {
  if (!isRecord(plugins) || plugins.live_unavailable !== null) return null;
  const { active } = plugins;
  if (!Array.isArray(active)) return null;
  let isEnabled = false;
  for (const row of active as unknown[]) {
    if (!isRecord(row) || typeof row.id !== 'string' || typeof row.enabled !== 'boolean') return null;
    if (row.id === SUMMARIZER_PLUGIN_ID && row.enabled) isEnabled = true;
  }
  return isEnabled;
}

/** Read the parsed `show --json --summary` output. Nothing but `text`, `stale` and `pluginEnabled` leaves. */
export function parseSummaryOutput(value: unknown): SummaryRead {
  if (!isRecord(value)) return { kind: 'none' };
  const { summary } = value;
  if (!isRecord(summary) || typeof summary.text !== 'string' || typeof summary.stale !== 'boolean') {
    return { kind: 'none' };
  }
  return { kind: 'ok', text: summary.text, stale: summary.stale, pluginEnabled: pluginEnabledOf(value.plugins) };
}

const MARKER = /^<!--\s*migent-summary\b[^>]*-->\r?\n?/;

/**
 * The text of `plugins/summarizer/summary.md` as the CLI returns it: without the leading `migent-summary` marker
 * comment. Used for the instant first paint; the CLI read then supplies `stale` and `pluginEnabled`.
 */
export function summaryFileText(content: string): string | null {
  const text = content.replace(MARKER, '');
  return text.trim() === '' ? null : text;
}
