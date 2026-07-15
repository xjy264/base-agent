import {
  ToolCallSchema,
  type ModelOutputItem,
  type ToolCall,
} from '../../protocol/protocol';
import type { ToolRouter } from '../../tools/router';

export type ParallelToolCallBatchEntry = {
  item: Extract<ModelOutputItem, { kind: 'tool_call' }>;
  sampleIndex: number;
};

export function toolCallSupportsParallel(
  tools: ToolRouter,
  toolCall: ToolCall,
): boolean {
  return tools.toolSupportsParallel(toolCall);
}

export function collectParallelToolCallBatch(
  items: ModelOutputItem[],
  startIndex: number,
  tools: ToolRouter,
): {
  batch: ParallelToolCallBatchEntry[];
  nextIndex: number;
} {
  const first = items[startIndex];
  if (first?.kind !== 'tool_call') {
    return { batch: [], nextIndex: startIndex };
  }

  const firstCall = ToolCallSchema.parse(first.toolCall);
  if (!toolCallSupportsParallel(tools, firstCall)) {
    return {
      batch: [{ item: first, sampleIndex: startIndex }],
      nextIndex: startIndex + 1,
    };
  }

  const batch: ParallelToolCallBatchEntry[] = [
    { item: first, sampleIndex: startIndex },
  ];
  let index = startIndex;
  while (index + 1 < items.length) {
    const next = items[index + 1];
    if (next?.kind !== 'tool_call') {
      break;
    }
    const nextCall = ToolCallSchema.parse(next.toolCall);
    if (!toolCallSupportsParallel(tools, nextCall)) {
      break;
    }
    index += 1;
    batch.push({ item: next, sampleIndex: index });
  }

  return { batch, nextIndex: index + 1 };
}
