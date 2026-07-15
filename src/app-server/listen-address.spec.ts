import { resolveListenHost } from './listen-address';

describe('resolveListenHost', () => {
  it('binds to loopback unless explicitly configured', () => {
    expect(resolveListenHost({})).toBe('127.0.0.1');
    expect(resolveListenHost({ BASE_AGENT_HOST: '0.0.0.0' })).toBe('0.0.0.0');
  });
});
