import type { BaseAgentEvent } from '../../protocol/protocol';
import { writeFileToLocalBridge } from '../../tools/local-bridge-client';
import type { TurnFileChangeSnapshot } from './turn-file-change';

export function latestTurnDiffSnapshotFromProtocolEvents(
  protocolEvents: BaseAgentEvent[],
  turnId: string,
): TurnFileChangeSnapshot | undefined {
  let latest: TurnFileChangeSnapshot | undefined;
  for (const event of protocolEvents) {
    if (event.type !== 'turn_diff_updated' || event.turnId !== turnId) {
      continue;
    }
    latest = {
      turnId: event.turnId,
      diff: event.diff,
      changes: event.changes,
      baselines: event.baselines,
      ...(event.bridgeBaseUrl === undefined
        ? {}
        : { bridgeBaseUrl: event.bridgeBaseUrl }),
    };
  }
  return latest;
}

export function turnIdsWithDiffFromProtocolEvents(
  protocolEvents: BaseAgentEvent[],
): string[] {
  const turnIds: string[] = [];
  for (const event of protocolEvents) {
    if (event.type !== 'turn_diff_updated') {
      continue;
    }
    if (!turnIds.includes(event.turnId)) {
      turnIds.push(event.turnId);
    }
  }
  return turnIds;
}

export function readOriginalContentFromSnapshot(
  snapshot: TurnFileChangeSnapshot,
  path: string,
): string | null | undefined {
  const baseline = snapshot.baselines.find((entry) => entry.path === path);
  if (baseline === undefined) {
    return undefined;
  }
  return baseline.content;
}

export function readFileDiffFromSnapshot(
  snapshot: TurnFileChangeSnapshot,
  path: string,
): string | undefined {
  return snapshot.changes.find((change) => change.path === path)?.diff;
}

export function resolveAbandonedTurnIdOnEditRetry(
  protocolEvents: BaseAgentEvent[],
  excludeTurnId?: string,
): string | undefined {
  let abandonedTurnId: string | undefined;
  for (const event of protocolEvents) {
    if (event.type !== 'turn_completed' && event.type !== 'turn_failed') {
      continue;
    }
    if (event.turnId === excludeTurnId) {
      continue;
    }
    abandonedTurnId = event.turnId;
  }
  return abandonedTurnId;
}

function protocolEventTurnId(event: BaseAgentEvent): string | undefined {
  if (!('turnId' in event)) {
    return undefined;
  }
  const turnId = event.turnId;
  return typeof turnId === 'string' ? turnId : undefined;
}

export function pruneProtocolEventsForTurn(
  protocolEvents: BaseAgentEvent[],
  turnId: string,
): BaseAgentEvent[] {
  return protocolEvents.filter(
    (event) => protocolEventTurnId(event) !== turnId,
  );
}

export async function revertTurnFileChanges(input: {
  snapshot: TurnFileChangeSnapshot;
}): Promise<{ revertedPaths: string[]; skippedNewPaths: string[] }> {
  const bridgeBaseUrl = input.snapshot.bridgeBaseUrl;
  if (bridgeBaseUrl === undefined) {
    throw new Error(
      'Cannot revert file changes without a recorded local bridge base URL.',
    );
  }

  const revertedPaths: string[] = [];
  const skippedNewPaths: string[] = [];
  for (const baseline of [...input.snapshot.baselines].reverse()) {
    if (baseline.content === null) {
      skippedNewPaths.push(baseline.path);
      continue;
    }
    await writeFileToLocalBridge({
      bridgeBaseUrl,
      path: baseline.path,
      content: baseline.content,
    });
    revertedPaths.push(baseline.path);
  }
  return { revertedPaths, skippedNewPaths };
}
