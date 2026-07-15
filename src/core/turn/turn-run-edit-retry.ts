import {
  createBaseAgentHistoryReplacedEvent,
  createBaseAgentTurnCompletedEvent,
  createBaseAgentTurnFailedEvent,
  createBaseAgentTurnFilesRevertedEvent,
  createResponseMessageId,
  type BaseAgentEvent,
  type ReactRuntimeEvent,
  type ReactTurnResult,
  type ResponseItem,
  type ToolResult,
  type ReactTurnRequest,
} from '../../protocol/protocol';
import {
  latestTurnDiffSnapshotFromProtocolEvents,
  resolveAbandonedTurnIdOnEditRetry,
  revertTurnFileChanges,
} from '../diff/turn-diff-api';
import { completeTurn } from './turn-lifecycle';
import type { TurnRunInternalDeps } from './turn-run-deps';

export type TurnEditRetryContext = {
  deps: TurnRunInternalDeps;
  request: ReactTurnRequest;
  turnId: string;
  sessionId: string;
  events: ReactRuntimeEvent[];
  protocolEvents: BaseAgentEvent[];
  toolResults: ToolResult[];
  persistedProtocolEventCount: number;
  pushRuntimeEvent: (event: ReactRuntimeEvent) => void;
  pushProtocolEvent: (event: BaseAgentEvent) => void;
  persistProtocolEvents: () => void;
};

export async function handleTurnEditRetry(
  ctx: TurnEditRetryContext,
): Promise<ReactTurnResult | undefined> {
  const {
    deps,
    request,
    turnId,
    sessionId,
    events,
    protocolEvents,
    toolResults,
    persistedProtocolEventCount,
    pushRuntimeEvent,
    pushProtocolEvent,
  } = ctx;

  if (request.retryOfClientUserMessageId === undefined) {
    return undefined;
  }

  const latestUserMessage = deps.sessions.latestUserMessageForRetry(sessionId);
  if (latestUserMessage === undefined) {
    const message =
      'Edit retry requires a latest user message with a client id.';
    pushRuntimeEvent({
      type: 'turn.completed',
      turnId,
      sessionId,
      status: 'failed',
    });
    pushProtocolEvent(
      createBaseAgentTurnFailedEvent({ sessionId, turnId, message }),
    );
    pushProtocolEvent(
      createBaseAgentTurnCompletedEvent({
        sessionId,
        turnId,
        status: 'failed',
      }),
    );
    return completeTurn(deps, {
      turnId,
      sessionId,
      status: 'failed',
      finalMessage: message,
      events,
      protocolEvents,
      toolResults,
      turnItems: [],
      persistedProtocolEventCount,
    });
  }
  const retryClientUserMessageId = latestUserMessage.clientId;
  const retryMessage =
    request.retryOfClientUserMessageId === retryClientUserMessageId
      ? request.message
      : latestUserMessage.content;

  const persistedSession = deps.sessions.getSession(sessionId);
  const abandonedTurnId =
    persistedSession === undefined
      ? undefined
      : resolveAbandonedTurnIdOnEditRetry(
          persistedSession.protocolEvents,
          turnId,
        );
  if (abandonedTurnId !== undefined) {
    let revertedEvent: BaseAgentEvent | undefined;
    const abandonedSnapshot =
      persistedSession === undefined
        ? undefined
        : latestTurnDiffSnapshotFromProtocolEvents(
            persistedSession.protocolEvents,
            abandonedTurnId,
          );
    if (abandonedSnapshot !== undefined) {
      try {
        const revertResult = await revertTurnFileChanges({
          snapshot: abandonedSnapshot,
        });
        revertedEvent = createBaseAgentTurnFilesRevertedEvent({
          sessionId,
          turnId: abandonedTurnId,
          reason: 'edit_retry',
          revertedPaths: revertResult.revertedPaths,
          skippedNewPaths: revertResult.skippedNewPaths,
          retryOfClientUserMessageId: retryClientUserMessageId,
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? `Failed to revert abandoned turn file changes: ${error.message}`
            : 'Failed to revert abandoned turn file changes.';
        pushRuntimeEvent({
          type: 'turn.completed',
          turnId,
          sessionId,
          status: 'failed',
        });
        pushProtocolEvent(
          createBaseAgentTurnFailedEvent({ sessionId, turnId, message }),
        );
        pushProtocolEvent(
          createBaseAgentTurnCompletedEvent({
            sessionId,
            turnId,
            status: 'failed',
          }),
        );
        return completeTurn(deps, {
          turnId,
          sessionId,
          status: 'failed',
          finalMessage: message,
          events,
          protocolEvents,
          toolResults,
          turnItems: [],
          persistedProtocolEventCount,
        });
      }
    }
    deps.sessions.pruneProtocolEventsForTurnInSession({
      sessionId,
      turnId: abandonedTurnId,
    });
    if (revertedEvent !== undefined) {
      pushProtocolEvent(revertedEvent);
    }
  }

  const retrySentAtMs = Date.now();
  const replacementUserMessage: ResponseItem = {
    type: 'message',
    role: 'user',
    content: retryMessage,
    id: createResponseMessageId(String(retrySentAtMs)),
    clientId: retryClientUserMessageId,
  };
  const replaceResult = deps.sessions.replaceLatestUserMessageForRetry({
    sessionId,
    retryOfClientUserMessageId: retryClientUserMessageId,
    item: replacementUserMessage,
  });
  if (replaceResult.status !== 'replaced') {
    const message =
      replaceResult.status === 'not_latest_user'
        ? 'Edit retry can only replace the latest user message.'
        : 'Edit retry target user message was not found.';
    pushRuntimeEvent({
      type: 'turn.completed',
      turnId,
      sessionId,
      status: 'failed',
    });
    pushProtocolEvent(
      createBaseAgentTurnFailedEvent({ sessionId, turnId, message }),
    );
    pushProtocolEvent(
      createBaseAgentTurnCompletedEvent({
        sessionId,
        turnId,
        status: 'failed',
      }),
    );
    return completeTurn(deps, {
      turnId,
      sessionId,
      status: 'failed',
      finalMessage: message,
      events,
      protocolEvents,
      toolResults,
      turnItems: [],
      persistedProtocolEventCount,
    });
  }

  pushProtocolEvent(
    createBaseAgentHistoryReplacedEvent({
      sessionId,
      reason: 'edit_retry',
      retryOfClientUserMessageId: retryClientUserMessageId,
      clientUserMessageId: retryClientUserMessageId,
    }),
  );
  deps.sessions.recordCanonicalTurnItems({
    sessionId,
    turnId,
    items: [replacementUserMessage],
  });
  return undefined;
}

export function initialTurnItemsForRequest(
  request: ReactTurnRequest,
): ResponseItem[] {
  const turnSentAtMs = Date.now();
  if (
    request.retryOfClientUserMessageId !== undefined ||
    request.bootstrapFromMailbox === true
  ) {
    return [];
  }
  return [
    {
      type: 'message',
      role: 'user',
      content: request.message,
      id: createResponseMessageId(String(turnSentAtMs)),
      ...(request.clientUserMessageId === undefined
        ? {}
        : { clientId: request.clientUserMessageId }),
    },
  ];
}
