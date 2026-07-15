import type { TurnFileChangeSnapshot } from './turn-file-change';

export type SessionTurnDiffState = {
  byTurnId: Record<string, TurnFileChangeSnapshot>;
};

export function createSessionTurnDiffState(): SessionTurnDiffState {
  return { byTurnId: {} };
}

export function upsertTurnFileChangeSnapshot(
  state: SessionTurnDiffState,
  snapshot: TurnFileChangeSnapshot,
): SessionTurnDiffState {
  return {
    byTurnId: {
      ...state.byTurnId,
      [snapshot.turnId]: snapshot,
    },
  };
}

export function readTurnFileChangeSnapshot(
  state: SessionTurnDiffState | undefined,
  turnId: string,
): TurnFileChangeSnapshot | undefined {
  return state?.byTurnId[turnId];
}
