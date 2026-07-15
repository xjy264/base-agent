import type { ToolResult } from '../../protocol/protocol';
import { isHostArtifactMediaType } from './artifact-media-type';
import {
  writeHostArtifactFiles,
  type HostArtifactFileInput,
} from './host-artifact-store';

export function finalizeToolResultArtifacts(input: {
  sessionId: string;
  toolResult: ToolResult;
  rootDir?: string;
}): ToolResult {
  const filePayloads = readArtifactFilePayloads(input.toolResult);
  if (filePayloads.length === 0) {
    return input.toolResult;
  }

  writeHostArtifactFiles({
    sessionId: input.sessionId,
    callId: input.toolResult.toolCallId,
    files: filePayloads,
    ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
  });

  return stripArtifactFilePayloads(input.toolResult);
}

function readArtifactFilePayloads(
  toolResult: ToolResult,
): HostArtifactFileInput[] {
  const fromData = readFilePayloadsFromRecord(toolResult.data);
  if (fromData.length > 0) {
    return fromData;
  }
  const contentRecord = parseJsonRecord(toolResult.content);
  return readFilePayloadsFromRecord(contentRecord);
}

function stripArtifactFilePayloads(toolResult: ToolResult): ToolResult {
  return {
    ...toolResult,
    content: stripArtifactFilePayloadsFromJson(toolResult.content),
    ...(toolResult.data === undefined
      ? {}
      : { data: stripArtifactFilePayloadsFromRecord(toolResult.data) }),
  };
}

function stripArtifactFilePayloadsFromJson(content: string): string {
  const record = parseJsonRecord(content);
  if (record === undefined) {
    return content;
  }
  const stripped = stripArtifactFilePayloadsFromRecord(record);
  return JSON.stringify(stripped, null, 2);
}

function stripArtifactFilePayloadsFromRecord(
  record: Record<string, unknown>,
): Record<string, unknown> {
  const artifact = readRecord(record.artifact);
  if (artifact === undefined) {
    return record;
  }
  const artifactWithoutPayloads = { ...artifact };
  delete artifactWithoutPayloads.filePayloads;
  return {
    ...record,
    artifact: {
      ...artifactWithoutPayloads,
      savedToHostArtifacts: true,
    },
  };
}

function readFilePayloadsFromRecord(
  record: Record<string, unknown> | undefined,
): HostArtifactFileInput[] {
  if (record === undefined) {
    return [];
  }
  const artifact = readRecord(record.artifact);
  if (artifact === undefined) {
    return [];
  }
  const filePayloads = artifact.filePayloads;
  if (!Array.isArray(filePayloads)) {
    return [];
  }
  return filePayloads.flatMap((file) => {
    if (file === null || typeof file !== 'object' || Array.isArray(file)) {
      return [];
    }
    const candidate = file as Record<string, unknown>;
    if (
      typeof candidate.path !== 'string' ||
      typeof candidate.content !== 'string'
    ) {
      return [];
    }
    if (!isHostArtifactMediaType(candidate.mediaType)) {
      return [];
    }
    const mediaType = candidate.mediaType;
    return [
      {
        path: candidate.path,
        mediaType,
        content: candidate.content,
      },
    ];
  });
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
