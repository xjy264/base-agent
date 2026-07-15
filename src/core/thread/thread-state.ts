import type { ModelTokenUsage, BaseAgentEvent } from '../../protocol/protocol';

type ThreadItemEvent =
  | Extract<BaseAgentEvent, { type: 'item_started' }>
  | Extract<BaseAgentEvent, { type: 'item_completed' }>;

export type ProjectedThreadItem = {
  id: string;
  type: ThreadItemEvent['itemType'];
  status:
    | 'in_progress'
    | 'completed'
    | 'approval_required'
    | 'blocked'
    | 'failed'
    | 'cancelled';
  name?: string;
};

export type ProjectedThreadTurn = {
  sessionId: string;
  turnId: string;
  status: 'in_progress' | 'completed' | 'blocked' | 'failed' | 'cancelled';
  submissionId?: string;
  reason?: Extract<BaseAgentEvent, { type: 'turn_completed' }>['reason'];
  activeItemIds?: string[];
};

export type ProjectedPendingApproval = {
  source: 'approval_required' | 'tool_result';
  sessionId?: string;
  toolCallId?: string;
  toolName?: string;
  gateKeys: string[];
  approvalRequestId?: string;
  question?: string;
  summary?: string;
  actionLabel?: string;
  argumentsPreview?: Record<string, unknown>;
};

export type ProjectedPendingOp = {
  submissionId: string;
  opType: Extract<BaseAgentEvent, { type: 'op_submitted' }>['opType'];
  sessionId?: string;
  expectedTurnId?: string;
  gateKeys?: string[];
  approvalRequestId?: string;
  toolCallId?: string;
  toolName?: string;
  operation?: string;
  objectIds?: string[];
  clientUserMessageId?: string;
  decision?: 'approved' | 'denied';
};

export type ProjectedThreadState = {
  sessionId?: string;
  activeTurn?: ProjectedThreadTurn;
  terminalTurn?: ProjectedThreadTurn;
  items: Record<string, ProjectedThreadItem>;
  pendingApprovals: ProjectedPendingApproval[];
  pendingOps: ProjectedPendingOp[];
  pendingInterrupts: string[];
  turnTokenUsageByTurnId: Record<string, ModelTokenUsage>;
  lastTurnTokenUsage?: ModelTokenUsage;
};

type ItemType = ProjectedThreadItem['type'];
type ItemStatus = ProjectedThreadItem['status'];

export function createThreadState(): ProjectedThreadState {
  return {
    items: {},
    pendingApprovals: [],
    pendingOps: [],
    pendingInterrupts: [],
    turnTokenUsageByTurnId: {},
  };
}

export function rebuildThreadStateFromEvents(
  events: BaseAgentEvent[],
): ProjectedThreadState {
  const state = createThreadState();

  for (const event of events) {
    trackThreadStateEvent(state, event);
  }

  return state;
}

