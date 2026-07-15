import { prepareHistoryForPrompt } from './history';
import type { ResponseItem } from '../../protocol/protocol';

describe('prepareHistoryForPrompt', () => {
  it('synthesizes missing function_call_output for orphaned calls', () => {
    const history: ResponseItem[] = [
      {
        type: 'function_call',
        callId: 'call-1',
        name: 'read_agent_skill',
        arguments: { name: 'task-execution' },
      },
    ];

    const promptHistory = prepareHistoryForPrompt(history);

    expect(promptHistory).toEqual([
      {
        type: 'function_call',
        callId: 'call-1',
        name: 'read_agent_skill',
        arguments: { name: 'task-execution' },
      },
      {
        type: 'function_call_output',
        callId: 'call-1',
        name: 'read_agent_skill',
        output: 'aborted',
        status: 'failed',
      },
    ]);
  });

  it('synthesizes missing custom_tool_call_output for orphaned custom calls', () => {
    const history: ResponseItem[] = [
      {
        type: 'custom_tool_call',
        id: 'ctc-call-1',
        callId: 'call-1',
        name: 'apply_patch',
        input: '*** Begin Patch\n*** End Patch',
      },
    ];

    expect(prepareHistoryForPrompt(history)).toEqual([
      history[0],
      {
        type: 'custom_tool_call_output',
        callId: 'call-1',
        name: 'apply_patch',
        output: 'aborted',
        status: 'failed',
      },
    ]);
  });

  it('removes orphan function_call_output items without matching calls', () => {
    const history: ResponseItem[] = [
      {
        type: 'message',
        role: 'user',
        content: 'hello',
      },
      {
        type: 'function_call_output',
        callId: 'missing-call',
        name: 'verify_runtime_state',
        output: '{"ok":true}',
        status: 'observed',
      },
    ];

    expect(prepareHistoryForPrompt(history)).toEqual([
      {
        type: 'message',
        role: 'user',
        content: 'hello',
      },
    ]);
  });

  it('removes orphan custom_tool_call_output items without matching calls', () => {
    const history: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'hello' },
      {
        type: 'custom_tool_call_output',
        callId: 'missing-call',
        name: 'apply_patch',
        output: 'failed',
        status: 'failed',
      },
    ];

    expect(prepareHistoryForPrompt(history)).toEqual([
      { type: 'message', role: 'user', content: 'hello' },
    ]);
  });

  it('compacts history by maxItems while retaining the newest tail', () => {
    const history: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'old-1' },
      { type: 'message', role: 'assistant', content: 'old-2' },
      { type: 'message', role: 'user', content: 'new-1' },
      { type: 'message', role: 'assistant', content: 'new-2' },
    ];

    const promptHistory = prepareHistoryForPrompt(history, { maxItems: 3 });

    expect(promptHistory).toHaveLength(3);
    const summary = promptHistory[0];
    expect(summary).toMatchObject({ type: 'message', role: 'system' });
    if (summary?.type !== 'message') {
      throw new Error('expected summary message');
    }
    expect(summary.content).toContain('omitted 2 older response item(s)');
    expect(promptHistory.slice(1)).toEqual([
      { type: 'message', role: 'user', content: 'new-1' },
      { type: 'message', role: 'assistant', content: 'new-2' },
    ]);
  });

  it('compacts history by approximate maxTokens from the tail', () => {
    const history: ResponseItem[] = [
      { type: 'message', role: 'user', content: 'x'.repeat(400) },
      { type: 'message', role: 'assistant', content: 'y'.repeat(400) },
      { type: 'message', role: 'user', content: 'tail-user' },
      { type: 'message', role: 'assistant', content: 'tail-assistant' },
    ];

    const promptHistory = prepareHistoryForPrompt(history, { maxTokens: 40 });

    const summary = promptHistory[0];
    expect(summary).toMatchObject({ type: 'message', role: 'user' });
    if (summary?.type !== 'message') {
      throw new Error('expected compaction summary');
    }
    expect(summary.content).toContain('Previous history summary');
    expect(
      promptHistory.some(
        (item) =>
          item.type === 'message' &&
          item.role === 'assistant' &&
          item.content === 'tail-assistant',
      ),
    ).toBe(true);
  });

  it('does not retain a custom tool output when token compaction omits its call', () => {
    const history: ResponseItem[] = [
      {
        type: 'custom_tool_call',
        callId: 'call-old',
        name: 'apply_patch',
        input: 'x'.repeat(112),
      },
      {
        type: 'custom_tool_call_output',
        callId: 'call-old',
        name: 'apply_patch',
        output: 'patch failed',
        status: 'failed',
      },
      { type: 'message', role: 'user', content: 'continue' },
      { type: 'message', role: 'assistant', content: 'checking' },
    ];

    const promptHistory = prepareHistoryForPrompt(history, { maxTokens: 40 });

    expect(
      promptHistory.some(
        (item) =>
          item.type === 'custom_tool_call' ||
          item.type === 'custom_tool_call_output',
      ),
    ).toBe(false);
  });

  it('does not mutate stored history while preparing prompt snapshots', () => {
    const history: ResponseItem[] = [
      {
        type: 'message',
        role: 'user',
        content: 'data:image/png;base64,abc123',
      },
    ];
    const before = structuredClone(history);

    prepareHistoryForPrompt(history);

    expect(history).toEqual(before);
  });

  it('strips embedded image data urls from message prompt content', () => {
    const history: ResponseItem[] = [
      {
        type: 'message',
        role: 'user',
        content:
          'review this data:image/png;base64,QUJDREVGRw== footprint preview',
      },
    ];

    const promptHistory = prepareHistoryForPrompt(history);

    expect(promptHistory[0]).toMatchObject({
      type: 'message',
      role: 'user',
    });
    if (promptHistory[0]?.type !== 'message') {
      throw new Error('expected message item');
    }
    expect(promptHistory[0].content).not.toContain('data:image/png');
    expect(promptHistory[0].content).toContain(
      '[modality stripped: image content omitted]',
    );
    expect(promptHistory[0].content).toContain('review this');
  });

  it('strips embedded image data urls from function_call_output prompt content', () => {
    const history: ResponseItem[] = [
      {
        type: 'function_call',
        callId: 'call-image',
        name: 'read_agent_skill',
        arguments: {},
      },
      {
        type: 'function_call_output',
        callId: 'call-image',
        name: 'read_agent_skill',
        output: 'payload data:image/jpeg;base64,abc123 end',
        status: 'observed',
      },
    ];

    const output = prepareHistoryForPrompt(history).find(
      (item) => item.type === 'function_call_output',
    );

    expect(output?.type).toBe('function_call_output');
    if (output?.type !== 'function_call_output') {
      throw new Error('expected function_call_output');
    }
    expect(output.output).not.toContain('data:image/jpeg');
    expect(output.output).toContain(
      '[modality stripped: image content omitted]',
    );
  });

  it('truncates large function_call_output with head-tail policy', () => {
    const history: ResponseItem[] = [
      {
        type: 'function_call',
        callId: 'call-1',
        name: 'verify_runtime_state',
        arguments: {},
      },
      {
        type: 'function_call_output',
        callId: 'call-1',
        name: 'verify_runtime_state',
        output: `HEAD-${'m'.repeat(80)}-MID-${'t'.repeat(80)}-TAIL`,
        status: 'observed',
      },
    ];

    const output = prepareHistoryForPrompt(history, {
      maxOutputTokens: 20,
      truncationPolicy: { headTailRatio: 0.25 },
    }).find((item) => item.type === 'function_call_output');

    expect(output?.type).toBe('function_call_output');
    if (output?.type !== 'function_call_output') {
      throw new Error('expected function_call_output');
    }
    expect(output.output).toContain('HEAD-');
    expect(output.output).toContain('-TAIL');
    expect(output.output).toContain('[truncated');
    expect(output.output.length).toBeLessThan(
      history[1]?.type === 'function_call_output'
        ? history[1].output.length
        : 0,
    );
  });

  it('truncates large function_call_output by maxOutputTokens', () => {
    const history: ResponseItem[] = [
      {
        type: 'function_call',
        callId: 'call-1',
        name: 'verify_runtime_state',
        arguments: {},
      },
      {
        type: 'function_call_output',
        callId: 'call-1',
        name: 'verify_runtime_state',
        output: 'o'.repeat(200),
        status: 'observed',
      },
    ];

    const promptHistory = prepareHistoryForPrompt(history, {
      maxOutputTokens: 10,
    });
    const output = promptHistory.find(
      (item) => item.type === 'function_call_output',
    );

    expect(output?.type).toBe('function_call_output');
    if (output?.type !== 'function_call_output') {
      throw new Error('expected function_call_output');
    }
    expect(output.output.length).toBeLessThan(200);
    expect(output.output).toContain('[truncated');
  });
});
