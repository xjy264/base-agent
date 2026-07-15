import { SkillRegistry } from '../skills/registry';
import { ToolRegistry } from '../tools/registry';
import { discoveredAgentRegistry } from './discovery';

describe('starter agent module', () => {
  it('ships one discovered example with its skill and tool', () => {
    const skills = new SkillRegistry(discoveredAgentRegistry);
    const tools = new ToolRegistry(discoveredAgentRegistry);

    expect(
      discoveredAgentRegistry.listAgents().map((agent) => agent.id),
    ).toEqual(['starter']);
    expect(skills.listSkills('starter').map((skill) => skill.name)).toEqual([
      'getting-started',
    ]);
    expect(tools.listTools('starter').map((tool) => tool.name)).toContain(
      'get_current_time',
    );
  });
});
