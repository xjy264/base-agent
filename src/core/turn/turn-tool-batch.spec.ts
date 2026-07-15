import { collectParallelToolCallBatch } from './turn-tool-batch';
import { ToolRegistry } from '../../tools/registry';
import { ToolHandlers } from '../../tools/handlers';
import { ToolRouter } from '../../tools/router';
import { SkillRegistry } from '../../skills/registry';
import { CoreSessionStore } from '../session/session-store';

describe('turn-tool-batch', () => {
  function createRouter(): ToolRouter {
    const store = new CoreSessionStore();
    return new ToolRouter(
      new ToolRegistry(),
      new ToolHandlers(new SkillRegistry(), store),
    );
  }

  it('groups consecutive parallel-safe tool calls into one batch', () => {
    const router = createRouter();
    const items = [
      {
        kind: 'tool_call' as const,
        toolCall: {
          id: 'call-1',
          name: 'list_agent_skills',
          arguments: {},
        },
      },
      {
        kind: 'tool_call' as const,
        toolCall: {
          id: 'call-2',
          name: 'read_agent_skill',
          arguments: { name: 'task-execution' },
        },
      },
      {
        kind: 'tool_call' as const,
        toolCall: {
          id: 'call-3',
          name: 'unknown_write_tool',
          arguments: {},
        },
      },
    ];

    const { batch, nextIndex } = collectParallelToolCallBatch(items, 0, router);

    expect(batch).toHaveLength(2);
    expect(nextIndex).toBe(2);
  });

  it('keeps non-parallel tool calls in single-item batches', () => {
    const router = createRouter();
    const items = [
      {
        kind: 'tool_call' as const,
        toolCall: {
          id: 'call-1',
          name: 'unknown_write_tool',
          arguments: {},
        },
      },
    ];

    const { batch, nextIndex } = collectParallelToolCallBatch(items, 0, router);

    expect(batch).toHaveLength(1);
    expect(nextIndex).toBe(1);
  });
});
