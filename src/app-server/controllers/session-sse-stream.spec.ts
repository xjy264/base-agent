import type { FastifyReply } from 'fastify';
import { beginSseStream } from './session-sse-stream';

describe('beginSseStream', () => {
  it('hijacks the reply and writes SSE headers once on the raw socket', () => {
    const response = {
      hijack: jest.fn(),
      raw: {
        headersSent: false,
        writeHead: jest.fn(),
      },
    } as unknown as FastifyReply;

    beginSseStream(response);

    expect(response.hijack).toHaveBeenCalledTimes(1);
    expect(response.raw.writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      }),
    );
  });

  it('does not call writeHead again when headers were already sent', () => {
    const response = {
      hijack: jest.fn(),
      raw: {
        headersSent: true,
        writeHead: jest.fn(),
      },
    } as unknown as FastifyReply;

    beginSseStream(response);

    expect(response.hijack).toHaveBeenCalledTimes(1);
    expect(response.raw.writeHead).not.toHaveBeenCalled();
  });
});
