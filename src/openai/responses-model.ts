import { Injectable } from '@nestjs/common';
import {
  ToolCallSchema,
  type MessagePhase,
  type ModelOutputItem,
  type ModelResponseStreamEvent,
  type ModelTokenUsage,
  type ModelTurnOutput,
  type ReactModel,
  type ResponseItem,
  type ResponsesWireItem,
  type ToolDefinition,
} from '../protocol/protocol';
import { createUuidV7 } from '../protocol/uuid-v7';
import {
  assertResponseContentType,
  baseUrl,
  buildOpenAiToolNameMaps,
  decodeWireItemToolName,
  extractMessageText,
  parseArguments,
  readServerSentEvents,
  responsesPayload,
} from './responses-wire';
import { sanitizeRawResponsePayload } from './raw-response-observation';

export { decodeToolNameFromWire } from './responses-wire';

export class ModelProviderError extends Error {
  readonly providerStatus?: number;
  readonly providerRequestId?: string;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: {
      providerStatus?: number;
      providerRequestId?: string;
      retryable: boolean;
    },
  ) {
    super(message);
    this.name = 'ModelProviderError';
    this.retryable = options.retryable;
    if (options.providerStatus !== undefined) {
      this.providerStatus = options.providerStatus;
    }
    if (options.providerRequestId !== undefined) {
      this.providerRequestId = options.providerRequestId;
    }
  }
}

type ResponsesStreamChunk = {
  type?: string;
  item?: ResponsesWireItem;
  item_id?: string;
  call_id?: string;
  delta?: string;
  /** Final function-call arguments on response.function_call_arguments.done */
  arguments?: string;
  summary_index?: number;
  content_index?: number;
  response?: {
    id?: string;
    end_turn?: boolean;
    usage?: {
      input_tokens?: number;
      input_tokens_details?: {
        cached_tokens?: number;
      } | null;
      output_tokens?: number;
      output_tokens_details?: {
        reasoning_tokens?: number;
      } | null;
      total_tokens?: number;
    };
  };
};

@Injectable()
export class ResponsesModel implements ReactModel {
  async complete(input: {
    items: ResponseItem[];
    tools: ToolDefinition[];
    abortSignal?: AbortSignal;
    modelSlug?: string;
    promptCacheKey?: string;
    reasoningEffort?: import('../protocol/model-settings').ReasoningEffort;
  }): Promise<ModelTurnOutput> {
    const items: ModelOutputItem[] = [];
    let endTurn: boolean | undefined;
    for await (const event of this.stream(input)) {
      if (event.kind === 'output_item_done') {
        const parsed = parseDoneItem(event.item);
        if (parsed !== undefined) {
          items.push(parsed);
        }
        continue;
      }
      if (event.kind === 'completed') {
        endTurn = event.endTurn;
      }
    }
    return {
      kind: 'output_items',
      items,
      ...(endTurn === undefined ? {} : { endTurn }),
    };
  }

  async *stream(input: {
    items: ResponseItem[];
    tools: ToolDefinition[];
    abortSignal?: AbortSignal;
    modelSlug?: string;
    promptCacheKey?: string;
    reasoningEffort?: import('../protocol/model-settings').ReasoningEffort;
  }): AsyncIterable<ModelResponseStreamEvent> {
    const toolNameMaps = buildOpenAiToolNameMaps(input.tools);
    const apiKey = process.env.OPENAI_API_KEY;
    if (apiKey === undefined || apiKey.trim().length === 0) {
      throw new Error('OPENAI_API_KEY is not configured.');
    }

    const response = await fetch(`${baseUrl()}/responses`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify(responsesPayload(input, toolNameMaps)),
      ...(input.abortSignal === undefined ? {} : { signal: input.abortSignal }),
    });
    const providerRequestId = readProviderRequestId(response.headers);

