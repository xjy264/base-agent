import type { ResponseItem } from '../../protocol/protocol';

export type StoredHistoryCompactionOptions = {
  maxItems?: number;
  maxOutputChars?: number;
};

export type StoredHistoryCompactionAudit = {
  compactionPerformed: boolean;
  omittedItemCount: number;
  truncatedOutputCount: number;
  retainedItemCount: number;
};

export function compactStoredHistory(
  history: ResponseItem[],
  options: StoredHistoryCompactionOptions,
): { history: ResponseItem[]; audit: StoredHistoryCompactionAudit } {
  let nextHistory = history.map((item) => ({ ...item }));
  let truncatedOutputCount = 0;

  if (options.maxOutputChars !== undefined) {
    nextHistory = nextHistory.map((item) => {
      if (item.type !== 'function_call_output') {
        return item;
      }
      const truncated = truncateStoredOutput(
        item.output,
        options.maxOutputChars ?? 0,
      );
      if (truncated.output !== item.output) {
        truncatedOutputCount += 1;
      }
      return {
        ...item,
        output: truncated.output,
      };
    });
  }

  let omittedItemCount = 0;
  if (options.maxItems !== undefined && nextHistory.length > options.maxItems) {
    if (options.maxItems <= 1) {
      omittedItemCount = nextHistory.length;
      nextHistory = [
        {
          type: 'message',
          role: 'system',
          content: `Stored history compacted: omitted ${omittedItemCount} older stored response item(s).`,
        },
      ];
    } else {
      const tailCount = options.maxItems - 1;
      omittedItemCount = nextHistory.length - tailCount;
      nextHistory = [
        {
          type: 'message',
          role: 'system',
          content: `Stored history compacted: omitted ${omittedItemCount} older stored response item(s).`,
        },
        ...nextHistory.slice(-tailCount),
      ];
    }
  }

  const compactionPerformed = omittedItemCount > 0 || truncatedOutputCount > 0;

  return {
    history: nextHistory,
    audit: {
      compactionPerformed,
      omittedItemCount,
      truncatedOutputCount,
      retainedItemCount: nextHistory.length,
    },
  };
}

function truncateStoredOutput(
  output: string,
  maxChars: number,
): { output: string } {
  if (maxChars <= 0 || output.length <= maxChars) {
    return { output };
  }

  const suffix = `\n[truncated ${output.length - maxChars} chars]`;
  const budget = Math.max(1, maxChars - suffix.length);
  return {
    output: `${output.slice(0, budget)}${suffix}`,
  };
}
