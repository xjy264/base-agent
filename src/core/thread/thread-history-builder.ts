import type {
  BaseAgentEvent,
  ReactRuntimeEvent,
  ResponseItem,
  MessagePhase,
} from '../../protocol/protocol';
import { isCompactionSummaryMessage } from '../history/auto-compact';
import type { CanonicalTurnItem } from '../../protocol/turn-items';

export type ThreadHistoryUserMessage = {
  kind: 'user_message';
  id: string;
  content: string;
  clientId?: string;
};

export type ThreadHistoryAssistantMessage = {
  kind: 'assistant_message';
  id: string;
  content: string;
  phase?: MessagePhase;
};

export type ThreadHistoryReasoning = {
  kind: 'reasoning';
  id: string;
  content: string;
  durationMs?: number;
};

export type ThreadHistoryDynamicToolCall = {
  kind: 'dynamic_tool_call';
  id: string;
  callId: string;
  name: string;
  status:
    | 'in_progress'
    | 'completed'
    | 'failed'
    | 'approval_required'
    | 'blocked';
  arguments: Record<string, unknown>;
  summary?: string;
  durationMs?: number;
};

export type ThreadHistoryLegacyToolCall = {
  kind: 'tool_call';
  id: string;
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
};

export type ThreadHistoryLegacyToolResult = {
  kind: 'tool_result';
  id: string;
  callId: string;
  name: string;
  status: 'observed' | 'approval_required' | 'blocked' | 'failed';
  content: string;
};

export type ThreadHistoryContextCompaction = {
  kind: 'context_compaction';
  id: string;
};

export type ThreadHistoryItem =
  | ThreadHistoryUserMessage
  | ThreadHistoryAssistantMessage
  | ThreadHistoryReasoning
  | ThreadHistoryDynamicToolCall
  | ThreadHistoryLegacyToolCall
  | ThreadHistoryLegacyToolResult
  | ThreadHistoryContextCompaction;

export type ThreadHistoryTurn = {
  id: string;
  items: ThreadHistoryItem[];
};

export type ThreadHistoryReplayInput = {
  history: ResponseItem[];
  events: ReactRuntimeEvent[];
  protocolEvents: unknown[];
  canonicalTurnItems?: CanonicalTurnItem[];
};

