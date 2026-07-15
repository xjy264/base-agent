import {
  createBaseAgentHistoryCompactedEvent,
  ResponseItemSchema,
  type BaseAgentEvent,
  type ResponseItem,
  type ToolResult,
} from '../../protocol/protocol';
import { isCompactionSummaryMessage } from '../history/auto-compact';
import { pruneProtocolEventsForTurn } from '../diff/turn-diff-api';
import {
  prepareHistoryForPrompt,
  type PromptHistoryOptions,
} from '../history/history';
import { compactStoredHistory } from './stored-history';
import {
  rebuildThreadStateFromEvents,
  trackThreadStateEvent,
} from '../thread/thread-state';
import {
  applyAtomicCompaction,
  type ContextManagerState,
} from '../context/context-manager';
import type { CoreSessionSnapshot } from './session-snapshot';
import { filterHistoryItemsForRollout } from './rollout-persist-policy';
import type { BaseAgentRolloutLine } from './session-rollout';
import {
  appendSessionStreamEntries,
  type SessionStreamEntry,
} from './session-event-stream';
import { canonicalTurnItemsFromResponseItems } from '../../protocol/canonical-turn-items';

export function findLastUserMessageIndex(history: ResponseItem[]): number {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];
    if (
      item?.type === 'message' &&
      item.role === 'user' &&
      !isCompactionSummaryMessage(item.content)
    ) {
      return index;
    }
  }
  return -1;
}

export function latestUserMessageForRetry(
  session: CoreSessionSnapshot,
): { clientId: string; content: string } | undefined {
  const lastUserIndex = findLastUserMessageIndex(session.history);
  const lastUserMessage = session.history[lastUserIndex];
  if (lastUserMessage?.type !== 'message' || lastUserMessage.role !== 'user') {
    return undefined;
  }
  return lastUserMessage.clientId === undefined
    ? undefined
    : {
        clientId: lastUserMessage.clientId,
        content: lastUserMessage.content,
      };
}

export function pruneProtocolEventsForTurnInSession(
  session: CoreSessionSnapshot,
  input: {
    sessionId: string;
    turnId: string;
  },
): void {
  session.protocolEvents = pruneProtocolEventsForTurn(
    session.protocolEvents,
    input.turnId,
  );
  session.canonicalTurnItems = session.canonicalTurnItems.filter(
    (item) => item.turnId !== input.turnId,
  );
  session.threadState = rebuildThreadStateFromEvents(session.protocolEvents);
}

export function replaceLatestUserMessageForRetry(
  session: CoreSessionSnapshot,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  input: {
    sessionId: string;
    retryOfClientUserMessageId: string;
    item: ResponseItem;
  },
): { status: 'replaced' } | { status: 'not_found' | 'not_latest_user' } {
  const replacement = ResponseItemSchema.parse(input.item);
  if (replacement.type !== 'message' || replacement.role !== 'user') {
    return { status: 'not_found' };
  }

  const lastUserIndex = findLastUserMessageIndex(session.history);
  if (lastUserIndex === -1) {
    return { status: 'not_found' };
  }
  const lastUserMessage = session.history[lastUserIndex];
  if (
    lastUserMessage?.type !== 'message' ||
    lastUserMessage.role !== 'user' ||
    lastUserMessage.clientId !== input.retryOfClientUserMessageId
  ) {
    return { status: 'not_latest_user' };
  }

  const nextHistory = [...session.history.slice(0, lastUserIndex), replacement];
  session.history = nextHistory;
  session.transcriptHistory = replaceLatestUserMessageInHistory(
    session.transcriptHistory,
    input.retryOfClientUserMessageId,
    replacement,
  );
  session.pendingUserInputs = [];
  session.approvedToolApprovals = [];
  session.deniedToolApprovals = [];
  session.threadState.pendingApprovals = [];
  recordRolloutLine({
    type: 'history_replaced',
    sessionId: input.sessionId,
    history: session.history,
    approvedToolApprovals: session.approvedToolApprovals,
    deniedToolApprovals: session.deniedToolApprovals,
    pendingUserInputs: session.pendingUserInputs,
    canonicalTurnItems: session.canonicalTurnItems,
  });
  return { status: 'replaced' };
}

