import { describe, expect, it } from 'vitest';

import type { AuthoringDiagnostic } from '../../core/authoring';
import { foldRelatedWarnings } from '../authoringSave';

function diagnostic(severity: 'error' | 'warning', draft: boolean | undefined, code = 'unknown-downstream'): AuthoringDiagnostic {
  return { severity, code, message: `${severity} ${code}`, path: '', ...(draft === undefined ? {} : { draft }) };
}

describe('foldRelatedWarnings', () => {
  it('drops a warning about another file when the draft has an error with the same code', () => {
    const error = diagnostic('error', true);
    expect(foldRelatedWarnings([diagnostic('warning', false), error, diagnostic('warning', false)])).toEqual([error]);
  });

  it('keeps warnings of another code, of the draft itself, or with no draft flag', () => {
    const list = [
      diagnostic('error', true),
      diagnostic('warning', false, 'other-code'),
      diagnostic('warning', true),
      diagnostic('warning', undefined),
    ];
    expect(foldRelatedWarnings(list)).toEqual(list);
  });

  it('keeps every warning when the draft has no error', () => {
    const list = [diagnostic('warning', false), diagnostic('warning', false)];
    expect(foldRelatedWarnings(list)).toEqual(list);
  });

  it('joins warnings about other files that share a code and the text after the workflow name', () => {
    const named = (name: string, rest = 'downstream workflow design is not in .migent/workflows.'): AuthoringDiagnostic => ({
      ...diagnostic('warning', false),
      message: `${name}: ${rest}`,
    });
    const other = named('plan', 'something else.');
    expect(foldRelatedWarnings([named('issue'), other, named('product')]).map((item) => item.message)).toEqual([
      'issue, product: downstream workflow design is not in .migent/workflows.',
      'plan: something else.',
    ]);
    expect(foldRelatedWarnings([named('issue')])).toEqual([named('issue')]);
    expect(foldRelatedWarnings([named('issue'), named('issue')])).toEqual([named('issue')]);
  });
});
