import { Injectable } from '@nestjs/common';
import { AgentRegistry } from '../agents/registry';
import type { AgentTool } from '../agents/types';
import {
  ToolDefinitionSchema,
  type ToolDefinition,
} from '../protocol/protocol';

const SHARED_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'list_agent_skills',
    description: 'List the skills available to the active agent.',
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
  {
    name: 'read_agent_skill',
    description: 'Read one skill available to the active agent by exact name.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: { name: { type: 'string', minLength: 1 } },
    },
    readOnly: true,
    requiredApprovals: [],
    supportsParallel: true,
    inputMode: 'json',
  },
].map((definition) => ToolDefinitionSchema.parse(definition));

@Injectable()
export class ToolRegistry {
  constructor(private readonly agents?: AgentRegistry) {
    if (agents === undefined) return;
    const sharedNames = new Set(
      SHARED_TOOL_DEFINITIONS.map((definition) => definition.name),
    );
    for (const agent of agents.listAgents()) {
      const names = new Set(sharedNames);
      for (const tool of agents.requireAgent(agent.id).tools) {
        const name = tool.definition.name;
        if (names.has(name)) {
          throw new Error(`Duplicate tool name ${name} for agent ${agent.id}.`);
        }
        names.add(name);
      }
    }
  }

  listTools(agentId?: string): ToolDefinition[] {
    const tools = this.agentTools(agentId).map((tool) => tool.definition);
    return [...SHARED_TOOL_DEFINITIONS, ...tools].map((tool) =>
      ToolDefinitionSchema.parse(tool),
    );
  }

  getTool(name: string): ToolDefinition | undefined;
  getTool(agentId: string, name: string): ToolDefinition | undefined;
  getTool(
    agentIdOrName: string,
    maybeName?: string,
  ): ToolDefinition | undefined {
    const agentId = maybeName === undefined ? undefined : agentIdOrName;
    const name = maybeName ?? agentIdOrName;
    return this.listTools(agentId).find((tool) => tool.name === name);
  }

  getAgentTool(agentId: string, name: string): AgentTool | undefined {
    return this.agentTools(agentId).find(
      (tool) => tool.definition.name === name,
    );
  }

  searchTools(query: string, limit?: number): ToolDefinition[];
  searchTools(agentId: string, query: string, limit?: number): ToolDefinition[];
  searchTools(
    agentIdOrQuery: string,
    queryOrLimit?: string | number,
    maybeLimit = 12,
  ): ToolDefinition[] {
    const hasAgentId = typeof queryOrLimit === 'string';
    const agentId = hasAgentId ? agentIdOrQuery : undefined;
    const query = hasAgentId ? queryOrLimit : agentIdOrQuery;
    const limit = typeof queryOrLimit === 'number' ? queryOrLimit : maybeLimit;
    const tokens = query.toLowerCase().split(/\s+/u).filter(Boolean);
    return this.listTools(agentId)
      .filter((tool) => {
        const searchable = `${tool.name} ${tool.description}`.toLowerCase();
        return tokens.every((token) => searchable.includes(token));
      })
      .slice(0, Math.max(1, Math.min(limit, 12)));
  }

  private agentTools(agentId?: string): AgentTool[] {
    if (this.agents === undefined) {
      return [];
    }
    return this.agents.requireAgent(agentId ?? this.agents.getDefaultAgentId())
      .tools;
  }
}
