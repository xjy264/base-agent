import {
  ToolCallSchema,
  createBaseAgentTurnItemCompletedEvent,
  createBaseAgentTurnItemStartedEvent,
  createBaseAgentTurnItemUpdatedEvent,
  createBaseAgentRawResponseEvent,
  createBaseAgentTurnTokenUsageEvent,
  createBaseAgentToolCallEvent,
  mergeModelTokenUsage,
  type DynamicToolCallPayload,
  type ModelResponseStreamEvent,
  type ModelTokenUsage,
  type BaseAgentEvent,
  type ReactModel,
  type ReactRuntimeEvent,
  type ReactTurnResult,
  type ResponseItem,
  type ResponsesWireItem,
  type ToolCall,
  type ToolDefinition,
  type ToolResult,
} from '../../protocol/protocol';
import {
  parseDoneItem as parseModelDoneItem,
  parseMessagePhaseFromWire,
  responseItemFromReasoningWire,
  wireItemId,
} from '../../openai/responses-model';
import { completeAsResponseStream } from './turn-model-sampling-fallback';
import { ToolRouter } from '../../tools/router';
import { collectParallelToolCallBatch } from './turn-tool-batch';
import { readToolResultOutcome, toolResultTurnItemStatus } from './turn-output';

export type ResponsesSampleResult =
  | { kind: 'terminal'; result: ReactTurnResult }
  | {
      kind: 'sampled';
      needsFollowUp: boolean;
      finalMessage?: string;
      failureMessage?: string;
    };

type SamplingContext = {
  request: {
    approvedToolApprovals: Array<{
      toolCallId: string;
      gateKeys: string[];
    }>;
  };
  turnId: string;
  sessionId: string;
  turnItems: ResponseItem[];
  toolResults: ToolResult[];
  events: ReactRuntimeEvent[];
  protocolEvents: BaseAgentEvent[];
  pushRuntimeEvent: (event: ReactRuntimeEvent) => void;
  pushProtocolEvent: (event: BaseAgentEvent) => void;
  persistProtocolEvents: () => void;
  reasoningStartedAtMs: Map<string, number>;
  turnTokenUsageAccumulator: {
    turnUsage: ModelTokenUsage | undefined;
    lastSampleUsage: ModelTokenUsage | undefined;
  };
  recordContextWindowUsage: (usage: ModelTokenUsage) => void;
  abortSignal: AbortSignal | undefined;
  executeToolCall: (input: {
    outputItemId: string;
    toolCall: ToolCall;
    startedAtMs: number;
  }) => Promise<ReactTurnResult | undefined>;
};

type PendingToolCall = {
  outputItemId: string;
  toolCall: ToolCall;
  startedAtMs: number;
};

type SamplingDeps = {
  model: ReactModel;
  tools: ToolRouter;
  sessions: {
    hasPendingInputForTurn(sessionId: string, turnId: string): boolean;
  };
};