type PendingTurn = {
  id: string;
  items: ThreadHistoryItem[];
  openedExplicitly: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isBaseAgentProtocolEvent(value: unknown): value is BaseAgentEvent {
  return (
    isRecord(value) &&
    value.format === 'base-agent-event-v1' &&
    typeof value.type === 'string'
  );
}

function readDynamicToolStatus(
  value: string | undefined,
): ThreadHistoryDynamicToolCall['status'] {
  switch (value) {
    case 'completed':
    case 'failed':
    case 'approval_required':
    case 'blocked':
    case 'in_progress':
      return value;
    default:
      return 'completed';
  }
}

function assistantContentByIdFromHistory(
  history: ResponseItem[],
): Map<string, string> {
  const contentById = new Map<string, string>();
  for (const item of history) {
    if (item.type !== 'message' || item.role !== 'assistant') {
      continue;
    }
    const content = item.content.trim();
    if (content.length === 0 || item.id === undefined) {
      continue;
    }
    contentById.set(item.id, item.content);
  }
  return contentById;
}

function userMessagesFromHistory(
  history: ResponseItem[],
): ThreadHistoryUserMessage[] {
  return history.flatMap((item, index) => {
    if (item.type !== 'message' || item.role !== 'user') {
      return [];
    }
    if (isCompactionSummaryMessage(item.content)) {
      return [];
    }
    const id = item.id ?? item.clientId ?? `history-user-${index}`;
    return [
      {
        kind: 'user_message' as const,
        id,
        content: item.content,
        ...(item.clientId === undefined ? {} : { clientId: item.clientId }),
      },
    ];
  });
}

function runtimeEventsByTurn(
  events: ReactRuntimeEvent[],
): Map<string, ReactRuntimeEvent[]> {
  const grouped = new Map<string, ReactRuntimeEvent[]>();
  for (const event of events) {
    const turnId = event.turnId;
    grouped.set(turnId, [...(grouped.get(turnId) ?? []), event]);
  }
  return grouped;
}

function upsertDynamicToolCall(
  items: ThreadHistoryItem[],
  next: ThreadHistoryDynamicToolCall,
): ThreadHistoryItem[] {
  const index = items.findIndex(
    (item) =>
      item.kind === 'dynamic_tool_call' &&
      (item.id === next.id || item.callId === next.callId),
  );
  if (index === -1) {
    return [...items, next];
  }
  const existing = items[index];
  if (existing?.kind !== 'dynamic_tool_call') {
    return [...items, next];
  }
  const merged: ThreadHistoryDynamicToolCall = {
    ...existing,
    ...next,
    arguments:
      Object.keys(next.arguments).length > 0
        ? next.arguments
        : existing.arguments,
    ...(next.summary === undefined && existing.summary === undefined
      ? {}
      : { summary: next.summary ?? existing.summary }),
    ...(next.durationMs === undefined && existing.durationMs === undefined
      ? {}
      : { durationMs: next.durationMs ?? existing.durationMs }),
  };
  return items.map((item, itemIndex) => (itemIndex === index ? merged : item));
}

function upsertAssistantMessage(
  items: ThreadHistoryItem[],
  next: ThreadHistoryAssistantMessage,
): ThreadHistoryItem[] {
  const index = items.findIndex(
    (item) => item.kind === 'assistant_message' && item.id === next.id,
  );
  if (index === -1) {
    return [...items, next];
  }
  const existing = items[index];
  if (existing?.kind !== 'assistant_message') {
    return [...items, next];
  }
  if (existing.content.length >= next.content.length) {
    return items;
  }
  return items.map((item, itemIndex) => (itemIndex === index ? next : item));
}

export class ThreadHistoryBuilder {
  private turns: ThreadHistoryTurn[] = [];
  private currentTurn: PendingTurn | undefined;
  private nextItemIndex = 1;
  private userMessageQueue: ThreadHistoryUserMessage[] = [];
  private assistantContentById = new Map<string, string>();
  private assistantDraftById = new Map<string, string>();
  private flushedRuntimeTurnIds = new Set<string>();

  static fromReplay(input: ThreadHistoryReplayInput): ThreadHistoryBuilder {
    const builder = new ThreadHistoryBuilder();
    builder.userMessageQueue = userMessagesFromHistory(input.history);
    builder.assistantContentById = assistantContentByIdFromHistory(
      input.history,
    );
    builder.replay(input.protocolEvents, input.events);
    return builder;
  }

  finish(): ThreadHistoryTurn[] {
    this.finishCurrentTurn();
    return this.turns;
  }

  private replay(protocolEvents: unknown[], events: ReactRuntimeEvent[]): void {
    const runtimeByTurn = runtimeEventsByTurn(events);
    for (const rawEvent of protocolEvents) {
      if (!isBaseAgentProtocolEvent(rawEvent)) {
        continue;
      }
      if (rawEvent.type === 'history_replaced') {
        this.handleHistoryReplaced();
        continue;
      }
      if (
        rawEvent.type === 'turn_completed' ||
        rawEvent.type === 'turn_failed'
      ) {
        const turnId = rawEvent.turnId;
        if (turnId !== undefined) {
          this.flushRuntimeEventsForTurn(turnId, runtimeByTurn);
        }
      }
      this.handleProtocolEvent(rawEvent);
    }

    for (const [turnId, turnEvents] of runtimeByTurn) {
      if (!this.flushedRuntimeTurnIds.has(turnId)) {
        this.flushRuntimeEvents(turnId, turnEvents);
      }
    }
  }

  private flushRuntimeEventsForTurn(
    turnId: string,
    runtimeByTurn: Map<string, ReactRuntimeEvent[]>,
  ): void {
    if (this.flushedRuntimeTurnIds.has(turnId)) {
      return;
    }
    const turnEvents = runtimeByTurn.get(turnId) ?? [];
    this.flushRuntimeEvents(turnId, turnEvents);
  }

  private flushRuntimeEvents(
    turnId: string,
    turnEvents: ReactRuntimeEvent[],
  ): void {
    this.flushedRuntimeTurnIds.add(turnId);
    for (const event of turnEvents) {
      this.handleRuntimeEvent(event);
    }
  }

  private handleHistoryReplaced(): void {
    this.finishCurrentTurn();
    this.turns = [];
    this.currentTurn = undefined;
    this.nextItemIndex = 1;
    this.assistantDraftById.clear();
    this.flushedRuntimeTurnIds.clear();
  }

  private handleProtocolEvent(event: BaseAgentEvent): void {
    switch (event.type) {
      case 'turn_started':
        this.handleTurnStarted(event.turnId);
        return;
      case 'item_started':
        this.handleItemStarted(event);
        return;
      case 'item_updated':
        this.handleItemUpdated(event);
        return;
      case 'item_completed':
        this.handleItemCompleted(event);
        return;
      case 'turn_completed':
      case 'turn_failed':
        this.finishCurrentTurn();
        return;
      case 'history_compacted':
        this.handleHistoryCompacted(event);
        return;
      default:
        return;
    }
  }

  private handleHistoryCompacted(
    event: Extract<BaseAgentEvent, { type: 'history_compacted' }>,
  ): void {
    this.pushItemInCurrentTurn({
      kind: 'context_compaction',
      id: `context-compaction-${event.sessionId}-${this.nextItemIndex}`,
    });
  }

  private handleRuntimeEvent(event: ReactRuntimeEvent): void {
    switch (event.type) {
      case 'turn.started':
        this.handleTurnStarted(event.turnId);
        return;
      case 'model.output.delta':
        return;
      case 'model.output':
        this.handleAgentMessage(event.itemId, event.content);
        return;
      case 'tool.call':
        this.handleLegacyToolCall(event.itemId, event.toolCall);
        return;
      case 'tool.result':
        this.handleLegacyToolResult(event.itemId, event.result);
        return;
      case 'turn.completed':
        this.finishCurrentTurn();
        return;
    }
  }

  private handleTurnStarted(turnId: string | undefined): void {
    if (turnId === undefined) {
      return;
    }
    if (this.currentTurn?.id === turnId) {
      this.currentTurn.openedExplicitly = true;
      return;
    }
    this.finishCurrentTurn();
    const turn: PendingTurn = {
      id: turnId,
      items: [],
      openedExplicitly: true,
    };
    const nextUser = this.userMessageQueue.shift();
    if (nextUser !== undefined) {
      turn.items.push(nextUser);
    }
    this.currentTurn = turn;
  }

  private handleAgentMessage(itemId: string, content: string): void {
    const trimmed = content.trim();
    if (trimmed.length === 0) {
      return;
    }
    this.pushItemInCurrentTurn({
      kind: 'assistant_message',
      id: itemId,
      content,
    });
  }

  private handleItemStarted(
    event: Extract<BaseAgentEvent, { type: 'item_started' }>,
  ): void {
    const itemId = event.itemId;
    if (itemId === undefined) {
      return;
    }
    if (event.itemType === 'reasoning') {
      if (this.currentTurn?.items.some((item) => item.id === itemId)) {
        return;
      }
      this.pushItemInCurrentTurn({
        kind: 'reasoning',
        id: itemId,
        content: '',
      });
      return;
    }
    if (
      event.itemType === 'dynamic_tool_call' &&
      event.dynamicToolCall !== undefined
    ) {
      const toolCall = event.dynamicToolCall;
      this.upsertInCurrentTurn({
        kind: 'dynamic_tool_call',
        id: itemId,
        callId: toolCall.id,
        name: toolCall.tool,
        status: readDynamicToolStatus(toolCall.status),
        arguments: toolCall.arguments ?? {},
      });
      return;
    }
    if (event.itemType === 'model_message') {
      return;
    }
  }

  private handleItemUpdated(
    event: Extract<BaseAgentEvent, { type: 'item_updated' }>,
  ): void {
    const itemId = event.itemId;
    const delta = event.delta;
    if (itemId === undefined || delta === undefined) {
      return;
    }
    if (event.itemType === 'reasoning') {
      this.updateCurrentTurnItems((items) =>
        items.map((item) =>
          item.kind === 'reasoning' && item.id === itemId
            ? { ...item, content: `${item.content}${delta}` }
            : item,
        ),
      );
      return;
    }
    if (event.itemType === 'model_message') {
      const nextContent = `${this.assistantDraftById.get(itemId) ?? ''}${delta}`;
      this.assistantDraftById.set(itemId, nextContent);
      if (nextContent.trim().length === 0) {
        return;
      }
      this.upsertInCurrentTurn({
        kind: 'assistant_message',
        id: itemId,
        content: nextContent,
      });
    }
  }

  private handleItemCompleted(
    event: Extract<BaseAgentEvent, { type: 'item_completed' }>,
  ): void {
    const itemId = event.itemId;
    if (itemId === undefined) {
      return;
    }
    if (event.itemType === 'reasoning') {
      this.updateCurrentTurnItems((items) =>
        items.map((item) => {
          if (item.kind !== 'reasoning' || item.id !== itemId) {
            return item;
          }
          const completedContent =
            typeof event.content === 'string' && event.content.trim().length > 0
              ? event.content
              : item.content;
          return {
            ...item,
            content: completedContent,
            ...(event.durationMs === undefined
              ? {}
              : { durationMs: event.durationMs }),
          };
        }),
      );
      return;
    }
    if (
      event.itemType === 'dynamic_tool_call' &&
      event.dynamicToolCall !== undefined
    ) {
      const toolCall = event.dynamicToolCall;
      const summary = toolCall.contentItems?.[0]?.text;
      this.upsertInCurrentTurn({
        kind: 'dynamic_tool_call',
        id: itemId,
        callId: toolCall.id,
        name: toolCall.tool,
        status: readDynamicToolStatus(toolCall.status),
        arguments: toolCall.arguments ?? {},
        ...(summary === undefined ? {} : { summary }),
        ...(toolCall.durationMs === undefined
          ? {}
          : { durationMs: toolCall.durationMs }),
      });
      return;
    }
    if (event.itemType === 'model_message') {
      const completedContent =
        typeof event.content === 'string' ? event.content : undefined;
      const draftContent = this.assistantDraftById.get(itemId);
      const historyContent = this.assistantContentById.get(itemId);
      const content =
        completedContent ??
        (draftContent !== undefined && draftContent.trim().length > 0
          ? draftContent
          : historyContent);
      if (content === undefined || content.trim().length === 0) {
        return;
      }
      this.upsertInCurrentTurn({
        kind: 'assistant_message',
        id: itemId,
        content,
      });
    }
  }

  private handleLegacyToolCall(
    itemId: string,
    toolCall: { id: string; name: string; arguments: Record<string, unknown> },
  ): void {
    const turn = this.ensureTurn();
    if (
      turn.items.some(
        (item) =>
          item.kind === 'dynamic_tool_call' && item.callId === toolCall.id,
      )
    ) {
      return;
    }
    this.pushItemInCurrentTurn({
      kind: 'tool_call',
      id: itemId,
      callId: toolCall.id,
      name: toolCall.name,
      arguments: toolCall.arguments,
    });
  }

  private handleLegacyToolResult(
    itemId: string,
    result: {
      toolCallId: string;
      name: string;
      status: 'observed' | 'approval_required' | 'blocked' | 'failed';
      content: string;
    },
  ): void {
    const turn = this.ensureTurn();
    if (
      turn.items.some(
        (item) =>
          item.kind === 'dynamic_tool_call' &&
          item.callId === result.toolCallId,
      )
    ) {
      return;
    }
    this.pushItemInCurrentTurn({
      kind: 'tool_result',
      id: itemId,
      callId: result.toolCallId,
      name: result.name,
      status: result.status,
      content: result.content,
    });
  }

  private ensureTurn(): PendingTurn {
    if (this.currentTurn === undefined) {
      this.currentTurn = {
        id: `turn-${this.nextItemIndex}`,
        items: [],
        openedExplicitly: false,
      };
    }
    return this.currentTurn;
  }

  private pushItemInCurrentTurn(item: ThreadHistoryItem): void {
    const turn = this.ensureTurn();
    if (item.kind === 'assistant_message') {
      turn.items = upsertAssistantMessage(turn.items, item);
      return;
    }
    if (item.kind === 'dynamic_tool_call') {
      turn.items = upsertDynamicToolCall(turn.items, item);
      return;
    }
    turn.items.push(item);
    this.nextItemIndex += 1;
  }

  private upsertInCurrentTurn(item: ThreadHistoryDynamicToolCall): void;
  private upsertInCurrentTurn(item: ThreadHistoryAssistantMessage): void;
  private upsertInCurrentTurn(
    item: ThreadHistoryDynamicToolCall | ThreadHistoryAssistantMessage,
  ): void {
    const turn = this.ensureTurn();
    if (item.kind === 'assistant_message') {
      turn.items = upsertAssistantMessage(turn.items, item);
      return;
    }
    turn.items = upsertDynamicToolCall(turn.items, item);
  }

  private updateCurrentTurnItems(
    update: (items: ThreadHistoryItem[]) => ThreadHistoryItem[],
  ): void {
    const turn = this.ensureTurn();
    turn.items = update(turn.items);
  }

  private finishCurrentTurn(): void {
    if (this.currentTurn === undefined) {
      return;
    }
    const turn = this.currentTurn;
    this.enrichAssistantsFromHistory(turn);
    if (turn.items.length === 0 && !turn.openedExplicitly) {
      this.currentTurn = undefined;
      return;
    }
    this.turns.push({
      id: turn.id,
      items: turn.items,
    });
    this.currentTurn = undefined;
  }

  private enrichAssistantsFromHistory(turn: PendingTurn): void {
    for (const [itemId, content] of this.assistantContentById) {
      if (content.trim().length === 0) {
        continue;
      }
      const existing = turn.items.find(
        (item): item is ThreadHistoryAssistantMessage =>
          item.kind === 'assistant_message' && item.id === itemId,
      );
      if (existing === undefined) {
        continue;
      }
      if (existing.content.trim().length >= content.trim().length) {
        continue;
      }
      turn.items = upsertAssistantMessage(turn.items, {
        kind: 'assistant_message',
        id: itemId,
        content,
      });
    }
  }
}

function historyAssistantsForTurn(
  history: ResponseItem[],
  turnIndex: number,
): ThreadHistoryAssistantMessage[] {
  const userIndices: number[] = [];
  for (let index = 0; index < history.length; index += 1) {
    const item = history[index];
    if (item?.type === 'message' && item.role === 'user') {
      userIndices.push(index);
    }
  }
  const startIndex = userIndices[turnIndex];
  if (startIndex === undefined) {
    return [];
  }
  const endIndex = userIndices[turnIndex + 1] ?? history.length;
  const assistants: ThreadHistoryAssistantMessage[] = [];
  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const item = history[index];
    if (item?.type !== 'message' || item.role !== 'assistant') {
      continue;
    }
    const content = item.content.trim();
    if (content.length === 0) {
      continue;
    }
    const id = item.id ?? `history-assistant-${index}`;
    assistants.push({
      kind: 'assistant_message',
      id,
      content: item.content,
      ...(item.phase === undefined ? {} : { phase: item.phase }),
    });
  }
  return assistants;
}

