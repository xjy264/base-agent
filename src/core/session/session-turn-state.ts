import { ResponseItemSchema, type ResponseItem } from '../../protocol/protocol';
import type { CoreSessionSnapshot } from './session-snapshot';
import type { BaseAgentRolloutLine } from './session-rollout';

export type ActiveTurnRecord = {
  turnId: string;
  abortController: AbortController;
  cancelled: boolean;
  cancellationSubmissionId?: string;
};

export type ActiveTurnFinishWaiter = {
  turnId: string;
  resolve: () => void;
};

export function hasActiveTurn(
  activeTurns: Map<string, ActiveTurnRecord>,
  sessionId: string,
): boolean {
  return activeTurns.has(sessionId);
}

export function getActiveTurn(
  activeTurns: Map<string, ActiveTurnRecord>,
  sessionId: string,
): { turnId: string; cancelled: boolean } | undefined {
  const activeTurn = activeTurns.get(sessionId);
  if (activeTurn === undefined) {
    return undefined;
  }
  return {
    turnId: activeTurn.turnId,
    cancelled: activeTurn.cancelled,
  };
}

export function waitForTurnToFinish(
  activeTurns: Map<string, ActiveTurnRecord>,
  activeTurnFinishWaiters: Map<string, ActiveTurnFinishWaiter[]>,
  sessionId: string,
  turnId: string,
): Promise<void> {
  const activeTurn = activeTurns.get(sessionId);
  if (activeTurn?.turnId !== turnId) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const waiters = activeTurnFinishWaiters.get(sessionId) ?? [];
    waiters.push({ turnId, resolve });
    activeTurnFinishWaiters.set(sessionId, waiters);
  });
}

export function tryBeginTurn(
  session: CoreSessionSnapshot,
  activeTurns: Map<string, ActiveTurnRecord>,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  sessionId: string,
  turnId: string,
): { status: 'started' } | { status: 'active'; activeTurnId: string } {
  if (session.activeTurnId !== undefined) {
    return { status: 'active', activeTurnId: session.activeTurnId };
  }

  session.activeTurnId = turnId;
  activeTurns.set(sessionId, {
    turnId,
    abortController: new AbortController(),
    cancelled: false,
  });
  recordRolloutLine({ type: 'turn_began', sessionId, turnId });
  recordRolloutLine({
    type: 'turn_context',
    sessionId,
    turnId,
    approvalPolicy: session.approvalPolicy,
    permissionPresetId: session.permissionPresetId,
    modelSlug: session.modelSlug,
    reasoningEffort: session.reasoningEffort,
    historyVersion: session.historyVersion,
    contextWindowId: session.contextWindowId,
    ...(session.previousContextWindowId === undefined
      ? {}
      : { previousContextWindowId: session.previousContextWindowId }),
    ...(session.worldStateBaselineId === undefined
      ? {}
      : { worldStateBaselineId: session.worldStateBaselineId }),
  });
  return { status: 'started' };
}

export function finishTurn(
  session: CoreSessionSnapshot,
  activeTurns: Map<string, ActiveTurnRecord>,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  clearPendingToolApprovalWaiter: (input: {
    sessionId: string;
    turnId?: string;
    approvalRequestId?: string;
  }) => void,
  sessionId: string,
  turnId: string,
): void {
  if (session.activeTurnId === turnId) {
    delete session.activeTurnId;
  }
  const activeTurn = activeTurns.get(sessionId);
  if (activeTurn?.turnId === turnId) {
    activeTurns.delete(sessionId);
  }
  clearPendingToolApprovalWaiter({ sessionId, turnId });
  recordRolloutLine({ type: 'turn_finished', sessionId, turnId });
}

export function abortActiveTurn(
  activeTurns: Map<string, ActiveTurnRecord>,
  sessionId: string,
  cancellationSubmissionId?: string,
): { status: 'idle' } | { status: 'cancelled'; turnId: string } {
  const activeTurn = activeTurns.get(sessionId);
  if (activeTurn === undefined) {
    return { status: 'idle' };
  }

  activeTurn.cancelled = true;
  if (cancellationSubmissionId !== undefined) {
    activeTurn.cancellationSubmissionId = cancellationSubmissionId;
  }
  activeTurn.abortController.abort();
  return { status: 'cancelled', turnId: activeTurn.turnId };
}

