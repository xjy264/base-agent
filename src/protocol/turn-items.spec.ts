import { buildTurnsFromReplay } from '../core/thread/thread-history-builder';
import type { BaseAgentEvent } from './base-agent-events';
import { createBaseAgentTurnItemCompletedEvent } from './base-agent-event-factories';

describe('canonical turn item projection', () => {
  it('matches live and replay thread history for completed turn items', () => {
    const protocolEvents: BaseAgentEvent[] = [
      {
        format: 'base-agent-event-v1',
        type: 'turn_started',
        source: 'base_agent_runtime',
        sessionId: 'session-1',
        turnId: 'turn-1',
      },
      createBaseAgentTurnItemCompletedEvent({
        sessionId: 'session-1',
        turnId: 'turn-1',
        itemId: 'msg-1',
        itemType: 'model_message',
        name: 'assistant_message',
        status: 'completed',
        content: 'Done.',
      }),
      {
        format: 'base-agent-event-v1',
        type: 'turn_completed',
        source: 'base_agent_runtime',
        sessionId: 'session-1',
        turnId: 'turn-1',
        status: 'completed',
      },
    ];

    const input = {
      history: [],
      events: [],
      protocolEvents,
    };
    const live = buildTurnsFromReplay(input);
    const replay = buildTurnsFromReplay({
      ...input,
      protocolEvents: protocolEvents.filter(
        (event) => event.type !== 'item_updated',
      ),
    });

    expect(replay).toEqual(live);
  });
});
