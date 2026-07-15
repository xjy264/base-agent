import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentHome,
  handleAgentNavigationClick,
  shouldInterceptAgentNavigation,
} from './agent-home';

describe('AgentHome', () => {
  it('renders agent cards with scoped navigation and capability counts', () => {
    const html = renderToStaticMarkup(
      createElement(AgentHome, {
        agents: [
          {
            id: 'writer agent',
            name: 'Writer',
            description: 'Draft and edit copy',
            skillCount: 2,
            toolCount: 3,
          },
        ],
        loading: false,
        onOpenAgent: () => undefined,
      }),
    );

    expect(html).toContain('Writer');
    expect(html).toContain('Draft and edit copy');
    expect(html).toContain('2 skills');
    expect(html).toContain('3 tools');
    expect(html).toContain('href="/agents/writer%20agent"');
  });

  it('shows an error with a way back from an unknown Agent route', () => {
    const html = renderToStaticMarkup(
      createElement(AgentHome, {
        agents: [],
        loading: false,
        error: 'Unknown agent missing.',
        showBack: true,
        onBack: () => undefined,
        onOpenAgent: () => undefined,
      }),
    );

    expect(html).toContain('Unknown agent missing.');
    expect(html).toContain('Back to Agents');
    expect(html).toContain('href="/"');
  });

  it('intercepts only an unmodified left click', () => {
    expect(
      shouldInterceptAgentNavigation({
        button: 0,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
      }),
    ).toBe(true);
    expect(
      shouldInterceptAgentNavigation({
        button: 0,
        altKey: false,
        ctrlKey: false,
        metaKey: true,
        shiftKey: false,
      }),
    ).toBe(false);
    expect(
      shouldInterceptAgentNavigation({
        button: 1,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
      }),
    ).toBe(false);
  });

  it('preserves browser behavior for modified navigation links', () => {
    const preventDefault = vi.fn();
    const navigate = vi.fn();
    handleAgentNavigationClick(
      {
        button: 0,
        altKey: false,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        preventDefault,
      },
      navigate,
    );

    expect(preventDefault).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
