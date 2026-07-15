import {
  createResponseMessageId,
  normalizeResponseItemIdForWire,
} from './response-items';
import { toResponsesInputItem } from '../openai/responses-wire';

describe('response item ids', () => {
  it('creates Responses-compatible message ids', () => {
    expect(createResponseMessageId('retry-1')).toBe('msg_retry-1');
    expect(createResponseMessageId()).toMatch(/^msg_[a-f0-9]{32}$/);
  });

  it('rewrites legacy user- ids for Responses wire payloads', () => {
    expect(normalizeResponseItemIdForWire('user-123')).toBe('msg_t123');
    expect(normalizeResponseItemIdForWire('msg-abc')).toBe('msg_abc');
    expect(normalizeResponseItemIdForWire(undefined)).toBeUndefined();
  });

  it('serializes user messages with msg-prefixed ids', () => {
    const wireItem = toResponsesInputItem(
      {
        type: 'message',
        role: 'user',
        content: '做一个esp32的游戏机',
        id: 'user-1782810959211',
      },
      { canonicalToOpenAi: new Map(), openAiToCanonical: new Map() },
    );

    expect(wireItem).toMatchObject({
      type: 'message',
      id: 'msg_t1782810959211',
      role: 'user',
    });
  });
});
