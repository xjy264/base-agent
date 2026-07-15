import type { ToolResult } from '../../protocol/protocol';
import { isReviewArtifactPackageKind } from './artifact-kinds';

export type ObservedArtifactEnvelope = {
  payloadKey: string;
  kind: string;
};

export function readObservedArtifactEnvelope(
  toolResult: Pick<ToolResult, 'status' | 'content' | 'data'>,
): ObservedArtifactEnvelope | undefined {
  if (toolResult.status !== 'observed') {
    return undefined;
  }
  const fromData = readArtifactEnvelopeRecord(toolResult.data);
  if (fromData !== undefined) {
    return fromData;
  }
  const contentRecord = parseJsonRecord(toolResult.content);
  const fromContent = readArtifactEnvelopeRecord(contentRecord);
  if (fromContent !== undefined) {
    return fromContent;
  }
  const nestedData =
    contentRecord?.data !== undefined &&
    typeof contentRecord.data === 'object' &&
    !Array.isArray(contentRecord.data)
      ? readArtifactEnvelopeRecord(
          contentRecord.data as Record<string, unknown>,
        )
      : undefined;
  return nestedData;
}

export function readTierAObservedArtifactEnvelope(
  toolResult: Pick<ToolResult, 'status' | 'content' | 'data'>,
): ObservedArtifactEnvelope | undefined {
  const envelope = readObservedArtifactEnvelope(toolResult);
  if (envelope === undefined || !isReviewArtifactPackageKind(envelope.kind)) {
    return undefined;
  }
  return envelope;
}

function readArtifactEnvelopeRecord(
  record: Record<string, unknown> | undefined,
): ObservedArtifactEnvelope | undefined {
  if (record === undefined) {
    return undefined;
  }
  const artifact = record.artifact;
  if (
    artifact === null ||
    typeof artifact !== 'object' ||
    Array.isArray(artifact)
  ) {
    return undefined;
  }
  const candidate = artifact as Record<string, unknown>;
  if (
    typeof candidate.payloadKey !== 'string' ||
    typeof candidate.kind !== 'string'
  ) {
    return undefined;
  }
  return {
    payloadKey: candidate.payloadKey,
    kind: candidate.kind,
  };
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
