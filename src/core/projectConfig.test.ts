import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readAutotitleEnabled, readProjectConfig } from './projectConfig';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function project(configText?: string): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'migent-vscode-cfg-'));
  dirs.push(root);
  mkdirSync(path.join(root, '.migent'));
  if (configText !== undefined) writeFileSync(path.join(root, '.migent', 'config.yaml'), configText);
  return root;
}

describe('readProjectConfig', () => {
  it('is missing when the file is absent, without creating it', () => {
    const root = project();
    expect(readProjectConfig(root)).toEqual({ state: 'missing', error: null, schemaVersion: null, roles: [], agents: [] });
    expect(() => readProjectConfig(root)).not.toThrow();
  });

  it('reads the raw schema version and the role and agent names', () => {
    const config = readProjectConfig(
      project('schema_version: 5\nroles:\n  planner: {}\n  reviewer: {}\nagents:\n  deep_reasoning: {}\n'),
    );
    expect(config.roles).toEqual(['planner', 'reviewer']);
    expect(config.agents).toEqual(['deep_reasoning']);
    expect(readProjectConfig(project('schema_version: 3\nroles: {}\n'))).toEqual({
      state: 'ok',
      error: null,
      schemaVersion: 3,
      roles: [],
      agents: [],
    });
    expect(readProjectConfig(project('roles: {}\n')).schemaVersion).toBeNull();
    expect(readProjectConfig(project('schema_version: "3"\n')).schemaVersion).toBeNull();
  });

  it('is invalid for unparsable YAML and for a non-mapping root', () => {
    const broken = readProjectConfig(project('a: [unclosed\n'));
    expect(broken.state).toBe('invalid');
    expect(broken.error).toBeTruthy();
    expect(readProjectConfig(project('- just\n- a list\n')).state).toBe('invalid');
  });

  it('is unreadable when the path cannot be read as a file', () => {
    const root = project();
    mkdirSync(path.join(root, '.migent', 'config.yaml'));
    expect(readProjectConfig(root).state).toBe('unreadable');
  });
});

describe('readAutotitleEnabled', () => {
  const local = (root: string, content: string): void => {
    writeFileSync(path.join(root, '.migent', 'config.local.yaml'), content);
  };

  it('is false without a config, without a plugins section and without the entry', () => {
    expect(readAutotitleEnabled(project())).toBe(false);
    expect(readAutotitleEnabled(project('schema_version: 1\n'))).toBe(false);
    expect(readAutotitleEnabled(project('plugins:\n  summarizer: {}\n'))).toBe(false);
  });

  it('is true for a project-only or local-only entry, with enabled defaulting to true', () => {
    expect(readAutotitleEnabled(project('plugins:\n  autotitle: {}\n'))).toBe(true);
    expect(readAutotitleEnabled(project('plugins:\n  autotitle:\n    enabled: true\n'))).toBe(true);
    const root = project();
    local(root, 'plugins:\n  autotitle:\n    enabled: true\n');
    expect(readAutotitleEnabled(root)).toBe(true);
  });

  it('lets the local layer disable the entry, and inherits enabled when the local entry omits it', () => {
    const root = project('plugins:\n  autotitle:\n    enabled: true\n');
    local(root, 'plugins:\n  autotitle:\n    enabled: false\n');
    expect(readAutotitleEnabled(root)).toBe(false);
    local(root, 'plugins:\n  autotitle: {}\n');
    expect(readAutotitleEnabled(root)).toBe(true);
    const disabled = project('plugins:\n  autotitle:\n    enabled: false\n');
    local(disabled, 'plugins:\n  autotitle: {}\n');
    expect(readAutotitleEnabled(disabled)).toBe(false);
  });

  it('is unknown when an existing file cannot be parsed or read', () => {
    expect(readAutotitleEnabled(project('a: [bad\n'))).toBeNull();
    const root = project('plugins:\n  autotitle: {}\n');
    local(root, 'a: [bad\n');
    expect(readAutotitleEnabled(root)).toBeNull();
    const unreadable = project();
    mkdirSync(path.join(unreadable, '.migent', 'config.yaml'));
    expect(readAutotitleEnabled(unreadable)).toBeNull();
  });

  it('treats a present non-mapping local override as invalid, and an omitted key as inheriting', () => {
    const root = project('plugins:\n  autotitle: {}\n');
    local(root, 'plugins: null\n');
    expect(readAutotitleEnabled(root)).toBeNull();
    local(root, 'plugins:\n  autotitle: null\n');
    expect(readAutotitleEnabled(root)).toBeNull();
    local(root, 'plugins:\n  summarizer: {}\n');
    expect(readAutotitleEnabled(root)).toBe(true);
    local(root, 'schema_version: 1\n');
    expect(readAutotitleEnabled(root)).toBe(true);
    local(root, 'plugins:\n  autotitle: {}\n');
    expect(readAutotitleEnabled(root)).toBe(true);
  });

  it('treats an existing file that is not a mapping as unknown', () => {
    const root = project('plugins:\n  autotitle: {}\n');
    local(root, '');
    expect(readAutotitleEnabled(root)).toBeNull();
    local(root, 'null\n');
    expect(readAutotitleEnabled(root)).toBeNull();
    local(root, '- a\n');
    expect(readAutotitleEnabled(root)).toBeNull();
    expect(readAutotitleEnabled(project(''))).toBeNull();
  });

  it('applies replacement at the plugins level before the autotitle level', () => {
    const root = project('plugins: null\n');
    expect(readAutotitleEnabled(root)).toBeNull();
    local(root, 'plugins: {}\n');
    expect(readAutotitleEnabled(root)).toBe(false);
    local(root, 'plugins:\n  autotitle: {}\n');
    expect(readAutotitleEnabled(root)).toBe(true);
    const later = project('plugins:\n  autotitle: {}\n');
    local(later, 'plugins: null\n');
    expect(readAutotitleEnabled(later)).toBeNull();
  });
});
