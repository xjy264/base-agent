import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AgentRegistry } from '../../agents/registry';
import { discoveredAgentRegistry } from '../../agents/discovery';
import {
  catalogReasoningEffortOptions,
  defaultModelSlugFromEnv,
} from '../../protocol/model-settings';
import type { ToolDefinition } from '../../protocol/protocol';
import { modelProviderIdFromEnv } from '../../openai/model-provider';
import { fetchUpstreamModelSlugs } from '../../openai/upstream-models';
import { SkillRegistry } from '../../skills/registry';
import { ToolRouter } from '../../tools/router';

type ToolLister = {
  listTools(agentId?: string): ToolDefinition[];
};

@Controller()
export class CatalogController {
  constructor(
    private readonly skills: SkillRegistry,
    @Inject(ToolRouter) private readonly tools: ToolLister,
    private readonly agents: AgentRegistry = discoveredAgentRegistry,
  ) {}

  @Get('health')
  health() {
    return {
      format: 'base-agent-health-v1' as const,
      ok: true,
      service: 'base-agent-runtime',
    };
  }

  @Get('agents')
  listAgents() {
    return {
      format: 'base-agent-list-v1' as const,
      defaultAgentId: this.agents.getDefaultAgentId(),
      agents: this.agents.listAgents(),
    };
  }

  @Get('agents/:agentId/skills')
  listSkills(@Param('agentId') agentId: string) {
    this.ensureKnownAgent(agentId);
    return {
      format: 'base-agent-skill-list-v1' as const,
      agentId,
      skills: this.skills.listSkills(agentId),
    };
  }

  @Get('agents/:agentId/tools')
  listTools(@Param('agentId') agentId: string) {
    this.ensureKnownAgent(agentId);
    return {
      format: 'base-agent-tool-list-v1' as const,
      agentId,
      tools: this.tools.listTools(agentId),
    };
  }

  @Get('models')
  async listModels() {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (apiKey === undefined || apiKey.length === 0) {
      throw new ServiceUnavailableException(
        'OPENAI_API_KEY is not configured for upstream model discovery.',
      );
    }
    const defaultModelSlug = defaultModelSlugFromEnv();
    const reasoning = catalogReasoningEffortOptions();
    try {
      const modelSlugs = await fetchUpstreamModelSlugs({
        apiKey,
        preferredSlug: defaultModelSlug,
      });
      return {
        format: 'base-agent-model-catalog-v1',
        modelProviderId: modelProviderIdFromEnv(),
        defaultModelSlug,
        modelSlugs,
        defaultReasoningEffort: reasoning.defaultReasoningEffort,
        reasoningEfforts: reasoning.reasoningEfforts,
      };
    } catch (caught) {
      const message =
        caught instanceof Error
          ? caught.message
          : 'Upstream model discovery failed.';
      throw new ServiceUnavailableException(message);
    }
  }

  private ensureKnownAgent(agentId: string): void {
    if (this.agents.getAgent(agentId) === undefined) {
      throw new NotFoundException(`Unknown agent ${agentId}.`);
    }
  }
}
