import { createContextualUserInstructionItem } from './contextual-user-instructions';

describe('contextual user instructions', () => {
  it('merges environment_context and project instructions into one user item', () => {
    const item = createContextualUserInstructionItem({
      environment: {
        cwd: '/tmp/board',
        projectPath: '/tmp/board',
        bridgeBaseUrl: 'http://127.0.0.1:4317',
        approvalPolicy: 'on-request',
        approvedGateKeys: [],
      },
      projectInstructions: [
        '# AGENTS.md instructions for /tmp/board',
        '<INSTRUCTIONS>',
        'Keep the carrier board bounded.',
        '</INSTRUCTIONS>',
      ].join('\n'),
    });

    expect(item).toMatchObject({ type: 'message', role: 'user' });
    if (item === undefined || item.type !== 'message') {
      throw new Error('Expected contextual user instruction item.');
    }
    expect(item.content).toMatch(/<environment_context>/u);
    expect(item.content).toContain('<cwd>/tmp/board</cwd>');
    expect(item.content).toContain('Keep the carrier board bounded.');
  });
});