export function abortSignalForTurn(
  activeTurns: Map<string, ActiveTurnRecord>,
  sessionId: string,
  turnId: string,
): AbortSignal | undefined {
  const activeTurn = activeTurns.get(sessionId);
  if (activeTurn?.turnId !== turnId) {
    return undefined;
  }
  return activeTurn.abortController.signal;
}

export function isTurnCancelled(
  activeTurns: Map<string, ActiveTurnRecord>,
  sessionId: string,
  turnId: string,
): boolean {
  const activeTurn = activeTurns.get(sessionId);
  return activeTurn?.turnId === turnId && activeTurn.cancelled;
}

export function cancellationSubmissionIdForTurn(
  activeTurns: Map<string, ActiveTurnRecord>,
  sessionId: string,
  turnId: string,
): string | undefined {
  const activeTurn = activeTurns.get(sessionId);
  if (activeTurn?.turnId !== turnId) {
    return undefined;
  }
  return activeTurn.cancellationSubmissionId;
}

export function enqueuePendingInput(
  session: CoreSessionSnapshot,
  activeTurns: Map<string, ActiveTurnRecord>,
  recordPendingInputs: (session: CoreSessionSnapshot) => void,
  input: {
    sessionId: string;
    expectedTurnId?: string;
    item: ResponseItem;
  },
):
  | { status: 'accepted'; turnId: string }
  | { status: 'queued' }
  | { status: 'turn_mismatch'; actualTurnId?: string } {
  const parsedItem = ResponseItemSchema.parse(input.item);
  const activeTurn = activeTurns.get(input.sessionId);
  if (activeTurn === undefined) {
    if (input.expectedTurnId !== undefined) {
      return { status: 'turn_mismatch' };
    }
    session.pendingUserInputs.push(parsedItem);
    recordPendingInputs(session);
    return { status: 'queued' };
  }
  if (
    input.expectedTurnId !== undefined &&
    input.expectedTurnId !== activeTurn.turnId
  ) {
    return {
      status: 'turn_mismatch',
      actualTurnId: activeTurn.turnId,
    };
  }

  session.pendingUserInputs.push(parsedItem);
  recordPendingInputs(session);
  return {
    status: 'accepted',
    turnId: activeTurn.turnId,
  };
}

export function hasPendingInputForTurn(
  activeTurns: Map<string, ActiveTurnRecord>,
  sessions: Map<string, CoreSessionSnapshot>,
  sessionId: string,
  turnId: string,
): boolean {
  const activeTurn = activeTurns.get(sessionId);
  const session = sessions.get(sessionId);
  return (
    activeTurn?.turnId === turnId &&
    session !== undefined &&
    session.pendingUserInputs.length > 0
  );
}

export function drainPendingInputForTurn(
  session: CoreSessionSnapshot,
  activeTurns: Map<string, ActiveTurnRecord>,
  recordPendingInputs: (session: CoreSessionSnapshot) => void,
  sessionId: string,
  turnId: string,
): ResponseItem[] {
  const activeTurn = activeTurns.get(sessionId);
  if (activeTurn?.turnId !== turnId) {
    return [];
  }
  const drained = session.pendingUserInputs.splice(0);
  recordPendingInputs(session);

  return drained;
}

export function resolveActiveTurnFinishWaiters(
  activeTurnFinishWaiters: Map<string, ActiveTurnFinishWaiter[]>,
  sessionId: string,
  turnId: string,
): void {
  const waiters = activeTurnFinishWaiters.get(sessionId);
  if (waiters === undefined) {
    return;
  }

  const remaining: ActiveTurnFinishWaiter[] = [];
  for (const waiter of waiters) {
    if (waiter.turnId === turnId) {
      waiter.resolve();
    } else {
      remaining.push(waiter);
    }
  }

  if (remaining.length === 0) {
    activeTurnFinishWaiters.delete(sessionId);
  } else {
    activeTurnFinishWaiters.set(sessionId, remaining);
  }
}
