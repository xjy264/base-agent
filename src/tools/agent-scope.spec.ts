import { AgentRegistry } from '../agents/registry';
import type { AgentModule, AgentTool } from '../agents/types';
import { ToolResultSchema } from '../protocol/protocol';
import { ToolRegistry } from './registry';

function sampleTool(name: string): AgentTool {
  return {
    definition: {
      name,
      description: `${name} description`,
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
        content: 'ok',
      }),
  };
}

function module(id: string, tool: AgentTool): AgentModule {
  return {
    id,
    name: id,
    description: `${id} agent`,
    instructions: `${id} instructions`,
    skillRoot: `agents/${id}/skills`,
    tools: [tool],
  };
}

describe('agent-scoped tools', () => {
  it('exposes shared tools plus only the selected agent tools', () => {
    const agents = new AgentRegistry([
      module('alpha', sampleTool('alpha_tool')),
      module('beta', sampleTool('beta_tool')),
    ]);
    const registry = new ToolRegistry(agents);

    expect(registry.listTools('alpha').map((tool) => tool.name)).toEqual([
      'list_agent_skills',
      'read_agent_skill',
      'alpha_tool',
    ]);
    expect(registry.getTool('alpha', 'beta_tool')).toBeUndefined();
    expect(registry.getAgentTool('alpha', 'alpha_tool')).toBeDefined();
  });

  it('rejects shared-name and duplicate agent tool collisions', () => {
    expect(
      () =>
        new ToolRegistry(
          new AgentRegistry([
            module('reserved', sampleTool('list_agent_skills')),
          ]),
        ),
    ).toThrow('Duplicate tool name list_agent_skills for agent reserved.');

    const duplicate = module('duplicate', sampleTool('same_tool'));
    duplicate.tools.push(sampleTool('same_tool'));
    expect(() => new ToolRegistry(new AgentRegistry([duplicate]))).toThrow(
      'Duplicate tool name same_tool for agent duplicate.',
    );
  });
});
