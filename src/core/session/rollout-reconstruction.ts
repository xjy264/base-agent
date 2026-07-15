import type { ResponseItem } from '../../protocol/protocol';
import type { BaseAgentRolloutLine } from './session-rollout';

type HistoryCompactedRolloutLine = Extract<
  BaseAgentRolloutLine,
  { type: 'history_compacted' }
>;

export function readCompactionReplacementHistory(
  line: HistoryCompactedRolloutLine,
): ResponseItem[] {
  if ('replacementHistory' in line && Array.isArray(line.replacementHistory)) {
    return [...line.replacementHistory];
  }
  return [...line.history];
}

function sessionRolloutLines(
  lines: BaseAgentRolloutLine[],
  sessionId: string,
): BaseAgentRolloutLine[] {
  return lines.filter(
    (line) => line.type !== 'rollout_meta' && line.sessionId === sessionId,
  );
}

export function reconstructHistoriesFromSessionRolloutLines(
  lines: BaseAgentRolloutLine[],
  sessionId: string,
): { transcriptHistory: ResponseItem[]; modelHistory: ResponseItem[] } {
  const sessionLines = sessionRolloutLines(lines, sessionId);
  let transcriptHistory: ResponseItem[] = [];
  let latestCompactIndex = -1;
  let replacementHistory: ResponseItem[] | undefined;

  for (const line of sessionLines) {
    switch (line.type) {
      case 'history_appended':
        transcriptHistory.push(...line.items);
        break;
      case 'history_replaced':
        transcriptHistory = [...line.history];
        break;
      case 'history_compacted': {
        latestCompactIndex = sessionLines.indexOf(line);
        replacementHistory = readCompactionReplacementHistory(line);
        break;
      }
      default:
        break;
    }
  }

  let modelHistory: ResponseItem[];
  if (latestCompactIndex === -1) {
    modelHistory = [...transcriptHistory];
  } else {
    const postCompactAppends: ResponseItem[] = [];
    for (const line of sessionLines.slice(latestCompactIndex + 1)) {
      if (line.type === 'history_appended') {
        postCompactAppends.push(...line.items);
      } else if (line.type === 'history_replaced') {
        modelHistory = [...line.history];
        return finalizeTranscriptFallback(
          transcriptHistory,
          replacementHistory,
          {
            transcriptHistory,
            modelHistory,
          },
        );
      }
    }
    modelHistory = [...(replacementHistory ?? []), ...postCompactAppends];
  }

  return finalizeTranscriptFallback(transcriptHistory, replacementHistory, {
    transcriptHistory,
    modelHistory,
  });
}

function finalizeTranscriptFallback(
  transcriptHistory: ResponseItem[],
  replacementHistory: ResponseItem[] | undefined,
  result: { transcriptHistory: ResponseItem[]; modelHistory: ResponseItem[] },
): { transcriptHistory: ResponseItem[]; modelHistory: ResponseItem[] } {
  if (
    result.transcriptHistory.length === 0 &&
    replacementHistory !== undefined &&
    replacementHistory.length > 0
  ) {
    return {
      transcriptHistory: [...replacementHistory],
      modelHistory: result.modelHistory,
    };
  }
  return result;
}