export function trackThreadStateEvent(
  state: ProjectedThreadState,
  event: BaseAgentEvent,
): void {
  switch (event.type) {
    case 'session_created':
      state.sessionId = event.sessionId;
      break;
    case 'op_submitted':
      if (event.sessionId !== undefined) {
        state.sessionId = event.sessionId;
      }
      state.pendingOps = appendUniquePendingOp(
        state.pendingOps,
        pendingOpFromEvent(event),
      );
      if (
        event.opType === 'interrupt' &&
        event.interruptStatus === 'idle' &&
        event.sessionId !== undefined
      ) {
        state.pendingInterrupts = orderedUnique([
          ...state.pendingInterrupts,
          event.submissionId,
        ]);
      }
      break;
    case 'op_dispatch_failed':
      if (event.sessionId !== undefined) {
        state.sessionId = event.sessionId;
      }
      break;
    case 'turn_started':
      state.sessionId = event.sessionId;
      state.pendingApprovals = [];
      state.activeTurn = {
        sessionId: event.sessionId,
        turnId: event.turnId,
        status: 'in_progress',
        activeItemIds: [],
      };
      break;
    case 'item_started':
      state.sessionId = event.sessionId;
      state.items[event.itemId] = itemFromEvent({
        id: event.itemId,
        type: event.itemType,
        status: 'in_progress',
        ...(event.name === undefined ? {} : { name: event.name }),
      });
      if (state.activeTurn?.turnId === event.turnId) {
        state.activeTurn.activeItemIds = orderedUnique([
          ...(state.activeTurn.activeItemIds ?? []),
          event.itemId,
        ]);
      }
      break;
    case 'item_completed':
      state.sessionId = event.sessionId;
      state.items[event.itemId] = itemFromEvent({
        id: event.itemId,
        type: event.itemType,
        status: event.status,
        ...(event.name === undefined ? {} : { name: event.name }),
      });
      if (state.activeTurn?.turnId === event.turnId) {
        state.activeTurn.activeItemIds = removeValue(
          state.activeTurn.activeItemIds ?? [],
          event.itemId,
        );
      }
      break;
    case 'approval_required': {
      const approvalRequestId =
        event.approvalRequest?.approvalRequestId ?? event.approvalRequestId;
      state.sessionId = event.sessionId;
      state.pendingApprovals = upsertPendingApproval(state.pendingApprovals, {
        source: 'approval_required',
        sessionId: event.sessionId,
        gateKeys: event.gateKeys,
        ...(approvalRequestId === undefined ? {} : { approvalRequestId }),
        ...(event.approvalRequest?.question === undefined
          ? {}
          : { question: event.approvalRequest.question }),
        ...(event.approvalRequest?.summary === undefined
          ? {}
          : { summary: event.approvalRequest.summary }),
        ...(event.approvalRequest?.actionLabel === undefined
          ? {}
          : { actionLabel: event.approvalRequest.actionLabel }),
        ...(event.approvalRequest?.argumentsPreview === undefined
          ? {}
          : {
              argumentsPreview: {
                ...event.approvalRequest.argumentsPreview,
              },
            }),
        ...(event.toolCallId === undefined
          ? {}
          : { toolCallId: event.toolCallId }),
        ...(event.toolName === undefined ? {} : { toolName: event.toolName }),
      });
      break;
    }
    case 'approval_resolved':
      state.sessionId = event.sessionId;
      state.pendingApprovals = removePendingApproval(state.pendingApprovals, {
        sessionId: event.sessionId,
        gateKeys: event.gateKeys,
        ...(event.approvalRequestId === undefined
          ? {}
          : { approvalRequestId: event.approvalRequestId }),
        ...(event.toolCallId === undefined
          ? {}
          : { toolCallId: event.toolCallId }),
        ...(event.toolName === undefined ? {} : { toolName: event.toolName }),
      });
      break;
    case 'tool_result':
      if (
        event.status === 'approval_required' &&
        event.requiredGateKeys !== undefined
      ) {
        state.pendingApprovals = upsertPendingApproval(state.pendingApprovals, {
          source: 'tool_result',
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          gateKeys: event.requiredGateKeys,
        });
      }
      break;
    case 'history_replaced':
      state.sessionId = event.sessionId;
      state.pendingApprovals = [];
      break;
    case 'history_compacted':
      state.sessionId = event.sessionId;
      break;
    case 'turn_token_usage':
      state.sessionId = event.sessionId;
      state.turnTokenUsageByTurnId = {
        ...state.turnTokenUsageByTurnId,
        [event.turnId]: event.turnUsage,
      };
      state.lastTurnTokenUsage = event.turnUsage;
      break;
    case 'turn_completed':
      state.sessionId = event.sessionId;
      if (state.activeTurn?.turnId === event.turnId) {
        delete state.activeTurn;
      }
      state.pendingApprovals = [];
      state.pendingInterrupts = [];
      state.terminalTurn = terminalTurnFromEvent({
        sessionId: event.sessionId,
        turnId: event.turnId,
        status: event.status,
        ...(event.submissionId === undefined
          ? {}
          : { submissionId: event.submissionId }),
        ...(event.reason === undefined ? {} : { reason: event.reason }),
      });
      break;
    case 'turn_failed':
      state.sessionId = event.sessionId;
      if (state.activeTurn?.turnId === event.turnId) {
        delete state.activeTurn;
      }
      state.pendingInterrupts = [];
      state.terminalTurn = terminalTurnFromEvent({
        sessionId: event.sessionId,
        turnId: event.turnId,
        status: 'failed',
        ...(event.submissionId === undefined
          ? {}
          : { submissionId: event.submissionId }),
      });
      break;
    default:
      break;
  }
}

export function cloneThreadState(
  state: ProjectedThreadState,
): ProjectedThreadState {
  return {
    ...(state.sessionId === undefined ? {} : { sessionId: state.sessionId }),
    ...(state.activeTurn === undefined
      ? {}
      : {
          activeTurn: {
            ...state.activeTurn,
            activeItemIds: [...(state.activeTurn.activeItemIds ?? [])],
          },
        }),
    ...(state.terminalTurn === undefined
      ? {}
      : { terminalTurn: { ...state.terminalTurn } }),
    items: Object.fromEntries(
      Object.entries(state.items).map(([id, item]) => [id, { ...item }]),
    ),
    pendingApprovals: state.pendingApprovals.map((approval) => ({
      ...approval,
      gateKeys: [...approval.gateKeys],
      ...(approval.argumentsPreview === undefined
        ? {}
        : { argumentsPreview: { ...approval.argumentsPreview } }),
    })),
    pendingOps: state.pendingOps.map((op) => ({
      ...op,
      ...(op.gateKeys === undefined ? {} : { gateKeys: [...op.gateKeys] }),
      ...(op.objectIds === undefined ? {} : { objectIds: [...op.objectIds] }),
    })),
    pendingInterrupts: [...state.pendingInterrupts],
    turnTokenUsageByTurnId: { ...state.turnTokenUsageByTurnId },
    ...(state.lastTurnTokenUsage === undefined
      ? {}
      : { lastTurnTokenUsage: { ...state.lastTurnTokenUsage } }),
  };
}