    if (!response.ok) {
      throw new ModelProviderError(
        `Responses API call failed with status ${response.status}.`,
        {
          providerStatus: response.status,
          ...(providerRequestId === undefined ? {} : { providerRequestId }),
          retryable: isRetryableProviderStatus(response.status),
        },
      );
    }
    assertResponseContentType({
      response,
      expected: 'text/event-stream',
      label: 'Responses API stream',
    });
    if (response.body === null) {
      throw new Error('Responses API stream returned no body.');
    }

    let activeItemId: string | undefined;
    let activeItemType: string | undefined;
    // Some providers stream function arguments only via
    // response.function_call_arguments.delta / .done. Keep a buffer so
    // output_item.done never loses a non-empty payload.
    const functionCallArgumentBuffers = new Map<string, string>();

    for await (const rawEvent of readServerSentEvents(response.body)) {
      if (rawEvent === '[DONE]') {
        break;
      }
      const parsed = JSON.parse(rawEvent) as ResponsesStreamChunk;
      const eventType = parsed.type ?? '';
      yield {
        kind: 'raw_response',
        eventType: eventType.length === 0 ? 'unknown' : eventType,
        payload: sanitizeRawResponsePayload(parsed),
      };
      switch (eventType) {
        case 'response.created':
          yield { kind: 'created' };
          break;
        case 'response.output_item.added': {
          const item = parsed.item;
          if (item === undefined) {
            break;
          }
          activeItemId = wireItemId(item);
          activeItemType = item.type;
          if (
            item.type === 'function_call' &&
            typeof item.arguments === 'string'
          ) {
            const seed = item.arguments.trim();
            // Ignore empty/default "{}" seeds so streamed deltas can replace them.
            if (seed.length > 0 && seed !== '{}') {
              functionCallArgumentBuffers.set(activeItemId, item.arguments);
            }
          }
          yield {
            kind: 'output_item_added',
            item: itemWithStableId(item, activeItemId),
          };
          break;
        }
        case 'response.function_call_arguments.delta': {
          const itemId = parsed.item_id ?? activeItemId;
          const delta = parsed.delta;
          if (
            itemId === undefined ||
            itemId.length === 0 ||
            delta === undefined ||
            delta.length === 0
          ) {
            break;
          }
          functionCallArgumentBuffers.set(
            itemId,
            `${functionCallArgumentBuffers.get(itemId) ?? ''}${delta}`,
          );
          break;
        }
        case 'response.function_call_arguments.done': {
          const itemId = parsed.item_id ?? activeItemId;
          const argumentsText = parsed.arguments;
          if (
            itemId === undefined ||
            itemId.length === 0 ||
            argumentsText === undefined
          ) {
            break;
          }
          functionCallArgumentBuffers.set(itemId, argumentsText);
          break;
        }
        case 'response.output_item.done': {
          const item = parsed.item;
          if (item === undefined) {
            break;
          }
          const itemId =
            item.id === undefined || item.id.length === 0
              ? (activeItemId ?? wireItemId(item))
              : item.id;
          const withArgs = mergeFunctionCallArgumentsFromBuffer(
            item,
            itemId,
            functionCallArgumentBuffers,
          );
          functionCallArgumentBuffers.delete(itemId);
          yield {
            kind: 'output_item_done',
            item: decodeWireItemToolName(
              itemWithStableId(withArgs, itemId),
              toolNameMaps,
            ),
          };
          activeItemId = undefined;
          activeItemType = undefined;
          break;
        }
        case 'response.output_text.delta': {
          const delta = parsed.delta;
          if (
            delta === undefined ||
            delta.length === 0 ||
            activeItemId === undefined ||
            activeItemType !== 'message'
          ) {
            break;
          }
          yield { kind: 'output_text_delta', itemId: activeItemId, delta };
          break;
        }
        case 'response.reasoning_summary_text.delta': {
          const delta = parsed.delta;
          const summaryIndex = parsed.summary_index;
          if (
            delta === undefined ||
            delta.length === 0 ||
            activeItemId === undefined ||
            summaryIndex === undefined
          ) {
            break;
          }
          yield {
            kind: 'reasoning_summary_delta',
            itemId: activeItemId,
            delta,
            summaryIndex,
          };
          break;
        }
        case 'response.reasoning_text.delta': {
          const delta = parsed.delta;
          const contentIndex = parsed.content_index;
          if (
            delta === undefined ||
            delta.length === 0 ||
            activeItemId === undefined ||
            contentIndex === undefined
          ) {
            break;
          }
          yield {
            kind: 'reasoning_content_delta',
            itemId: activeItemId,
            delta,
            contentIndex,
          };
          break;
        }
        case 'response.reasoning_summary_part.added': {
          const summaryIndex = parsed.summary_index;
          if (activeItemId === undefined || summaryIndex === undefined) {
            break;
          }
          yield {
            kind: 'reasoning_summary_part_added',
            itemId: activeItemId,
            summaryIndex,
          };
          break;
        }
        case 'response.completed': {
          const usage = parseResponsesApiUsage(parsed.response?.usage);
          yield {
            kind: 'completed',
            ...(parsed.response?.id === undefined
              ? {}
              : { responseId: parsed.response.id }),
            ...(parsed.response?.end_turn === undefined
              ? {}
              : { endTurn: parsed.response.end_turn }),
            ...(usage === undefined ? {} : { usage }),
          };
          break;
        }
        case 'response.failed':
          throw new ModelProviderError('Responses API stream failed.', {
            ...(providerRequestId === undefined ? {} : { providerRequestId }),
            retryable: true,
          });
        case 'response.incomplete':
          throw new ModelProviderError(
            'Responses API stream returned an incomplete response.',
            {
              ...(providerRequestId === undefined ? {} : { providerRequestId }),
              retryable: true,
            },
          );
        default:
          break;
      }
    }
  }
}

