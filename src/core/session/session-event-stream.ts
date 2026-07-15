import { Injectable } from '@nestjs/common';
import type {
  BaseAgentEvent,
  ReactRuntimeEvent,
} from '../../protocol/protocol';
import type { CoreSessionSnapshot } from './session-snapshot';

export type SessionStreamKind = 'runtime' | 'protocol' | 'raw_response';

export type SessionStreamEntry = {
  streamSequence: number;
  recordedAt?: string | undefined;
  kind: SessionStreamKind;
  eventType: string;
  payload: unknown;
  submissionId?: string | undefined;
  turnId?: string | undefined;
  itemId?: string | undefined;
  toolCallId?: string | undefined;
  responseId?: string | undefined;
  traceId?: string | undefined;
  traceState?: string | undefined;
};

export type SessionRelayLogRecord = Omit<SessionStreamEntry, 'payload'> & {
  event: 'runtime_relay_append';
  sessionId: string;
};

export function readSessionStreamSequence(
  session: CoreSessionSnapshot,
): number {
  return session.streamSequence ?? 0;
}

export function ensureSessionStreamState(session: CoreSessionSnapshot): void {
  if (session.streamLog === undefined) {
    session.streamLog = [];
  }
  if (session.streamSequence === undefined) {
    session.streamSequence = 0;
  }
}

export function appendSessionStreamEntries(
  session: CoreSessionSnapshot,
  runtimeEvents: ReactRuntimeEvent[],
  protocolEvents: BaseAgentEvent[],
  correlation: { traceId?: string; traceState?: string } = {},
): SessionStreamEntry[] {
  ensureSessionStreamState(session);
  const appended: SessionStreamEntry[] = [];
  for (const event of runtimeEvents) {
    const streamSequence = session.streamSequence + 1;
    session.streamSequence = streamSequence;
    const entry: SessionStreamEntry = {
      streamSequence,
      recordedAt: new Date().toISOString(),
      kind: 'runtime',
      eventType: event.type,
      payload: event,
      ...correlationFields(event),
      ...(correlation.traceId === undefined
        ? {}
        : { traceId: correlation.traceId }),
      ...(correlation.traceState === undefined
        ? {}
        : { traceState: correlation.traceState }),
    };
    session.streamLog.push(entry);
    appended.push(entry);
  }
  for (const event of protocolEvents) {
    const streamSequence = session.streamSequence + 1;
    session.streamSequence = streamSequence;
    const entry: SessionStreamEntry = {
      streamSequence,
      recordedAt: new Date().toISOString(),
      kind: event.type === 'raw_response' ? 'raw_response' : 'protocol',
      eventType: event.type,
      payload: event,
      ...correlationFields(event),
      ...(correlation.traceId === undefined
        ? {}
        : { traceId: correlation.traceId }),
      ...(correlation.traceState === undefined
        ? {}
        : { traceState: correlation.traceState }),
    };
    session.streamLog.push(entry);
    appended.push(entry);
  }
  return appended;
}

export type SessionStreamAppendBatch = {
  events: ReactRuntimeEvent[];
  protocolEvents: BaseAgentEvent[];
  traceId?: string;
  traceState?: string;
};

export function rebuildSessionStreamLogFromBatches(
  session: CoreSessionSnapshot,
  batches: SessionStreamAppendBatch[],
): void {
  ensureSessionStreamState(session);
  session.streamLog = [];
  session.streamSequence = 0;
  for (const batch of batches) {
    if (batch.events.length === 0 && batch.protocolEvents.length === 0) {
      continue;
    }
    appendSessionStreamEntries(session, batch.events, batch.protocolEvents, {
      ...(batch.traceId === undefined ? {} : { traceId: batch.traceId }),
      ...(batch.traceState === undefined
        ? {}
        : { traceState: batch.traceState }),
    });
  }
}

export function migrateLegacySessionStreamLog(
  session: CoreSessionSnapshot,
  batches?: SessionStreamAppendBatch[],
): void {
  ensureSessionStreamState(session);
  if (session.streamLog.length > 0) {
    return;
  }
  if (batches !== undefined && batches.length > 0) {
    rebuildSessionStreamLogFromBatches(session, batches);
    return;
  }
  if (session.events.length === 0 && session.protocolEvents.length === 0) {
    return;
  }
  rebuildSessionStreamLogFromBatches(session, [
    { events: session.events, protocolEvents: session.protocolEvents },
  ]);
}

export function listSessionStreamEntriesAfter(
  session: CoreSessionSnapshot,
  afterSequence: number,
): SessionStreamEntry[] {
  ensureSessionStreamState(session);
  return session.streamLog.filter(
    (entry) => entry.streamSequence > afterSequence,
  );
}

