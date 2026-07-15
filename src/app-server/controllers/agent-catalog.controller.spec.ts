import { discoveredAgentRegistry } from '../../agents/discovery';
import { SkillRegistry } from '../../skills/registry';
import { ToolRegistry } from '../../tools/registry';
import { CatalogController } from './catalog.controller';

describe('agent catalog controller', () => {
  it('returns visible agent, skill, and tool catalogs by agent id', () => {
    const skills = new SkillRegistry(discoveredAgentRegistry);
    const tools = new ToolRegistry(discoveredAgentRegistry);
    const controller = new CatalogController(
      skills,
      tools,
      discoveredAgentRegistry,
    );

    expect(controller.health()).toEqual({
      format: 'base-agent-health-v1',
      ok: true,
      service: 'base-agent-runtime',
    });
    expect(controller.listAgents()).toMatchObject({
      format: 'base-agent-list-v1',
      defaultAgentId: 'starter',
      agents: [{ id: 'starter' }],
    });
    expect(controller.listSkills('starter')).toMatchObject({
      format: 'base-agent-skill-list-v1',
      agentId: 'starter',
      skills: [{ name: 'getting-started' }],
    });
    expect(controller.listTools('starter')).toMatchObject({
      format: 'base-agent-tool-list-v1',
      agentId: 'starter',
    });
    expect(
      controller.listTools('starter').tools.map((tool) => tool.name),
    ).toContain('get_current_time');
  });
});
