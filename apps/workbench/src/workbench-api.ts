import type {
  AgentListResponse,
  RuntimeEventEnvelope,
  SessionEventsResponse,
  SessionListResponse,
  SkillListResponse,
  ToolListResponse,
  TurnSubmissionAck,
} from './runtime-types';

export type TurnStreamRequest = {
  message: string;
  sessionId?: string;
};

export type RuntimeClient = {
  fetchAgents(): Promise<AgentListResponse>;
  fetchTools(agentId: string): Promise<ToolListResponse>;
  fetchSkills(agentId: string): Promise<SkillListResponse>;
  fetchSessions(agentId: string): Promise<SessionListResponse>;
  fetchSessionEvents(
    agentId: string,
    sessionId: string,
  ): Promise<SessionEventsResponse>;
  streamTurn(
    agentId: string,
    input: {
      request: TurnStreamRequest;
      onEvent?: (event: RuntimeEventEnvelope) => void;
    },
  ): Promise<string>;
};

export function createRuntimeClient(baseUrl = ''): RuntimeClient {
  return {
    fetchAgents: () => getJson(`${baseUrl}/agents`),
    fetchTools: (agentId) =>
      getJson(`${baseUrl}/agents/${encodeURIComponent(agentId)}/tools`),
    fetchSkills: (agentId) =>
      getJson(`${baseUrl}/agents/${encodeURIComponent(agentId)}/skills`),
    fetchSessions: (agentId) =>
      getJson(
        `${baseUrl}/agents/${encodeURIComponent(agentId)}/sessions?limit=50&sort=updatedAt&direction=desc`,
      ),
    fetchSessionEvents: (agentId, sessionId) =>
      getJson(
        `${baseUrl}/agents/${encodeURIComponent(agentId)}/sessions/${encodeURIComponent(sessionId)}/events`,
      ),
    streamTurn: async (agentId, { request, onEvent }) => {
      const agentBase = `${baseUrl}/agents/${encodeURIComponent(agentId)}`;
      const afterSequence =
        request.sessionId === undefined
          ? 0
          : ((
              (await getJson<SessionEventsResponse>(
                `${agentBase}/sessions/${encodeURIComponent(request.sessionId)}/events?includeReplay=false`,
              )) as SessionEventsResponse & { streamSequence?: number }
            ).streamSequence ?? 0);
      const ack = await postJson<TurnSubmissionAck>(
        `${agentBase}/turn`,
        request,
      );
      const query = afterSequence > 0 ? `?afterSequence=${afterSequence}` : '';
      const response = await fetch(
        `${agentBase}/sessions/${encodeURIComponent(ack.sessionId)}/events/stream${query}`,
      );
      if (!response.ok || response.body === null) {
        throw new Error(`Runtime stream failed (${response.status}).`);
      }
      await consumeSse(response.body, onEvent, ack.submissionId);
      return ack.sessionId;
    },
  };
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  return (await response.json()) as T;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  return (await response.json()) as T;
}

async function consumeSse(
  body: ReadableStream<Uint8Array>,
  onEvent: ((event: RuntimeEventEnvelope) => void) | undefined,
  submissionId: string,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const frames = buffer.split(/\r?\n\r?\n/u);
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const envelope = parseSseFrame(frame);
      if (envelope === undefined) continue;
      onEvent?.(envelope);
      const data = envelope.data as {
        type?: unknown;
        submissionId?: unknown;
      };
      if (
        data?.type === 'turn_completed' &&
        data.submissionId === submissionId
      ) {
        await reader.cancel();
        return;
      }
    }
    if (done) {
      throw new Error(
        `Runtime stream ended before turn completion for submission ${submissionId}.`,
      );
    }
  }
}

function parseSseFrame(frame: string): RuntimeEventEnvelope | undefined {
  let event = 'message';
  const data: string[] = [];
  for (const line of frame.split(/\r?\n/u)) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return undefined;
  return { event, data: JSON.parse(data.join('\n')) as unknown };
}
