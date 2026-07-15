import type { BaseAgentEvent, ResponseItem } from '../../protocol/protocol';

const EPHEMERAL_PROTOCOL_EVENT_TYPES = new Set<BaseAgentEvent['type']>([
  'item_updated',
]);

export function shouldPersistHistoryItemForRollout(
  item: ResponseItem,
): boolean {
  switch (item.type) {
    case 'message':
    case 'reasoning':
    case 'function_call':
    case 'function_call_output':
      return true;
    default:
      return false;
  }
}

export function shouldPersistProtocolEventForRollout(
  event: BaseAgentEvent,
): boolean {
  return !EPHEMERAL_PROTOCOL_EVENT_TYPES.has(event.type);
}

export function historyItemContainsArtifactEnvelope(
  item: ResponseItem,
): boolean {
  if (item.type !== 'function_call_output') {
    return false;
  }
  const record = parseJsonRecord(item.output);
  if (record === undefined) {
    return false;
  }
  const artifact = readRecord(record.artifact);
  return (
    artifact !== undefined &&
    typeof artifact.payloadKey === 'string' &&
    typeof artifact.kind === 'string'
  );
}

export function stripLargeArtifactPayloadsFromHistoryOutput(
  output: string,
): string {
  const record = parseJsonRecord(output);
  if (record === undefined) {
    return output;
  }
  const artifact = readRecord(record.artifact);
  if (artifact === undefined || !('filePayloads' in artifact)) {
    return output;
  }
  const artifactWithoutPayloads = { ...artifact };
  delete artifactWithoutPayloads.filePayloads;
  return JSON.stringify(
    {
      ...record,
      artifact: artifactWithoutPayloads,
    },
    null,
    2,
  );
}

export function sanitizeHistoryItemForRollout(
  item: ResponseItem,
): ResponseItem | undefined {
  if (!shouldPersistHistoryItemForRollout(item)) {
    return undefined;
  }
  if (item.type !== 'function_call_output') {
    return item;
  }
  return {
    ...item,
    output: stripLargeArtifactPayloadsFromHistoryOutput(item.output),
  };
}

export function filterHistoryItemsForRollout(
  items: ResponseItem[],
): ResponseItem[] {
  return items.flatMap((item) => {
    const sanitized = sanitizeHistoryItemForRollout(item);
    return sanitized === undefined ? [] : [sanitized];
  });
}

export function filterProtocolEventsForRollout(
  events: BaseAgentEvent[],
): BaseAgentEvent[] {
  return events.filter(shouldPersistProtocolEventForRollout);
}

function parseJsonRecord(input: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(input) as unknown;
    return parsed !== null &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function readRecord(input: unknown): Record<string, unknown> | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return undefined;
  }
  return input as Record<string, unknown>;
}
