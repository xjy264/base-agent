import { discoveredAgentRegistry } from '../../agents/discovery';
import { getBaseAgentBaseInstructions } from './base-instructions';

describe('agent instructions', () => {
  it('combines the shared runtime contract with the selected agent instructions', () => {
    const text = getBaseAgentBaseInstructions(
      discoveredAgentRegistry.requireAgent('starter'),
    ).text;

    expect(text).toContain('Codex-like ReAct runtime');
    expect(text).toContain('general-purpose assistant');
    expect(text).toContain('read_agent_skill');
    expect(text).toContain('Use only the tools listed for the active agent.');
  });
});
