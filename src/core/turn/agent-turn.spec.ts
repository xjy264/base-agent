import { discoveredAgentRegistry } from '../../agents/discovery';
import { AgentRegistry } from '../../agents/registry';
import type { AgentModule, AgentTool } from '../../agents/types';
import { ToolResultSchema, type ReactModel } from '../../protocol/protocol';
import { SkillRegistry } from '../../skills/registry';
import { ToolHandlers } from '../../tools/handlers';
import { ToolRegistry } from '../../tools/registry';
import { ToolRouter } from '../../tools/router';
import { CoreProjectStore } from '../project/project-store';
import { CoreSessionStore } from '../session/session-store';
import { CoreTurnLoop } from './turn-loop';

describe('agent-scoped turn', () => {
  it('binds the session and model context to the selected agent', async () => {
    const complete: jest.MockedFunction<ReactModel['complete']> = jest
      .fn()
      .mockResolvedValue({ kind: 'message', content: 'done' });
    const sessions = new CoreSessionStore();
    const skills = new SkillRegistry(discoveredAgentRegistry);
    const tools = new ToolRouter(
      new ToolRegistry(discoveredAgentRegistry),
      new ToolHandlers(skills, discoveredAgentRegistry),
    );
    const runtime = new CoreTurnLoop(
      { complete },
      tools,
      sessions,
      new CoreProjectStore(),
      skills,
      discoveredAgentRegistry,
    );

    await runtime.run({
      sessionId: 'starter-session',
      agentId: 'starter',
      message: '写一句话',
    });

    const firstInput = complete.mock.calls[0]?.[0];
    const system = firstInput?.items.find(
      (item) => item.type === 'message' && item.role === 'system',
    );
    expect(system?.type === 'message' ? system.content : undefined).toContain(
      'general-purpose assistant',
    );
    expect(firstInput?.tools.map((tool) => tool.name)).toContain(
      'get_current_time',
    );
    expect(sessions.getSession('starter-session')?.agentId).toBe('starter');
  });

  it('blocks a network tool under the default auto permission preset', async () => {
    const execute = jest.fn<
      ReturnType<AgentTool['execute']>,
      Parameters<AgentTool['execute']>
    >((call) =>
      ToolResultSchema.parse({
        toolCallId: call.id,
        name: call.name,
        status: 'observed',
        content: 'network ran',
      }),
    );
    const networkTool: AgentTool = {
      definition: {
        name: 'network_tool',
        description: 'Network tool.',
        inputSchema: { type: 'object', additionalProperties: false },
        readOnly: false,
        requiredApprovals: [],
        supportsParallel: false,
        inputMode: 'json',
        executionScope: 'network',
      },
      execute,
    };
    const agent: AgentModule = {
      id: 'network-agent',
      name: 'Network agent',
      description: 'Network agent.',
      instructions: 'Use the network tool.',
      skillRoot: 'agents/network-agent/skills',
      tools: [networkTool],
    };
    const agents = new AgentRegistry([agent], agent.id);
    const complete: jest.MockedFunction<ReactModel['complete']> = jest
      .fn()
      .mockResolvedValueOnce({
        kind: 'tool_call',
        toolCall: { id: 'call-1', name: 'network_tool', arguments: {} },
      })
      .mockResolvedValueOnce({ kind: 'message', content: 'done' });
    const sessions = new CoreSessionStore();
    const skills = new SkillRegistry(agents, []);
    const runtime = new CoreTurnLoop(
      { complete },
      new ToolRouter(
        new ToolRegistry(agents),
        new ToolHandlers(skills, agents),
      ),
      sessions,
      new CoreProjectStore(),
      skills,
      agents,
    );

    const result = await runtime.run({
      sessionId: 'network-session',
      agentId: agent.id,
      message: 'call network',
    });

    expect(execute).not.toHaveBeenCalled();
    expect(result.toolResults).toEqual([
      expect.objectContaining({
        name: 'network_tool',
        status: 'observed',
        content: expect.stringContaining('network execution'),
        data: expect.objectContaining({ outcome: 'blocked' }),
      }),
    ]);
  });

  it('keeps persisted session permissions when a turn omits overrides', async () => {
    const complete: jest.MockedFunction<ReactModel['complete']> = jest
      .fn()
      .mockResolvedValue({ kind: 'message', content: 'done' });
    const sessions = new CoreSessionStore();
    sessions.getOrCreateSession('configured-session', 'starter');
    sessions.updateSessionSettings({
      sessionId: 'configured-session',
      approvalPolicy: 'never',
      permissionPresetId: 'full-access',
    });
    const skills = new SkillRegistry(discoveredAgentRegistry);
    const runtime = new CoreTurnLoop(
      { complete },
      new ToolRouter(
        new ToolRegistry(discoveredAgentRegistry),
        new ToolHandlers(skills, discoveredAgentRegistry),
      ),
      sessions,
      new CoreProjectStore(),
      skills,
      discoveredAgentRegistry,
    );

    await runtime.run({
      sessionId: 'configured-session',
      message: 'keep settings',
    });

    expect(sessions.sessionSettingsFor('configured-session')).toMatchObject({
      approvalPolicy: 'never',
      permissionPresetId: 'full-access',
    });
  });

  it('rejects an unknown agent before creating a session or acknowledging', async () => {
    const sessions = new CoreSessionStore();
    const skills = new SkillRegistry(discoveredAgentRegistry);
    const runtime = new CoreTurnLoop(
      { complete: jest.fn() },
      new ToolRouter(
        new ToolRegistry(discoveredAgentRegistry),
        new ToolHandlers(skills, discoveredAgentRegistry),
      ),
      sessions,
      new CoreProjectStore(),
      skills,
      discoveredAgentRegistry,
    );

    await expect(
      runtime.submitTurn({
        sessionId: 'invalid-agent-session',
        agentId: 'missing-agent',
        message: 'hello',
      }),
    ).rejects.toThrow('Unknown agent missing-agent.');
    expect(sessions.getSession('invalid-agent-session')).toBeUndefined();
  });
});
