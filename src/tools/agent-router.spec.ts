import { AgentRegistry } from '../agents/registry';
import type { AgentModule, AgentTool } from '../agents/types';
import { ToolResultSchema } from '../protocol/protocol';
import { SkillRegistry } from '../skills/registry';
import { ToolHandlers } from './handlers';
import { ToolRegistry } from './registry';
import { ToolRouter } from './router';

function tool(name: string): AgentTool {
  return {
    definition: {
      name,
      description: name,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      readOnly: true,
      requiredApprovals: [],
      supportsParallel: true,
      inputMode: 'json',
    },
    execute: (call) =>
      ToolResultSchema.parse({
        toolCallId: call.id,
        name: call.name,
        status: 'observed',
        content: `${name} ran`,
      }),
  };
}

function agent(id: string, agentTool: AgentTool): AgentModule {
  return {
    id,
    name: id,
    description: id,
    instructions: id,
    skillRoot: `agents/${id}/skills`,
    tools: [agentTool],
  };
}

describe('agent-aware tool routing', () => {
  it('executes only tools owned by the active agent', async () => {
    const agents = new AgentRegistry([
      agent('alpha', tool('alpha_tool')),
      agent('beta', tool('beta_tool')),
    ]);
    const skills = new SkillRegistry(agents, []);
    const registry = new ToolRegistry(agents);
    const handlers = new ToolHandlers(skills, agents);
    const router = new ToolRouter(registry, handlers);
    const context = { sessionId: 'session-1', agentId: 'alpha' };

    await expect(
      router.execute(
        { id: 'call-1', name: 'alpha_tool', arguments: {} },
        [],
        context,
      ),
    ).resolves.toMatchObject({ status: 'observed', content: 'alpha_tool ran' });
    await expect(
      router.execute(
        { id: 'call-2', name: 'beta_tool', arguments: {} },
        [],
        context,
      ),
    ).resolves.toMatchObject({
      status: 'failed',
      content: 'Unknown tool beta_tool.',
    });
  });

  it('rejects arguments that violate nested JSON Schema constraints', async () => {
    const execute = jest.fn<
      ReturnType<AgentTool['execute']>,
      Parameters<AgentTool['execute']>
    >((call) =>
      ToolResultSchema.parse({
        toolCallId: call.id,
        name: call.name,
        status: 'observed',
        content: 'ran',
      }),
    );
    const configuredTool: AgentTool = {
      definition: {
        name: 'configured_tool',
        description: 'Configured tool.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['mode', 'options'],
          properties: {
            mode: { type: 'string', enum: ['safe'] },
            options: {
              type: 'object',
              additionalProperties: false,
              required: ['count'],
              properties: {
                count: { type: 'integer', minimum: 1 },
              },
            },
          },
        },
        readOnly: true,
        requiredApprovals: [],
        supportsParallel: true,
        inputMode: 'json',
      },
      execute,
    };
    const agents = new AgentRegistry([agent('configured', configuredTool)]);
    const skills = new SkillRegistry(agents, []);
    const router = new ToolRouter(
      new ToolRegistry(agents),
      new ToolHandlers(skills, agents),
    );

    await expect(
      router.execute(
        {
          id: 'call-invalid',
          name: 'configured_tool',
          arguments: { mode: 'unsafe', options: { count: 0 } },
        },
        [],
        { sessionId: 'session-1', agentId: 'configured' },
      ),
    ).resolves.toMatchObject({
      status: 'observed',
      success: false,
      data: { respondToModel: true, outcome: 'failed' },
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('validates a dynamic agent tool result before returning it', async () => {
    const invalidResultTool = tool('invalid_result');
    invalidResultTool.execute = () =>
      ({ status: 'observed' }) as ReturnType<AgentTool['execute']>;
    const agents = new AgentRegistry([agent('dynamic', invalidResultTool)]);
    const handlers = new ToolHandlers(new SkillRegistry(agents, []), agents);

    await expect(
      handlers.execute(
        { id: 'call-invalid-result', name: 'invalid_result', arguments: {} },
        { sessionId: 'session-1', agentId: 'dynamic' },
      ),
    ).rejects.toThrow();
  });
});
