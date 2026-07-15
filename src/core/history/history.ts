import type { ResponseItem } from '../../protocol/protocol';

export type TruncationPolicy = {
  maxOutputTokens?: number;
  /** Fraction of the output char budget preserved as a leading prefix. */
  headTailRatio?: number;
};

export type PromptHistoryOptions = {
  maxItems?: number;
  maxOutputTokens?: number;
  maxTokens?: number;
  truncationPolicy?: TruncationPolicy;
};

const APPROX_CHARS_PER_TOKEN = 4;
const SUMMARY_PREFIX = 'Previous history summary';
const MODALITY_STRIPPED_PLACEHOLDER =
  '[modality stripped: image content omitted]';
const IMAGE_DATA_URL_PATTERN =
  /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;

export function prepareHistoryForPrompt(
  history: ResponseItem[],
  options: PromptHistoryOptions = {},
): ResponseItem[] {
  const normalized = stripUnsupportedModalitiesForPrompt(
    normalizeHistoryForPrompt(history),
  );
  const truncated = truncateFunctionCallOutputs(normalized, options);
  const tokenCompacted = compactHistoryByTokenBudget(truncated, options);
  return compactHistoryForPrompt(tokenCompacted, options);
}

function normalizeHistoryForPrompt(history: ResponseItem[]): ResponseItem[] {
  const items = history.map((item) => ({ ...item }));
  ensureToolCallOutputsPresent(items);
  return removeOrphanToolCallOutputs(items);
}

function compactHistoryForPrompt(
  history: ResponseItem[],
  options: PromptHistoryOptions,
): ResponseItem[] {
  if (options.maxItems === undefined || history.length <= options.maxItems) {
    return history;
  }
  if (options.maxItems <= 1) {
    return [
      {
        type: 'message',
        role: 'system',
        content: `Previous history compacted: omitted ${history.length} older response item(s).`,
      },
    ];
  }

  const tailCount = options.maxItems - 1;
  const omittedCount = history.length - tailCount;
  return [
    {
      type: 'message',
      role: 'system',
      content: `Previous history compacted: omitted ${omittedCount} older response item(s).`,
    },
    ...normalizeHistoryForPrompt(history.slice(-tailCount)),
  ];
}

function compactHistoryByTokenBudget(
  history: ResponseItem[],
  options: PromptHistoryOptions,
): ResponseItem[] {
  if (
    options.maxTokens === undefined ||
    approximateTokenCountForItems(history) <= options.maxTokens
  ) {
    return history;
  }

  const groups = groupHistoryItems(history);
  const summaryTokenBudget = Math.max(
    8,
    Math.min(64, Math.floor(options.maxTokens / 3)),
  );
  let remainingTailTokens = Math.max(0, options.maxTokens - summaryTokenBudget);
  const retainedGroups: ResponseItem[][] = [];
  let firstRetainedGroupIndex = groups.length;

  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index] ?? [];
    const groupTokens = approximateTokenCountForItems(group);
    if (groupTokens > remainingTailTokens && retainedGroups.length > 0) {
      break;
    }

    retainedGroups.unshift(group);
    firstRetainedGroupIndex = index;
    remainingTailTokens = Math.max(0, remainingTailTokens - groupTokens);

    if (remainingTailTokens === 0) {
      break;
    }
  }

  const omittedItems = groups.slice(0, firstRetainedGroupIndex).flat();
  if (omittedItems.length === 0) {
    return history;
  }

  return normalizeHistoryForPrompt([
    {
      type: 'message',
      role: 'user',
      content: buildCompactionSummary(omittedItems, summaryTokenBudget),
    },
    ...retainedGroups.flat(),
  ]);
}

function stripUnsupportedModalitiesForPrompt(
  history: ResponseItem[],
): ResponseItem[] {
  return history.map((item) => {
    if (item.type === 'message') {
      return {
        ...item,
        content: stripUnsupportedModalitiesFromText(item.content),
      };
    }
    if (
      item.type === 'function_call_output' ||
      item.type === 'custom_tool_call_output'
    ) {
      return {
        ...item,
        output: stripUnsupportedModalitiesFromText(item.output),
      };
    }
    return item;
  });
}

function stripUnsupportedModalitiesFromText(text: string): string {
  return text.replace(IMAGE_DATA_URL_PATTERN, MODALITY_STRIPPED_PLACEHOLDER);
}

function truncateFunctionCallOutputs(
  history: ResponseItem[],
  options: PromptHistoryOptions,
): ResponseItem[] {
  const policy = resolveTruncationPolicy(options);
  if (policy.maxOutputTokens === undefined) {
    return history;
  }

  const maxChars = Math.max(1, policy.maxOutputTokens * APPROX_CHARS_PER_TOKEN);
  return history.map((item) => {
    if (
      item.type !== 'function_call_output' &&
      item.type !== 'custom_tool_call_output'
    ) {
      return item;
    }

    return {
      ...item,
      output: truncateText(item.output, maxChars, policy.headTailRatio),
    };
  });
}

function resolveTruncationPolicy(
  options: PromptHistoryOptions,
): TruncationPolicy {
  const maxOutputTokens =
    options.truncationPolicy?.maxOutputTokens ?? options.maxOutputTokens;
  return {
    headTailRatio: options.truncationPolicy?.headTailRatio ?? 0,
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
  };
}

