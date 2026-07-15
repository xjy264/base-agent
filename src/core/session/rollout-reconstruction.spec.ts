import { SUMMARY_PREFIX } from '../history/compaction-prompt';
import {
  reconstructHistoriesFromSessionRolloutLines,
  readCompactionReplacementHistory,
} from './rollout-reconstruction';
import type { BaseAgentRolloutLine } from './session-rollout';

describe('rollout-reconstruction', () => {
  it('keeps full transcript across compaction while model history uses replacement plus post-compact appends', () => {
    const replacementHistory = [
      {
        type: 'message' as const,
        role: 'user' as const,
        content: 'recent-user',
      },
      {
        type: 'message' as const,
        role: 'user' as const,
        content: `${SUMMARY_PREFIX}\nhandoff summary`,
      },
    ];
    const lines: BaseAgentRolloutLine[] = [
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-1' },
      {
        type: 'history_appended',
        sessionId: 'session-1',
        items: [{ type: 'message', role: 'user', content: 'turn-1-user' }],
      },
      {
        type: 'history_appended',
        sessionId: 'session-1',
        items: [
          { type: 'message', role: 'assistant', content: 'turn-1-assistant' },
        ],
      },
      {
        type: 'history_appended',
        sessionId: 'session-1',
        items: [{ type: 'message', role: 'user', content: 'turn-2-user' }],
      },
      {
        type: 'history_compacted',
        sessionId: 'session-1',
        audit: {
          omittedItemCount: 2,
          truncatedOutputCount: 0,
          retainedItemCount: 2,
        },
        replacementHistory,
        history: replacementHistory,
      },
      {
        type: 'history_appended',
        sessionId: 'session-1',
        items: [{ type: 'message', role: 'user', content: 'turn-3-user' }],
      },
    ];

    const result = reconstructHistoriesFromSessionRolloutLines(
      lines,
      'session-1',
    );

    expect(result.transcriptHistory).toEqual([
      { type: 'message', role: 'user', content: 'turn-1-user' },
      { type: 'message', role: 'assistant', content: 'turn-1-assistant' },
      { type: 'message', role: 'user', content: 'turn-2-user' },
      { type: 'message', role: 'user', content: 'turn-3-user' },
    ]);
    expect(result.modelHistory).toEqual([
      ...replacementHistory,
      { type: 'message', role: 'user', content: 'turn-3-user' },
    ]);
  });

  it('uses append-only transcript when no compaction checkpoint exists', () => {
    const lines: BaseAgentRolloutLine[] = [
      { type: 'session_opened', sessionId: 'session-1' },
      {
        type: 'history_appended',
        sessionId: 'session-1',
        items: [{ type: 'message', role: 'user', content: 'hello' }],
      },
    ];

    const result = reconstructHistoriesFromSessionRolloutLines(
      lines,
      'session-1',
    );

    expect(result.transcriptHistory).toEqual([
      { type: 'message', role: 'user', content: 'hello' },
    ]);
    expect(result.modelHistory).toEqual(result.transcriptHistory);
  });

  it('reads legacy history_compacted.history as replacementHistory', () => {
    const legacyLine = {
      type: 'history_compacted' as const,
      sessionId: 'session-legacy',
      audit: {
        omittedItemCount: 1,
        truncatedOutputCount: 0,
        retainedItemCount: 1,
      },
      history: [
        {
          type: 'message' as const,
          role: 'user' as const,
          content: 'compact-only',
        },
      ],
    };

    expect(readCompactionReplacementHistory(legacyLine)).toEqual([
      { type: 'message', role: 'user', content: 'compact-only' },
    ]);
  });

  it('falls back to replacement history for transcript when legacy rollout has only compaction', () => {
    const replacementHistory = [
      {
        type: 'message' as const,
        role: 'user' as const,
        content: 'compact-only',
      },
    ];
    const lines: BaseAgentRolloutLine[] = [
      { type: 'session_opened', sessionId: 'session-legacy' },
      {
        type: 'history_compacted',
        sessionId: 'session-legacy',
        audit: {
          omittedItemCount: 3,
          truncatedOutputCount: 0,
          retainedItemCount: 1,
        },
        history: replacementHistory,
      },
    ];

    const result = reconstructHistoriesFromSessionRolloutLines(
      lines,
      'session-legacy',
    );

    expect(result.transcriptHistory).toEqual(replacementHistory);
    expect(result.modelHistory).toEqual(replacementHistory);
  });
});
