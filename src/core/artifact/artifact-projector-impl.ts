import type {
  BaseAgentEvent,
  ResponseItem,
  ToolResult,
} from '../../protocol/protocol';
import { projectArtifactPayloadsFromArtifactUpdatedEvents } from './artifact-updated-projector';
import {
  readHostArtifactFile,
  statHostArtifactFile,
  type ArtifactMediaType,
} from './host-artifact-store';
import { isReviewArtifactPackageKind } from './artifact-kinds';
import {
  ReviewArtifactFilePayloadSchema,
  ReviewArtifactPayloadSchema,
  type ProjectedArtifactMetadata,
  type ReviewArtifactFilePayload,
  type ReviewArtifactPayload,
  type ReviewArtifactSummary,
} from './artifact-projector-types';

export function artifactSummariesFromHistory(
  sessionId: string,
  history: ResponseItem[],
  rootDir?: string,
): ReviewArtifactSummary[] {
  return projectArtifactPayloadsFromHistory(sessionId, history, rootDir).map(
    artifactSummaryFromPayload,
  );
}

export function projectArtifactMetadataFromHistory(input: {
  sessionId: string;
  history: ResponseItem[];
  includeSourceDraft?: boolean;
  rootDir?: string;
}): ProjectedArtifactMetadata[] {
  return projectArtifactPayloadsFromHistory(
    input.sessionId,
    input.history,
    input.rootDir,
  ).map((payload) => ({
    key: payload.key,
    kind: payload.kind,
    summary: payload.summary,
    sourceDraftAvailable: payload.sourceDraft !== undefined,
    ...(payload.sourceToolCallId === undefined
      ? {}
      : { sourceToolCallId: payload.sourceToolCallId }),
    files: payload.files.map((file) => ({
      path: file.path,
      mediaType: file.mediaType,
      byteLength: resolveArtifactFileByteLength({
        sessionId: input.sessionId,
        file,
        summary: payload.summary,
        ...(payload.sourceToolCallId === undefined
          ? {}
          : { callId: payload.sourceToolCallId }),
        ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
      }),
    })),
    ...(input.includeSourceDraft === true && payload.sourceDraft !== undefined
      ? { sourceDraft: payload.sourceDraft }
      : {}),
  }));
}