function contextManagerStateFromSession(
  session: CoreSessionSnapshot,
): ContextManagerState {
  return {
    historyVersion: session.historyVersion,
    contextWindowId: session.contextWindowId,
    ...(session.previousContextWindowId === undefined
      ? {}
      : { previousContextWindowId: session.previousContextWindowId }),
    ...(session.referenceContextBaseline === undefined
      ? {}
      : { referenceContextBaseline: session.referenceContextBaseline }),
    ...(session.worldStateBaselineId === undefined
      ? {}
      : { worldStateBaselineId: session.worldStateBaselineId }),
  };
}

export function replaceHistoryForAutoCompact(
  session: CoreSessionSnapshot,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  input: {
    sessionId: string;
    history: ResponseItem[];
    omittedItemCount: number;
    activeTurnTail?: ResponseItem[];
    tokenBudget?: {
      effectiveTokens: number;
      tokenSource: 'provider_total' | 'char_estimate';
      autoCompactTokenLimit: number;
    };
  },
): BaseAgentEvent {
  const compaction = applyAtomicCompaction({
    state: contextManagerStateFromSession(session),
    storedHistory: session.history,
    activeTurnTail: input.activeTurnTail ?? [],
    compactedHistory: input.history,
  });
  session.history = compaction.history;
  session.historyVersion = compaction.state.historyVersion;
  session.contextWindowId = compaction.state.contextWindowId;
  if (compaction.state.previousContextWindowId === undefined) {
    delete session.previousContextWindowId;
  } else {
    session.previousContextWindowId = compaction.state.previousContextWindowId;
  }
  const protocolEvent = createBaseAgentHistoryCompactedEvent({
    sessionId: input.sessionId,
    omittedItemCount: input.omittedItemCount,
    truncatedOutputCount: 0,
    retainedItemCount: session.history.length,
    compactionKind: 'auto_summary',
    ...(input.tokenBudget === undefined
      ? {}
      : { tokenBudget: input.tokenBudget }),
  });
  recordRolloutLine({
    type: 'history_compacted',
    sessionId: input.sessionId,
    historyVersion: session.historyVersion,
    contextWindowId: session.contextWindowId,
    ...(session.previousContextWindowId === undefined
      ? {}
      : { previousContextWindowId: session.previousContextWindowId }),
    ...(session.worldStateBaselineId === undefined
      ? {}
      : { worldStateBaselineId: session.worldStateBaselineId }),
    audit: {
      omittedItemCount: input.omittedItemCount,
      truncatedOutputCount: 0,
      retainedItemCount: session.history.length,
    },
    replacementHistory: session.history,
    history: session.history,
  });
  return protocolEvent;
}

function replaceLatestUserMessageInHistory(
  history: ResponseItem[],
  retryOfClientUserMessageId: string,
  replacement: ResponseItem,
): ResponseItem[] {
  const lastUserIndex = findLastUserMessageIndex(history);
  if (lastUserIndex === -1) {
    return history;
  }
  const lastUserMessage = history[lastUserIndex];
  if (
    lastUserMessage?.type !== 'message' ||
    lastUserMessage.role !== 'user' ||
    lastUserMessage.clientId !== retryOfClientUserMessageId
  ) {
    return history;
  }
  return [...history.slice(0, lastUserIndex), replacement];
}

export function appendHistory(
  session: CoreSessionSnapshot,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  maybeCompactStoredHistory: (
    session: CoreSessionSnapshot,
  ) => BaseAgentEvent | undefined,
  sessionId: string,
  items: ResponseItem[],
): BaseAgentEvent | undefined {
  if (items.length === 0) {
    return undefined;
  }
  session.history.push(...items);
  session.transcriptHistory.push(...items);
  recordRolloutLine({
    type: 'history_appended',
    sessionId,
    items: filterHistoryItemsForRollout(items),
  });
  return maybeCompactStoredHistory(session);
}

export function prepareSessionHistoryForPrompt(
  session: CoreSessionSnapshot,
  options: PromptHistoryOptions = {},
): ResponseItem[] {
  return prepareHistoryForPrompt(session.history, options);
}