function truncateText(
  text: string,
  maxChars: number,
  headTailRatio = 0,
): string {
  if (text.length <= maxChars) {
    return text;
  }

  const suffix = `\n[truncated ${text.length - maxChars} chars]`;
  const budget = Math.max(1, maxChars - suffix.length);
  if (headTailRatio > 0 && headTailRatio < 1) {
    const headChars = Math.max(1, Math.floor(budget * headTailRatio));
    const tailChars = Math.max(1, budget - headChars);
    return `${text.slice(0, headChars)}…${text.slice(-tailChars)}${suffix}`;
  }

  return `${text.slice(0, budget)}${suffix}`;
}

function groupHistoryItems(history: ResponseItem[]): ResponseItem[][] {
  const groups: ResponseItem[][] = [];
  for (let index = 0; index < history.length; index += 1) {
    const item = history[index];
    if (item === undefined) {
      continue;
    }

    const next = history[index + 1];
    if (
      ((item.type === 'function_call' &&
        next?.type === 'function_call_output') ||
        (item.type === 'custom_tool_call' &&
          next?.type === 'custom_tool_call_output')) &&
      next.callId === item.callId
    ) {
      groups.push([item, next]);
      index += 1;
      continue;
    }

    groups.push([item]);
  }
  return groups;
}

function buildCompactionSummary(
  omittedItems: ResponseItem[],
  maxTokens: number,
): string {
  const lines = [
    `${SUMMARY_PREFIX}: omitted ${omittedItems.length} older response item(s).`,
  ];
  const lastUserMessage = findLastMessageContent(omittedItems, 'user');
  const lastAssistantMessage = findLastMessageContent(
    omittedItems,
    'assistant',
  );
  const omittedToolNames = [
    ...new Set(
      omittedItems
        .filter(
          (item) =>
            item.type === 'function_call' || item.type === 'custom_tool_call',
        )
        .map((item) => item.name),
    ),
  ];

  if (lastUserMessage !== undefined) {
    lines.push(`Last omitted user message: ${lastUserMessage}`);
  }
  if (lastAssistantMessage !== undefined) {
    lines.push(`Last omitted assistant message: ${lastAssistantMessage}`);
  }
  if (omittedToolNames.length > 0) {
    lines.push(`Omitted tool calls: ${omittedToolNames.join(', ')}`);
  }

  return truncateText(
    lines.join('\n'),
    Math.max(1, maxTokens * APPROX_CHARS_PER_TOKEN),
  );
}

function findLastMessageContent(
  items: ResponseItem[],
  role: 'user' | 'assistant',
): string | undefined {
  const message = [...items]
    .reverse()
    .find((item) => item.type === 'message' && item.role === role);
  if (message?.type !== 'message') {
    return undefined;
  }
  return message.content;
}

export function estimateHistoryTokenCount(items: ResponseItem[]): number {
  return approximateTokenCountForItems(items);
}

function approximateTokenCountForItems(items: ResponseItem[]): number {
  return items.reduce(
    (total, item) => total + approximateTokenCountForItem(item),
    0,
  );
}

function approximateTokenCountForItem(item: ResponseItem): number {
  switch (item.type) {
    case 'message':
      return approximateTokenCount(item.content);
    case 'reasoning':
      return approximateTokenCount(
        [
          ...item.summary,
          ...(item.content ?? []),
          item.encryptedContent ?? '',
        ].join(' '),
      );
    case 'function_call':
      return approximateTokenCount(
        `${item.name} ${JSON.stringify(item.arguments)}`,
      );
    case 'function_call_output':
      return approximateTokenCount(`${item.name ?? ''} ${item.output}`);
    case 'custom_tool_call':
      return approximateTokenCount(`${item.name} ${item.input}`);
    case 'custom_tool_call_output':
      return approximateTokenCount(`${item.name ?? ''} ${item.output}`);
  }
}

function approximateTokenCount(text: string): number {
  return Math.ceil(text.length / APPROX_CHARS_PER_TOKEN);
}

function ensureToolCallOutputsPresent(items: ResponseItem[]): void {
  const functionOutputCallIds = new Set(
    items
      .filter((item) => item.type === 'function_call_output')
      .map((item) => item.callId),
  );
  const customOutputCallIds = new Set(
    items
      .filter((item) => item.type === 'custom_tool_call_output')
      .map((item) => item.callId),
  );
  const missingOutputs: Array<{ index: number; item: ResponseItem }> = [];

  items.forEach((item, index) => {
    if (item.type === 'function_call') {
      if (functionOutputCallIds.has(item.callId)) {
        return;
      }
      missingOutputs.push({
        index,
        item: {
          type: 'function_call_output',
          callId: item.callId,
          name: item.name,
          output: 'aborted',
          status: 'failed',
        },
      });
      return;
    }
    if (
      item.type === 'custom_tool_call' &&
      !customOutputCallIds.has(item.callId)
    ) {
      missingOutputs.push({
        index,
        item: {
          type: 'custom_tool_call_output',
          callId: item.callId,
          name: item.name,
          output: 'aborted',
          status: 'failed',
        },
      });
    }
  });

  for (const missingOutput of missingOutputs.reverse()) {
    items.splice(missingOutput.index + 1, 0, missingOutput.item);
  }
}

function removeOrphanToolCallOutputs(items: ResponseItem[]): ResponseItem[] {
  const functionCallIds = new Set(
    items
      .filter((item) => item.type === 'function_call')
      .map((item) => item.callId),
  );
  const customToolCallIds = new Set(
    items
      .filter((item) => item.type === 'custom_tool_call')
      .map((item) => item.callId),
  );

  return items.filter((item) => {
    if (item.type === 'function_call_output') {
      return functionCallIds.has(item.callId);
    }
    if (item.type === 'custom_tool_call_output') {
      return customToolCallIds.has(item.callId);
    }
    return true;
  });
}