export function createSessionStreamEnvelope(entry: SessionStreamEntry): {
  event: string;
  data: Record<string, unknown>;
} {
  const payload =
    entry.payload !== null &&
    typeof entry.payload === 'object' &&
    !Array.isArray(entry.payload)
      ? (entry.payload as Record<string, unknown>)
      : { value: entry.payload };
  return {
    event: entry.eventType,
    data: {
      ...payload,
      streamSequence: entry.streamSequence,
      ...(entry.recordedAt === undefined
        ? {}
        : { recordedAt: entry.recordedAt }),
      relayKind: entry.kind,
      ...(entry.submissionId === undefined
        ? {}
        : { submissionId: entry.submissionId }),
      ...(entry.turnId === undefined ? {} : { turnId: entry.turnId }),
      ...(entry.itemId === undefined ? {} : { itemId: entry.itemId }),
      ...(entry.toolCallId === undefined
        ? {}
        : { toolCallId: entry.toolCallId }),
      ...(entry.responseId === undefined
        ? {}
        : { responseId: entry.responseId }),
      ...(entry.traceId === undefined ? {} : { traceId: entry.traceId }),
      ...(entry.traceState === undefined
        ? {}
        : { traceState: entry.traceState }),
    },
  };
}

export function formatSessionStreamSseChunk(entry: SessionStreamEntry): string {
  const envelope = createSessionStreamEnvelope(entry);
  return `id: ${entry.streamSequence}\nevent: ${envelope.event}\ndata: ${JSON.stringify(envelope.data)}\n\n`;
}

export function parseAfterSequenceQuery(raw: string | undefined): number {
  const normalized = raw?.trim();
  if (normalized === undefined || normalized.length === 0) {
    return 0;
  }
  if (!/^\d+$/.test(normalized)) {
    throw new Error('afterSequence must be a non-negative integer.');
  }
  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('afterSequence must be a non-negative integer.');
  }
  return parsed;
}

export function createSessionRelayLogRecord(
  sessionId: string,
  entry: SessionStreamEntry,
): SessionRelayLogRecord {
  return {
    event: 'runtime_relay_append',
    sessionId,
    streamSequence: entry.streamSequence,
    ...(entry.recordedAt === undefined ? {} : { recordedAt: entry.recordedAt }),
    kind: entry.kind,
    eventType: entry.eventType,
    ...(entry.submissionId === undefined
      ? {}
      : { submissionId: entry.submissionId }),
    ...(entry.turnId === undefined ? {} : { turnId: entry.turnId }),
    ...(entry.itemId === undefined ? {} : { itemId: entry.itemId }),
    ...(entry.toolCallId === undefined ? {} : { toolCallId: entry.toolCallId }),
    ...(entry.responseId === undefined ? {} : { responseId: entry.responseId }),
    ...(entry.traceId === undefined ? {} : { traceId: entry.traceId }),
    ...(entry.traceState === undefined ? {} : { traceState: entry.traceState }),
  };
}

function correlationFields(
  payload: unknown,
): Omit<
  Partial<SessionStreamEntry>,
  'streamSequence' | 'recordedAt' | 'kind' | 'eventType' | 'payload'
> {
  const record = readRecord(payload);
  if (record === undefined) {
    return {};
  }
  const toolCall = readRecord(record.toolCall);
  const result = readRecord(record.result);
  const rawPayload = readRecord(record.payload);
  const rawResponse = readRecord(rawPayload?.response);
  const toolCallId =
    readString(record.toolCallId) ??
    readString(toolCall?.id) ??
    readString(result?.toolCallId);
  const traceId = readString(record.traceId);
  const turnId = readString(record.turnId);
  const submissionId = readString(record.submissionId) ?? turnId;
  const responseId =
    readString(record.responseId) ??
    readString(rawPayload?.response_id) ??
    readString(rawResponse?.id);
  return {
    ...(submissionId === undefined ? {} : { submissionId }),
    ...(turnId === undefined ? {} : { turnId }),
    ...stringField(record, 'itemId'),
    ...(toolCallId === undefined ? {} : { toolCallId }),
    ...(responseId === undefined ? {} : { responseId }),
    ...(traceId === undefined ? {} : { traceId }),
  };
}

function stringField(
  record: Record<string, unknown>,
  key: string,
): Record<string, string> {
  const value = readString(record[key]);
  return value === undefined ? {} : { [key]: value };
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function publishAppendedSessionStreamEntries(input: {
  hub: SessionEventStreamHub | undefined;
  sessionId: string;
  appendedEntries: SessionStreamEntry[];
}): void {
  if (input.hub === undefined) {
    return;
  }
  for (const entry of input.appendedEntries) {
    input.hub.publish(input.sessionId, entry);
  }
}

@Injectable()
export class SessionEventStreamHub {
  private readonly listeners = new Map<
    string,
    Set<(entry: SessionStreamEntry) => void>
  >();

  subscribe(
    sessionId: string,
    listener: (entry: SessionStreamEntry) => void,
  ): () => void {
    const bucket = this.listeners.get(sessionId) ?? new Set();
    bucket.add(listener);
    this.listeners.set(sessionId, bucket);
    return () => {
      bucket.delete(listener);
      if (bucket.size === 0) {
        this.listeners.delete(sessionId);
      }
    };
  }

  publish(sessionId: string, entry: SessionStreamEntry): void {
    const bucket = this.listeners.get(sessionId);
    if (bucket === undefined) {
      return;
    }
    for (const listener of bucket) {
      try {
        listener(entry);
      } catch {
        // A disconnected or faulty observer must never break session append.
      }
    }
  }
}
