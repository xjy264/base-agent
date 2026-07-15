import { z } from 'zod';
import {
  ApprovalPolicySchema,
  PermissionPresetIdSchema,
} from './approval-presets';
import type { ModelTokenUsage, ReasoningEffort } from './model-settings';
import type { ApprovalRequest } from './response-items';
import { boundProtocolMessage } from './shared';
import type { ToolResult } from './tools';
import {
  BaseAgentEventSchema,
  BaseAgentSubmittedOpTypeSchema,
  BaseAgentTurnErrorSchema,
  BaseAgentTurnItemCompletedStatusSchema,
  BaseAgentTurnItemTypeSchema,
  type DynamicToolCallPayload,
  type FileChangePayload,
  type FileUpdateChange,
  type BaseAgentEvent,
  type TurnDiffBaseline,
} from './base-agent-event-schemas';

export function createBaseAgentSessionCreatedEvent(input: {
  submissionId?: string;
  sessionId: string;
  prompt?: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'session_created',
    source: 'base_agent_runtime',
    ...(input.submissionId === undefined
      ? {}
      : { submissionId: input.submissionId }),
    sessionId: input.sessionId,
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
  });
}

export function createBaseAgentSessionSettingsUpdatedEvent(input: {
  submissionId?: string;
  sessionId: string;
  approvalPolicy: z.infer<typeof ApprovalPolicySchema>;
  permissionPresetId: z.infer<typeof PermissionPresetIdSchema>;
  modelSlug: string;
  reasoningEffort: ReasoningEffort;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'session_settings_updated',
    source: 'base_agent_runtime',
    ...(input.submissionId === undefined
      ? {}
      : { submissionId: input.submissionId }),
    sessionId: input.sessionId,
    approvalPolicy: input.approvalPolicy,
    permissionPresetId: input.permissionPresetId,
    modelSlug: input.modelSlug,
    reasoningEffort: input.reasoningEffort,
  });
}

export function createBaseAgentOpSubmittedEvent(input: {
  submissionId: string;
  opType: z.infer<typeof BaseAgentSubmittedOpTypeSchema>;
  sessionId?: string;
  expectedTurnId?: string;
  actualTurnId?: string;
  clientUserMessageId?: string;
  trace?: string;
  inputStatus?: 'accepted' | 'queued' | 'rejected';
  interruptStatus?: 'idle' | 'cancelled';
  gateKeys?: string[];
  decision?: 'approved' | 'denied';
  approvalRequestId?: string;
  toolCallId?: string;
  toolName?: string;
  operation?: string;
  objectIds?: string[];
  approvalPolicy?: z.infer<typeof ApprovalPolicySchema>;
  permissionPresetId?: z.infer<typeof PermissionPresetIdSchema>;
  modelSlug?: string;
  reasoningEffort?: ReasoningEffort;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'op_submitted',
    source: 'base_agent_runtime',
    submissionId: input.submissionId,
    opType: input.opType,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.expectedTurnId === undefined
      ? {}
      : { expectedTurnId: input.expectedTurnId }),
    ...(input.actualTurnId === undefined
      ? {}
      : { actualTurnId: input.actualTurnId }),
    ...(input.clientUserMessageId === undefined
      ? {}
      : { clientUserMessageId: input.clientUserMessageId }),
    ...(input.trace === undefined ? {} : { trace: input.trace }),
    ...(input.inputStatus === undefined
      ? {}
      : { inputStatus: input.inputStatus }),
    ...(input.interruptStatus === undefined
      ? {}
      : { interruptStatus: input.interruptStatus }),
    ...(input.gateKeys === undefined ? {} : { gateKeys: input.gateKeys }),
    ...(input.decision === undefined ? {} : { decision: input.decision }),
    ...(input.approvalRequestId === undefined
      ? {}
      : { approvalRequestId: input.approvalRequestId }),
    ...(input.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
    ...(input.toolName === undefined ? {} : { toolName: input.toolName }),
    ...(input.operation === undefined ? {} : { operation: input.operation }),
    ...(input.objectIds === undefined ? {} : { objectIds: input.objectIds }),
    ...(input.approvalPolicy === undefined
      ? {}
      : { approvalPolicy: input.approvalPolicy }),
    ...(input.permissionPresetId === undefined
      ? {}
      : { permissionPresetId: input.permissionPresetId }),
    ...(input.modelSlug === undefined ? {} : { modelSlug: input.modelSlug }),
    ...(input.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: input.reasoningEffort }),
  });
}

export function createBaseAgentOpDispatchFailedEvent(input: {
  submissionId: string;
  opType: z.infer<typeof BaseAgentSubmittedOpTypeSchema>;
  message: string;
  sessionId?: string;
  trace?: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'op_dispatch_failed',
    source: 'base_agent_runtime',
    submissionId: input.submissionId,
    opType: input.opType,
    message: boundProtocolMessage(input.message),
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.trace === undefined ? {} : { trace: input.trace }),
  });
}

