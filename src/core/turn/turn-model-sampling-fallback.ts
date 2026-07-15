import type {
  ModelResponseStreamEvent,
  ReactModel,
  ResponseItem,
  ToolCall,
  ToolDefinition,
} from '../../protocol/protocol';
import { createUuidV7 } from '../../protocol/uuid-v7';

export function outputItemsFromComplete(
  output: Awaited<ReturnType<ReactModel['complete']>>,
): {
  items: Array<
    | { kind: 'message'; content: string }
    | { kind: 'tool_call'; toolCall: ToolCall }
  >;
  endTurn?: boolean;
} {
  switch (output.kind) {
    case 'output_items':
      return {
        items: output.items,
        ...(output.endTurn === undefined ? {} : { endTurn: output.endTurn }),
      };
    case 'tool_calls':
      return {
        items: output.toolCalls.map((toolCall) => ({
          kind: 'tool_call' as const,
          toolCall,
        })),
      };
    case 'message':
    case 'tool_call':
      return { items: [output] };
  }
}

export async function* completeAsResponseStream(
  model: ReactModel,
  input: {
    items: ResponseItem[];
    tools: ToolDefinition[];
    abortSignal?: AbortSignal;
    modelSlug?: string;
    promptCacheKey?: string;
    reasoningEffort?: import('../../protocol/model-settings').ReasoningEffort;
  },
): AsyncIterable<ModelResponseStreamEvent> {
  const normalized = outputItemsFromComplete(await model.complete(input));
  for (const item of normalized.items) {
    if (item.kind === 'message') {
      const itemId = createUuidV7();
      yield {
        kind: 'output_item_added',
        item: { type: 'message', id: itemId, role: 'assistant' },
      };
      if (item.content.length > 0) {
        yield {
          kind: 'output_text_delta',
          itemId,
          delta: item.content,
        };
      }
      yield {
        kind: 'output_item_done',
        item: {
          type: 'message',
          id: itemId,
          role: 'assistant',
          content: [{ type: 'output_text', text: item.content }],
        },
      };
      continue;
    }
    yield {
      kind: 'output_item_added',
      item: {
        type: 'function_call',
        id: item.toolCall.id,
        call_id: item.toolCall.id,
        name: item.toolCall.name,
        arguments: JSON.stringify(item.toolCall.arguments),
      },
    };
    yield {
      kind: 'output_item_done',
      item: {
        type: 'function_call',
        call_id: item.toolCall.id,
        name: item.toolCall.name,
        arguments: JSON.stringify(item.toolCall.arguments),
      },
    };
  }
  yield {
    kind: 'completed',
    ...(normalized.endTurn === undefined
      ? { endTurn: true }
      : { endTurn: normalized.endTurn }),
  };
}
