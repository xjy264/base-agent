import {
  defaultModelSlugFromEnv,
  defaultReasoningEffortFromEnv,
  type ReasoningEffort,
} from '../protocol/model-settings';
import {
  normalizeResponseItemIdForWire,
  type ResponseItem,
  type ResponsesWireItem,
  type ToolDefinition,
} from '../protocol/protocol';

export function extractMessageText(item: ResponsesWireItem): string {
  return (item.content ?? []).map((entry) => entry.text ?? '').join('');
}

export function responsesPayload(
  input: {
    items: ResponseItem[];
    tools: ToolDefinition[];
    modelSlug?: string;
    promptCacheKey?: string;
    reasoningEffort?: ReasoningEffort;
  },
  toolNameMaps: OpenAiToolNameMaps,
): Record<string, unknown> {
  const { instructions, inputItems } = splitInstructions(input.items);
  const reasoning = buildReasoningConfig(input.reasoningEffort);
  return {
    model: input.modelSlug ?? defaultModelSlugFromEnv(),
    ...(input.promptCacheKey === undefined || input.promptCacheKey.length === 0
      ? {}
      : { prompt_cache_key: input.promptCacheKey }),
    instructions,
    input: inputItems.map((item) => toResponsesInputItem(item, toolNameMaps)),
    tools: input.tools.map((tool) =>
      tool.inputMode === 'freeform'
        ? {
            type: 'custom',
            name: openAiToolNameFor(tool.name, toolNameMaps),
            description: openAiToolDescription(tool, toolNameMaps),
          }
        : {
            type: 'function',
            name: openAiToolNameFor(tool.name, toolNameMaps),
            description: openAiToolDescription(tool, toolNameMaps),
            parameters: tool.inputSchema,
          },
    ),
    tool_choice: 'auto',
    parallel_tool_calls: true,
    stream: true,
    store: false,
    ...(reasoning === undefined
      ? {}
      : {
          reasoning,
          include: ['reasoning.encrypted_content'],
        }),
  };
}

export function splitInstructions(items: ResponseItem[]): {
  instructions: string;
  inputItems: ResponseItem[];
} {
  const systemItems = items.filter(
    (item) => item.type === 'message' && item.role === 'system',
  );
  const inputItems = items.filter(
    (item) => !(item.type === 'message' && item.role === 'system'),
  );
  const instructions = systemItems
    .map((item) => (item.type === 'message' ? item.content : ''))
    .join('\n\n');
  return { instructions, inputItems };
}

export function buildReasoningConfig(
  reasoningEffort:
    | ReasoningEffort
    | undefined = defaultReasoningEffortFromEnv(),
): { effort: string; summary: string } | undefined {
  const effort = reasoningEffort;
  const summary = process.env.BASE_AGENT_REASONING_SUMMARY ?? 'auto';
  if (effort === 'none') {
    return undefined;
  }
  return { effort, summary };
}

export function toResponsesInputItem(
  item: ResponseItem,
  toolNameMaps: OpenAiToolNameMaps,
): Record<string, unknown> {
  switch (item.type) {
    case 'message': {
      const contentType =
        item.role === 'assistant' ? 'output_text' : 'input_text';
      const messageId = normalizeResponseItemIdForWire(item.id);
      return {
        type: 'message',
        ...(messageId === undefined ? {} : { id: messageId }),
        role: item.role,
        content: [{ type: contentType, text: item.content }],
        ...(item.phase === undefined ? {} : { phase: item.phase }),
      };
    }
    case 'reasoning':
      return {
        type: 'reasoning',
        ...(item.id === undefined ? {} : { id: item.id }),
        summary: item.summary.map((entry) => ({
          type: 'summary_text',
          text: entry,
        })),
        ...(item.content === undefined
          ? {}
          : {
              content: item.content.map((entry) => ({
                type: 'reasoning_text',
                text: entry,
              })),
            }),
        ...(item.encryptedContent === undefined
          ? {}
          : { encrypted_content: item.encryptedContent }),
      };
    case 'function_call':
      return {
        type: 'function_call',
        ...(item.id === undefined ? {} : { id: item.id }),
        call_id: item.callId,
        name: openAiToolNameFor(item.name, toolNameMaps),
        arguments: JSON.stringify(item.arguments),
      };
    case 'function_call_output':
      return {
        type: 'function_call_output',
        call_id: item.callId,
        output: item.output,
      };
    case 'custom_tool_call':
      return {
        type: 'custom_tool_call',
        ...(item.id === undefined ? {} : { id: item.id }),
        call_id: item.callId,
        name: openAiToolNameFor(item.name, toolNameMaps),
        input: item.input,
      };
    case 'custom_tool_call_output':
      return {
        type: 'custom_tool_call_output',
        call_id: item.callId,
        output: item.output,
      };
  }
}

