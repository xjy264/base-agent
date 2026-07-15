import type { ResponseItem } from '../../protocol/protocol';
import { compactStoredHistory } from './stored-history';

describe('compactStoredHistory', () => {
  it('returns history unchanged when limits are not exceeded', () => {
    const history: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'hello' },
      {
        type: 'function_call_output',
        callId: 'call-1',
        name: 'read_agent_skill',
        output: 'short',
        status: 'observed',
      },
    ];

    const result = compactStoredHistory(history, {
      maxItems: 10,
      maxOutputChars: 100,
    });

    expect(result.history).toEqual(history);
    expect(result.audit).toEqual({
      compactionPerformed: false,
      omittedItemCount: 0,
      truncatedOutputCount: 0,
      retainedItemCount: 2,
    });
  });

  it('compacts stored history by maxItems and records audit metadata', () => {
    const history: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'old-1' },
      { type: 'message', role: 'assistant', content: 'old-2' },
      { type: 'message', role: 'user', content: 'new-1' },
      { type: 'message', role: 'assistant', content: 'new-2' },
    ];

    const result = compactStoredHistory(history, { maxItems: 3 });

    expect(result.audit).toEqual({
      compactionPerformed: true,
      omittedItemCount: 2,
      truncatedOutputCount: 0,
      retainedItemCount: 3,
    });
    expect(result.history).toHaveLength(3);
    const summary = result.history[0];
    expect(summary).toMatchObject({ type: 'message', role: 'system' });
    if (summary?.type !== 'message') {
      throw new Error('expected compaction summary');
    }
    expect(summary.content).toContain(
      'Stored history compacted: omitted 2 older stored response item(s)',
    );
    expect(result.history.slice(1)).toEqual([
      { type: 'message', role: 'user', content: 'new-1' },
      { type: 'message', role: 'assistant', content: 'new-2' },
    ]);
  });

  it('truncates oversized function_call_output bodies in stored history', () => {
    const longOutput = 'x'.repeat(400);
    const history: ResponseItem[] = [
      {
        type: 'function_call_output',
        callId: 'call-long',
        name: 'verify_runtime_state',
        output: longOutput,
        status: 'observed',
      },
    ];

    const result = compactStoredHistory(history, { maxOutputChars: 80 });

    expect(result.audit).toEqual({
      compactionPerformed: true,
      omittedItemCount: 0,
      truncatedOutputCount: 1,
      retainedItemCount: 1,
    });
    const output = result.history[0];
    expect(output?.type).toBe('function_call_output');
    if (output?.type !== 'function_call_output') {
      throw new Error('expected function_call_output');
    }
    expect(output.output.length).toBeLessThan(longOutput.length);
    expect(output.output).toContain('[truncated');
  });
});
