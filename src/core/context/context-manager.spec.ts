import {
  applyAtomicCompaction,
  countCurrentUserMessages,
  createInitialContextManagerState,
} from './context-manager';
import type { ResponseItem } from '../../protocol/protocol';
import { isUuidV7 } from '../../protocol/uuid-v7';

describe('context manager atomic compaction', () => {
  it('replaces stored history and active turn tail atomically with monotonic historyVersion', () => {
    const initial = createInitialContextManagerState();
    const storedHistory: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'older' },
    ];
    const activeTurnTail: ResponseItem[] = [
      {
        type: 'function_call',
        callId: 'call-1',
        name: 'list_agent_skills',
        arguments: {},
      },
      {
        type: 'function_call_output',
        callId: 'call-1',
        name: 'list_agent_skills',
        output: '{"status":"observed"}',
      },
    ];
    const compactedHistory: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'older' },
      {
        type: 'message',
        role: 'assistant',
        content: 'summary of compacted turn',
      },
    ];

    const result = applyAtomicCompaction({
      state: initial,
      storedHistory,
      activeTurnTail,
      compactedHistory,
    });

    expect(result.history).toEqual(compactedHistory);
    expect(result.consumedTurnTailCount).toBe(2);
    expect(result.state.historyVersion).toBe(1);
    expect(isUuidV7(result.state.contextWindowId)).toBe(true);
    expect(result.state.previousContextWindowId).toBe(initial.contextWindowId);
  });

  it('counts a single current user message in compacted prompt history', () => {
    const compacted: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'current question' },
      {
        type: 'function_call',
        callId: 'call-1',
        name: 'list_agent_skills',
        arguments: {},
      },
      {
        type: 'function_call_output',
        callId: 'call-1',
        name: 'list_agent_skills',
        output: '{"status":"observed"}',
      },
    ];

    expect(countCurrentUserMessages(compacted)).toBe(1);
  });
});