export function findProjectedArtifactFile(input: {
  sessionId: string;
  history: ResponseItem[];
  artifactKey: string;
  filePath: string;
  rootDir?: string;
}): ReviewArtifactFilePayload | undefined {
  if (!isSafeArtifactFilePath(input.filePath)) {
    return undefined;
  }
  const payload = projectArtifactPayloadsFromHistory(
    input.sessionId,
    input.history,
    input.rootDir,
  ).find((candidate) => candidate.key === input.artifactKey);
  const file = payload?.files.find(
    (candidate) => candidate.path === input.filePath,
  );
  if (file === undefined || payload?.sourceToolCallId === undefined) {
    return undefined;
  }
  if (file.content.length > 0) {
    return file;
  }
  const content = readHostArtifactFile({
    sessionId: input.sessionId,
    callId: payload.sourceToolCallId,
    filePath: file.path,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
  if (content === undefined) {
    return undefined;
  }
  return { ...file, content };
}

export function projectArtifactPayloadsFromSession(input: {
  sessionId: string;
  history: ResponseItem[];
  protocolEvents?: BaseAgentEvent[];
  rootDir?: string;
}): ReviewArtifactPayload[] {
  const fromHistory = projectArtifactPayloadsFromHistory(
    input.sessionId,
    input.history,
    input.rootDir,
    input.protocolEvents,
  );
  if (input.protocolEvents === undefined || input.protocolEvents.length === 0) {
    return fromHistory;
  }
  const fromEvents = projectArtifactPayloadsFromArtifactUpdatedEvents({
    sessionId: input.sessionId,
    protocolEvents: input.protocolEvents,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
  const merged = [...fromHistory];
  for (const payload of fromEvents) {
    upsertArtifactPayload(merged, payload);
  }
  // Events may overwrite history payloads without sourceDraft; reattach draft
  // recovered from protocol tool-call arguments when available.
  const callArguments = functionCallArgumentsByCallId(
    input.history,
    input.protocolEvents,
  );
  for (let index = 0; index < merged.length; index += 1) {
    const payload = merged[index];
    if (payload === undefined || payload.sourceDraft !== undefined) {
      continue;
    }
    if (payload.sourceToolCallId === undefined) {
      continue;
    }
    const sourceDraft = sourceDraftFromCallArguments(
      callArguments.get(payload.sourceToolCallId),
      payload.kind,
    );
    if (sourceDraft !== undefined) {
      merged[index] = { ...payload, sourceDraft };
    }
  }
  return merged;
}

export function projectArtifactPayloadsFromHistory(
  sessionId: string,
  history: ResponseItem[],
  rootDir?: string,
  protocolEvents?: BaseAgentEvent[],
): ReviewArtifactPayload[] {
  const callArguments = functionCallArgumentsByCallId(history, protocolEvents);
  const payloads: ReviewArtifactPayload[] = [];
  for (const item of history) {
    if (item.type !== 'function_call_output') {
      continue;
    }
    const payload = parseArtifactPayloadFromHistoryItem(
      sessionId,
      {
        toolCallId: item.callId,
        name: item.name ?? 'tool',
        status: item.status ?? 'observed',
        content: item.output,
      },
      callArguments,
      rootDir,
    );
    if (payload !== undefined) {
      upsertArtifactPayload(payloads, payload);
    }
  }
  return payloads;
}

export function artifactSummaryFromPayload(
  payload: ReviewArtifactPayload,
): ReviewArtifactSummary {
  return {
    key: payload.key,
    schema: payload.kind,
    summary: JSON.stringify(payload.summary),
  };
}

export function upsertArtifactPayload(
  artifacts: ReviewArtifactPayload[],
  artifact: ReviewArtifactPayload,
): void {
  const index = artifacts.findIndex(
    (candidate) => candidate.key === artifact.key,
  );
  if (index === -1) {
    artifacts.push(artifact);
  } else {
    artifacts[index] = artifact;
  }
}

export function functionCallArgumentsByCallId(
  history: ResponseItem[],
  protocolEvents?: BaseAgentEvent[],
): Map<string, Record<string, unknown>> {
  const result = new Map<string, Record<string, unknown>>();
  for (const item of history) {
    if (item.type === 'function_call') {
      result.set(item.callId, item.arguments);
    }
  }
  // Stored model history often drops large tool arguments. Protocol item
  // events still carry the full structured payload for artifact UI.
  if (protocolEvents !== undefined) {
    for (const event of protocolEvents) {
      if (event.type !== 'item_completed' && event.type !== 'item_started') {
        continue;
      }
      const dynamicToolCall = event.dynamicToolCall;
      if (
        dynamicToolCall === undefined ||
        typeof dynamicToolCall.id !== 'string' ||
        dynamicToolCall.id.length === 0
      ) {
        continue;
      }
      const args = readRecord(dynamicToolCall.arguments);
      if (args === undefined || Object.keys(args).length === 0) {
        continue;
      }
      const existing = result.get(dynamicToolCall.id);
      if (existing === undefined || Object.keys(existing).length === 0) {
        result.set(dynamicToolCall.id, args);
      }
    }
  }
  return result;
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseArtifactPayloadFromHistoryItem(
  sessionId: string,
  toolResult: Pick<ToolResult, 'toolCallId' | 'name' | 'status' | 'content'>,
  callArguments: Map<string, Record<string, unknown>>,
  rootDir?: string,
): ReviewArtifactPayload | undefined {
  if (toolResult.status !== 'observed') {
    return undefined;
  }
  const contentRecord = parseJsonRecord(toolResult.content);
  const dataArtifact = readArtifactObject(
    contentRecord?.data && typeof contentRecord.data === 'object'
      ? (contentRecord.data as Record<string, unknown>).artifact
      : undefined,
  );
  const wrappedArtifact =
    parseArtifactRecordFromWrappedToolContent(contentRecord);
  const rawArtifact =
    dataArtifact ??
    readArtifactObject(contentRecord?.artifact) ??
    (wrappedArtifact === undefined
      ? undefined
      : {
          payloadKey: wrappedArtifact.payloadKey,
          kind: wrappedArtifact.kind,
          summary: wrappedArtifact.summary,
        });
  const artifact = parseArtifactRecord(rawArtifact);
  if (artifact === undefined || !isReviewArtifactPackageKind(artifact.kind)) {
    return undefined;
  }
  const sourceDraft = sourceDraftFromCallArguments(
    callArguments.get(toolResult.toolCallId),
    artifact.kind,
  );
  return ReviewArtifactPayloadSchema.parse({
    key: artifact.payloadKey,
    kind: artifact.kind,
    summary: artifact.summary,
    files: filesForArtifact({
      sessionId,
      callId: toolResult.toolCallId,
      rawArtifact,
      summary: artifact.summary,
      ...(rootDir === undefined ? {} : { rootDir }),
    }),
    sourceToolCallId: toolResult.toolCallId,
    ...(sourceDraft === undefined ? {} : { sourceDraft }),
  });
}

function filesForArtifact(input: {
  sessionId: string;
  callId: string;
  rawArtifact: Record<string, unknown> | undefined;
  summary: Record<string, unknown>;
  rootDir?: string;
}): ReviewArtifactFilePayload[] {
  const inlinePayloads = readInlineFilePayloads(
    input.rawArtifact?.filePayloads,
  );
  if (inlinePayloads.length > 0) {
    return inlinePayloads;
  }
  return fileDescriptorsFromSummary(input.summary, {
    sessionId: input.sessionId,
    callId: input.callId,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
}

function readInlineFilePayloads(input: unknown): ReviewArtifactFilePayload[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input.flatMap((file) => {
    const parsed = ReviewArtifactFilePayloadSchema.safeParse(file);
    return parsed.success ? [parsed.data] : [];
  });
}

function parseArtifactRecordFromWrappedToolContent(
  contentRecord: Record<string, unknown> | undefined,
): ReturnType<typeof parseArtifactRecord> {
  if (
    contentRecord === undefined ||
    typeof contentRecord.content !== 'string'
  ) {
    return undefined;
  }
  const nested = parseJsonRecord(contentRecord.content);
  const artifactFromData = readArtifactObject(
    nested?.data && typeof nested.data === 'object'
      ? (nested.data as Record<string, unknown>).artifact
      : undefined,
  );
  return (
    parseArtifactRecord(artifactFromData) ??
    parseArtifactRecord(nested?.artifact)
  );
}

function sourceDraftFromCallArguments(
  args: Record<string, unknown> | undefined,
  kind: string,
): unknown {
  if (args === undefined) {
    return undefined;
  }
  void kind;
  return args.sourceDraft;
}

function parseArtifactRecord(input: unknown):
  | {
      payloadKey: string;
      kind: string;
      summary: Record<string, unknown>;
    }
  | undefined {
  if (input === null || typeof input !== 'object') {
    return undefined;
  }
  const candidate = input as Record<string, unknown>;
  if (
    typeof candidate.payloadKey !== 'string' ||
    typeof candidate.kind !== 'string' ||
    candidate.summary === null ||
    typeof candidate.summary !== 'object'
  ) {
    return undefined;
  }
  return {
    payloadKey: candidate.payloadKey,
    kind: candidate.kind,
    summary: candidate.summary as Record<string, unknown>,
  };
}

function parseJsonRecord(input: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(input) as unknown;
    return parsed !== null && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function readArtifactObject(
  input: unknown,
): Record<string, unknown> | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return undefined;
  }
  return input as Record<string, unknown>;
}

function fileDescriptorsFromSummary(
  summary: Record<string, unknown>,
  hostContext?: {
    sessionId: string;
    callId: string;
    rootDir?: string;
  },
): ReviewArtifactFilePayload[] {
  if (!Array.isArray(summary.files)) {
    return [];
  }
  return summary.files.flatMap((file) => {
    if (file === null || typeof file !== 'object' || Array.isArray(file)) {
      return [];
    }
    const candidate = file as Record<string, unknown>;
    if (typeof candidate.path !== 'string') {
      return [];
    }
    const mediaType = normalizeArtifactMediaType(candidate.mediaType);
    const inlineContent =
      typeof candidate.content === 'string' ? candidate.content : '';
    const byteLength =
      typeof candidate.byteLength === 'number' && candidate.byteLength >= 0
        ? candidate.byteLength
        : inlineContent.length > 0
          ? Buffer.byteLength(inlineContent, 'utf8')
          : hostContext === undefined
            ? 0
            : (statHostArtifactFile({
                sessionId: hostContext.sessionId,
                callId: hostContext.callId,
                filePath: candidate.path,
                ...(hostContext.rootDir === undefined
                  ? {}
                  : { rootDir: hostContext.rootDir }),
              })?.byteLength ?? 0);
    if (byteLength === 0 && inlineContent.length === 0) {
      return [];
    }
    return [
      {
        path: candidate.path,
        mediaType,
        content: inlineContent,
      },
    ];
  });
}

function resolveArtifactFileByteLength(input: {
  sessionId: string;
  callId?: string;
  file: ReviewArtifactFilePayload;
  summary: Record<string, unknown>;
  rootDir?: string;
}): number {
  if (input.file.content.length > 0) {
    return Buffer.byteLength(input.file.content, 'utf8');
  }
  if (input.callId !== undefined) {
    const onDisk = statHostArtifactFile({
      sessionId: input.sessionId,
      callId: input.callId,
      filePath: input.file.path,
      ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
    });
    if (onDisk !== undefined) {
      return onDisk.byteLength;
    }
  }
  if (!Array.isArray(input.summary.files)) {
    return 0;
  }
  for (const candidate of input.summary.files) {
    if (
      candidate === null ||
      typeof candidate !== 'object' ||
      Array.isArray(candidate)
    ) {
      continue;
    }
    const record = candidate as Record<string, unknown>;
    if (
      record.path === input.file.path &&
      typeof record.byteLength === 'number' &&
      record.byteLength >= 0
    ) {
      return record.byteLength;
    }
  }
  return 0;
}

function normalizeArtifactMediaType(value: unknown): ArtifactMediaType {
  if (
    value === 'text/plain' ||
    value === 'text/markdown' ||
    value === 'text/csv' ||
    value === 'text/html' ||
    value === 'application/json' ||
    value === 'image/svg+xml' ||
    value === 'image/png' ||
    value === 'image/jpeg' ||
    value === 'image/webp' ||
    value === 'image/gif' ||
    value === 'application/octet-stream'
  ) {
    return value;
  }
  return 'text/plain';
}

function isSafeArtifactFilePath(filePath: string): boolean {
  return (
    filePath.length > 0 &&
    !filePath.startsWith('/') &&
    !filePath.split('/').some((segment) => segment === '..' || segment === '')
  );
}