export async function consumeResponsesSample(
  deps: SamplingDeps,
  input: {
    promptItems: ResponseItem[];
    tools: ToolDefinition[];
    abortSignal: AbortSignal | undefined;
    modelSlug: string;
    promptCacheKey: string;
    reasoningEffort: import('../../protocol/model-settings').ReasoningEffort;
    ctx: SamplingContext;
  },
): Promise<ResponsesSampleResult> {
  const pendingToolCalls: PendingToolCall[] = [];
  let finalMessage: string | undefined;
  let endTurn: boolean | undefined;
  let executedTools = false;

  const handleStreamEvent = (
    event: ModelResponseStreamEvent,
  ): ResponsesSampleResult | undefined => {
    switch (event.kind) {
      case 'raw_response':
        input.ctx.pushProtocolEvent(
          createBaseAgentRawResponseEvent({
            sessionId: input.ctx.sessionId,
            turnId: input.ctx.turnId,
            responseEventType: event.eventType,
            payload: event.payload,
          }),
        );
        return undefined;
      case 'created':
        return undefined;
      case 'output_item_added':
        return handleOutputItemAdded(input.ctx, event.item);
      case 'output_text_delta':
        input.ctx.pushRuntimeEvent({
          type: 'model.output.delta',
          turnId: input.ctx.turnId,
          itemId: event.itemId,
          content: event.delta,
        });
        input.ctx.pushProtocolEvent(
          createBaseAgentTurnItemUpdatedEvent({
            sessionId: input.ctx.sessionId,
            turnId: input.ctx.turnId,
            itemId: event.itemId,
            itemType: 'model_message',
            name: 'assistant_message',
            delta: event.delta,
          }),
        );
        return undefined;
      case 'reasoning_summary_delta':
      case 'reasoning_content_delta':
        input.ctx.pushProtocolEvent(
          createBaseAgentTurnItemUpdatedEvent({
            sessionId: input.ctx.sessionId,
            turnId: input.ctx.turnId,
            itemId: event.itemId,
            itemType: 'reasoning',
            delta: event.delta,
          }),
        );
        return undefined;
      case 'reasoning_summary_part_added':
        return undefined;
      case 'output_item_done': {
        if (
          event.item.type === 'function_call' ||
          event.item.type === 'custom_tool_call'
        ) {
          const parsed = parseModelDoneItem(event.item);
          if (parsed?.kind !== 'tool_call') {
            return undefined;
          }
          // output_item.added often arrives with empty arguments; the done
          // event has the final args. Rewrite the history function_call so
          // later model samples and session replay see the real payload.
          patchFunctionCallArgumentsInTurnItems(
            input.ctx.turnItems,
            parsed.toolCall,
          );
          pendingToolCalls.push({
            outputItemId: wireItemId(event.item),
            toolCall: parsed.toolCall,
            startedAtMs: Date.now(),
          });
          return undefined;
        }
        if (event.item.type === 'message' && event.item.role === 'assistant') {
          const parsed = parseModelDoneItem(event.item);
          if (parsed === undefined) {
            return {
              kind: 'sampled',
              needsFollowUp: false,
              failureMessage: 'Model returned an empty assistant message.',
            };
          }
          if (parsed.kind === 'message') {
            const itemId = wireItemId(event.item);
            const phase = parseMessagePhaseFromWire(event.item);
            input.ctx.turnItems.push({
              type: 'message',
              id: itemId,
              role: 'assistant',
              content: parsed.content,
              ...(phase === undefined ? {} : { phase }),
            });
            input.ctx.pushRuntimeEvent({
              type: 'model.output',
              turnId: input.ctx.turnId,
              itemId,
              content: parsed.content,
            });
            input.ctx.pushProtocolEvent(
              createBaseAgentTurnItemCompletedEvent({
                sessionId: input.ctx.sessionId,
                turnId: input.ctx.turnId,
                itemId,
                itemType: 'model_message',
                name: 'assistant_message',
                status: 'completed',
                content: parsed.content,
              }),
            );
            finalMessage = parsed.content;
          }
          return undefined;
        }
        if (event.item.type === 'reasoning') {
          const itemId = wireItemId(event.item);
          const reasoningItem = responseItemFromReasoningWire(
            event.item,
            itemId,
          );
          if (reasoningItem.type !== 'reasoning') {
            return undefined;
          }
          input.ctx.turnItems.push(reasoningItem);
          const startedAtMs = input.ctx.reasoningStartedAtMs.get(itemId);
          input.ctx.reasoningStartedAtMs.delete(itemId);
          // Persist summary text on item_completed — item_updated deltas are
          // ephemeral and would otherwise leave empty "thinking" bubbles after
          // session switch / rollout reload.
          const reasoningText = [
            ...reasoningItem.summary,
            ...(reasoningItem.content ?? []),
          ]
            .map((part) => part.trim())
            .filter((part) => part.length > 0)
            .join('\n');
          input.ctx.pushProtocolEvent(
            createBaseAgentTurnItemCompletedEvent({
              sessionId: input.ctx.sessionId,
              turnId: input.ctx.turnId,
              itemId,
              itemType: 'reasoning',
              status: 'completed',
              ...(reasoningText.length === 0 ? {} : { content: reasoningText }),
              ...(startedAtMs === undefined
                ? {}
                : {
                    durationMs: Math.max(0, Date.now() - startedAtMs),
                  }),
            }),
          );
          return undefined;
        }
        return undefined;
      }
      case 'completed': {
        endTurn = event.endTurn;
        if (event.usage !== undefined) {
          const turnUsage = mergeModelTokenUsage(
            input.ctx.turnTokenUsageAccumulator.turnUsage,
            event.usage,
          );
          input.ctx.turnTokenUsageAccumulator.turnUsage = turnUsage;
          input.ctx.turnTokenUsageAccumulator.lastSampleUsage = event.usage;
          input.ctx.recordContextWindowUsage(event.usage);
          input.ctx.pushProtocolEvent(
            createBaseAgentTurnTokenUsageEvent({
              sessionId: input.ctx.sessionId,
              turnId: input.ctx.turnId,
              usage: event.usage,
              turnUsage,
              modelSlug: input.modelSlug,
              ...(event.responseId === undefined
                ? {}
                : { responseId: event.responseId }),
            }),
          );
        }
        return undefined;
      }
      default:
        return undefined;
    }
  };

  const modelStream =
    deps.model.stream === undefined
      ? completeAsResponseStream(deps.model, {
          items: input.promptItems,
          tools: input.tools,
          modelSlug: input.modelSlug,
          promptCacheKey: input.promptCacheKey,
          reasoningEffort: input.reasoningEffort,
          ...(input.abortSignal === undefined
            ? {}
            : { abortSignal: input.abortSignal }),
        })
      : deps.model.stream({
          items: input.promptItems,
          tools: input.tools,
          modelSlug: input.modelSlug,
          promptCacheKey: input.promptCacheKey,
          reasoningEffort: input.reasoningEffort,
          ...(input.abortSignal === undefined
            ? {}
            : { abortSignal: input.abortSignal }),
        });

  for await (const event of modelStream) {
    const terminal = handleStreamEvent(event);
    if (terminal !== undefined) {
      return terminal;
    }
  }

  if (pendingToolCalls.length > 0) {
    executedTools = true;
    const terminal = await executePendingToolCalls(
      deps,
      input.ctx,
      pendingToolCalls,
    );
    if (terminal !== undefined) {
      return { kind: 'terminal', result: terminal };
    }
  }

  const needsFollowUp =
    executedTools ||
    endTurn === false ||
    deps.sessions.hasPendingInputForTurn(input.ctx.sessionId, input.ctx.turnId);

  if (
    endTurn === true &&
    !executedTools &&
    !deps.sessions.hasPendingInputForTurn(input.ctx.sessionId, input.ctx.turnId)
  ) {
    return {
      kind: 'sampled',
      needsFollowUp: false,
      ...(finalMessage === undefined ? {} : { finalMessage }),
    };
  }

  return {
    kind: 'sampled',
    needsFollowUp,
    ...(finalMessage === undefined ? {} : { finalMessage }),
  };
}