export function appendEvents(
  session: CoreSessionSnapshot,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  input: {
    sessionId: string;
    events: import('../../protocol/protocol').ReactRuntimeEvent[];
    protocolEvents: BaseAgentEvent[];
    traceId?: string;
    traceState?: string;
  },
): SessionStreamEntry[] {
  session.events.push(...input.events);
  session.protocolEvents.push(...input.protocolEvents);
  for (const event of input.protocolEvents) {
    trackThreadStateEvent(session.threadState, event);
  }
  if (input.events.length === 0 && input.protocolEvents.length === 0) {
    return [];
  }
  const appendedEntries = appendSessionStreamEntries(
    session,
    input.events,
    input.protocolEvents,
    {
      ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
      ...(input.traceState === undefined
        ? {}
        : { traceState: input.traceState }),
    },
  );
  input.events.forEach((event, index) => {
    const entry = appendedEntries[index];
    if (entry === undefined) return;
    if (entry.recordedAt === undefined) {
      throw new Error('New relay entries require recordedAt.');
    }
    recordRolloutLine({
      type: 'relay_event',
      sessionId: input.sessionId,
      ...entry,
      recordedAt: entry.recordedAt,
      payload: event,
    });
  });
  input.protocolEvents.forEach((event, index) => {
    const entry = appendedEntries[input.events.length + index];
    if (entry === undefined) return;
    if (entry.recordedAt === undefined) {
      throw new Error('New relay entries require recordedAt.');
    }
    recordRolloutLine({
      type: 'relay_event',
      sessionId: input.sessionId,
      ...entry,
      recordedAt: entry.recordedAt,
      payload: event,
    });
  });
  return appendedEntries;
}

export function appendCanonicalTurnItems(
  session: CoreSessionSnapshot,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  input: {
    sessionId: string;
    turnId: string;
    items: ResponseItem[];
  },
): void {
  const canonicalItems = canonicalTurnItemsFromResponseItems(
    input.turnId,
    filterHistoryItemsForRollout(input.items),
    session.canonicalTurnItems.map((item) => item.itemId),
  );
  if (canonicalItems.length === 0) {
    return;
  }
  session.canonicalTurnItems.push(...canonicalItems);
  recordRolloutLine({
    type: 'canonical_items_appended',
    sessionId: input.sessionId,
    turnId: input.turnId,
    items: canonicalItems,
  });
}

export function appendTurn(
  session: CoreSessionSnapshot,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  appendHistoryFn: (sessionId: string, items: ResponseItem[]) => void,
  appendEventsFn: (input: {
    sessionId: string;
    events: import('../../protocol/protocol').ReactRuntimeEvent[];
    protocolEvents: BaseAgentEvent[];
  }) => void,
  sessionId: string,
  input: {
    turnId: string;
    history: ResponseItem[];
    events: import('../../protocol/protocol').ReactRuntimeEvent[];
    protocolEvents: BaseAgentEvent[];
    toolResults: ToolResult[];
  },
): CoreSessionSnapshot {
  appendCanonicalTurnItems(session, recordRolloutLine, {
    sessionId,
    turnId: input.turnId,
    items: input.history,
  });
  appendHistoryFn(sessionId, input.history);
  appendEventsFn({
    sessionId,
    events: input.events,
    protocolEvents: input.protocolEvents,
  });
  return session;
}

export function maybeCompactStoredHistory(
  session: CoreSessionSnapshot,
  recordRolloutLine: (line: BaseAgentRolloutLine) => void,
  options: {
    maxStoredHistoryItems?: number;
    maxStoredOutputChars?: number;
  },
): BaseAgentEvent | undefined {
  if (
    options.maxStoredHistoryItems === undefined &&
    options.maxStoredOutputChars === undefined
  ) {
    return undefined;
  }

  const compactionOptions: {
    maxItems?: number;
    maxOutputChars?: number;
  } = {};
  if (options.maxStoredHistoryItems !== undefined) {
    compactionOptions.maxItems = options.maxStoredHistoryItems;
  }
  if (options.maxStoredOutputChars !== undefined) {
    compactionOptions.maxOutputChars = options.maxStoredOutputChars;
  }
  const result = compactStoredHistory(session.history, compactionOptions);
  if (!result.audit.compactionPerformed) {
    return undefined;
  }

  session.history = result.history;
  const protocolEvent = createBaseAgentHistoryCompactedEvent({
    sessionId: session.sessionId,
    omittedItemCount: result.audit.omittedItemCount,
    truncatedOutputCount: result.audit.truncatedOutputCount,
    retainedItemCount: result.audit.retainedItemCount,
    compactionKind: 'stored_tail',
  });
  recordRolloutLine({
    type: 'history_compacted',
    sessionId: session.sessionId,
    audit: {
      omittedItemCount: result.audit.omittedItemCount,
      truncatedOutputCount: result.audit.truncatedOutputCount,
      retainedItemCount: result.audit.retainedItemCount,
    },
    replacementHistory: session.history,
    history: session.history,
  });
  return protocolEvent;
}
