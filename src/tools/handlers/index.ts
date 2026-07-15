import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AgentRegistry } from '../../agents/registry';
import { discoveredAgentRegistry } from '../../agents/discovery';
import type { CoreSessionStore } from '../../core/session/session-store';
import {
  ToolResultSchema,
  type ToolCall,
  type ToolResult,
} from '../../protocol/protocol';
import { SkillRegistry } from '../../skills/registry';

const ReadSkillInputSchema = z.object({ name: z.string().min(1) });

@Injectable()
export class ToolHandlers {
  private readonly agents: AgentRegistry;

  constructor(
    private readonly skills: SkillRegistry,
    agentsOrLegacySessions?: AgentRegistry | CoreSessionStore,
  ) {
    this.agents =
      agentsOrLegacySessions instanceof AgentRegistry
        ? agentsOrLegacySessions
        : discoveredAgentRegistry;
  }

  async execute(
    call: ToolCall,
    context?: { sessionId: string; agentId?: string },
  ): Promise<ToolResult> {
    const agentId = context?.agentId ?? this.agents.getDefaultAgentId();
    if (call.name === 'list_agent_skills') {
      const skills = this.skills.listSkills(agentId);
      return observed(call, { agentId, skills });
    }
    if (call.name === 'read_agent_skill') {
      const { name } = ReadSkillInputSchema.parse(call.arguments);
      const skill = this.skills.readSkill(agentId, name);
      return observed(call, { agentId, skill });
    }
    const tool = this.agents
      .requireAgent(agentId)
      .tools.find((candidate) => candidate.definition.name === call.name);
    if (tool === undefined) {
      return failed(call, `Unhandled tool ${call.name}.`);
    }
    return ToolResultSchema.parse(
      await tool.execute(call, {
        ...(context?.sessionId === undefined
          ? {}
          : { sessionId: context.sessionId }),
      }),
    );
  }
}

function observed(call: ToolCall, data: Record<string, unknown>): ToolResult {
  return ToolResultSchema.parse({
    toolCallId: call.id,
    name: call.name,
    status: 'observed',
    success: true,
    content: JSON.stringify(data, null, 2),
    data,
  });
}

function failed(call: ToolCall, content: string): ToolResult {
  return ToolResultSchema.parse({
    toolCallId: call.id,
    name: call.name,
    status: 'failed',
    content,
  });
}