export async function* readServerSentEvents(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      const dataLines = part
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice('data:'.length).trim());
      if (dataLines.length > 0) {
        yield dataLines.join('\n');
      }
    }
  }

  buffer += decoder.decode();
  if (buffer.trim().length > 0) {
    const data = buffer
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .join('\n');
    if (data.length > 0) {
      yield data;
    }
  }
}

export function baseUrl(): string {
  return normalizeOpenAiBaseUrl(
    process.env.OPENAI_BASE_URL ??
      process.env.OPENAI_API_BASE_URL ??
      'https://api.openai.com/v1',
  );
}

export function normalizeOpenAiBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/$/, '');
  const parsed = URL.parse(trimmed);
  const normalizedPath = parsed?.pathname.replace(/\/$/, '') ?? '';
  if (normalizedPath === '/v1' || normalizedPath.startsWith('/v1/')) {
    return trimmed;
  }
  return `${trimmed}/v1`;
}

export function assertResponseContentType(input: {
  response: Response;
  expected: string;
  label: string;
}): void {
  const contentType = input.response.headers.get('content-type') ?? 'unknown';
  if (!contentType.toLowerCase().includes(input.expected)) {
    throw new Error(
      `${input.label} returned unexpected content-type ${contentType}. Check OPENAI_BASE_URL; Responses API usually ends with /v1.`,
    );
  }
}

export type OpenAiToolNameMaps = {
  canonicalToOpenAi: Map<string, string>;
  openAiToCanonical: Map<string, string>;
};

export function buildOpenAiToolNameMaps(
  tools: ToolDefinition[],
): OpenAiToolNameMaps {
  const canonicalToOpenAi = new Map<string, string>();
  const openAiToCanonical = new Map<string, string>();
  for (const tool of tools) {
    const baseName = toOpenAiToolName(tool.name);
    let openAiName = baseName;
    let suffix = 2;
    while (
      openAiToCanonical.has(openAiName) &&
      openAiToCanonical.get(openAiName) !== tool.name
    ) {
      openAiName = `${baseName}_${suffix}`;
      suffix += 1;
    }
    canonicalToOpenAi.set(tool.name, openAiName);
    openAiToCanonical.set(openAiName, tool.name);
  }
  return { canonicalToOpenAi, openAiToCanonical };
}

export function openAiToolNameFor(
  canonicalName: string,
  maps: OpenAiToolNameMaps,
): string {
  return (
    maps.canonicalToOpenAi.get(canonicalName) ?? toOpenAiToolName(canonicalName)
  );
}

export function decodeOpenAiToolName(
  openAiName: string,
  maps: OpenAiToolNameMaps,
): string {
  return maps.openAiToCanonical.get(openAiName) ?? openAiName;
}

export function toOpenAiToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function openAiToolDescription(
  tool: ToolDefinition,
  maps: OpenAiToolNameMaps,
): string {
  const openAiName = openAiToolNameFor(tool.name, maps);
  if (openAiName === tool.name) {
    return tool.description;
  }
  return `${tool.description}\n\nCanonical tool name: ${tool.name}.`;
}

export function parseArguments(
  value: string | undefined,
): Record<string, unknown> {
  if (value === undefined || value.trim().length === 0) {
    return {};
  }

  const parsed = JSON.parse(value) as unknown;
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }

  throw new Error('Tool call arguments must be a JSON object.');
}

export function decodeToolNameFromWire(
  wireName: string,
  maps: OpenAiToolNameMaps,
): string {
  return decodeOpenAiToolName(wireName, maps);
}

export function decodeWireItemToolName(
  item: ResponsesWireItem,
  maps: OpenAiToolNameMaps,
): ResponsesWireItem {
  if (
    (item.type !== 'function_call' && item.type !== 'custom_tool_call') ||
    item.name === undefined
  ) {
    return item;
  }
  return {
    ...item,
    name: decodeOpenAiToolName(item.name, maps),
  };
}
