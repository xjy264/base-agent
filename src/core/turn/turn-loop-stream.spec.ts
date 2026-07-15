import { CoreTurnLoop } from './turn-loop';
import { CoreSessionStore } from '../session/session-store';
import { ToolHandlers } from '../../tools/handlers';
import { ToolRegistry } from '../../tools/registry';
import { ToolRouter } from '../../tools/router';
import { SkillRegistry } from '../../skills/registry';
import type { ReactModel, RuntimeStreamEvent } from '../../protocol/protocol';

describe('CoreTurnLoop streaming', () => {
  function createToolRouter(store = new CoreSessionStore()): ToolRouter {
    return new ToolRouter(
      new ToolRegistry(),
      new ToolHandlers(new SkillRegistry(), store),
    );
  }

  it('streams runtime events before the final turn result', async () => {
    const complete: jest.MockedFunction<ReactModel['complete']> = jest
      .fn()
      .mockResolvedValueOnce({
        kind: 'tool_call',
        toolCall: {
          id: 'call-1',
          name: 'list_agent_skills',
          arguments: {},
        },
      })
      .mockResolvedValueOnce({
        kind: 'message',
        content: 'Done.',
      });
    const store = new CoreSessionStore();
    const runtime = new CoreTurnLoop(
      { complete },
      createToolRouter(store),
      store,
    );
    const streamed: RuntimeStreamEvent[] = [];

    for await (const event of runtime.stream({
      message: '流式运行',
      maxIterations: 3,
    })) {
      streamed.push(event);
    }

    expect(streamed.map((event) => event.type)).toEqual([
      'turn_started',
      'turn.started',
      'tool.call',
      'item_started',
      'tool_call',
      'tool.result',
      'tool_result',
      'item_completed',
      'item_started',
      'model.output.delta',
      'item_updated',
      'model.output',
      'item_completed',
      'turn.completed',
      'turn_completed',
      'turn.result',
    ]);
    const result = streamed.find((event) => event.type === 'turn.result');
    if (result?.type !== 'turn.result') {
      throw new Error('Expected terminal turn result.');
    }
    expect(
      store
        .getSession(result.result.sessionId)
        ?.streamLog.map((entry) => entry.eventType),
    ).toEqual([
      'op_submitted',
      ...streamed
        .filter((event) => event.type !== 'turn.result')
        .map((event) => event.type),
    ]);
  });

  it('streams model output deltas before the completed message item', async () => {
    const complete: jest.MockedFunction<ReactModel['complete']> = jest.fn();
    const stream: NonNullable<ReactModel['stream']> = async function* () {
      await Promise.resolve();
      const itemId = 'msg-stream-1';
      yield {
        kind: 'output_item_added',
        item: { type: 'message', id: itemId, role: 'assistant' },
      };
      yield { kind: 'output_text_delta', itemId, delta: 'Hel' };
      yield { kind: 'output_text_delta', itemId, delta: 'lo' };
      yield {
        kind: 'output_item_done',
        item: {
          type: 'message',
          id: itemId,
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Hello' }],
        },
      };
      yield {
        kind: 'completed',
        endTurn: true,
        usage: {
          inputTokens: 9,
          cachedInputTokens: 5,
          outputTokens: 2,
          reasoningOutputTokens: 1,
          totalTokens: 11,
        },
        responseId: 'resp-stream-1',
      };
    };
    const model: ReactModel = { complete, stream };
    const store = new CoreSessionStore();
    const runtime = new CoreTurnLoop(model, createToolRouter(store), store);
    const streamed: Array<RuntimeStreamEvent | { type: string }> = [];

    for await (const event of runtime.stream({
      message: '流式输出',
      maxIterations: 1,
    })) {
      streamed.push(event);
    }

    const tokenUsageEvent = streamed.find(
      (event): event is RuntimeStreamEvent =>
        'format' in event &&
        event.format === 'base-agent-event-v1' &&
        event.type === 'turn_token_usage',
    );
    expect(tokenUsageEvent).toMatchObject({
      type: 'turn_token_usage',
      usage: {
        inputTokens: 9,
        cachedInputTokens: 5,
        outputTokens: 2,
        reasoningOutputTokens: 1,
        totalTokens: 11,
      },
      turnUsage: {
        inputTokens: 9,
        cachedInputTokens: 5,
        outputTokens: 2,
        reasoningOutputTokens: 1,
        totalTokens: 11,
      },
      responseId: 'resp-stream-1',
    });

    expect(streamed.map((event) => event.type)).toEqual([
      'turn_started',
      'turn.started',
      'item_started',
      'model.output.delta',
      'item_updated',
      'model.output.delta',
      'item_updated',
      'model.output',
      'item_completed',
      'turn_token_usage',
      'turn.completed',
      'turn_completed',
      'turn.result',
    ]);
    expect(complete).not.toHaveBeenCalled();
  });

  it('records reasoning duration on item_completed protocol events', async () => {
    const complete: jest.MockedFunction<ReactModel['complete']> = jest.fn();
    const stream: NonNullable<ReactModel['stream']> = async function* () {
      await Promise.resolve();
      const itemId = 'reasoning-1';
      yield {
        kind: 'output_item_added',
        item: { type: 'reasoning', id: itemId },
      };
      yield {
        kind: 'reasoning_summary_delta',
        itemId,
        delta: '**Planning**',
        summaryIndex: 0,
      };
      yield {
        kind: 'output_item_done',
        item: {
          type: 'reasoning',
          id: itemId,
          summary: ['Planning'],
        },
      };
      yield {
        kind: 'output_item_added',
        item: { type: 'message', id: 'msg-1', role: 'assistant' },
      };
      yield {
        kind: 'output_item_done',
        item: {
          type: 'message',
          id: 'msg-1',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Done.' }],
        },
      };
      yield { kind: 'completed', endTurn: true };
    };
    const runtime = new CoreTurnLoop(
      { complete, stream },
      createToolRouter(),
      new CoreSessionStore(),
    );
    const streamed: Array<{ durationMs: number }> = [];

    for await (const event of runtime.stream({
      message: 'reasoning duration',
      maxIterations: 1,
    })) {
      if (
        event.type === 'item_completed' &&
        event.itemType === 'reasoning' &&
        event.durationMs !== undefined
      ) {
        streamed.push({ durationMs: event.durationMs });
      }
    }

    expect(streamed).toHaveLength(1);
    expect(streamed[0]?.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('persists reasoning summary text on item_completed for session replay', async () => {
    const complete: jest.MockedFunction<ReactModel['complete']> = jest.fn();
    const stream: NonNullable<ReactModel['stream']> = async function* () {
      await Promise.resolve();
      const itemId = 'reasoning-persist-1';
      yield {
        kind: 'output_item_added',
        item: { type: 'reasoning', id: itemId },
      };
      yield {
        kind: 'reasoning_summary_delta',
        itemId,
        delta: '**Planning**',
        summaryIndex: 0,
      };
      yield {
        kind: 'output_item_done',
        item: {
          type: 'reasoning',
          id: itemId,
          summary: ['**Planning**\n\nLock power tree first.'],
        },
      };
      yield {
        kind: 'output_item_added',
        item: { type: 'message', id: 'msg-1', role: 'assistant' },
      };
      yield {
        kind: 'output_item_done',
        item: {
          type: 'message',
          id: 'msg-1',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Done.' }],
        },
      };
      yield { kind: 'completed', endTurn: true };
    };
    const runtime = new CoreTurnLoop(
      { complete, stream },
      createToolRouter(),
      new CoreSessionStore(),
    );
    const completed: Array<{ content?: string }> = [];

    for await (const event of runtime.stream({
      message: 'persist reasoning text',
      maxIterations: 1,
    })) {
      if (event.type === 'item_completed' && event.itemType === 'reasoning') {
        completed.push(
          event.content === undefined ? {} : { content: event.content },
        );
      }
    }

    expect(completed).toHaveLength(1);
    expect(completed[0]?.content).toContain('Lock power tree first');
  });

  it('records reasoning in turn history before the follow-up model sample', async () => {
    const observedInputs: Array<{ items: unknown[] }> = [];
    const complete: jest.MockedFunction<ReactModel['complete']> = jest.fn();
    let sample = 0;
    const stream: NonNullable<ReactModel['stream']> = async function* (input) {
      await Promise.resolve();
      observedInputs.push({ items: input.items });
      sample += 1;
      if (sample === 1) {
        yield {
          kind: 'output_item_added',
          item: { type: 'reasoning', id: 'rs-1' },
        };
        yield {
          kind: 'output_item_done',
          item: {
            type: 'reasoning',
            id: 'rs-1',
            summary: ['Checking skills'],
            encrypted_content: 'enc_blob',
          },
        };
        yield {
          kind: 'output_item_added',
          item: {
            type: 'function_call',
            id: 'fc-1',
            call_id: 'call-1',
            name: 'list_agent_skills',
            arguments: '{}',
          },
        };
        yield {
          kind: 'output_item_done',
          item: {
            type: 'function_call',
            id: 'fc-1',
            call_id: 'call-1',
            name: 'list_agent_skills',
            arguments: '{}',
          },
        };
        yield { kind: 'completed', endTurn: false };
        return;
      }
      yield {
        kind: 'output_item_done',
        item: {
          type: 'message',
          id: 'msg-2',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Done.' }],
        },
      };
      yield { kind: 'completed', endTurn: true };
    };

    const store = new CoreSessionStore();
    const runtime = new CoreTurnLoop(
      { complete, stream },
      createToolRouter(store),
      store,
    );

    const result = await runtime.run({
      message: 'need skills',
      maxIterations: 3,
    });

    expect(result.status).toBe('completed');
    expect(observedInputs).toHaveLength(2);
    expect(observedInputs[1]?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'reasoning',
          id: 'rs-1',
          summary: ['Checking skills'],
          encryptedContent: 'enc_blob',
        }),
      ]),
    );
  });
});