function enrichTurnsWithHistoryAssistants(
  turns: ThreadHistoryTurn[],
  history: ResponseItem[],
): ThreadHistoryTurn[] {
  return turns.map((turn, turnIndex) => {
    const historyAssistants = historyAssistantsForTurn(history, turnIndex);
    if (historyAssistants.length === 0) {
      return turn;
    }
    let items = turn.items;
    for (const assistant of historyAssistants) {
      const existing = items.find(
        (item): item is ThreadHistoryAssistantMessage =>
          item.kind === 'assistant_message' && item.id === assistant.id,
      );
      if (existing === undefined) {
        items = [...items, assistant];
        continue;
      }
      if (existing.content.trim().length < assistant.content.trim().length) {
        items = upsertAssistantMessage(items, assistant);
      }
    }
    return {
      ...turn,
      items,
    };
  });
}

/** Join OpenAI-style reasoning summary/content parts into display text. */
export function reasoningTextFromHistoryItem(
  item: Extract<ResponseItem, { type: 'reasoning' }>,
): string {
  const parts = [
    ...item.summary,
    ...(item.content === undefined ? [] : item.content),
  ]
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return parts.join('\n');
}

/**
 * item_updated deltas are ephemeral; older sessions only keep empty reasoning
 * stubs from item_started/item_completed. Rehydrate body text from history.
 */
