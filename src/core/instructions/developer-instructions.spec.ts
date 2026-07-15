import { createDeveloperInstructionItem } from './developer-instructions';

describe('developer instructions', () => {
  it('bundles permissions, tool strategy, and skills as role developer', () => {
    const item = createDeveloperInstructionItem({
      approvalPolicy: 'on-request',
      approvedGateKeys: ['write_workspace_file'],
      skillInstructions:
        '<skills_instructions>task-execution</skills_instructions>',
    });

    expect(item).toMatchObject({ type: 'message', role: 'developer' });
    if (item === undefined || item.type !== 'message') {
      throw new Error('Expected developer instruction item.');
    }
    expect(item.content).toMatch(/<permissions instructions>/u);
    expect(item.content).toContain('<tool_strategy>');
    expect(item.content).toContain('write_workspace_file');
    expect(item.content).toContain('<skills_instructions>');
  });
});
