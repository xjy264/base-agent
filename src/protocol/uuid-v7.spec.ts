import { wireItemId } from '../openai/responses-model';
import { createUuidV7, isUuidV7 } from './uuid-v7';

describe('createUuidV7', () => {
  it('generates distinct collision-free UUIDv7 values', () => {
    const first = createUuidV7(1_700_000_000_000);
    const second = createUuidV7(1_700_000_000_001);

    expect(first).not.toBe(second);
    expect(isUuidV7(first)).toBe(true);
    expect(isUuidV7(second)).toBe(true);
  });

  it('assigns different stable ids to wire items without provider ids', () => {
    const left = wireItemId({ type: 'reasoning' });
    const right = wireItemId({ type: 'message', role: 'assistant' });

    expect(left).not.toBe(right);
    expect(isUuidV7(left)).toBe(true);
    expect(isUuidV7(right)).toBe(true);
  });
});