function readProviderRequestId(headers: Headers): string | undefined {
  for (const name of ['x-request-id', 'request-id', 'openai-request-id']) {
    const value = headers.get(name)?.trim();
    if (value !== undefined && value.length > 0) {
      return value.slice(0, 256);
    }
  }
  return undefined;
}

function isRetryableProviderStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

export function parseResponsesApiUsage(
  usage:
    | {
        input_tokens?: number;
        input_tokens_details?: {
          cached_tokens?: number;
        } | null;
        output_tokens?: number;
        output_tokens_details?: {
          reasoning_tokens?: number;
        } | null;
        total_tokens?: number;
      }
    | undefined,
): ModelTokenUsage | undefined {
  if (usage === undefined) {
    return undefined;
  }
  const inputTokens = usage.input_tokens;
  const outputTokens = usage.output_tokens;
  if (
    inputTokens === undefined ||
    outputTokens === undefined ||
    !Number.isFinite(inputTokens) ||
    !Number.isFinite(outputTokens)
  ) {
    return undefined;
  }
  const totalTokens =
    usage.total_tokens !== undefined && Number.isFinite(usage.total_tokens)
      ? usage.total_tokens
      : inputTokens + outputTokens;
  const cachedInputTokens = usage.input_tokens_details?.cached_tokens;
  const reasoningOutputTokens = usage.output_tokens_details?.reasoning_tokens;
  return {
    inputTokens: Math.max(0, Math.trunc(inputTokens)),
    ...(cachedInputTokens === undefined || !Number.isFinite(cachedInputTokens)
      ? {}
      : { cachedInputTokens: Math.max(0, Math.trunc(cachedInputTokens)) }),
    outputTokens: Math.max(0, Math.trunc(outputTokens)),
    ...(reasoningOutputTokens === undefined ||
    !Number.isFinite(reasoningOutputTokens)
      ? {}
      : {
          reasoningOutputTokens: Math.max(0, Math.trunc(reasoningOutputTokens)),
        }),
    totalTokens: Math.max(0, Math.trunc(totalTokens)),
  };
}