export function createBaseAgentTurnStartedEvent(input: {
  sessionId: string;
  turnId: string;
  startedAtMs?: number;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'turn_started',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    ...(input.startedAtMs === undefined
      ? {}
      : { startedAtMs: input.startedAtMs }),
  });
}

export function createBaseAgentTurnItemStartedEvent(input: {
  sessionId: string;
  turnId: string;
  itemId: string;
  itemType: z.infer<typeof BaseAgentTurnItemTypeSchema>;
  name?: string;
  dynamicToolCall?: DynamicToolCallPayload;
  fileChange?: FileChangePayload;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'item_started',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    itemId: input.itemId,
    itemType: input.itemType,
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.dynamicToolCall === undefined
      ? {}
      : { dynamicToolCall: input.dynamicToolCall }),
    ...(input.fileChange === undefined ? {} : { fileChange: input.fileChange }),
  });
}

export function createBaseAgentTurnItemUpdatedEvent(input: {
  sessionId: string;
  turnId: string;
  itemId: string;
  itemType: z.infer<typeof BaseAgentTurnItemTypeSchema>;
  delta: string;
  name?: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'item_updated',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    itemId: input.itemId,
    itemType: input.itemType,
    ...(input.name === undefined ? {} : { name: input.name }),
    delta: input.delta,
  });
}

export function createBaseAgentTurnItemCompletedEvent(input: {
  sessionId: string;
  turnId: string;
  itemId: string;
  itemType: z.infer<typeof BaseAgentTurnItemTypeSchema>;
  status: z.infer<typeof BaseAgentTurnItemCompletedStatusSchema>;
  name?: string;
  content?: string;
  dynamicToolCall?: DynamicToolCallPayload;
  fileChange?: FileChangePayload;
  durationMs?: number;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'item_completed',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    itemId: input.itemId,
    itemType: input.itemType,
    ...(input.name === undefined ? {} : { name: input.name }),
    status: input.status,
    ...(input.content === undefined ? {} : { content: input.content }),
    ...(input.dynamicToolCall === undefined
      ? {}
      : { dynamicToolCall: input.dynamicToolCall }),
    ...(input.fileChange === undefined ? {} : { fileChange: input.fileChange }),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
  });
}

export function createBaseAgentTurnDiffUpdatedEvent(input: {
  sessionId: string;
  turnId: string;
  diff: string;
  changes: FileUpdateChange[];
  baselines: TurnDiffBaseline[];
  bridgeBaseUrl?: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'turn_diff_updated',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    diff: input.diff,
    changes: input.changes,
    baselines: input.baselines,
    ...(input.bridgeBaseUrl === undefined
      ? {}
      : { bridgeBaseUrl: input.bridgeBaseUrl }),
  });
}

export function createBaseAgentToolCallEvent(input: {
  sessionId?: string;
  turnId?: string;
  toolCallId: string;
  toolName: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'tool_call',
    source: 'base_agent_runtime',
    routeKey: 'react_turn',
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
    toolCallId: input.toolCallId,
    toolName: input.toolName,
  });
}

export function createBaseAgentToolResultEvent(input: {
  sessionId?: string;
  turnId?: string;
  toolCallId: string;
  toolName: string;
  status: ToolResult['status'];
  requiredGateKeys?: string[];
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'tool_result',
    source: 'base_agent_runtime',
    routeKey: 'react_turn',
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
    toolCallId: input.toolCallId,
    toolName: input.toolName,
    status: input.status,
    ...(input.requiredGateKeys === undefined
      ? {}
      : { requiredGateKeys: input.requiredGateKeys }),
  });
}

export function createBaseAgentApprovalRequiredEvent(input: {
  sessionId: string;
  gateKeys: string[];
  toolName?: string;
  approvalRequestId?: string;
  toolCallId?: string;
  approvalRequest?: ApprovalRequest;
}): BaseAgentEvent {
  const approvalRequestId =
    input.approvalRequest?.approvalRequestId ?? input.approvalRequestId;
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'approval_required',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    gateKeys: input.gateKeys,
    ...(input.toolName === undefined ? {} : { toolName: input.toolName }),
    ...(approvalRequestId === undefined ? {} : { approvalRequestId }),
    ...(input.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
    ...(input.approvalRequest === undefined
      ? {}
      : { approvalRequest: input.approvalRequest }),
  });
}

export function createBaseAgentTurnFilesRevertedEvent(input: {
  sessionId: string;
  turnId: string;
  reason: 'edit_retry';
  revertedPaths: string[];
  skippedNewPaths: string[];
  retryOfClientUserMessageId?: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'turn_files_reverted',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    reason: input.reason,
    revertedPaths: input.revertedPaths,
    skippedNewPaths: input.skippedNewPaths,
    ...(input.retryOfClientUserMessageId === undefined
      ? {}
      : { retryOfClientUserMessageId: input.retryOfClientUserMessageId }),
  });
}

export function createBaseAgentHistoryReplacedEvent(input: {
  sessionId: string;
  reason: 'edit_retry';
  retryOfClientUserMessageId: string;
  clientUserMessageId: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'history_replaced',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    reason: input.reason,
    retryOfClientUserMessageId: input.retryOfClientUserMessageId,
    clientUserMessageId: input.clientUserMessageId,
  });
}

