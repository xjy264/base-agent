import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CatalogPanel } from './catalog-panel';

describe('CatalogPanel', () => {
  it('renders both skills and tools for the active agent', () => {
    const html = renderToStaticMarkup(
      createElement(CatalogPanel, {
        loading: false,
        skills: [
          {
            name: 'clear-writing',
            description: 'Clear writing skill',
            path: '/skills/clear-writing/SKILL.md',
          },
        ],
        tools: [
          {
            name: 'analyze_text',
            description: 'Analyze text',
            inputSchema: { type: 'object' },
            inputMode: 'json',
            readOnly: true,
            requiredApprovals: [],
            supportsParallel: true,
          },
        ],
      }),
    );
    expect(html).toContain('clear-writing');
    expect(html).toContain('analyze_text');
    expect(html).toContain('Analyze text');
    expect(html).toContain('&quot;type&quot;: &quot;object&quot;');
    expect(html).toContain('/skills/clear-writing/SKILL.md');
  });
});
