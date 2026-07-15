import {
  ReactTurnResultSchema,
  type BaseAgentEvent,
  type ReactRuntimeEvent,
  type ReactTurnResult,
  type ResponseItem,
  type ToolResult,
} from '../../protocol/protocol';
import type { CoreSessionStore } from '../session/session-store';

export type TurnRunInternalDeps = {
  sessions: CoreSessionStore;
};

export function completeTurn(
  deps: TurnRunInternalDeps,
  input: {
    turnId: string;
    sessionId: string;
    status: ReactTurnResult['status'];
    finalMessage?: string;
    events: ReactRuntimeEvent[];
    protocolEvents: BaseAgentEvent[];
    toolResults: ToolResult[];
    turnItems: ResponseItem[];
    persistedRuntimeEventCount?: number;
    persistedProtocolEventCount?: number;
  },
): ReactTurnResult {
  const session = deps.sessions.appendTurn(input.sessionId, {
    turnId: input.turnId,
    history: input.turnItems,
    events: [],
    protocolEvents: [],
    toolResults: input.toolResults,
  });
  deps.sessions.finishTurn(input.sessionId, input.turnId);

  return ReactTurnResultSchema.parse({
    format: 'base-agent-react-turn-result-v1',
    turnId: input.turnId,
    sessionId: input.sessionId,
    status: input.status,
    ...(input.finalMessage === undefined
      ? {}
      : { finalMessage: input.finalMessage }),
    events: input.events,
    protocolEvents: input.protocolEvents,
    toolResults: input.toolResults,
    historyLength: session.history.length,
  });
}