function enrichTurnsWithHistoryReasoning(
  turns: ThreadHistoryTurn[],
  history: ResponseItem[],
): ThreadHistoryTurn[] {
  const reasoningById = new Map<string, string>();
  for (const item of history) {
    if (item.type !== 'reasoning' || item.id === undefined) {
      continue;
    }
    const text = reasoningTextFromHistoryItem(item);
    if (text.length > 0) {
      reasoningById.set(item.id, text);
    }
  }
  if (reasoningById.size === 0) {
    return turns;
  }
  return turns.map((turn) => ({
    ...turn,
    items: turn.items.map((item) => {
      if (item.kind !== 'reasoning') {
        return item;
      }
      if (item.content.trim().length > 0) {
        return item;
      }
      const fromHistory = reasoningById.get(item.id);
      if (fromHistory === undefined) {
        return item;
      }
      return { ...item, content: fromHistory };
    }),
  }));
}

export function buildTurnsFromReplay(
  input: ThreadHistoryReplayInput,
): ThreadHistoryTurn[] {
  if (
    input.canonicalTurnItems !== undefined &&
    input.canonicalTurnItems.length > 0
  ) {
    return enrichTurnsWithHistoryReasoning(
      buildTurnsFromCanonicalItems(input.canonicalTurnItems),
      input.history,
    );
  }
  const turns = ThreadHistoryBuilder.fromReplay(input).finish();
  return enrichTurnsWithHistoryReasoning(
    enrichTurnsWithHistoryAssistants(turns, input.history),
    input.history,
  );
}

