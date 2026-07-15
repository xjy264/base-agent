import type { ResponseItem } from '../../protocol/protocol';
import type { CoreSessionStore } from '../session/session-store';

export function enqueueMailboxInput(
  sessions: CoreSessionStore,
  input: {
    sessionId: string;
    expectedTurnId?: string;
    item: ResponseItem;
  },
): ReturnType<CoreSessionStore['enqueuePendingInput']> {
  return sessions.enqueuePendingInput(input);
}

export function drainMailboxForTurn(
  sessions: CoreSessionStore,
  sessionId: string,
  turnId: string,
): ResponseItem[] {
  return sessions.drainPendingInputForTurn(sessionId, turnId);
}

export function hasPendingMailboxInput(
  sessions: CoreSessionStore,
  sessionId: string,
  turnId: string,
): boolean {
  return sessions.hasPendingInputForTurn(sessionId, turnId);
}
