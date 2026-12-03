import { describe, expect, it } from 'vitest';

import { parseConfigMessage } from './configIntent';

const HASH = 'a'.repeat(64);

describe('parseConfigMessage', () => {
  it('accepts a closed set that names a tab and never a path', () => {
    expect(parseConfigMessage({ type: 'reload', tab: 'local' })).toEqual({ type: 'reload', tab: 'local' });
    expect(parseConfigMessage({ type: 'selectTab', tab: 'local' })).toBeNull();
    expect(parseConfigMessage({ type: 'openFile', tab: 'project', path: '/etc/passwd' })).toEqual({ type: 'openFile', tab: 'project' });
    expect(parseConfigMessage({ type: 'openFile', tab: '../x' })).toBeNull();
    for (const type of ['reveal', 'revealInExplorerView', 'copyFile', 'copyPath', 'copyRelativePath']) {
      expect(parseConfigMessage({ type, tab: 'local', path: '/etc/passwd' })).toEqual({ type, tab: 'local' });
    }
    expect(parseConfigMessage({ type: 'run', tab: 'project' })).toBeNull();
  });

  it('requires a valid save intent', () => {
    const form = { agents: [] };
    expect(parseConfigMessage({ type: 'saveForm', tab: 'local', form, base: { kind: 'create' } })).toEqual({
      type: 'saveForm', tab: 'local', form, base: { kind: 'create' },
    });
    expect(parseConfigMessage({ type: 'saveForm', tab: 'local', form, base: { kind: 'replace', hash: HASH } })).not.toBeNull();
    for (const base of [undefined, {}, { kind: 'replace' }, { kind: 'replace', hash: 'abc' }, { kind: 'other' }]) {
      expect(parseConfigMessage({ type: 'saveForm', tab: 'local', form, base })).toBeNull();
    }
    expect(parseConfigMessage({ type: 'saveForm', tab: 'local', form: [], base: { kind: 'create' } })).toBeNull();
  });
});
