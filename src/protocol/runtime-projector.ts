import type { BaseAgentEvent } from './base-agent-events';
import type { ReactRuntimeEvent, ReactTurnResult } from './react-turn';
import { addUnique, orderedUnique, removeValue } from './shared';

type BaseAgentTurnItemType = Extract<
  BaseAgentEvent,
  { type: 'item_started' }
>['itemType'];

type BaseAgentTurnItemCompletedStatus = Extract<
  BaseAgentEvent,
  { type: 'item_completed' }
>['status'];

export type BaseAgentRuntimeTurnItemState = {
  id: string;
  type: BaseAgentTurnItemType;
  status: 'in_progress' | BaseAgentTurnItemCompletedStatus;
  name?: string;
};

export type BaseAgentRuntimeTurnState = {
  sessionId?: string;
  turnId?: string;
  status:
    | 'idle'
    | 'in_progress'
    | 'completed'
    | 'blocked'
    | 'failed'
    | 'cancelled';
  items: Record<string, BaseAgentRuntimeTurnItemState>;
  activeItemIds: string[];
  completedItemIds: string[];
  blockedItemIds: string[];
  approvalRequiredItemIds: string[];
  failedItemIds: string[];
  pendingGateKeys: string[];
};

export function projectBaseAgentRuntimeTurnState(
  events: BaseAgentEvent[],
): BaseAgentRuntimeTurnState {
  const state: BaseAgentRuntimeTurnState = {
    status: 'idle',
    items: {},
    activeItemIds: [],
    completedItemIds: [],
    blockedItemIds: [],
    approvalRequiredItemIds: [],
    failedItemIds: [],
    pendingGateKeys: [],
  };

  for (const event of events) {
    switch (event.type) {
      case 'session_created':
        state.sessionId = event.sessionId;
        break;
      case 'op_submitted':
      case 'op_dispatch_failed':
        if (event.sessionId !== undefined) {
          state.sessionId = event.sessionId;
        }
        break;
      case 'turn_started':
        state.sessionId = event.sessionId;
        state.turnId = event.turnId;
        state.status = 'in_progress';
        break;
      case 'item_started':
        state.sessionId = event.sessionId;
        state.turnId = event.turnId;
        state.items[event.itemId] = {
          id: event.itemId,
          type: event.itemType,
          status: 'in_progress',
          ...(event.name === undefined ? {} : { name: event.name }),
        };
        state.activeItemIds = addUnique(state.activeItemIds, event.itemId);
        break;
      case 'item_completed':
        state.sessionId = event.sessionId;
        state.turnId = event.turnId;
        state.items[event.itemId] = {
          ...state.items[event.itemId],
          id: event.itemId,
          type: event.itemType,
          status: event.status,
          ...(event.name === undefined ? {} : { name: event.name }),
        };
        state.activeItemIds = removeValue(state.activeItemIds, event.itemId);
        if (event.status === 'completed') {
          state.completedItemIds = addUnique(
            state.completedItemIds,
            event.itemId,
          );
        }
        if (event.status === 'approval_required') {
          state.approvalRequiredItemIds = addUnique(
            state.approvalRequiredItemIds,
            event.itemId,
          );
          state.blockedItemIds = addUnique(state.blockedItemIds, event.itemId);
        }
        if (event.status === 'blocked') {
          state.blockedItemIds = addUnique(state.blockedItemIds, event.itemId);
        }
        if (event.status === 'failed') {
          state.failedItemIds = addUnique(state.failedItemIds, event.itemId);
        }
        break;
      case 'approval_required':
        state.sessionId = event.sessionId;
        state.pendingGateKeys = orderedUnique([
          ...state.pendingGateKeys,
          ...event.gateKeys,
        ]);
        break;
      case 'history_replaced':
        state.sessionId = event.sessionId;
        state.pendingGateKeys = [];
        state.approvalRequiredItemIds = [];
        state.blockedItemIds = [];
        break;
      case 'history_compacted':
        if (event.sessionId !== undefined) {
          state.sessionId = event.sessionId;
        }
        break;
      case 'tool_call':
        if (event.sessionId !== undefined) {
          state.sessionId = event.sessionId;
        }
        if (event.turnId !== undefined) {
          state.turnId = event.turnId;
        }
        break;
      case 'tool_result':
        if (event.sessionId !== undefined) {
          state.sessionId = event.sessionId;
        }
        if (event.turnId !== undefined) {
          state.turnId = event.turnId;
        }
        if (
          event.status === 'approval_required' &&
          event.requiredGateKeys !== undefined
        ) {
          state.pendingGateKeys = orderedUnique([
            ...state.pendingGateKeys,
            ...event.requiredGateKeys,
          ]);
        }
        break;
      case 'turn_completed':
        state.sessionId = event.sessionId;
        state.turnId = event.turnId;
        state.status = event.status;
        state.activeItemIds = [];
        break;
      case 'turn_failed':
        state.sessionId = event.sessionId;
        state.turnId = event.turnId;
        state.status = 'failed';
        state.activeItemIds = [];
        break;
      default:
        break;
    }
  }

  return {
    ...state,
    activeItemIds: orderedUnique(state.activeItemIds),
    completedItemIds: orderedUnique(state.completedItemIds),
    blockedItemIds: orderedUnique(state.blockedItemIds),
    approvalRequiredItemIds: orderedUnique(state.approvalRequiredItemIds),
    failedItemIds: orderedUnique(state.failedItemIds),
    pendingGateKeys: orderedUnique(state.pendingGateKeys),
  };
}

export type RuntimeStreamEvent =
  | ReactRuntimeEvent
  | BaseAgentEvent
  | { type: 'turn.result'; result: ReactTurnResult };
