import { describe, expect, it } from '@jest/globals';
import type { ResponseItem } from '../../protocol/protocol';
import { SUMMARY_PREFIX } from './compaction-prompt';
import {
  buildAutoCompactReplacementHistory,
  buildCompactedHistory,
  collectUserMessages,
  estimatePromptTokenCount,
  extractAssistantSummaryFromModelOutput,
  shouldAutoCompact,
} from './auto-compact';

describe('auto compact helpers', () => {
  it('collects non-summary user messages for compaction replacement history', () => {
    const history: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'first prompt' },
      { type: 'message', role: 'assistant', content: 'first reply' },
      {
        type: 'message',
        role: 'user',
        content: `${SUMMARY_PREFIX}\nolder summary`,
      },
      { type: 'message', role: 'user', content: 'latest prompt' },
    ];

    expect(collectUserMessages(history)).toEqual([
      { message: 'first prompt' },
      { message: 'latest prompt' },
    ]);
  });

  it('builds replacement history with retained user messages and summary prefix', () => {
    const replacement = buildAutoCompactReplacementHistory({
      storedHistory: [
        { type: 'message', role: 'user', content: 'design board' },
        { type: 'message', role: 'assistant', content: 'draft ready' },
        { type: 'message', role: 'user', content: 'add usb-c' },
      ],
      summarySuffix: 'USB-C power path still needs review.',
    });

    expect(replacement).toHaveLength(3);
    expect(replacement[0]).toMatchObject({
      type: 'message',
      role: 'user',
      content: 'design board',
    });
    expect(replacement[1]).toMatchObject({
      type: 'message',
      role: 'user',
      content: 'add usb-c',
    });
    const summary = replacement[2];
    expect(summary?.type).toBe('message');
    if (summary?.type === 'message') {
      expect(summary.content).toContain(SUMMARY_PREFIX);
      expect(summary.content).toContain('USB-C power path still needs review.');
    }
  });

  it('triggers auto compaction when estimated tokens exceed the configured limit', () => {
    expect(
      shouldAutoCompact({
        estimatedTokens: 3_000,
        autoCompactTokenLimit: 2_800,
        autoCompactionEnabled: true,
      }),
    ).toBe(true);
    expect(
      shouldAutoCompact({
        estimatedTokens: 3_000,
        autoCompactTokenLimit: 2_800,
        autoCompactionEnabled: false,
      }),
    ).toBe(false);
  });

  it('estimates prompt tokens from stored history and current turn items', () => {
    const tokens = estimatePromptTokenCount({
      storedHistory: [
        { type: 'message', role: 'user', content: 'a'.repeat(400) },
      ],
      turnItems: [
        { type: 'message', role: 'assistant', content: 'b'.repeat(400) },
      ],
    });

    expect(tokens).toBeGreaterThan(100);
  });

  it('extracts assistant summary text from model output items', () => {
    expect(
      extractAssistantSummaryFromModelOutput({
        kind: 'output_items',
        items: [{ kind: 'message', content: 'summary body' }],
      }),
    ).toBe('summary body');
  });

  it('keeps bounded recent user messages when building compacted history', () => {
    const replacement = buildCompactedHistory(
      [],
      [{ message: 'older' }, { message: 'newer' }],
      `${SUMMARY_PREFIX}\nhandoff`,
      4,
    );

    expect(replacement.at(-1)).toMatchObject({
      type: 'message',
      role: 'user',
      content: `${SUMMARY_PREFIX}\nhandoff`,
    });
  });
});
