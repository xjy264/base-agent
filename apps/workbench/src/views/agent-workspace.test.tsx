import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentWorkspace } from './agent-workspace';

describe('AgentWorkspace', () => {
  it('renders only the selected agent sessions and capabilities', () => {
    const html = renderToStaticMarkup(
      createElement(AgentWorkspace, {
        agent: {
          id: 'writer',
          name: 'Writer',
          description: 'Writer workspace',
          skillCount: 1,
          toolCount: 1,
        },
        sessions: [
          {
            sessionId: 'writer-session',
            agentId: 'writer',
            title: 'Writer session',
            preview: '',
            status: 'idle',
            updatedAt: '',
          },
        ],
        history: [],
        prompt: '',
        busy: false,
        loading: false,
        tools: [
          {
            name: 'writer_tool',
            description: 'Writer tool',
            inputSchema: { type: 'object' },
            readOnly: false,
            requiredApprovals: ['user'],
          },
        ],
        skills: [{ name: 'writer_skill', description: 'Writer skill' }],
        onBack: () => undefined,
        onNewSession: () => undefined,
        onOpenSession: () => undefined,
        onPromptChange: () => undefined,
        onSubmit: () => undefined,
      }),
    );

    expect(html).toContain('Writer workspace');
    expect(html).toContain('Writer session');
    expect(html).toContain('writer_tool');
    expect(html).toContain('writer_skill');
    expect(html).toContain('Approvals: user');
    expect(html).not.toContain('beta-session');
    expect(html).not.toContain('beta_tool');
  });
});
