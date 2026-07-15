import type { ResponseItem } from '../../protocol/protocol';
import { createUuidV7 } from '../../protocol/uuid-v7';
import type { TurnReferenceContext } from '../instructions/reference-context';

export type ContextManagerState = {
  historyVersion: number;
  contextWindowId: string;
  previousContextWindowId?: string;
  referenceContextBaseline?: TurnReferenceContext;
  worldStateBaselineId?: string;
};

export function createInitialContextManagerState(): ContextManagerState {
  return {
    historyVersion: 0,
    contextWindowId: createUuidV7(),
  };
}

export function applyAtomicCompaction(input: {
  state: ContextManagerState;
  storedHistory: ResponseItem[];
  activeTurnTail: ResponseItem[];
  compactedHistory: ResponseItem[];
}): {
  state: ContextManagerState;
  history: ResponseItem[];
  consumedTurnTailCount: number;
} {
  return {
    state: {
      ...input.state,
      previousContextWindowId: input.state.contextWindowId,
      contextWindowId: createUuidV7(),
      historyVersion: input.state.historyVersion + 1,
    },
    history: [...input.compactedHistory],
    consumedTurnTailCount: input.activeTurnTail.length,
  };
}

export function countCurrentUserMessages(items: ResponseItem[]): number {
  return items.filter((item) => item.type === 'message' && item.role === 'user')
    .length;
}
