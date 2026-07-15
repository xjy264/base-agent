import type { FastifyReply } from 'fastify';

const SSE_CONTENT_TYPE = 'text/event-stream; charset=utf-8';

export function beginSseStream(response: FastifyReply): void {
  response.hijack();
  if (!response.raw.headersSent) {
    response.raw.writeHead(200, {
      'content-type': SSE_CONTENT_TYPE,
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    });
  }
}
