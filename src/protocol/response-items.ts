import { z } from 'zod';
import { createUuidV7 } from './uuid-v7';
import { NonEmptyStringSchema } from './shared';
import type { ToolCall, ToolDefinition } from './tools';

export const MessagePhaseSchema = z.enum(['commentary', 'final_answer']);
export type MessagePhase = z.infer<typeof MessagePhaseSchema>;

export const ResponseItemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message'),
    id: z.string().min(1).optional(),
    role: z.enum(['system', 'developer', 'user', 'assistant']),
    content: z.string(),
    phase: MessagePhaseSchema.optional(),
    clientId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('custom_tool_call'),
    id: z.string().min(1).optional(),
    callId: z.string().min(1),
    name: z.string().min(1),
    input: z.string(),
  }),
  z.object({
    type: z.literal('reasoning'),
    id: z.string().min(1).optional(),
    summary: z.array(z.string()).default([]),
    content: z.array(z.string()).optional(),
    encryptedContent: z.string().optional(),
  }),
  z.object({
    type: z.literal('custom_tool_call_output'),
    id: z.string().min(1).optional(),
    callId: z.string().min(1),
    name: z.string().min(1).optional(),
    output: z.string(),
    status: z
      .enum(['observed', 'blocked', 'failed', 'approval_required'])
      .optional(),
  }),
  z.object({
    type: z.literal('function_call'),
    id: z.string().min(1).optional(),
    callId: z.string().min(1),
    name: z.string().min(1),
    arguments: z.record(z.string(), z.unknown()).default({}),
  }),
  z.object({
    type: z.literal('function_call_output'),
    id: z.string().min(1).optional(),
    callId: z.string().min(1),
    name: z.string().min(1).optional(),
    output: z.string(),
    status: z
      .enum(['observed', 'blocked', 'failed', 'approval_required'])
      .optional(),
  }),
]);

export type ResponseItem = z.infer<typeof ResponseItemSchema>;

/** Responses API message ids must begin with `msg`. */
export function createResponseMessageId(seed?: string): string {
  if (seed !== undefined && seed.trim().length > 0) {
    return `msg_${sanitizeResponseMessageIdSuffix(seed)}`;
  }
  return `msg_${createUuidV7().replace(/-/g, '')}`;
}

export function createResponseItemId(prefix: 'fco' | 'ctco'): string {
  return `${prefix}_${createUuidV7()}`;
}

export function normalizeResponseItemIdForWire(
  id: string | undefined,
): string | undefined {
  if (id === undefined) {
    return undefined;
  }
  if (/^msg[_-]/.test(id)) {
    return id.replace(/^msg-/, 'msg_');
  }
  if (id.startsWith('user-')) {
    return createResponseMessageId(id.slice('user-'.length));
  }
  return id;
}

function sanitizeResponseMessageIdSuffix(seed: string): string {
  const normalized = seed.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (/[a-zA-Z]/.test(normalized)) {
    return normalized;
  }
  return `t${normalized}`;
}

export type ModelOutputItem =
  | {
      kind: 'message';
      content: string;
    }
  | {
      kind: 'tool_call';
      toolCall: ToolCall;
    };

export type ModelTurnOutput =
  | {
      kind: 'output_items';
      items: ModelOutputItem[];
      endTurn?: boolean;
    }
  | ModelOutputItem
  | {
      kind: 'tool_calls';
      toolCalls: ToolCall[];
    };

/** Wire-shape item from Responses API `output_item.added/done` events. */
export type ResponsesWireItem = {
  type: string;
  id?: string;
  role?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  input?: string;
  phase?: MessagePhase;
  content?: Array<{ type?: string; text?: string }>;
  summary?: Array<{ type?: string; text?: string } | string>;
  encrypted_content?: string;
};

export type ModelResponseStreamEvent =
  | {
      kind: 'raw_response';
      eventType: string;
      payload: unknown;
    }
  | { kind: 'created' }
  | { kind: 'output_item_added'; item: ResponsesWireItem }
  | { kind: 'output_item_done'; item: ResponsesWireItem }
  | { kind: 'output_text_delta'; itemId: string; delta: string }
  | {
      kind: 'reasoning_summary_delta';
      itemId: string;
      delta: string;
      summaryIndex: number;
    }
  | {
      kind: 'reasoning_content_delta';
      itemId: string;
      delta: string;
      contentIndex: number;
    }
  | {
      kind: 'reasoning_summary_part_added';
      itemId: string;
      summaryIndex: number;
    }
  | {
      kind: 'completed';
      responseId?: string;
      endTurn?: boolean;
      usage?: import('./model-settings').ModelTokenUsage;
    };

/** @deprecated Use ModelResponseStreamEvent from Responses API stream. */
export type ModelStreamOutput =
  | {
      kind: 'message_delta';
      content: string;
    }
  | ModelTurnOutput;

export interface ReactModel {
  complete(input: {
    items: ResponseItem[];
    tools: ToolDefinition[];
    abortSignal?: AbortSignal;
    modelSlug?: string;
    promptCacheKey?: string;
    reasoningEffort?: import('./model-settings').ReasoningEffort;
  }): Promise<ModelTurnOutput>;
  stream?(input: {
    items: ResponseItem[];
    tools: ToolDefinition[];
    abortSignal?: AbortSignal;
    modelSlug?: string;
    promptCacheKey?: string;
    reasoningEffort?: import('./model-settings').ReasoningEffort;
  }): AsyncIterable<ModelResponseStreamEvent>;
}

const ApprovalRequestSchema = z
  .object({
    approvalRequestId: NonEmptyStringSchema,
    toolCallId: NonEmptyStringSchema,
    toolName: NonEmptyStringSchema,
    gateKeys: z.array(NonEmptyStringSchema).min(1),
    question: NonEmptyStringSchema,
    summary: NonEmptyStringSchema,
    actionLabel: NonEmptyStringSchema,
    argumentsPreview: z.record(z.string(), z.unknown()).optional(),
  })
  .strip();

export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export { ApprovalRequestSchema };
