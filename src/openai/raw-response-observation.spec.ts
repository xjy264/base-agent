import { sanitizeRawResponsePayload } from './raw-response-observation';

describe('sanitizeRawResponsePayload', () => {
  it('redacts credentials and replaces large strings with a content reference', () => {
    const sanitized = sanitizeRawResponsePayload({
      type: 'response.completed',
      authorization: 'Bearer secret',
      nested: { api_key: 'sk-secret', cookie: 'session=secret' },
      output: 'x'.repeat(70_000),
    });

    expect(sanitized).toMatchObject({
      type: 'response.completed',
      authorization: '[REDACTED]',
      nested: { api_key: '[REDACTED]', cookie: '[REDACTED]' },
      output: {
        contentRef: expect.stringMatching(/^sha256:/) as string,
        byteLength: 70_000,
        omitted: true,
      },
    });
  });
});