function itemFromEvent(input: {
  id: string;
  type: ItemType;
  status: ItemStatus;
  name?: string;
}): ProjectedThreadItem {
  return {
    id: input.id,
    type: input.type,
    status: input.status,
    ...(input.name === undefined ? {} : { name: input.name }),
  };
}

function terminalTurnFromEvent(input: {
  sessionId: string;
  turnId: string;
  status: ProjectedThreadTurn['status'];
  submissionId?: string;
  reason?: ProjectedThreadTurn['reason'];
}): ProjectedThreadTurn {
  return {
    sessionId: input.sessionId,
    turnId: input.turnId,
    status: input.status,
    ...(input.submissionId === undefined
      ? {}
      : { submissionId: input.submissionId }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  };
}

function pendingOpFromEvent(
  event: Extract<BaseAgentEvent, { type: 'op_submitted' }>,
): ProjectedPendingOp {
  return {
    submissionId: event.submissionId,
    opType: event.opType,
    ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
    ...(event.expectedTurnId === undefined
      ? {}
      : { expectedTurnId: event.expectedTurnId }),
    ...(event.clientUserMessageId === undefined
      ? {}
      : { clientUserMessageId: event.clientUserMessageId }),
    ...(event.gateKeys === undefined ? {} : { gateKeys: event.gateKeys }),
    ...(event.decision === undefined ? {} : { decision: event.decision }),
    ...(event.approvalRequestId === undefined
      ? {}
      : { approvalRequestId: event.approvalRequestId }),
    ...(event.toolCallId === undefined ? {} : { toolCallId: event.toolCallId }),
    ...(event.toolName === undefined ? {} : { toolName: event.toolName }),
    ...(event.operation === undefined ? {} : { operation: event.operation }),
    ...(event.objectIds === undefined ? {} : { objectIds: event.objectIds }),
  };
}

function appendUniquePendingOp(
  pendingOps: ProjectedPendingOp[],
  next: ProjectedPendingOp,
): ProjectedPendingOp[] {
  const withoutExisting = pendingOps.filter(
    (op) => op.submissionId !== next.submissionId,
  );
  return [...withoutExisting, next];
}

function upsertPendingApproval(
  approvals: ProjectedPendingApproval[],
  next: ProjectedPendingApproval,
): ProjectedPendingApproval[] {
  const existingIndex = approvals.findIndex((approval) =>
    approvalsMatch(approval, next),
  );
  if (existingIndex === -1) {
    return [
      ...approvals,
      {
        ...next,
        gateKeys: orderedUnique(next.gateKeys),
      },
    ];
  }

  const existing = approvals[existingIndex];
  if (existing === undefined) {
    return approvals;
  }
  const source: ProjectedPendingApproval['source'] =
    next.source === 'approval_required' ? next.source : existing.source;
  const sessionId = next.sessionId ?? existing.sessionId;
  const toolCallId = next.toolCallId ?? existing.toolCallId;
  const toolName = next.toolName ?? existing.toolName;
  const approvalRequestId =
    next.approvalRequestId ?? existing.approvalRequestId;
  const question = next.question ?? existing.question;
  const summary = next.summary ?? existing.summary;
  const actionLabel = next.actionLabel ?? existing.actionLabel;
  const argumentsPreview = next.argumentsPreview ?? existing.argumentsPreview;
  const merged = {
    source,
    gateKeys: orderedUnique([...existing.gateKeys, ...next.gateKeys]),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(toolCallId === undefined ? {} : { toolCallId }),
    ...(toolName === undefined ? {} : { toolName }),
    ...(approvalRequestId === undefined ? {} : { approvalRequestId }),
    ...(question === undefined ? {} : { question }),
    ...(summary === undefined ? {} : { summary }),
    ...(actionLabel === undefined ? {} : { actionLabel }),
    ...(argumentsPreview === undefined
      ? {}
      : { argumentsPreview: { ...argumentsPreview } }),
  };
  return [
    ...approvals.slice(0, existingIndex),
    merged,
    ...approvals.slice(existingIndex + 1),
  ];
}

function removePendingApproval(
  approvals: ProjectedPendingApproval[],
  resolved: {
    sessionId?: string;
    approvalRequestId?: string;
    toolCallId?: string;
    toolName?: string;
    gateKeys: string[];
  },
): ProjectedPendingApproval[] {
  return approvals.filter((approval) => !approvalsMatch(approval, resolved));
}

function approvalsMatch(
  left: ProjectedPendingApproval,
  right: {
    approvalRequestId?: string;
    toolCallId?: string;
    toolName?: string;
  },
): boolean {
  if (
    left.approvalRequestId !== undefined &&
    right.approvalRequestId !== undefined
  ) {
    return left.approvalRequestId === right.approvalRequestId;
  }
  if (left.toolCallId !== undefined && right.toolCallId !== undefined) {
    return left.toolCallId === right.toolCallId;
  }
  return left.toolName !== undefined && left.toolName === right.toolName;
}

function removeValue(values: string[], value: string): string[] {
  return values.filter((candidate) => candidate !== value);
}

function orderedUnique(values: string[]): string[] {
  return [...new Set(values)];
}
