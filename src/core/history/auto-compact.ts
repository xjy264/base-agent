import type { ReactModel, ResponseItem } from '../../protocol/protocol';
import { SUMMARIZATION_PROMPT, SUMMARY_PREFIX } from './compaction-prompt';
import { estimateHistoryTokenCount, prepareHistoryForPrompt } from './history';

export { DEFAULT_AUTO_COMPACT_TOKEN_LIMIT } from '../../protocol/protocol';
const COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000;
const APPROX_CHARS_PER_TOKEN = 4;

export type CompactedUserMessage = {
  message: string;
};

export function shouldAutoCompact(input: {
  estimatedTokens: number;
  autoCompactTokenLimit: number;
  autoCompactionEnabled: boolean;
}): boolean {
  return (
    input.autoCompactionEnabled &&
    input.estimatedTokens >= input.autoCompactTokenLimit
  );
}

export function collectUserMessages(
  history: ResponseItem[],
): CompactedUserMessage[] {
  const messages: CompactedUserMessage[] = [];
  for (const item of history) {
    if (item.type !== 'message' || item.role !== 'user') {
      continue;
    }
    if (isCompactionSummaryMessage(item.content)) {
      continue;
    }
    messages.push({ message: item.content });
  }
  return messages;
}

export function isCompactionSummaryMessage(content: string): boolean {
  return content.startsWith(`${SUMMARY_PREFIX}\n`);
}

export function buildCompactedHistory(
  initialContext: ResponseItem[],
  userMessages: CompactedUserMessage[],
  summaryText: string,
  maxUserMessageTokens = COMPACT_USER_MESSAGE_MAX_TOKENS,
): ResponseItem[] {
  const history = [...initialContext];
  const selectedMessages: CompactedUserMessage[] = [];
  if (maxUserMessageTokens > 0) {
    let remaining = maxUserMessageTokens;
    for (let index = userMessages.length - 1; index >= 0; index -= 1) {
      const message = userMessages[index];
      if (message === undefined || remaining === 0) {
        break;
      }
      const tokens = approximateTokenCount(message.message);
      if (tokens <= remaining) {
        selectedMessages.unshift(message);
        remaining -= tokens;
      } else {
        selectedMessages.unshift({
          message: truncateText(
            message.message,
            Math.max(1, remaining * APPROX_CHARS_PER_TOKEN),
          ),
        });
        break;
      }
    }
  }

  for (const message of selectedMessages) {
    history.push({
      type: 'message',
      role: 'user',
      content: message.message,
    });
  }

  history.push({
    type: 'message',
    role: 'user',
    content:
      summaryText.trim().length === 0 ? '(no summary available)' : summaryText,
  });
  return history;
}

export function buildAutoCompactReplacementHistory(input: {
  storedHistory: ResponseItem[];
  summarySuffix: string;
}): ResponseItem[] {
  const summaryText = `${SUMMARY_PREFIX}\n${input.summarySuffix.trim()}`;
  return buildCompactedHistory(
    [],
    collectUserMessages(input.storedHistory),
    summaryText,
  );
}

export function extractAssistantSummaryFromModelOutput(
  output: Awaited<ReturnType<ReactModel['complete']>>,
): string | undefined {
  switch (output.kind) {
    case 'message':
      return output.content.trim().length === 0 ? undefined : output.content;
    case 'output_items': {
      const message = [...output.items]
        .reverse()
        .find((item) => item.kind === 'message');
      return message?.kind === 'message' && message.content.trim().length > 0
        ? message.content
        : undefined;
    }
    case 'tool_calls':
    case 'tool_call':
      return undefined;
  }
}

export function estimatePromptTokenCount(input: {
  storedHistory: ResponseItem[];
  turnItems: ResponseItem[];
  historyOptions?: Parameters<typeof prepareHistoryForPrompt>[1];
}): number {
  const promptHistory = prepareHistoryForPrompt(
    input.storedHistory,
    input.historyOptions ?? {},
  );
  return estimateHistoryTokenCount([...promptHistory, ...input.turnItems]);
}

export async function runAutoCompactTurn(input: {
  model: ReactModel;
  storedHistory: ResponseItem[];
  abortSignal?: AbortSignal;
}): Promise<
  | {
      status: 'compacted';
      summarySuffix: string;
      replacementHistory: ResponseItem[];
    }
  | { status: 'failed'; message: string }
> {
  const promptHistory = prepareHistoryForPrompt(input.storedHistory);
  const output = await input.model.complete({
    items: [
      ...promptHistory,
      {
        type: 'message',
        role: 'user',
        content: SUMMARIZATION_PROMPT,
      },
    ],
    tools: [],
    ...(input.abortSignal === undefined
      ? {}
      : { abortSignal: input.abortSignal }),
  });
  const summarySuffix = extractAssistantSummaryFromModelOutput(output);
  if (summarySuffix === undefined) {
    return {
      status: 'failed',
      message: 'Auto compaction returned an empty summary.',
    };
  }
  const replacementHistory = buildAutoCompactReplacementHistory({
    storedHistory: input.storedHistory,
    summarySuffix,
  });
  return {
    status: 'compacted',
    summarySuffix,
    replacementHistory,
  };
}

function approximateTokenCount(text: string): number {
  return Math.ceil(text.length / APPROX_CHARS_PER_TOKEN);
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}…`;
}