export function createBaseAgentHistoryCompactedEvent(input: {
  sessionId: string;
  omittedItemCount: number;
  truncatedOutputCount: number;
  retainedItemCount: number;
  compactionKind?: 'auto_summary' | 'stored_tail';
  tokenBudget?: {
    effectiveTokens: number;
    tokenSource: 'provider_total' | 'char_estimate';
    autoCompactTokenLimit: number;
  };
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'history_compacted',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    omittedItemCount: input.omittedItemCount,
    truncatedOutputCount: input.truncatedOutputCount,
    retainedItemCount: input.retainedItemCount,
    ...(input.compactionKind === undefined
      ? {}
      : { compactionKind: input.compactionKind }),
    ...(input.tokenBudget === undefined
      ? {}
      : { tokenBudget: input.tokenBudget }),
  });
}

export function createBaseAgentApprovalResolvedEvent(input: {
  submissionId?: string;
  sessionId: string;
  gateKeys: string[];
  decision: 'approved' | 'denied';
  toolName?: string;
  approvalRequestId?: string;
  toolCallId?: string;
  operation?: string;
  objectIds?: string[];
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'approval_resolved',
    source: 'base_agent_runtime',
    ...(input.submissionId === undefined
      ? {}
      : { submissionId: input.submissionId }),
    sessionId: input.sessionId,
    gateKeys: input.gateKeys,
    decision: input.decision,
    ...(input.toolName === undefined ? {} : { toolName: input.toolName }),
    ...(input.approvalRequestId === undefined
      ? {}
      : { approvalRequestId: input.approvalRequestId }),
    ...(input.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
    ...(input.operation === undefined ? {} : { operation: input.operation }),
    ...(input.objectIds === undefined ? {} : { objectIds: input.objectIds }),
  });
}

export function createBaseAgentArtifactUpdatedEvent(input: {
  sessionId: string;
  artifactId: string;
  payloadKey: string;
  kind?: string;
  sourceToolCallId?: string;
  summary?: Record<string, unknown>;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'artifact_updated',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    artifactId: input.artifactId,
    payloadKey: input.payloadKey,
    ...(input.kind === undefined ? {} : { kind: input.kind }),
    ...(input.sourceToolCallId === undefined
      ? {}
      : { sourceToolCallId: input.sourceToolCallId }),
    ...(input.summary === undefined ? {} : { summary: input.summary }),
  });
}

export function createBaseAgentTurnCompletedEvent(input: {
  submissionId?: string;
  sessionId: string;
  turnId: string;
  status: 'completed' | 'blocked' | 'failed' | 'cancelled';
  startedAtMs?: number;
  completedAtMs?: number;
  durationMs?: number;
  error?: z.infer<typeof BaseAgentTurnErrorSchema>;
  reason?:
    | 'user_cancelled'
    | 'runtime_restarted'
    | 'approval_required'
    | 'max_iterations'
    | 'sample_budget_exhausted'
    | 'token_budget_exhausted';
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'turn_completed',
    source: 'base_agent_runtime',
    ...(input.submissionId === undefined
      ? {}
      : { submissionId: input.submissionId }),
    sessionId: input.sessionId,
    turnId: input.turnId,
    status: input.status,
    ...(input.startedAtMs === undefined
      ? {}
      : { startedAtMs: input.startedAtMs }),
    ...(input.completedAtMs === undefined
      ? {}
      : { completedAtMs: input.completedAtMs }),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
    ...(input.error === undefined ? {} : { error: input.error }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  });
}

export function createBaseAgentTurnFailedEvent(input: {
  submissionId?: string;
  sessionId: string;
  turnId: string;
  message: string;
  error?: z.infer<typeof BaseAgentTurnErrorSchema>;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'turn_failed',
    source: 'base_agent_runtime',
    ...(input.submissionId === undefined
      ? {}
      : { submissionId: input.submissionId }),
    sessionId: input.sessionId,
    turnId: input.turnId,
    message: input.message,
    ...(input.error === undefined ? {} : { error: input.error }),
  });
}

export function createBaseAgentTurnTokenUsageEvent(input: {
  sessionId: string;
  turnId: string;
  usage: ModelTokenUsage;
  turnUsage: ModelTokenUsage;
  modelSlug?: string;
  responseId?: string;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'turn_token_usage',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    usage: input.usage,
    turnUsage: input.turnUsage,
    ...(input.modelSlug === undefined ? {} : { modelSlug: input.modelSlug }),
    ...(input.responseId === undefined ? {} : { responseId: input.responseId }),
  });
}

export function createBaseAgentRawResponseEvent(input: {
  sessionId: string;
  turnId: string;
  responseEventType: string;
  payload: unknown;
}): BaseAgentEvent {
  return BaseAgentEventSchema.parse({
    format: 'base-agent-event-v1',
    type: 'raw_response',
    source: 'base_agent_runtime',
    sessionId: input.sessionId,
    turnId: input.turnId,
    responseEventType: input.responseEventType,
    payload: input.payload,
  });
}
