import { z } from 'zod';
import {
  ApprovalPolicySchema,
  PermissionPresetIdSchema,
} from './approval-presets';
import {
  ModelSlugSchema,
  ModelTokenUsageSchema,
  ReasoningEffortSchema,
} from './model-settings';
import { ApprovalRequestSchema } from './response-items';
import { NonEmptyStringSchema } from './shared';

const DynamicToolCallStatusSchema = z.enum([
  'in_progress',
  'completed',
  'failed',
  'approval_required',
  'blocked',
]);

const DynamicToolCallContentItemSchema = z.object({
  type: z.literal('input_text'),
  text: z.string(),
});

export const DynamicToolCallPayloadSchema = z.object({
  id: NonEmptyStringSchema,
  tool: NonEmptyStringSchema,
  namespace: NonEmptyStringSchema.optional(),
  arguments: z.record(z.string(), z.unknown()).default({}),
  status: DynamicToolCallStatusSchema,
  contentItems: z.array(DynamicToolCallContentItemSchema).optional(),
  success: z.boolean().optional(),
  durationMs: z.number().int().min(0).optional(),
});

export const PatchChangeKindSchema = z.enum(['add', 'delete', 'update']);

export const FileUpdateChangeSchema = z.object({
  path: NonEmptyStringSchema,
  kind: PatchChangeKindSchema,
  diff: z.string(),
});

export const FileChangePayloadSchema = z.object({
  changes: z.array(FileUpdateChangeSchema).min(1),
  status: z.enum(['completed', 'failed']),
});

export const BaseAgentTurnItemTypeSchema = z.enum([
  'model_message',
  'reasoning',
  'dynamic_tool_call',
  'file_change',
  'tool_call',
  'tool_result',
  'request_user_input',
  'runtime_metadata',
]);

export const BaseAgentTurnItemCompletedStatusSchema = z.enum([
  'completed',
  'approval_required',
  'blocked',
  'failed',
  'cancelled',
]);

const BaseAgentSessionCreatedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('session_created'),
  source: z.literal('base_agent_runtime'),
  submissionId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
  prompt: NonEmptyStringSchema.optional(),
});

export const BaseAgentSubmittedOpTypeSchema = z.enum([
  'create_session',
  'tool_approval',
  'cancel_run',
  'interrupt',
  'shutdown',
  'user_input',
  'session_settings',
]);

const BaseAgentOpSubmittedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('op_submitted'),
  source: z.literal('base_agent_runtime'),
  submissionId: NonEmptyStringSchema,
  opType: BaseAgentSubmittedOpTypeSchema,
  sessionId: NonEmptyStringSchema.optional(),
  expectedTurnId: NonEmptyStringSchema.optional(),
  actualTurnId: NonEmptyStringSchema.optional(),
  clientUserMessageId: NonEmptyStringSchema.optional(),
  trace: NonEmptyStringSchema.optional(),
  inputStatus: z.enum(['accepted', 'queued', 'rejected']).optional(),
  interruptStatus: z.enum(['idle', 'cancelled']).optional(),
  gateKeys: z.array(NonEmptyStringSchema).optional(),
  decision: z.enum(['approved', 'denied']).optional(),
  approvalRequestId: NonEmptyStringSchema.optional(),
  toolCallId: NonEmptyStringSchema.optional(),
  toolName: NonEmptyStringSchema.optional(),
  operation: NonEmptyStringSchema.optional(),
  objectIds: z.array(NonEmptyStringSchema).min(1).optional(),
  approvalPolicy: ApprovalPolicySchema.optional(),
  permissionPresetId: PermissionPresetIdSchema.optional(),
  modelSlug: ModelSlugSchema.optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
});

const BaseAgentSessionSettingsUpdatedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('session_settings_updated'),
  source: z.literal('base_agent_runtime'),
  submissionId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
  approvalPolicy: ApprovalPolicySchema,
  permissionPresetId: PermissionPresetIdSchema,
  modelSlug: ModelSlugSchema.optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
});

const BaseAgentOpDispatchFailedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('op_dispatch_failed'),
  source: z.literal('base_agent_runtime'),
  submissionId: NonEmptyStringSchema,
  opType: BaseAgentSubmittedOpTypeSchema,
  sessionId: NonEmptyStringSchema.optional(),
  message: NonEmptyStringSchema,
  trace: NonEmptyStringSchema.optional(),
});

const BaseAgentTurnStartedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('turn_started'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  startedAtMs: z.number().int().min(0).optional(),
});

const BaseAgentTurnItemStartedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('item_started'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  itemId: NonEmptyStringSchema,
  itemType: BaseAgentTurnItemTypeSchema,
  name: NonEmptyStringSchema.optional(),
  dynamicToolCall: DynamicToolCallPayloadSchema.optional(),
  fileChange: FileChangePayloadSchema.optional(),
});

const BaseAgentTurnItemUpdatedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('item_updated'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  itemId: NonEmptyStringSchema,
  itemType: BaseAgentTurnItemTypeSchema,
  name: NonEmptyStringSchema.optional(),
  delta: z.string().min(1),
});

const BaseAgentTurnItemCompletedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('item_completed'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  itemId: NonEmptyStringSchema,
  itemType: BaseAgentTurnItemTypeSchema,
  name: NonEmptyStringSchema.optional(),
  status: BaseAgentTurnItemCompletedStatusSchema,
  content: z.string().optional(),
  dynamicToolCall: DynamicToolCallPayloadSchema.optional(),
  fileChange: FileChangePayloadSchema.optional(),
  durationMs: z.number().int().min(0).optional(),
});

export const TurnDiffBaselineSchema = z.object({
  path: NonEmptyStringSchema,
  content: z.string().nullable(),
});

const BaseAgentTurnDiffUpdatedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('turn_diff_updated'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  diff: z.string(),
  changes: z.array(FileUpdateChangeSchema),
  baselines: z.array(TurnDiffBaselineSchema),
  bridgeBaseUrl: z.string().url().optional(),
});

const BaseAgentTurnFilesRevertedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('turn_files_reverted'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  reason: z.literal('edit_retry'),
  revertedPaths: z.array(NonEmptyStringSchema),
  skippedNewPaths: z.array(NonEmptyStringSchema),
  retryOfClientUserMessageId: NonEmptyStringSchema.optional(),
});

const BaseAgentToolCallEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('tool_call'),
  source: z.literal('base_agent_runtime'),
  routeKey: z.literal('react_turn'),
  sessionId: NonEmptyStringSchema.optional(),
  turnId: NonEmptyStringSchema.optional(),
  toolCallId: NonEmptyStringSchema,
  toolName: NonEmptyStringSchema,
});

const BaseAgentToolResultEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('tool_result'),
  source: z.literal('base_agent_runtime'),
  routeKey: z.literal('react_turn'),
  sessionId: NonEmptyStringSchema.optional(),
  turnId: NonEmptyStringSchema.optional(),
  toolCallId: NonEmptyStringSchema,
  toolName: NonEmptyStringSchema,
  status: z.enum(['observed', 'approval_required', 'blocked', 'failed']),
  requiredGateKeys: z.array(NonEmptyStringSchema).optional(),
});

const BaseAgentApprovalRequiredEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('approval_required'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  gateKeys: z.array(NonEmptyStringSchema).min(1),
  toolName: NonEmptyStringSchema.optional(),
  approvalRequestId: NonEmptyStringSchema.optional(),
  toolCallId: NonEmptyStringSchema.optional(),
  operation: NonEmptyStringSchema.optional(),
  objectIds: z.array(NonEmptyStringSchema).min(1).optional(),
  approvalRequest: ApprovalRequestSchema.optional(),
});

const BaseAgentApprovalResolvedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('approval_resolved'),
  source: z.literal('base_agent_runtime'),
  submissionId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
  gateKeys: z.array(NonEmptyStringSchema).min(1),
  decision: z.enum(['approved', 'denied']),
  toolName: NonEmptyStringSchema.optional(),
  approvalRequestId: NonEmptyStringSchema.optional(),
  toolCallId: NonEmptyStringSchema.optional(),
  operation: NonEmptyStringSchema.optional(),
  objectIds: z.array(NonEmptyStringSchema).min(1).optional(),
});

const BaseAgentArtifactUpdatedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('artifact_updated'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  artifactId: NonEmptyStringSchema,
  payloadKey: NonEmptyStringSchema,
  kind: NonEmptyStringSchema.optional(),
  sourceToolCallId: NonEmptyStringSchema.optional(),
  summary: z.record(z.string(), z.unknown()).optional(),
});

const BaseAgentHistoryReplacedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('history_replaced'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  reason: z.literal('edit_retry'),
  retryOfClientUserMessageId: NonEmptyStringSchema,
  clientUserMessageId: NonEmptyStringSchema,
});

const CompactionTokenSourceEventSchema = z.enum([
  'provider_total',
  'char_estimate',
]);

const BaseAgentHistoryCompactedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('history_compacted'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  omittedItemCount: z.number().int().min(0),
  truncatedOutputCount: z.number().int().min(0),
  retainedItemCount: z.number().int().min(1),
  compactionKind: z.enum(['auto_summary', 'stored_tail']).optional(),
  tokenBudget: z
    .object({
      effectiveTokens: z.number().int().min(0),
      tokenSource: CompactionTokenSourceEventSchema,
      autoCompactTokenLimit: z.number().int().min(1),
    })
    .strict()
    .optional(),
});

export const BaseAgentTurnErrorSchema = z
  .object({
    code: NonEmptyStringSchema,
    message: NonEmptyStringSchema,
    retryable: z.boolean(),
    providerStatus: z.number().int().min(100).max(599).optional(),
    providerRequestId: NonEmptyStringSchema.optional(),
  })
  .strict();

const BaseAgentTurnCompletedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('turn_completed'),
  source: z.literal('base_agent_runtime'),
  submissionId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  status: z.enum(['completed', 'blocked', 'failed', 'cancelled']),
  startedAtMs: z.number().int().min(0).optional(),
  completedAtMs: z.number().int().min(0).optional(),
  durationMs: z.number().int().min(0).optional(),
  error: BaseAgentTurnErrorSchema.optional(),
  reason: z
    .enum([
      'user_cancelled',
      'runtime_restarted',
      'approval_required',
      'max_iterations',
      'sample_budget_exhausted',
      'token_budget_exhausted',
    ])
    .optional(),
});

const BaseAgentTurnFailedEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('turn_failed'),
  source: z.literal('base_agent_runtime'),
  submissionId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  message: NonEmptyStringSchema,
  error: BaseAgentTurnErrorSchema.optional(),
});

const BaseAgentTurnTokenUsageEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('turn_token_usage'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  modelSlug: ModelSlugSchema.optional(),
  responseId: NonEmptyStringSchema.optional(),
  usage: ModelTokenUsageSchema,
  turnUsage: ModelTokenUsageSchema,
});

const BaseAgentRawResponseEventSchema = z.object({
  format: z.literal('base-agent-event-v1'),
  type: z.literal('raw_response'),
  source: z.literal('base_agent_runtime'),
  sessionId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  responseEventType: NonEmptyStringSchema,
  payload: z.unknown(),
});

export const BaseAgentEventSchema = z.discriminatedUnion('type', [
  BaseAgentSessionCreatedEventSchema,
  BaseAgentSessionSettingsUpdatedEventSchema,
  BaseAgentOpSubmittedEventSchema,
  BaseAgentOpDispatchFailedEventSchema,
  BaseAgentTurnStartedEventSchema,
  BaseAgentTurnItemStartedEventSchema,
  BaseAgentTurnItemUpdatedEventSchema,
  BaseAgentTurnItemCompletedEventSchema,
  BaseAgentToolCallEventSchema,
  BaseAgentToolResultEventSchema,
  BaseAgentApprovalRequiredEventSchema,
  BaseAgentApprovalResolvedEventSchema,
  BaseAgentArtifactUpdatedEventSchema,
  BaseAgentHistoryReplacedEventSchema,
  BaseAgentHistoryCompactedEventSchema,
  BaseAgentTurnCompletedEventSchema,
  BaseAgentTurnFailedEventSchema,
  BaseAgentTurnTokenUsageEventSchema,
  BaseAgentRawResponseEventSchema,
  BaseAgentTurnDiffUpdatedEventSchema,
  BaseAgentTurnFilesRevertedEventSchema,
]);

export type BaseAgentEvent = z.infer<typeof BaseAgentEventSchema>;

export type DynamicToolCallPayload = z.infer<
  typeof DynamicToolCallPayloadSchema
>;
export type FileChangePayload = z.infer<typeof FileChangePayloadSchema>;
export type FileUpdateChange = z.infer<typeof FileUpdateChangeSchema>;
export type TurnDiffBaseline = z.infer<typeof TurnDiffBaselineSchema>;
