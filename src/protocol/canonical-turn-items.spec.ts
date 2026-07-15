import {
  canonicalTurnItemsFromResponseItems,
  projectCanonicalTurnItems,
} from './canonical-turn-items';
import { isUuidV7 } from './uuid-v7';

describe('canonical turn items', () => {
  it('folds item lifecycle events into one stable append-only item', () => {
    const items = projectCanonicalTurnItems([
      {
        format: 'base-agent-event-v1',
        type: 'item_started',
        source: 'base_agent_runtime',
        sessionId: 'session-1',
        turnId: 'turn-1',
        itemId: 'tool-1',
        itemType: 'dynamic_tool_call',
        name: 'inspect_project',
      },
      {
        format: 'base-agent-event-v1',
        type: 'item_completed',
        source: 'base_agent_runtime',
        sessionId: 'session-1',
        turnId: 'turn-1',
        itemId: 'tool-1',
        itemType: 'dynamic_tool_call',
        name: 'inspect_project',
        status: 'completed',
      },
    ]);

    expect(items).toEqual([
      {
        itemType: 'dynamic_tool_call',
        itemId: 'tool-1',
        turnId: 'turn-1',
        status: 'completed',
        name: 'inspect_project',
      },
    ]);
  });

  it('materializes completed response items without relying on transient lifecycle deltas', () => {
    const items = canonicalTurnItemsFromResponseItems('turn-1', [
      {
        type: 'message',
        id: 'msg-user',
        role: 'user',
        content: 'inspect the board',
        clientId: 'client-user',
      },
      {
        type: 'reasoning',
        id: 'reasoning-1',
        summary: ['check power', 'check routing'],
        content: ['private detail'],
      },
      {
        type: 'function_call',
        id: 'shared-tool-item',
        callId: 'call-1',
        name: 'inspect_project',
        arguments: { projectId: 'project-1' },
      },
      {
        type: 'function_call_output',
        id: 'shared-tool-item',
        callId: 'call-1',
        name: 'inspect_project',
        output: 'observed output',
        status: 'observed',
      },
      {
        type: 'message',
        id: 'msg-assistant',
        role: 'assistant',
        content: 'inspection complete',
        phase: 'commentary',
      },
    ]);

    expect(items).toEqual([
      {
        itemType: 'user_message',
        itemId: 'msg-user',
        turnId: 'turn-1',
        status: 'completed',
        content: 'inspect the board',
        clientId: 'client-user',
      },
      {
        itemType: 'reasoning',
        itemId: 'reasoning-1',
        turnId: 'turn-1',
        status: 'completed',
        content: 'check power\ncheck routing',
      },
      {
        itemType: 'tool_call',
        itemId: 'shared-tool-item',
        turnId: 'turn-1',
        status: 'completed',
        callId: 'call-1',
        name: 'inspect_project',
        arguments: { projectId: 'project-1' },
      },
      {
        itemType: 'tool_result',
        itemId: expect.any(String) as string,
        turnId: 'turn-1',
        status: 'completed',
        callId: 'call-1',
        name: 'inspect_project',
        content: 'observed output',
        toolStatus: 'observed',
      },
      {
        itemType: 'model_message',
        itemId: 'msg-assistant',
        turnId: 'turn-1',
        status: 'completed',
        content: 'inspection complete',
        phase: 'commentary',
      },
    ]);
    expect(new Set(items.map((item) => item.itemId)).size).toBe(items.length);
    expect(isUuidV7(items[3]?.itemId ?? '')).toBe(true);
  });

  it('avoids ids already committed by earlier turns', () => {
    const itemId = canonicalTurnItemsFromResponseItems(
      'turn-2',
      [
        {
          type: 'message',
          id: 'reused-id',
          role: 'assistant',
          content: 'second turn',
        },
      ],
      ['reused-id'],
    )[0]?.itemId;

    expect(itemId).not.toBe('reused-id');
    expect(isUuidV7(itemId ?? '')).toBe(true);
  });

  it('assigns a UUIDv7 canonical identity when a response item has no id', () => {
    const itemId = canonicalTurnItemsFromResponseItems('turn-missing-id', [
      {
        type: 'message',
        role: 'assistant',
        content: 'generated identity',
      },
    ])[0]?.itemId;

    expect(isUuidV7(itemId ?? '')).toBe(true);
  });

  it.each([
    ['blocked', true],
    ['failed', false],
  ] as const)(
    'preserves %s tool outcome from the bounded function output payload',
    (outcome, includeOutcome) => {
      const items = canonicalTurnItemsFromResponseItems('turn-outcome', [
        {
          type: 'function_call_output',
          id: `output-${outcome}`,
          callId: `call-${outcome}`,
          name: 'inspect_project',
          status: 'observed',
          output: JSON.stringify({
            tool: 'inspect_project',
            content: `${outcome} output`,
            success: false,
            ...(includeOutcome ? { outcome } : {}),
          }),
        },
      ]);

      expect(items[0]).toMatchObject({
        itemType: 'tool_result',
        toolStatus: outcome,
      });
    },
  );
});
