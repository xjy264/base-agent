import { AgentRegistry } from './registry';
import type { AgentModule } from './types';

const alpha: AgentModule = {
  id: 'alpha',
  name: 'Alpha',
  description: 'Alpha agent',
  instructions: 'Act as Alpha.',
  skillRoot: 'agents/alpha/skills',
  tools: [],
};

const beta: AgentModule = {
  id: 'beta',
  name: 'Beta',
  description: 'Beta agent',
  instructions: 'Act as Beta.',
  skillRoot: 'agents/beta/skills',
  tools: [],
};

describe('AgentRegistry', () => {
  it('lists registered agents and resolves one by id', () => {
    const registry = new AgentRegistry([beta, alpha]);

    expect(registry.listAgents().map((agent) => agent.id)).toEqual([
      'alpha',
      'beta',
    ]);
    expect(registry.getAgent('beta')).toMatchObject({
      id: 'beta',
      name: 'Beta',
      skillCount: 0,
      toolCount: 2,
    });
    expect(() => registry.requireAgent('missing')).toThrow(
      'Unknown agent missing.',
    );
  });

  it('rejects duplicate agent ids at startup', () => {
    expect(() => new AgentRegistry([alpha, alpha])).toThrow(
      'Duplicate agent id alpha.',
    );
  });
});
