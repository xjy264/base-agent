import type { BaseAgentEvent } from '../../protocol/protocol';
import { isReviewArtifactPackageKind } from './artifact-kinds';
import { mediaTypeForArtifactPath } from './artifact-media-type';
import {
  listHostArtifactBundleFiles,
  type ArtifactMediaType,
} from './host-artifact-store';
import {
  ReviewArtifactFilePayloadSchema,
  ReviewArtifactPayloadSchema,
  type ReviewArtifactPayload,
} from './artifact-projector-types';

export function projectArtifactPayloadsFromArtifactUpdatedEvents(input: {
  sessionId: string;
  protocolEvents: BaseAgentEvent[];
  rootDir?: string;
}): ReviewArtifactPayload[] {
  const payloads: ReviewArtifactPayload[] = [];
  for (let index = 0; index < input.protocolEvents.length; index += 1) {
    const event = input.protocolEvents[index];
    if (event === undefined || event.type !== 'artifact_updated') {
      continue;
    }
    const payload = artifactPayloadFromUpdatedEvent({
      sessionId: input.sessionId,
      event,
      sourceToolCallId:
        event.sourceToolCallId ??
        precedingToolResultCallId(input.protocolEvents, index),
      ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
    });
    if (payload !== undefined) {
      upsertArtifactPayload(payloads, payload);
    }
  }
  return payloads;
}

function artifactPayloadFromUpdatedEvent(input: {
  sessionId: string;
  event: Extract<BaseAgentEvent, { type: 'artifact_updated' }>;
  sourceToolCallId: string | undefined;
  rootDir?: string | undefined;
}): ReviewArtifactPayload | undefined {
  const kind = input.event.kind;
  const summary = readRecord(input.event.summary);
  const sourceToolCallId =
    input.event.sourceToolCallId ?? input.sourceToolCallId;
  if (
    kind === undefined ||
    summary === undefined ||
    sourceToolCallId === undefined ||
    !isReviewArtifactPackageKind(kind)
  ) {
    return legacyArtifactPayloadFromUpdatedEvent(input);
  }
  return ReviewArtifactPayloadSchema.parse({
    key: input.event.payloadKey,
    kind,
    summary,
    files: filesForArtifactSummary({
      sessionId: input.sessionId,
      callId: sourceToolCallId,
      summary,
      ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
    }),
    sourceToolCallId,
  });
}

function legacyArtifactPayloadFromUpdatedEvent(input: {
  sessionId: string;
  event: Extract<BaseAgentEvent, { type: 'artifact_updated' }>;
  sourceToolCallId: string | undefined;
  rootDir?: string | undefined;
}): ReviewArtifactPayload | undefined {
  const sourceToolCallId = input.sourceToolCallId;
  if (sourceToolCallId === undefined) {
    return undefined;
  }
  const kind = kindFromPayloadKey(input.event.payloadKey);
  if (kind === undefined || !isReviewArtifactPackageKind(kind)) {
    return undefined;
  }
  const files = listHostArtifactBundleFiles({
    sessionId: input.sessionId,
    callId: sourceToolCallId,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  }).map((file) =>
    ReviewArtifactFilePayloadSchema.parse({
      path: file.path,
      mediaType: file.mediaType,
      content: '',
    }),
  );
  if (files.length === 0) {
    return undefined;
  }
  return ReviewArtifactPayloadSchema.parse({
    key: input.event.payloadKey,
    kind,
    summary: {
      provider: 'host_artifacts',
      reviewOnly: true,
      releaseClaimBlocked: true,
      files: files.map((file) => ({
        path: file.path,
        mediaType: file.mediaType,
        byteLength: byteLengthForHostFile({
          sessionId: input.sessionId,
          callId: sourceToolCallId,
          file,
          ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
        }),
        rawBodyReturned: false,
      })),
    },
    files,
    sourceToolCallId,
  });
}

function filesForArtifactSummary(input: {
  sessionId: string;
  callId: string;
  summary: Record<string, unknown>;
  rootDir?: string | undefined;
}): ReviewArtifactPayload['files'] {
  const onDisk = listHostArtifactBundleFiles({
    sessionId: input.sessionId,
    callId: input.callId,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
  if (!Array.isArray(input.summary.files)) {
    return onDisk.map((file) =>
      ReviewArtifactFilePayloadSchema.parse({
        path: file.path,
        mediaType: file.mediaType,
        content: '',
      }),
    );
  }
  return input.summary.files.flatMap((file) => {
    const record = readRecord(file);
    const path = readString(record?.path);
    if (path === undefined) {
      return [];
    }
    const onDiskFile = onDisk.find((candidate) => candidate.path === path);
    if (onDiskFile === undefined) {
      return [];
    }
    return [
      ReviewArtifactFilePayloadSchema.parse({
        path,
        mediaType: normalizeArtifactMediaType(
          record?.mediaType,
          onDiskFile.path,
        ),
        content: '',
      }),
    ];
  });
}

function byteLengthForHostFile(input: {
  sessionId: string;
  callId: string;
  file: { path: string; mediaType: ArtifactMediaType };
  rootDir?: string | undefined;
}): number {
  return (
    listHostArtifactBundleFiles({
      sessionId: input.sessionId,
      callId: input.callId,
      ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
    }).find((candidate) => candidate.path === input.file.path)?.byteLength ?? 0
  );
}

function precedingToolResultCallId(
  protocolEvents: BaseAgentEvent[],
  artifactUpdatedIndex: number,
): string | undefined {
  for (let index = artifactUpdatedIndex - 1; index >= 0; index -= 1) {
    const event = protocolEvents[index];
    if (event?.type === 'tool_result') {
      return event.toolCallId;
    }
  }
  return undefined;
}

function kindFromPayloadKey(payloadKey: string): string | undefined {
  return payloadKey.trim().length === 0 ? undefined : 'artifact_package';
}

function normalizeArtifactMediaType(
  value: unknown,
  path: string,
): ArtifactMediaType {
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
  return mediaTypeForArtifactPath(path);
}

function upsertArtifactPayload(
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

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
