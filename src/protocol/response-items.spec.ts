import { ResponseItemSchema, type ResponseItem } from './response-items';
import { toResponsesInputItem } from '../openai/responses-wire';
import { buildOpenAiToolNameMaps } from '../openai/responses-wire';

describe('ResponseItem reasoning transcript', () => {
  it('round-trips reasoning items with summary, content, and encrypted content', () => {
    const item: ResponseItem = {
      type: 'reasoning',
      id: 'rs_test',
      summary: ['Checking skills'],
      content: ['internal trace'],
      encryptedContent: 'enc_blob',
    };

    expect(ResponseItemSchema.parse(item)).toEqual(item);

    const wire = toResponsesInputItem(item, buildOpenAiToolNameMaps([]));
    expect(wire).toEqual({
      type: 'reasoning',
      id: 'rs_test',
      summary: [{ type: 'summary_text', text: 'Checking skills' }],
      content: [{ type: 'reasoning_text', text: 'internal trace' }],
      encrypted_content: 'enc_blob',
    });
  });

  it('round-trips assistant message phase', () => {
    const item: ResponseItem = {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      content: 'Working on it.',
      phase: 'commentary',
    };

    expect(ResponseItemSchema.parse(item)).toEqual(item);

    const wire = toResponsesInputItem(item, buildOpenAiToolNameMaps([]));
    expect(wire).toMatchObject({
      type: 'message',
      role: 'assistant',
      phase: 'commentary',
    });
  });
});
