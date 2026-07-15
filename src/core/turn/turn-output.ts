import type {
  ModelOutputItem,
  ModelTurnOutput,
  ToolResult,
} from '../../protocol/protocol';

export type ToolResultOutcome =
  | 'observed'
  | 'blocked'
  | 'failed'
  | 'approval_required';

export function readToolResultOutcome(
  toolResult: Pick<ToolResult, 'status' | 'success' | 'data'>,
): ToolResultOutcome {
  if (toolResult.status === 'approval_required') {
    return 'approval_required';
  }
  if (toolResult.status === 'blocked' || toolResult.status === 'failed') {
    return toolResult.status;
  }
  const outcome = readOutcomeFromData(toolResult.data);
  if (outcome !== undefined) {
    return outcome;
  }
  if (toolResult.success === false) {
    return 'failed';
  }
  return 'observed';
}

export function normalizeToolResultForHistory(
  toolResult: ToolResult,
): ToolResult {
  if (toolResult.status === 'approval_required') {
    return toolResult;
  }
  const outcome = readToolResultOutcome(toolResult);
  if (outcome === 'observed') {
    return {
      ...toolResult,
      status: 'observed',
      success: toolResult.success ?? true,
    };
  }
  return {
    ...toolResult,
    status: 'observed',
    success: false,
    data: {
      ...(toolResult.data ?? {}),
      outcome,
    },
  };
}

export function toolResultTurnItemStatus(
  toolResult: ToolResult,
): 'completed' | 'blocked' | 'failed' | 'approval_required' {
  const outcome = readToolResultOutcome(toolResult);
  if (outcome === 'approval_required') {
    return 'approval_required';
  }
  if (outcome === 'blocked' || outcome === 'failed') {
    return outcome;
  }
  return 'completed';
}

export function serializeToolResultForHistory(toolResult: ToolResult): string {
  const bounded = boundToolResultForModelHistory(
    normalizeToolResultForHistory(toolResult),
  );
  const payload: Record<string, unknown> = {
    tool: bounded.name,
    content: bounded.content,
    success: bounded.success ?? true,
  };
  const outcome = readOutcomeFromData(bounded.data);
  if (outcome !== undefined) {
    payload.outcome = outcome;
  }
  if (bounded.data !== undefined) {
    const dataWithoutOutcome = { ...bounded.data };
    delete dataWithoutOutcome.outcome;
    if (Object.keys(dataWithoutOutcome).length > 0) {
      payload.data = dataWithoutOutcome;
    }
  }
  return truncateHistoryOutput(JSON.stringify(payload, null, 2));
}

export function boundToolResultForModelHistory(
  toolResult: ToolResult,
): ToolResult {
  return {
    ...toolResult,
    content: boundToolResultContent(toolResult.content),
    ...(toolResult.data === undefined
      ? {}
      : { data: boundToolResultData(toolResult.data) }),
  };
}

function boundToolResultContent(content: string): string {
  const record = parseJsonRecord(content);
  if (record === undefined) {
    return content;
  }
  return JSON.stringify(boundToolResultRecord(record), null, 2);
}

function boundToolResultData(
  data: Record<string, unknown>,
): Record<string, unknown> {
  return boundToolResultRecord(data);
}

function boundToolResultRecord(
  record: Record<string, unknown>,
): Record<string, unknown> {
  if (record.operation === 'apply_patch' && Array.isArray(record.fileChanges)) {
    const bounded = { ...record };
    delete bounded.fileChanges;
    return bounded;
  }
  const artifact = readRecord(record.artifact);
  if (artifact === undefined) {
    return record;
  }

  const artifactWithoutPayloads = { ...artifact };
  delete artifactWithoutPayloads.filePayloads;
  const summary = readRecord(artifactWithoutPayloads.summary);
  const boundedSummary =
    summary === undefined
      ? artifactWithoutPayloads.summary
      : boundArtifactSummaryForModel(summary);

  return {
    ...record,
    artifact: {
      ...artifactWithoutPayloads,
      ...(boundedSummary === undefined ? {} : { summary: boundedSummary }),
    },
  };
}

function boundArtifactSummaryForModel(
  summary: Record<string, unknown>,
): Record<string, unknown> {
  if (!Array.isArray(summary.files)) {
    return summary;
  }

  return {
    ...summary,
    rawArtifactBodiesReturned: false,
    files: summary.files.flatMap((file) => {
      const record = readRecord(file);
      const path = readString(record?.path);
      if (path === undefined) {
        return [];
      }
      const content = readString(record?.content);
      return [
        {
          path,
          mediaType: readString(record?.mediaType) ?? 'text/plain',
          byteLength: content?.length ?? readNumber(record?.byteLength) ?? 0,
          rawBodyReturned: false,
        },
      ];
    }),
  };
}

function readOutcomeFromData(
  data: Record<string, unknown> | undefined,
): 'blocked' | 'failed' | undefined {
  if (data?.outcome === 'blocked' || data?.outcome === 'failed') {
    return data.outcome;
  }
  return undefined;
}

function parseJsonRecord(input: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(input) as unknown;
    return readRecord(parsed);
  } catch {
    return undefined;
  }
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

export function normalizeModelOutput(output: ModelTurnOutput): {
  items: ModelOutputItem[];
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
          kind: 'tool_call',
          toolCall,
        })),
      };
    case 'message':
    case 'tool_call':
      return {
        items: [output],
      };
  }
}

export function truncateHistoryOutput(output: string): string {
  const maxOutputLength = 12_000;
  if (output.length <= maxOutputLength) {
    return output;
  }

  const suffix = `\n[truncated ${output.length - maxOutputLength} chars]`;
  return `${output.slice(0, maxOutputLength - suffix.length)}${suffix}`;
}
