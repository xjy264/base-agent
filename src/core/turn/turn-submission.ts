import {
  createBaseAgentOpDispatchFailedEvent,
  type BaseAgentOp,
} from '../../protocol/protocol';
import type { CoreSessionStore } from '../session/session-store';
import type {
  CoreSubmission,
  CoreSubmissionDispatchFailure,
} from '../queue/submission-queue';

export type TurnSubmissionDeps = {
  sessions: CoreSessionStore;
};

export function sessionIdFromBaseAgentOp(op: BaseAgentOp): string | undefined {
  switch (op.type) {
    case 'create_session':
    case 'shutdown':
      return undefined;
    default:
      return op.sessionId;
  }
}

export function recordSubmissionDispatchFailure(
  deps: TurnSubmissionDeps,
  failure: CoreSubmissionDispatchFailure,
): void {
  const sessionId = sessionIdFromBaseAgentOp(failure.submission.op);
  if (sessionId === undefined) {
    return;
  }

  deps.sessions.getOrCreateSession(sessionId);
  deps.sessions.appendEvents({
    sessionId,
    events: [],
    ...submissionRelayCorrelation(failure.submission),
    protocolEvents: [
      createBaseAgentOpDispatchFailedEvent({
        submissionId: failure.submission.id,
        opType: failure.submission.op.type,
        sessionId,
        message: dispatchFailureMessage(failure.error),
        ...(failure.submission.trace === undefined
          ? {}
          : { trace: failure.submission.trace }),
      }),
    ],
  });
}

function dispatchFailureMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function opSubmittedTraceFields(submission: CoreSubmission): {
  trace?: string;
} {
  return submission.trace === undefined ? {} : { trace: submission.trace };
}

export function submissionRelayCorrelation(submission: CoreSubmission): {
  traceId?: string;
  traceState?: string;
} {
  const traceId = traceIdFromTraceparent(submission.trace);
  return {
    ...(traceId === undefined ? {} : { traceId }),
    ...(submission.traceState === undefined
      ? {}
      : { traceState: submission.traceState }),
  };
}

export function traceIdFromTraceparent(
  traceparent: string | undefined,
): string | undefined {
  if (traceparent === undefined) return undefined;
  const match = /^[\da-f]{2}-([\da-f]{32})-[\da-f]{16}-[\da-f]{2}$/i.exec(
    traceparent.trim(),
  );
  return match?.[1]?.toLowerCase();
}
