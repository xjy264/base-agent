import {
  createBaseAgentTurnDiffUpdatedEvent,
  createBaseAgentTurnItemCompletedEvent,
  createBaseAgentTurnItemStartedEvent,
  type FileChangePayload,
  type BaseAgentEvent,
  type ToolResult,
} from '../../protocol/protocol';
import { readToolResultOutcome } from '../turn/turn-output';
import { TurnDiffTracker } from './turn-diff-tracker';
import { createUuidV7 } from '../../protocol/uuid-v7';

export type TurnFileChangeSnapshot = {
  turnId: string;
  diff: string;
  changes: ReturnType<TurnDiffTracker['getChanges']>;
  baselines: Array<{ path: string; content: string | null }>;
  bridgeBaseUrl?: string;
};

export function readWorkspaceFileChangeFromToolResult(
  toolResult: ToolResult,
):
  | { path: string; previousContent: string | null; newContent: string }
  | undefined {
  if (readToolResultOutcome(toolResult) !== 'observed') {
    return undefined;
  }
  const data = toolResult.data;
  if (data === undefined) {
    return undefined;
  }
  const fileChange = data.fileChange;
  if (
    fileChange === null ||
    typeof fileChange !== 'object' ||
    Array.isArray(fileChange)
  ) {
    return undefined;
  }
  const record = fileChange as Record<string, unknown>;
  if (
    typeof record.path !== 'string' ||
    typeof record.newContent !== 'string'
  ) {
    return undefined;
  }
  const previousContent =
    record.previousContent === null
      ? null
      : typeof record.previousContent === 'string'
        ? record.previousContent
        : undefined;
  if (previousContent === undefined) {
    return undefined;
  }
  return {
    path: record.path,
    previousContent,
    newContent: record.newContent,
  };
}

export function readWorkspaceFileChangesFromToolResult(
  toolResult: ToolResult,
): Array<{ path: string; previousContent: string | null; newContent: string }> {
  const data = toolResult.data;
  if (data === undefined || !Array.isArray(data.fileChanges)) {
    const single = readWorkspaceFileChangeFromToolResult(toolResult);
    return single === undefined ? [] : [single];
  }
  return data.fileChanges.flatMap((value) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      return [];
    const change = value as Record<string, unknown>;
    if (
      typeof change.path !== 'string' ||
      typeof change.newContent !== 'string'
    )
      return [];
    if (
      change.previousContent !== null &&
      typeof change.previousContent !== 'string'
    )
      return [];
    return [
      {
        path: change.path,
        previousContent: change.previousContent,
        newContent: change.newContent,
      },
    ];
  });
}

export function emitTurnFileChangeEvents(input: {
  sessionId: string;
  turnId: string;
  tracker: TurnDiffTracker;
  fileChange: {
    path: string;
    previousContent: string | null;
    newContent: string;
  };
  bridgeBaseUrl?: string;
}): {
  events: BaseAgentEvent[];
  snapshot: TurnFileChangeSnapshot;
} {
  input.tracker.recordWrite({
    path: input.fileChange.path,
    previousContent: input.fileChange.previousContent,
    newContent: input.fileChange.newContent,
  });
  const changes = input.tracker.getChanges();
  const diff = input.tracker.getUnifiedDiff();
  if (diff === undefined) {
    throw new Error('Expected turn diff after recording a workspace write.');
  }

  const itemId = createUuidV7();
  const latestChange = changes.find(
    (change) => change.path === input.fileChange.path,
  );
  if (latestChange === undefined) {
    throw new Error(
      'Expected per-file diff after recording a workspace write.',
    );
  }
  const fileChangePayload: FileChangePayload = {
    changes: [latestChange],
    status: 'completed',
  };

  const events: BaseAgentEvent[] = [
    createBaseAgentTurnItemStartedEvent({
      sessionId: input.sessionId,
      turnId: input.turnId,
      itemId,
      itemType: 'file_change',
      fileChange: {
        ...fileChangePayload,
        status: 'completed',
      },
    }),
    createBaseAgentTurnItemCompletedEvent({
      sessionId: input.sessionId,
      turnId: input.turnId,
      itemId,
      itemType: 'file_change',
      status: 'completed',
      fileChange: fileChangePayload,
    }),
    createBaseAgentTurnDiffUpdatedEvent({
      sessionId: input.sessionId,
      turnId: input.turnId,
      diff,
      changes,
      baselines: input.tracker.getRevertPlan(),
      ...(input.bridgeBaseUrl === undefined
        ? {}
        : { bridgeBaseUrl: input.bridgeBaseUrl }),
    }),
  ];

  return {
    events,
    snapshot: {
      turnId: input.turnId,
      diff,
      changes,
      baselines: input.tracker.getRevertPlan(),
      ...(input.bridgeBaseUrl === undefined
        ? {}
        : { bridgeBaseUrl: input.bridgeBaseUrl }),
    },
  };
}