async function executePendingToolCalls(
  deps: SamplingDeps,
  ctx: SamplingContext,
  pendingToolCalls: PendingToolCall[],
): Promise<ReactTurnResult | undefined> {
  const pseudoItems = pendingToolCalls.map((pending) => ({
    kind: 'tool_call' as const,
    toolCall: pending.toolCall,
  }));
  let index = 0;
  while (index < pseudoItems.length) {
    const current = pseudoItems[index];
    if (current === undefined) {
      index += 1;
      continue;
    }
    const { batch, nextIndex } = collectParallelToolCallBatch(
      pseudoItems,
      index,
      deps.tools,
    );
    const executions =
      batch.length > 1
        ? batch.map((entry) => {
            const pending = pendingToolCalls[entry.sampleIndex];
            if (pending === undefined) {
              throw new Error('Parallel tool batch index out of range.');
            }
            return pending;
          })
        : [pendingToolCalls[index]].filter(
            (pending): pending is PendingToolCall => pending !== undefined,
          );

    const runExecution = async (
      pending: PendingToolCall,
    ): Promise<ReactTurnResult | undefined> =>
      ctx.executeToolCall({
        outputItemId: pending.outputItemId,
        toolCall: pending.toolCall,
        startedAtMs: pending.startedAtMs,
      });

    if (executions.length > 1) {
      const terminals = await Promise.all(executions.map(runExecution));
      for (const terminal of terminals) {
        if (terminal !== undefined) {
          return terminal;
        }
      }
    } else {
      for (const pending of executions) {
        const terminal = await runExecution(pending);
        if (terminal !== undefined) {
          return terminal;
        }
      }
    }
    index = nextIndex;
  }
  return undefined;
}

