import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeClient } from './workbench-api';

describe('agent catalog api', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('uses agent-scoped URLs for catalogs, sessions, and events', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ agents: [], tools: [], skills: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = createRuntimeClient('/api');
    await client.fetchAgents();
    await client.fetchTools('writer');
    await client.fetchSkills('writer');
    await client.fetchSessions('writer');
    await client.fetchSessionEvents('writer', 'same/id');
    expect(
      fetchMock.mock.calls.map(([url]) => requestUrl(url as RequestInfo | URL)),
    ).toEqual([
      '/api/agents',
      '/api/agents/writer/tools',
      '/api/agents/writer/skills',
      '/api/agents/writer/sessions?limit=50&sort=updatedAt&direction=desc',
      '/api/agents/writer/sessions/same%2Fid/events',
    ]);
  });

  it('posts and streams a turn within the selected agent', async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        void init;
        const url = requestUrl(input);
        if (url.endsWith('?includeReplay=false')) {
          return {
            ok: true,
            json: async () => ({ streamSequence: 4 }),
          };
        }
        if (url.endsWith('/turn')) {
          return {
            ok: true,
            json: async () => ({
              format: 'base-agent-turn-submission-ack-v1',
              sessionId: 'same/id',
              submissionId: 'turn-1',
            }),
          };
        }
        return {
          ok: true,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'event: runtime\ndata: {"type":"turn_completed","submissionId":"turn-1","turnId":"runtime-turn-9"}\n\nevent: runtime\ndata: not-json\n\n',
                ),
              );
              controller.close();
            },
          }),
        };
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = createRuntimeClient('/api');
    await client.streamTurn('writer', {
      request: { message: 'hello', sessionId: 'same/id' },
    });

    expect(fetchMock.mock.calls.map(([url]) => requestUrl(url))).toEqual([
      '/api/agents/writer/sessions/same%2Fid/events?includeReplay=false',
      '/api/agents/writer/turn',
      '/api/agents/writer/sessions/same%2Fid/events/stream?afterSequence=4',
    ]);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ message: 'hello', sessionId: 'same/id' }),
    });
  });

  it('fails when the stream ends before the submitted turn completes', async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (requestUrl(input).endsWith('/turn')) {
        return {
          ok: true,
          json: async () => ({
            format: 'base-agent-turn-submission-ack-v1',
            sessionId: 'session-1',
            submissionId: 'submission-1',
          }),
        };
      }
      return {
        ok: true,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'event: runtime\ndata: {"type":"turn_completed","submissionId":"other-submission"}\n\n',
              ),
            );
            controller.close();
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      createRuntimeClient('/api').streamTurn('writer', {
        request: { message: 'hello' },
      }),
    ).rejects.toThrow(
      'Runtime stream ended before turn completion for submission submission-1.',
    );
  });
});

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}
