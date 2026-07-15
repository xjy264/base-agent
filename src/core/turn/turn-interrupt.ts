import {
  createBaseAgentOpSubmittedEvent,
  type BaseAgentCancelRunOp,
  type BaseAgentInterruptOp,
} from '../../protocol/protocol';
import type { CoreSessionStore } from '../session/session-store';
import type { CoreSubmission } from '../queue/submission-queue';
import {
  opSubmittedTraceFields,
  submissionRelayCorrelation,
} from './turn-submission';
import type { CancelRunResult } from './turn-session';

export type InterruptDispatchDeps = {
  sessions: CoreSessionStore;
  cancelRun: (input: unknown) => CancelRunResult;
};

export type InterruptOp = BaseAgentInterruptOp | BaseAgentCancelRunOp;

export function dispatchInterruptOp(
  deps: InterruptDispatchDeps,
  submission: CoreSubmission,
  op: InterruptOp,
): void {
  const traceFields = opSubmittedTraceFields(submission);
  deps.sessions.getOrCreateSession(op.sessionId);
  deps.sessions.appendEvents({
    sessionId: op.sessionId,
    events: [],
    ...submissionRelayCorrelation(submission),
    protocolEvents: [
      createBaseAgentOpSubmittedEvent({
        submissionId: submission.id,
        opType: op.type,
        sessionId: op.sessionId,
        interruptStatus: interruptStatusForSession(deps, op.sessionId),
        ...traceFields,
      }),
    ],
  });
  deps.cancelRun({
    sessionId: op.sessionId,
    submissionId: submission.id,
  });
}

function interruptStatusForSession(
  deps: InterruptDispatchDeps,
  sessionId: string,
): 'idle' | 'cancelled' {
  return deps.sessions.hasActiveTurn(sessionId) ? 'cancelled' : 'idle';
}