function handleOutputItemAdded(
  ctx: SamplingContext,
  item: ResponsesWireItem,
): ResponsesSampleResult | undefined {
  const itemId = wireItemId(item);
  if (item.type === 'reasoning') {
    ctx.reasoningStartedAtMs.set(itemId, Date.now());
    ctx.pushProtocolEvent(
      createBaseAgentTurnItemStartedEvent({
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        itemId,
        itemType: 'reasoning',
      }),
    );
    return undefined;
  }
  if (item.type === 'message' && item.role === 'assistant') {
    ctx.pushProtocolEvent(
      createBaseAgentTurnItemStartedEvent({
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        itemId,
        itemType: 'model_message',
        name: 'assistant_message',
      }),
    );
    return undefined;
  }
  if (item.type === 'function_call' || item.type === 'custom_tool_call') {
    const parsed = parseModelDoneItem(item);
    if (parsed?.kind !== 'tool_call') {
      return undefined;
    }
    const toolCall = ToolCallSchema.parse(parsed.toolCall);
    ctx.pushRuntimeEvent({
      type: 'tool.call',
      turnId: ctx.turnId,
      itemId,
      toolCall,
    });
    ctx.pushProtocolEvent(
      createBaseAgentTurnItemStartedEvent({
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        itemId,
        itemType: 'dynamic_tool_call',
        name: toolCall.name,
        dynamicToolCall: dynamicToolCallPayload({
          id: toolCall.id,
          tool: toolCall.name,
          arguments: toolCall.arguments,
          status: 'in_progress',
        }),
      }),
    );
    ctx.pushProtocolEvent(
      createBaseAgentToolCallEvent({
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        toolCallId: toolCall.id,
        toolName: toolCall.name,
      }),
    );
    ctx.turnItems.push(
      item.type === 'custom_tool_call'
        ? {
            type: 'custom_tool_call',
            id: itemId,
            callId: toolCall.id,
            name: toolCall.name,
            input: toolCall.input ?? '',
          }
        : {
            type: 'function_call',
            id: itemId,
            callId: toolCall.id,
            name: toolCall.name,
            arguments: toolCall.arguments,
          },
    );
    return undefined;
  }
  return undefined;
}

/**
 * Replace empty/stale function_call.arguments in turn history with the final
 * tool-call payload from output_item.done.
 */
export function patchFunctionCallArgumentsInTurnItems(
  turnItems: ResponseItem[],
  toolCall: ToolCall,
): void {
  for (let index = 0; index < turnItems.length; index += 1) {
    const item = turnItems[index];
    if (item === undefined || item.type !== 'function_call') {
      continue;
    }
    if (item.callId !== toolCall.id && item.id !== toolCall.id) {
      continue;
    }
    turnItems[index] = {
      ...item,
      name: toolCall.name,
      arguments: toolCall.arguments,
    };
    return;
  }
}

export function dynamicToolCallPayload(input: {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  status: DynamicToolCallPayload['status'];
  contentItems?: DynamicToolCallPayload['contentItems'];
  success?: boolean;
  durationMs?: number;
}): DynamicToolCallPayload {
  return {
    id: input.id,
    tool: input.tool,
    arguments: input.arguments,
    status: input.status,
    ...(input.contentItems === undefined
      ? {}
      : { contentItems: input.contentItems }),
    ...(input.success === undefined ? {} : { success: input.success }),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
  };
}

export function dynamicToolCallStatusFromResult(
  toolResult: ToolResult,
): DynamicToolCallPayload['status'] {
  const outcome = readToolResultOutcome(toolResult);
  if (outcome === 'approval_required') {
    return 'approval_required';
  }
  if (outcome === 'blocked') {
    return 'blocked';
  }
  if (outcome === 'failed') {
    return 'failed';
  }
  return 'completed';
}

export function dynamicToolCallContentItems(
  toolResult: ToolResult,
): DynamicToolCallPayload['contentItems'] {
  const text = toolResult.content.trim();
  if (text.length === 0) {
    return undefined;
  }
  return [{ type: 'input_text', text }];
}

export function mapToolResultToTurnItemStatus(
  toolResult: ToolResult,
): 'completed' | 'blocked' | 'failed' | 'approval_required' {
  return toolResultTurnItemStatus(toolResult);
}
