import { readFileSync } from 'node:fs';

import type { ConfigLayer } from '@nodeint/migent-contracts';
import { parse } from 'yaml';

import { text as describe } from '../text';
import { wireOf } from './contractRead';
import { configLocalPath, configPath } from './paths';
import { isRecord } from './record';

export type ProjectConfigState = 'missing' | 'ok' | 'invalid' | 'unreadable';

export interface ProjectConfig {
  state: ProjectConfigState;
  /** Read or parse error text; null for `ok` and `missing`. */
  error: string | null;
  /** Raw `schema_version` when it is an integer; null when absent or not an integer. */
  schemaVersion: number | null;
  /** Role names declared under `roles`, for the workflow editor's suggestions. */
  roles: string[];
  /** Named agent keys declared under `agents`, for the workflow editor's suggestions. */
  agents: string[];
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : describe('states.unknownError');
}

/**
 * Read `.migent/config.yaml` for display only. No defaults are applied and nothing
 * is validated beyond "a YAML mapping"; the file is never created.
 */
export function readProjectConfig(projectRoot: string, scope: 'project' | 'local' = 'project'): ProjectConfig {
  let text: string;
  try {
    text = readFileSync(scope === 'project' ? configPath(projectRoot) : configLocalPath(projectRoot), 'utf8');
  } catch (error) {
    const code = isRecord(error) ? error.code : undefined;
    if (code === 'ENOENT') return { state: 'missing', error: null, schemaVersion: null, roles: [], agents: [] };
    return { state: 'unreadable', error: errorText(error), schemaVersion: null, roles: [], agents: [] };
  }
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch (error) {
    return { state: 'invalid', error: errorText(error), schemaVersion: null, roles: [], agents: [] };
  }
  if (!isRecord(parsed)) {
    return { state: 'invalid', error: describe('states.configFileNotMapping'), schemaVersion: null, roles: [], agents: [] };
  }
  const wire = wireOf<ConfigLayer>(parsed) ?? {};
  const version = wire.schema_version;
  return {
    state: 'ok',
    error: null,
    schemaVersion: typeof version === 'number' && Number.isInteger(version) ? version : null,
    roles: isRecord(wire.roles) ? Object.keys(wire.roles) : [],
    agents: isRecord(wire.agents) ? Object.keys(wire.agents) : [],
  };
}

type LayerRead =
  | { kind: 'missing' }
  | { kind: 'unreadable' }
  | { kind: 'ok'; plugins: unknown; isPluginsPresent: boolean };

function readAutotitleLayer(file: string): LayerRead {
  let content: string;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    return isRecord(error) && error.code === 'ENOENT' ? { kind: 'missing' } : { kind: 'unreadable' };
  }
  let parsed: unknown;
  try {
    parsed = parse(content);
  } catch {
    return { kind: 'unreadable' };
  }
  // The CLI requires a mapping, so an empty file, `null` or a scalar is as invalid as a parse error.
  if (!isRecord(parsed)) return { kind: 'unreadable' };
  return { kind: 'ok', plugins: parsed.plugins, isPluginsPresent: 'plugins' in parsed };
}

type Entry = { kind: 'none' } | { kind: 'invalid' } | { kind: 'entry'; enabled: unknown };

/** The effective autotitle entry after one more layer: omitted keys inherit, present non-mappings replace. */
function applyLayer(previous: { isPluginsInvalid: boolean; entry: Entry }, layer: LayerRead): typeof previous {
  if (layer.kind !== 'ok' || !layer.isPluginsPresent) return previous;
  if (!isRecord(layer.plugins)) return { isPluginsInvalid: true, entry: { kind: 'none' } };
  const base: Entry = previous.isPluginsInvalid ? { kind: 'none' } : previous.entry;
  if (!('autotitle' in layer.plugins)) return { isPluginsInvalid: false, entry: base };
  const { autotitle } = layer.plugins;
  if (!isRecord(autotitle)) return { isPluginsInvalid: false, entry: { kind: 'invalid' } };
  const inherited: unknown = base.kind === 'entry' ? base.enabled : undefined;
  return { isPluginsInvalid: false, entry: { kind: 'entry', enabled: 'enabled' in autotitle ? autotitle.enabled : inherited } };
}

/**
 * Whether the autotitle plugin is enabled for the project, read for display only. Layers apply in CLI order (the
 * local layer over the project layer) at the `plugins` level and then the `autotitle` level: an omitted key
 * inherits, a present non-mapping replaces what came before and is invalid, and `enabled` defaults to `true`.
 * Result: `true` for an enabled entry, `false` when the effective plugins have no entry or it is disabled, and
 * `null` when a file cannot be read, is not a mapping, or the effective configuration is invalid.
 */
export function readAutotitleEnabled(projectRoot: string): boolean | null {
  const layers = [readAutotitleLayer(configPath(projectRoot)), readAutotitleLayer(configLocalPath(projectRoot))];
  if (layers.some((layer) => layer.kind === 'unreadable')) return null;
  let state: { isPluginsInvalid: boolean; entry: Entry } = { isPluginsInvalid: false, entry: { kind: 'none' } };
  for (const layer of layers) state = applyLayer(state, layer);
  if (state.isPluginsInvalid || state.entry.kind === 'invalid') return null;
  return state.entry.kind === 'entry' && state.entry.enabled !== false;
}
