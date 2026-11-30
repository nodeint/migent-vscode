import type {
  AuthoringEnvelope,
  Diagnostic,
  DoctorReport,
  GetClient,
  GetModel,
  GetNativeOption,
  PrepareResult,
  SessionEvent,
  SessionSnapshot,
  SessionSummaryField,
  Static,
} from '@nodeint/migent-contracts';
import { describe, expect, it } from 'vitest';

import type { AuthoringDiagnostic, AuthoringResult } from './authoring';
import type { Expect, Same } from './contractDraft';
import type { ClientChoice, DoctorCheck, parsePrepared } from './controlArgs';
import type { EventEntry } from './eventTail';
import type { EXCLUDED_EXECUTION_KEYS, SanitizedExecution } from './metrics';
import { parseSummaryOutput } from './sessionSummaryRead';

type SnapshotPlugins = NonNullable<Static<typeof SessionSnapshot>['plugins']>;
type Prepared = NonNullable<ReturnType<typeof parsePrepared>>;

/**
 * Compile-time only: each local result type reuses the contract's field type, so a contract change to a field the
 * extension forwards (for example `GetModel.name` becoming a number) fails `pnpm typecheck` at the parser that
 * produces it, and here.
 */
export type ForwardedFieldsMatchContract = [
  Expect<Same<ClientChoice['id'], Static<typeof GetClient>['name']>>,
  Expect<Same<ClientChoice['models'][number], Static<typeof GetModel>['name']>>,
  Expect<Same<NonNullable<ClientChoice['optionKeys']>[number], Static<typeof GetNativeOption>['name']>>,
  Expect<Same<Prepared['sessionId'], Static<typeof PrepareResult>['session_id']>>,
  Expect<Same<Prepared['taskPath'], Static<typeof PrepareResult>['task_path']>>,
  Expect<Same<DoctorCheck['name'], DoctorReport['checks'][number]['name']>>,
  Expect<Same<DoctorCheck['problems'], DoctorReport['checks'][number]['problems']>>,
  Expect<Same<AuthoringDiagnostic['severity'], Diagnostic['severity']>>,
  Expect<Same<AuthoringDiagnostic['message'], Diagnostic['message']>>,
  Expect<Same<AuthoringResult['valid'], AuthoringEnvelope['valid']>>,
  Expect<Same<AuthoringResult['currentHash'], NonNullable<AuthoringEnvelope['current_hash']> | null>>,
  // Compared only (never forwarded): controlArgs.ts types its comparison constants from these fields too.
  Expect<Same<Static<typeof GetClient>['available'], boolean>>,
  Expect<Same<Static<typeof GetModel>['default'], boolean>>,
  // Event line: an entry holds the contract's own `SessionEvent` (null for a raw line).
  Expect<Same<NonNullable<EventEntry['event']>, SessionEvent>>,
  // Metrics projection: no machine-specific execution key survives the sanitized type.
  Expect<Same<Extract<keyof SanitizedExecution, (typeof EXCLUDED_EXECUTION_KEYS)[number]>, never>>,
  // Summary read (CLI 0.11.0): the parser consumes these fields, so a contract change to their type must fail here.
  Expect<Same<Static<typeof SessionSummaryField>['stale'], boolean>>,
  Expect<Same<Static<typeof SessionSummaryField>['text'], string | undefined>>,
  Expect<Same<SnapshotPlugins['active'][number]['id'], string>>,
  Expect<Same<SnapshotPlugins['active'][number]['enabled'], boolean>>,
  Expect<Same<SnapshotPlugins['live_unavailable'], string | null>>,
];

describe('contract binding', () => {
  it('is checked by the compiler', () => {
    const probe: ForwardedFieldsMatchContract extends unknown[] ? true : false = true;
    expect(probe).toBe(true);
  });

  it('reads a contract-shaped summary snapshot', () => {
    const summary: Static<typeof SessionSummaryField> = { path: 'plugins/summarizer/summary.md', basis_seq: 4, stale: true, text: '# Done' };
    const plugins = { live_unavailable: null, active: [{ id: 'summarizer', version: '1.0.0', enabled: false, advisory: false }] };
    expect(parseSummaryOutput({ summary, plugins })).toEqual({ kind: 'ok', text: '# Done', stale: true, pluginEnabled: false });
  });
});
