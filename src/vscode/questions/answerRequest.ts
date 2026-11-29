import { manifestRole } from '../../core/manifest';
import type { SessionSnapshot } from '../../core/model';
import type { ReplyMap } from '../../core/questionAnswers';
import type { AnswerRequest } from '../answers';
import type { ProjectContext } from '../projects';
import { type BatchIdentity, batchKeyOf } from './entry';

/** What one submission is built from: the batch, the project, the reply and the manifest the caller judged. */
export interface RequestSource {
  identity: BatchIdentity;
  fingerprint: string;
  context: ProjectContext;
  reply: ReplyMap;
  manifest: SessionSnapshot['manifest'];
}

/**
 * The CLI target of one submission. The `--stage` argument comes from the manifest the caller judged (the snapshot
 * `refreshSession` returned under the hold), never from a later read of the cache, so a refresh listener cannot
 * change the arguments after validation.
 */
export function answerRequest(source: RequestSource): AnswerRequest {
  const { identity, fingerprint, context, reply, manifest } = source;
  return {
    context,
    sessionId: identity.sessionId,
    target: { stageId: identity.stageId, executionId: identity.executionId },
    reply,
    cliStage: manifestRole(manifest) === null ? identity.stageId : null,
    fingerprint,
    batchKey: batchKeyOf(identity),
  };
}
