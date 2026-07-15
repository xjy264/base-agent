import { CanonicalTurnItemSchema, type CanonicalTurnItem } from './turn-items';
import type { BaseAgentEvent } from './base-agent-events';
import type { ResponseItem } from './response-items';
import { createUuidV7 } from './uuid-v7';

type FunctionCallOutputItem =
  | Extract<ResponseItem, { type: 'function_call_output' }>
  | Extract<ResponseItem, { type: 'custom_tool_call_output' }>;

function canonicalToolStatus(
  item: FunctionCallOutputItem,
): NonNullable<FunctionCallOutputItem['status']> {
  if (item.status !== undefined && item.status !== 'observed') {
    return item.status;
  }
  try {
    const payload = JSON.parse(item.output) as unknown;
    if (payload !== null && typeof payload === 'object') {
      const record = payload as Record<string, unknown>;
      if (record.outcome === 'blocked' || record.outcome === 'failed') {
        return record.outcome;
      }
      if (record.success === false) {
        return 'failed';
      }
    }
  } catch {
    // Plain-text and malformed outputs retain their explicit/default status.
  }
  return item.status ?? 'observed';
}

function uniqueItemId(
  usedIds: Set<string>,
  baseId: string | undefined,
): string {
  if (baseId !== undefined && !usedIds.has(baseId)) {
    usedIds.add(baseId);
    return baseId;
  }
  let itemId = createUuidV7();
  while (usedIds.has(itemId)) {
    itemId = createUuidV7();
  }
  usedIds.add(itemId);
  return itemId;
}

/**
 * Materialize durable completed items directly from the ResponseItems committed
 * by a turn. Lifecycle events remain a live projection and are not the source
 * of truth for this list.
 */
export function canonicalTurnItemsFromResponseItems(
  turnId: string,
  responseItems: ResponseItem[],
  reservedItemIds: Iterable<string> = [],
): CanonicalTurnItem[] {
  const usedIds = new Set(reservedItemIds);
  return responseItems.flatMap((item): CanonicalTurnItem[] => {
    const itemId = uniqueItemId(usedIds, item.id);
    switch (item.type) {
      case 'message':
        if (item.role !== 'user' && item.role !== 'assistant') {
          return [];
        }
        return [
          CanonicalTurnItemSchema.parse({
            itemType: item.role === 'user' ? 'user_message' : 'model_message',
            itemId,
            turnId,
            status: 'completed',
            content: item.content,
            ...(item.phase === undefined ? {} : { phase: item.phase }),
            ...(item.clientId === undefined ? {} : { clientId: item.clientId }),
          }),
        ];
      case 'reasoning':
        return [
          CanonicalTurnItemSchema.parse({
            itemType: 'reasoning',
            itemId,
            turnId,
            status: 'completed',
            content: item.summary.join('\n'),
          }),
        ];
      case 'function_call':
        return [
          CanonicalTurnItemSchema.parse({
            itemType: 'tool_call',
            itemId,
            turnId,
            status: 'completed',
            callId: item.callId,
            name: item.name,
            arguments: item.arguments,
          }),
        ];
      case 'custom_tool_call':
        return [
          CanonicalTurnItemSchema.parse({
            itemType: 'tool_call',
            itemId,
            turnId,
            status: 'completed',
            callId: item.callId,
            name: item.name,
            arguments: { input: item.input },
          }),
        ];
      case 'function_call_output':
        return [
          CanonicalTurnItemSchema.parse({
            itemType: 'tool_result',
            itemId,
            turnId,
            status: 'completed',
            callId: item.callId,
            ...(item.name === undefined ? {} : { name: item.name }),
            content: item.output,
            toolStatus: canonicalToolStatus(item),
          }),
        ];
      case 'custom_tool_call_output':
        return [
          CanonicalTurnItemSchema.parse({
            itemType: 'tool_result',
            itemId,
            turnId,
            status: 'completed',
            callId: item.callId,
            ...(item.name === undefined ? {} : { name: item.name }),
            content: item.output,
            toolStatus: canonicalToolStatus(item),
          }),
        ];
    }
  });
}

function statusForItem(item: CanonicalTurnItem): CanonicalTurnItem['status'] {
  return item.status;
}

/** Materialize the append-only canonical item view from lifecycle events. */
export function projectCanonicalTurnItems(
  events: BaseAgentEvent[],
): CanonicalTurnItem[] {
  const items = new Map<string, CanonicalTurnItem>();
  for (const event of events) {
    if (
      event.type !== 'item_started' &&
      event.type !== 'item_updated' &&
      event.type !== 'item_completed'
    ) {
      continue;
    }
    const previous = items.get(event.itemId);
    const next = {
      ...(previous ?? {
        itemType: event.itemType,
        itemId: event.itemId,
        turnId: event.turnId,
        status: 'in_progress' as const,
      }),
      itemType: event.itemType,
      itemId: event.itemId,
      turnId: event.turnId,
      ...(event.name === undefined ? {} : { name: event.name }),
      ...(event.type === 'item_completed'
        ? {
            status:
              event.status === 'cancelled'
                ? ('cancelled' as const)
                : statusForItem({
                    ...(previous ?? {
                      itemType: event.itemType,
                      itemId: event.itemId,
                      turnId: event.turnId,
                      status: 'in_progress' as const,
                    }),
                    status: event.status,
                  }),
          }
        : {}),
      ...(event.type === 'item_updated'
        ? { content: `${previous?.content ?? ''}${event.delta}` }
        : {}),
      ...(event.type === 'item_completed' && event.content !== undefined
        ? { content: event.content }
        : {}),
      ...(event.type === 'item_started' && event.dynamicToolCall !== undefined
        ? { dynamicToolCall: event.dynamicToolCall }
        : {}),
      ...(event.type === 'item_completed' && event.dynamicToolCall !== undefined
        ? { dynamicToolCall: event.dynamicToolCall }
        : {}),
      ...(event.type === 'item_started' && event.fileChange !== undefined
        ? { fileChange: event.fileChange }
        : {}),
      ...(event.type === 'item_completed' && event.fileChange !== undefined
        ? { fileChange: event.fileChange }
        : {}),
    };
    items.set(event.itemId, CanonicalTurnItemSchema.parse(next));
  }
  return [...items.values()];
}