export function parseDoneItem(
  item: ResponsesWireItem,
): ModelOutputItem | undefined {
  if (item.type === 'message' && item.role === 'assistant') {
    const content = extractMessageText(item);
    if (content.length === 0) {
      return undefined;
    }
    return { kind: 'message', content };
  }
  if (item.type === 'function_call') {
    const callId = item.call_id;
    const name = item.name;
    if (callId === undefined || name === undefined) {
      return undefined;
    }
    return {
      kind: 'tool_call',
      toolCall: ToolCallSchema.parse({
        id: callId,
        name,
        arguments: parseArguments(item.arguments),
      }),
    };
  }
  if (item.type === 'custom_tool_call') {
    const callId = item.call_id;
    const name = item.name;
    const input = item.input;
    if (callId === undefined || name === undefined || input === undefined) {
      return undefined;
    }
    return {
      kind: 'tool_call',
      toolCall: ToolCallSchema.parse({ id: callId, name, input }),
    };
  }
  return undefined;
}

/**
 * Prefer finalized/streamed argument JSON when the done item still has empty
 * `{}` or a missing arguments field (provider quirks / partial done payloads).
 */
export function mergeFunctionCallArgumentsFromBuffer(
  item: ResponsesWireItem,
  itemId: string,
  buffers: Map<string, string>,
): ResponsesWireItem {
  if (item.type !== 'function_call') {
    return item;
  }
  const buffered = buffers.get(itemId);
  if (buffered === undefined || buffered.trim().length === 0) {
    return item;
  }
  const current =
    typeof item.arguments === 'string' ? item.arguments.trim() : '';
  if (current.length > 0 && current !== '{}') {
    return item;
  }
  return {
    ...item,
    arguments: buffered,
  };
}

const wireItemIdFallbacks = new WeakMap<ResponsesWireItem, string>();

function itemWithStableId(
  item: ResponsesWireItem,
  id: string,
): ResponsesWireItem {
  return item.id === id ? item : { ...item, id };
}

export function wireItemId(item: ResponsesWireItem): string {
  if (item.id !== undefined && item.id.length > 0) {
    return item.id;
  }
  if (item.call_id !== undefined && item.call_id.length > 0) {
    return item.call_id;
  }
  const existing = wireItemIdFallbacks.get(item);
  if (existing !== undefined) {
    return existing;
  }
  const generated = createUuidV7();
  wireItemIdFallbacks.set(item, generated);
  return generated;
}

export function parseMessagePhaseFromWire(
  item: ResponsesWireItem,
): MessagePhase | undefined {
  if (item.phase === 'commentary' || item.phase === 'final_answer') {
    return item.phase;
  }
  return undefined;
}

export function reasoningSummaryFromWire(item: ResponsesWireItem): string[] {
  return (item.summary ?? [])
    .map((entry) => (typeof entry === 'string' ? entry : (entry.text ?? '')))
    .filter((entry) => entry.length > 0);
}

export function reasoningContentFromWire(item: ResponsesWireItem): string[] {
  return (item.content ?? [])
    .map((entry) => entry.text ?? '')
    .filter((entry) => entry.length > 0);
}

export function responseItemFromReasoningWire(
  item: ResponsesWireItem,
  itemId: string,
): ResponseItem {
  const summary = reasoningSummaryFromWire(item);
  const content = reasoningContentFromWire(item);
  const encryptedContent = item.encrypted_content;
  return {
    type: 'reasoning',
    id: itemId,
    summary,
    ...(content.length > 0 ? { content } : {}),
    ...(encryptedContent === undefined || encryptedContent.length === 0
      ? {}
      : { encryptedContent }),
  };
}

/** @deprecated Use ResponsesModel. */
export const OpenAiModel = ResponsesModel;
