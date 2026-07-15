import type { ToolResult } from '../../protocol/protocol';
import { isReviewArtifactPackageKind } from './artifact-kinds';

export type ArtifactUpdatedSnapshot = {
  payloadKey: string;
  kind: string;
  summary: Record<string, unknown>;
};

export function readArtifactUpdatedSnapshotFromToolResult(
  toolResult: Pick<ToolResult, 'status' | 'content' | 'data' | 'toolCallId'>,
): ArtifactUpdatedSnapshot | undefined {
  if (toolResult.status !== 'observed') {
    return undefined;
  }
  const artifact =
    readArtifactRecord(toolResult.data) ??
    readArtifactRecord(parseJsonRecord(toolResult.content));
  if (artifact === undefined) {
    return undefined;
  }
  const payloadKey = readString(artifact.payloadKey);
  const kind = readString(artifact.kind);
  const summary = readRecord(artifact.summary);
  if (
    payloadKey === undefined ||
    kind === undefined ||
    summary === undefined ||
    !isReviewArtifactPackageKind(kind)
  ) {
    return undefined;
  }
  return {
    payloadKey,
    kind,
    summary: boundArtifactSummaryForReplay(summary),
  };
}

function boundArtifactSummaryForReplay(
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
      return [
        {
          path,
          mediaType: readString(record?.mediaType) ?? 'text/plain',
          byteLength: readNumber(record?.byteLength) ?? 0,
          rawBodyReturned: false,
        },
      ];
    }),
  };
}

function readArtifactRecord(
  record: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (record === undefined) {
    return undefined;
  }
  const artifact = record.artifact;
  return readRecord(artifact);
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
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}