function readCanonicalArguments(
  item: CanonicalTurnItem,
): Record<string, unknown> {
  return item.arguments ?? {};
}

/**
 * Converts one durable canonical item without replaying the full event log.
 * Pagination uses this projection so completed sessions do not rebuild every
 * turn just to return a single page.
 */
export function threadHistoryItemFromCanonicalItem(
  item: CanonicalTurnItem,
): ThreadHistoryItem | undefined {
  switch (item.itemType) {
    case 'user_message':
      return {
        kind: 'user_message',
        id: item.itemId,
        content: item.content ?? '',
        ...(item.clientId === undefined ? {} : { clientId: item.clientId }),
      };
    case 'model_message':
      return {
        kind: 'assistant_message',
        id: item.itemId,
        content: item.content ?? '',
        ...(item.phase === undefined ? {} : { phase: item.phase }),
      };
    case 'reasoning':
      return {
        kind: 'reasoning',
        id: item.itemId,
        content: item.content ?? '',
      };
    case 'tool_call':
      return {
        kind: 'tool_call',
        id: item.itemId,
        callId: item.callId ?? item.itemId,
        name: item.name ?? 'unknown_tool',
        arguments: readCanonicalArguments(item),
      };
    case 'tool_result':
      return {
        kind: 'tool_result',
        id: item.itemId,
        callId: item.callId ?? item.itemId,
        name: item.name ?? 'unknown_tool',
        status: item.toolStatus ?? 'observed',
        content: item.content ?? '',
      };
    default:
      return undefined;
  }
}

export function buildTurnsFromCanonicalItems(
  canonicalItems: CanonicalTurnItem[],
): ThreadHistoryTurn[] {
  const turns: ThreadHistoryTurn[] = [];
  const turnsById = new Map<string, ThreadHistoryTurn>();
  for (const item of canonicalItems) {
    let turn = turnsById.get(item.turnId);
    if (turn === undefined) {
      turn = { id: item.turnId, items: [] };
      turnsById.set(item.turnId, turn);
      turns.push(turn);
    }
    const threadItem = threadHistoryItemFromCanonicalItem(item);
    if (threadItem !== undefined) {
      turn.items.push(threadItem);
    }
  }
  return turns;
}
