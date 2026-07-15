import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { ApprovedToolApproval, ToolResult } from '../../protocol/protocol';
import type { ReviewArtifactFilePayload } from '../artifact/artifact-projector';
import { readHostArtifactFile } from '../artifact/host-artifact-store';

export const PROJECT_ARTIFACT_WRITE_GATE = 'write_project_artifact';

export type ProjectArtifactWriteInput = {
  projectPath: string;
  sessionId: string;
  artifactKey: string;
  files: ReviewArtifactFilePayload[];
};

export type ProjectArtifactWriteResult = {
  rootDir: string;
  writtenFiles: string[];
};

export function projectArtifactRootDir(input: {
  projectPath: string;
  sessionId: string;
}): string {
  assertSafePathComponent(input.sessionId, 'session id');
  return join(
    resolve(input.projectPath),
    '.base-agent',
    'artifacts',
    input.sessionId,
  );
}

export function projectArtifactFilePath(input: {
  projectPath: string;
  sessionId: string;
  artifactKey: string;
  filePath: string;
}): string {
  const rootDir = projectArtifactBundleDir(input);
  const resolved = resolve(rootDir, input.filePath);
  if (resolved !== rootDir && !resolved.startsWith(`${rootDir}/`)) {
    throw new Error(
      `Blocked path traversal for artifact file ${input.filePath}.`,
    );
  }
  return resolved;
}

export function writeProjectArtifactFiles(
  input: ProjectArtifactWriteInput,
): ProjectArtifactWriteResult {
  const rootDir = projectArtifactBundleDir(input);
  const writtenFiles: string[] = [];
  for (const file of input.files) {
    const targetPath = projectArtifactFilePath({
      projectPath: input.projectPath,
      sessionId: input.sessionId,
      artifactKey: input.artifactKey,
      filePath: file.path,
    });
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, file.content, 'utf8');
    writtenFiles.push(targetPath);
  }
  return { rootDir, writtenFiles };
}

export function shouldPersistProjectArtifactFiles(input: {
  toolResult: ToolResult;
  approvedToolApprovals: ApprovedToolApproval[];
}): boolean {
  if (input.toolResult.status !== 'observed') {
    return false;
  }
  if (input.toolResult.name !== 'write_project_artifact') {
    return false;
  }
  return input.approvedToolApprovals.some(
    (approval) =>
      approval.toolCallId === input.toolResult.toolCallId &&
      approval.toolName === input.toolResult.name &&
      approval.gateKeys.includes(PROJECT_ARTIFACT_WRITE_GATE),
  );
}

export function maybePersistApprovedProjectArtifactFiles(input: {
  projectPath: string;
  sessionId: string;
  toolResult: ToolResult;
  approvedToolApprovals: ApprovedToolApproval[];
}): ProjectArtifactWriteResult | undefined {
  if (!shouldPersistProjectArtifactFiles(input)) {
    return undefined;
  }
  const descriptor = readPersistableArtifactDescriptor(input.toolResult);
  if (descriptor === undefined) {
    return undefined;
  }
  const files = descriptor.filePaths.flatMap((filePath) => {
    const content = readHostArtifactFile({
      sessionId: input.sessionId,
      callId: input.toolResult.toolCallId,
      filePath,
    });
    if (content === undefined) {
      return [];
    }
    return [
      {
        path: filePath,
        mediaType: 'text/plain' as const,
        content,
      },
    ];
  });
  if (files.length === 0) {
    return undefined;
  }
  return writeProjectArtifactFiles({
    projectPath: input.projectPath,
    sessionId: input.sessionId,
    artifactKey: descriptor.payloadKey,
    files,
  });
}

function readPersistableArtifactDescriptor(
  toolResult: ToolResult,
): { payloadKey: string; filePaths: string[] } | undefined {
  const record = parseToolResultRecord(toolResult);
  if (record === undefined) {
    return undefined;
  }
  const data = readRecord(record.data);
  const artifact =
    readRecord(record.artifact) ??
    (data === undefined ? undefined : readRecord(data.artifact));
  if (artifact === undefined) {
    return undefined;
  }
  if (typeof artifact.payloadKey !== 'string') {
    return undefined;
  }
  const summary = readRecord(artifact.summary);
  if (summary === undefined || !Array.isArray(summary.files)) {
    return undefined;
  }
  const filePaths = summary.files.flatMap((file) => {
    if (file === null || typeof file !== 'object' || Array.isArray(file)) {
      return [];
    }
    const path = (file as Record<string, unknown>).path;
    return typeof path === 'string' ? [path] : [];
  });
  if (filePaths.length === 0) {
    return undefined;
  }
  return { payloadKey: artifact.payloadKey, filePaths };
}

function parseToolResultRecord(
  toolResult: ToolResult,
): Record<string, unknown> | undefined {
  const fromData = toolResult.data;
  if (fromData !== undefined) {
    return { data: fromData, artifact: fromData.artifact };
  }
  try {
    const parsed = JSON.parse(toolResult.content) as unknown;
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

export function projectArtifactFilesExist(input: {
  projectPath: string;
  sessionId: string;
  artifactKey: string;
  filePath: string;
}): boolean {
  try {
    return existsSync(
      projectArtifactFilePath({
        projectPath: input.projectPath,
        sessionId: input.sessionId,
        artifactKey: input.artifactKey,
        filePath: input.filePath,
      }),
    );
  } catch {
    return false;
  }
}

function projectArtifactBundleDir(input: {
  projectPath: string;
  sessionId: string;
  artifactKey: string;
}): string {
  assertSafePathComponent(input.artifactKey, 'artifact key');
  return resolve(
    join(
      projectArtifactRootDir({
        projectPath: input.projectPath,
        sessionId: input.sessionId,
      }),
      input.artifactKey,
    ),
  );
}

function assertSafePathComponent(value: string, label: string): void {
  if (
    value.length === 0 ||
    value === '.' ||
    value === '..' ||
    isAbsolute(value) ||
    value.includes('/') ||
    value.includes('\\')
  ) {
    throw new Error(`Blocked path traversal for artifact ${label} ${value}.`);
  }
}
