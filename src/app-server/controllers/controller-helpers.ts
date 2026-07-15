import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  contentDispositionHeader,
  projectArtifactMetadataForApi,
  resolveArtifactFileServe,
  type ArtifactFileDisposition,
} from '../../core/artifact/artifact-api';
import type { CoreSessionStore } from '../../core/session/session-store';
import type {
  SessionListDirection,
  SessionListSort,
} from '../../core/thread/thread-store';

export function readLimit(input: unknown): number | undefined {
  if (input === undefined) {
    return undefined;
  }
  const parsed =
    typeof input === 'number'
      ? input
      : typeof input === 'string'
        ? Number.parseInt(input, 10)
        : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function readBoolean(input: unknown): boolean | undefined {
  if (input === undefined) {
    return undefined;
  }
  if (input === true || input === 'true') {
    return true;
  }
  if (input === false || input === 'false') {
    return false;
  }
  return undefined;
}

export function readOptionalString(input: unknown): string | undefined {
  return typeof input === 'string' && input.trim().length > 0
    ? input.trim()
    : undefined;
}

export function assertNoConflictingAgent(agentId: string, body: unknown): void {
  if (
    body !== null &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    'agentId' in body &&
    body.agentId !== undefined &&
    body.agentId !== agentId
  ) {
    throw new BadRequestException(
      `Body agentId must match path agent ${agentId}.`,
    );
  }
}

export function readSort(input: unknown): SessionListSort | undefined {
  return input === 'createdAt' || input === 'updatedAt' ? input : undefined;
}

export function readDirection(
  input: unknown,
): SessionListDirection | undefined {
  return input === 'asc' || input === 'desc' ? input : undefined;
}

export function readItemDirection(
  input: unknown,
): 'forward' | 'backward' | undefined {
  return input === 'forward' || input === 'backward' ? input : undefined;
}

export function readSessionId(input: unknown): unknown {
  if (input !== null && typeof input === 'object' && 'sessionId' in input) {
    return input.sessionId;
  }
  return undefined;
}

export function readExpectedTurnId(input: unknown): unknown {
  if (
    input !== null &&
    typeof input === 'object' &&
    'expectedTurnId' in input
  ) {
    return input.expectedTurnId;
  }
  return undefined;
}

export function readMessage(input: unknown): unknown {
  if (input !== null && typeof input === 'object' && 'message' in input) {
    return input.message;
  }
  return undefined;
}

export function readClientUserMessageId(input: unknown): unknown {
  if (
    input !== null &&
    typeof input === 'object' &&
    'clientUserMessageId' in input
  ) {
    return input.clientUserMessageId;
  }
  return undefined;
}

export function readApprovalPolicy(
  input: unknown,
): 'on-request' | 'never' | undefined {
  if (input === null || typeof input !== 'object') {
    return undefined;
  }
  const value = (input as Record<string, unknown>).approvalPolicy;
  return value === 'on-request' || value === 'never' ? value : undefined;
}

export function readPermissionPresetId(
  input: unknown,
): 'auto' | 'full-access' | undefined {
  if (input === null || typeof input !== 'object') {
    return undefined;
  }
  const value = (input as Record<string, unknown>).permissionPresetId;
  return value === 'auto' || value === 'full-access' ? value : undefined;
}

export function readModelSlug(input: unknown): string | undefined {
  if (input === null || typeof input !== 'object') {
    return undefined;
  }
  const value = (input as Record<string, unknown>).modelSlug;
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

export function readReasoningEffort(
  input: unknown,
): 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | undefined {
  if (input === null || typeof input !== 'object') {
    return undefined;
  }
  const value = (input as Record<string, unknown>).reasoningEffort;
  return value === 'none' ||
    value === 'minimal' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh'
    ? value
    : undefined;
}

export type SessionSnapshot = NonNullable<
  ReturnType<CoreSessionStore['getSession']>
>;

export function artifactMetadata(
  session: SessionSnapshot,
  includeSourceDraft?: string,
  rootDir?: string,
) {
  return projectArtifactMetadataForApi({
    sessionId: session.sessionId,
    history: session.history,
    protocolEvents: session.protocolEvents,
    includeSourceDraft: readBoolean(includeSourceDraft) === true,
    ...(rootDir === undefined ? {} : { rootDir }),
  });
}

export function artifactSummaries(
  session: SessionSnapshot,
  includeSourceDraft?: string,
  rootDir?: string,
) {
  return artifactMetadata(session, includeSourceDraft, rootDir).map(
    (artifact) => ({
      key: artifact.key,
      schema: artifact.kind,
      summary: JSON.stringify(artifact.summary),
    }),
  );
}

export function ensureKnownSession(
  sessions: CoreSessionStore,
  sessionId: string,
): SessionSnapshot {
  const session = sessions.getSession(sessionId);
  if (session === undefined) {
    throw new NotFoundException(`Unknown session ${sessionId}.`);
  }
  return session;
}

export function sendArtifactFileResponse(
  response: FastifyReply,
  input: {
    sessionId: string;
    history: SessionSnapshot['history'];
    protocolEvents: SessionSnapshot['protocolEvents'];
    filePath: string;
    disposition: ArtifactFileDisposition;
    artifactKey?: string;
    callId?: string;
    rootDir?: string;
  },
): void {
  const served = resolveArtifactFileServe(input);
  if ('error' in served) {
    if (served.error === 'too_large') {
      throw new PayloadTooLargeException(
        `Artifact file ${input.filePath} exceeds the review-only size limit.`,
      );
    }
    throw new NotFoundException(`Unknown artifact file ${input.filePath}.`);
  }
  response.header(
    'Content-Disposition',
    contentDispositionHeader(served.fileName, served.disposition),
  );
  response.header('Content-Length', served.byteLength);
  response.type(served.mediaType);
  response.send(served.body);
}

export function readArtifactFileDisposition(
  input: string | undefined,
): ArtifactFileDisposition {
  return input === 'attachment' ? 'attachment' : 'inline';
}
