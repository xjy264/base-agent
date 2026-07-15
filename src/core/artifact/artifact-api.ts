import type { BaseAgentEvent, ResponseItem } from '../../protocol/protocol';
import {
  projectArtifactPayloadsFromSession,
  type ReviewArtifactFilePayload,
} from './artifact-projector';
import {
  readHostArtifactFileBytes,
  statHostArtifactFile,
  type ArtifactMediaType,
} from './host-artifact-store';

function artifactFileByteLength(input: {
  sessionId: string;
  callId: string;
  file: ReviewArtifactFilePayload;
  declaredByteLength?: number;
  rootDir?: string;
}): number {
  if (input.file.content.length > 0) {
    return Buffer.byteLength(input.file.content, 'utf8');
  }
  const onDisk = statHostArtifactFile({
    sessionId: input.sessionId,
    callId: input.callId,
    filePath: input.file.path,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
  if (onDisk !== undefined) {
    return onDisk.byteLength;
  }
  return input.declaredByteLength ?? 0;
}

function artifactFileByteLengthForPayload(input: {
  sessionId: string;
  callId?: string;
  summary: Record<string, unknown>;
  file: ReviewArtifactFilePayload;
  rootDir?: string;
}): number {
  const declared = declaredByteLengthFromSummary(
    input.summary,
    input.file.path,
  );
  if (input.callId === undefined) {
    return declared ?? Buffer.byteLength(input.file.content, 'utf8');
  }
  return artifactFileByteLength({
    sessionId: input.sessionId,
    callId: input.callId,
    file: input.file,
    ...(declared === undefined ? {} : { declaredByteLength: declared }),
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
}

function declaredByteLengthFromSummary(
  summary: Record<string, unknown>,
  filePath: string,
): number | undefined {
  if (!Array.isArray(summary.files)) {
    return undefined;
  }
  for (const file of summary.files) {
    if (file === null || typeof file !== 'object' || Array.isArray(file)) {
      continue;
    }
    const candidate = file as Record<string, unknown>;
    if (
      candidate.path === filePath &&
      typeof candidate.byteLength === 'number' &&
      candidate.byteLength >= 0
    ) {
      return candidate.byteLength;
    }
  }
  return undefined;
}

export const MAX_ARTIFACT_FILE_BYTES = 10 * 1024 * 1024;

export function decodeArtifactRouteParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type ArtifactFileDisposition = 'inline' | 'attachment';

export type ArtifactFileDescriptor = {
  path: string;
  mediaType: ArtifactMediaType;
  byteLength: number;
};

export type ArtifactMetadataForApi = {
  key: string;
  kind: string;
  summary: Record<string, unknown>;
  sourceToolCallId?: string;
  sourceDraftAvailable: boolean;
  files: ArtifactFileDescriptor[];
  sourceDraft?: unknown;
};

export type ArtifactFileServeResult = {
  mediaType: ArtifactMediaType;
  byteLength: number;
  disposition: ArtifactFileDisposition;
  fileName: string;
  encoding: 'utf8' | 'binary';
  body: string | Buffer;
};

export type ArtifactSourceDraftResult = {
  artifactKey: string;
  sourceToolCallId: string;
  sourceDraft: unknown;
};

export function projectArtifactMetadataForApi(input: {
  sessionId: string;
  history: ResponseItem[];
  protocolEvents?: BaseAgentEvent[];
  includeSourceDraft?: boolean;
  rootDir?: string;
}): ArtifactMetadataForApi[] {
  return projectArtifactPayloadsFromSession({
    sessionId: input.sessionId,
    history: input.history,
    ...(input.protocolEvents === undefined
      ? {}
      : { protocolEvents: input.protocolEvents }),
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  }).map((payload) => {
    const metadata: ArtifactMetadataForApi = {
      key: payload.key,
      kind: payload.kind,
      summary: payload.summary,
      sourceDraftAvailable: payload.sourceDraft !== undefined,
      files: payload.files.map((file) => ({
        path: file.path,
        mediaType: file.mediaType,
        byteLength: artifactFileByteLengthForPayload({
          sessionId: input.sessionId,
          summary: payload.summary,
          file,
          ...(payload.sourceToolCallId === undefined
            ? {}
            : { callId: payload.sourceToolCallId }),
          ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
        }),
      })),
      ...(payload.sourceToolCallId === undefined
        ? {}
        : { sourceToolCallId: payload.sourceToolCallId }),
    };
    if (
      input.includeSourceDraft === true &&
      payload.sourceDraft !== undefined
    ) {
      metadata.sourceDraft = payload.sourceDraft;
    }
    return metadata;
  });
}

export function listToolCallArtifactFiles(input: {
  sessionId: string;
  history: ResponseItem[];
  protocolEvents?: BaseAgentEvent[];
  callId: string;
  rootDir?: string;
}): ArtifactFileDescriptor[] {
  const payload = projectArtifactPayloadsFromSession({
    sessionId: input.sessionId,
    history: input.history,
    ...(input.protocolEvents === undefined
      ? {}
      : { protocolEvents: input.protocolEvents }),
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  }).find((candidate) => candidate.sourceToolCallId === input.callId);
  if (payload === undefined) {
    return [];
  }
  return payload.files.map((file) => ({
    path: file.path,
    mediaType: file.mediaType,
    byteLength: artifactFileByteLengthForPayload({
      sessionId: input.sessionId,
      callId: input.callId,
      summary: payload.summary,
      file,
      ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
    }),
  }));
}

export function resolveArtifactSourceDraft(input: {
  sessionId: string;
  history: ResponseItem[];
  protocolEvents?: BaseAgentEvent[];
  artifactKey: string;
  rootDir?: string;
}): ArtifactSourceDraftResult | undefined {
  const payload = projectArtifactPayloadsFromSession({
    sessionId: input.sessionId,
    history: input.history,
    ...(input.protocolEvents === undefined
      ? {}
      : { protocolEvents: input.protocolEvents }),
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  }).find((candidate) => candidate.key === input.artifactKey);
  if (
    payload === undefined ||
    payload.sourceDraft === undefined ||
    payload.sourceToolCallId === undefined
  ) {
    return undefined;
  }
  return {
    artifactKey: payload.key,
    sourceToolCallId: payload.sourceToolCallId,
    sourceDraft: payload.sourceDraft,
  };
}

export function resolveArtifactFileServe(input: {
  sessionId: string;
  history: ResponseItem[];
  protocolEvents?: BaseAgentEvent[];
  filePath: string;
  disposition?: ArtifactFileDisposition;
  artifactKey?: string;
  callId?: string;
  rootDir?: string;
}): ArtifactFileServeResult | { error: 'not_found' | 'too_large' } {
  const filePath = decodeArtifactRouteParam(input.filePath);
  const artifactKey =
    input.artifactKey === undefined
      ? undefined
      : decodeArtifactRouteParam(input.artifactKey);
  const callId =
    input.callId === undefined
      ? undefined
      : decodeArtifactRouteParam(input.callId);
  if (!isSafeArtifactFilePath(filePath)) {
    return { error: 'not_found' };
  }
  const resolved = resolveArtifactFileReference({
    ...input,
    filePath,
    ...(artifactKey === undefined ? {} : { artifactKey }),
    ...(callId === undefined ? {} : { callId }),
  });
  if (resolved === undefined) {
    return { error: 'not_found' };
  }
  const bytes = readHostArtifactFileBytes({
    sessionId: input.sessionId,
    callId: resolved.callId,
    filePath: resolved.file.path,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
  const body =
    bytes ??
    (resolved.file.content.length > 0
      ? Buffer.from(resolved.file.content, 'utf8')
      : undefined);
  if (body === undefined) {
    return { error: 'not_found' };
  }
  if (body.byteLength > MAX_ARTIFACT_FILE_BYTES) {
    return { error: 'too_large' };
  }
  const disposition = input.disposition ?? 'inline';
  const encoding = isTextMediaType(resolved.file.mediaType) ? 'utf8' : 'binary';
  return {
    mediaType: resolved.file.mediaType,
    byteLength: body.byteLength,
    disposition,
    fileName: basename(resolved.file.path),
    encoding,
    body: encoding === 'utf8' ? body.toString('utf8') : body,
  };
}

export function contentDispositionHeader(
  fileName: string,
  disposition: ArtifactFileDisposition,
): string {
  const escaped = fileName.replace(/"/g, '\\"');
  return `${disposition}; filename="${escaped}"`;
}

function resolveArtifactFileReference(input: {
  sessionId: string;
  history: ResponseItem[];
  protocolEvents?: BaseAgentEvent[];
  filePath: string;
  artifactKey?: string;
  callId?: string;
  rootDir?: string;
}):
  | {
      callId: string;
      file: ReviewArtifactFilePayload;
    }
  | undefined {
  const payloads = projectArtifactPayloadsFromSession({
    sessionId: input.sessionId,
    history: input.history,
    ...(input.protocolEvents === undefined
      ? {}
      : { protocolEvents: input.protocolEvents }),
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });
  const payload =
    input.callId !== undefined
      ? payloads.find(
          (candidate) => candidate.sourceToolCallId === input.callId,
        )
      : payloads.find((candidate) => candidate.key === input.artifactKey);
  if (payload === undefined || payload.sourceToolCallId === undefined) {
    return undefined;
  }
  const file = payload.files.find(
    (candidate) => candidate.path === input.filePath,
  );
  if (file === undefined) {
    return undefined;
  }
  return { callId: payload.sourceToolCallId, file };
}

export function isSafeArtifactFilePath(filePath: string): boolean {
  return (
    filePath.length > 0 &&
    !filePath.startsWith('/') &&
    !filePath.split('/').some((segment) => segment === '..' || segment === '')
  );
}

function isTextMediaType(mediaType: ArtifactMediaType): boolean {
  return (
    mediaType === 'text/plain' ||
    mediaType === 'text/markdown' ||
    mediaType === 'text/csv' ||
    mediaType === 'text/html' ||
    mediaType === 'application/json' ||
    mediaType === 'image/svg+xml'
  );
}

function basename(filePath: string): string {
  const segments = filePath.split('/');
  return segments[segments.length - 1] ?? filePath;
}
