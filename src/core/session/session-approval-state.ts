import type { ApprovedToolApproval } from '../../protocol/protocol';
import type {
  CoreSessionSnapshot,
  ToolApprovalDecision,
} from './session-snapshot';

export type PendingToolApprovalWaiter = {
  sessionId: string;
  turnId: string;
  approvalRequestId: string;
  toolCallId: string;
  toolName: string;
  resolve: (decision: ToolApprovalDecision) => void;
};

export function findScopedApprovalIndex(
  approvals: ApprovedToolApproval[],
  approval: ApprovedToolApproval,
): number {
  return approvals.findIndex(
    (candidate) =>
      candidate.sessionId === approval.sessionId &&
      candidate.toolCallId === approval.toolCallId &&
      candidate.toolName === approval.toolName,
  );
}

export function toolApprovalWaiterMatches(
  waiter: PendingToolApprovalWaiter,
  decision: ToolApprovalDecision,
): boolean {
  if (waiter.sessionId !== decision.sessionId) {
    return false;
  }
  if (
    decision.approvalRequestId !== undefined &&
    waiter.approvalRequestId === decision.approvalRequestId
  ) {
    return true;
  }
  return (
    waiter.toolCallId === decision.toolCallId &&
    waiter.toolName === decision.toolName
  );
}

export function recordApprovedToolApproval(
  session: CoreSessionSnapshot,
  recordApprovals: (session: CoreSessionSnapshot) => void,
  approval: ApprovedToolApproval,
): void {
  const existingIndex = findScopedApprovalIndex(
    session.approvedToolApprovals,
    approval,
  );
  if (existingIndex === -1) {
    session.approvedToolApprovals.push(approval);
  } else {
    session.approvedToolApprovals[existingIndex] = approval;
  }
  recordApprovals(session);
}

export function recordDeniedToolApproval(
  session: CoreSessionSnapshot,
  recordApprovals: (session: CoreSessionSnapshot) => void,
  approval: ApprovedToolApproval,
): void {
  const existingIndex = findScopedApprovalIndex(
    session.deniedToolApprovals,
    approval,
  );
  if (existingIndex === -1) {
    session.deniedToolApprovals.push(approval);
  } else {
    session.deniedToolApprovals[existingIndex] = approval;
  }
  recordApprovals(session);
}

export function waitForToolApproval(
  pendingToolApprovalWaiters: PendingToolApprovalWaiter[],
  clearPendingToolApprovalWaiter: (input: {
    sessionId: string;
    turnId?: string;
    approvalRequestId?: string;
  }) => void,
  input: {
    sessionId: string;
    turnId: string;
    approvalRequestId: string;
    toolCallId: string;
    toolName: string;
  },
): Promise<ToolApprovalDecision> {
  return new Promise((resolve) => {
    clearPendingToolApprovalWaiter({
      sessionId: input.sessionId,
      turnId: input.turnId,
      approvalRequestId: input.approvalRequestId,
    });
    pendingToolApprovalWaiters.push({
      ...input,
      resolve,
    });
  });
}

export function resolveToolApprovalDecision(
  pendingToolApprovalWaiters: PendingToolApprovalWaiter[],
  decision: ToolApprovalDecision,
): boolean {
  const waiterIndex = pendingToolApprovalWaiters.findIndex((waiter) =>
    toolApprovalWaiterMatches(waiter, decision),
  );
  const waiter = pendingToolApprovalWaiters[waiterIndex];
  if (waiter === undefined) {
    return false;
  }
  pendingToolApprovalWaiters.splice(waiterIndex, 1);
  waiter.resolve(decision);
  return true;
}

export function resolvePendingToolApprovalsForSession(
  sessions: Map<string, CoreSessionSnapshot>,
  pendingToolApprovalWaiters: PendingToolApprovalWaiter[],
  recordApprovedToolApprovalFn: (approval: ApprovedToolApproval) => void,
  resolveToolApprovalDecisionFn: (decision: ToolApprovalDecision) => boolean,
  input: {
    sessionId: string;
    submissionId: string;
  },
): ToolApprovalDecision[] {
  const session = sessions.get(input.sessionId);
  if (session === undefined) {
    return [];
  }

  const waiters = pendingToolApprovalWaiters.filter(
    (waiter) => waiter.sessionId === input.sessionId,
  );
  const resolved: ToolApprovalDecision[] = [];
  for (const waiter of waiters) {
    const pending = session.threadState.pendingApprovals.find((approval) => {
      if (
        approval.approvalRequestId !== undefined &&
        approval.approvalRequestId === waiter.approvalRequestId
      ) {
        return true;
      }
      return (
        approval.toolCallId === waiter.toolCallId &&
        approval.toolName === waiter.toolName
      );
    });
    const gateKeys = pending?.gateKeys ?? [];
    const decision: ToolApprovalDecision = {
      submissionId: input.submissionId,
      sessionId: input.sessionId,
      gateKeys,
      decision: 'approved',
      approvalRequestId: waiter.approvalRequestId,
      toolCallId: waiter.toolCallId,
      toolName: waiter.toolName,
    };
    recordApprovedToolApprovalFn({
      sessionId: input.sessionId,
      toolCallId: waiter.toolCallId,
      toolName: waiter.toolName,
      gateKeys,
    });
    if (resolveToolApprovalDecisionFn(decision)) {
      resolved.push(decision);
    }
  }
  return resolved;
}

export function clearPendingToolApprovalWaiter(
  pendingToolApprovalWaiters: PendingToolApprovalWaiter[],
  input: {
    sessionId: string;
    turnId?: string;
    approvalRequestId?: string;
  },
): void {
  for (
    let index = pendingToolApprovalWaiters.length - 1;
    index >= 0;
    index -= 1
  ) {
    const waiter = pendingToolApprovalWaiters[index];
    if (waiter === undefined || waiter.sessionId !== input.sessionId) {
      continue;
    }
    if (input.turnId !== undefined && waiter.turnId !== input.turnId) {
      continue;
    }
    if (
      input.approvalRequestId !== undefined &&
      waiter.approvalRequestId !== input.approvalRequestId
    ) {
      continue;
    }
    pendingToolApprovalWaiters.splice(index, 1);
  }
}
