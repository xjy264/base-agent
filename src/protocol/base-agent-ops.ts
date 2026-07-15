import { z } from 'zod';
import {
  ApprovalPolicySchema,
  PermissionPresetIdSchema,
} from './approval-presets';
import { ModelSlugSchema, ReasoningEffortSchema } from './model-settings';
import { NonEmptyStringSchema } from './shared';
import { ApprovedToolApprovalSchema } from './tools';

export const BaseAgentCreateSessionOpSchema = z.object({
  format: z.literal('base-agent-op-v1'),
  type: z.literal('create_session'),
  agentId: NonEmptyStringSchema.optional(),
  prompt: NonEmptyStringSchema,
});

export const BaseAgentToolApprovalOpSchema = z.object({
  format: z.literal('base-agent-op-v1'),
  type: z.literal('tool_approval'),
  agentId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
  gateKeys: z.array(NonEmptyStringSchema).min(1),
  decision: z.enum(['approved', 'denied']).default('approved'),
  approvalRequestId: NonEmptyStringSchema.optional(),
  toolCallId: NonEmptyStringSchema.optional(),
  toolName: NonEmptyStringSchema.optional(),
  operation: NonEmptyStringSchema.optional(),
  objectIds: z.array(NonEmptyStringSchema).min(1).optional(),
});

export const BaseAgentCancelRunOpSchema = z.object({
  format: z.literal('base-agent-op-v1'),
  type: z.literal('cancel_run'),
  agentId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
});

export const BaseAgentInterruptOpSchema = z.object({
  format: z.literal('base-agent-op-v1'),
  type: z.literal('interrupt'),
  agentId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
});

export const BaseAgentShutdownOpSchema = z.object({
  format: z.literal('base-agent-op-v1'),
  type: z.literal('shutdown'),
  agentId: NonEmptyStringSchema.optional(),
});

export const BaseAgentUserInputOpSchema = z.object({
  format: z.literal('base-agent-op-v1'),
  type: z.literal('user_input'),
  sessionId: NonEmptyStringSchema,
  agentId: NonEmptyStringSchema.optional(),
  expectedTurnId: NonEmptyStringSchema.optional(),
  clientUserMessageId: NonEmptyStringSchema.optional(),
  message: NonEmptyStringSchema,
  projectId: NonEmptyStringSchema.optional(),
  cwd: NonEmptyStringSchema.optional(),
  retryOfClientUserMessageId: NonEmptyStringSchema.optional(),
  sessionSampleBudget: z.number().int().min(1).optional(),
  sessionTokenBudget: z.number().int().min(1).optional(),
  maxHistoryItems: z.number().int().min(1).max(200).optional(),
  maxHistoryTokens: z.number().int().min(1).max(200_000).optional(),
  maxHistoryOutputTokens: z.number().int().min(1).max(50_000).optional(),
  autoCompactionEnabled: z.boolean().optional(),
  autoCompactTokenLimit: z.number().int().min(1).max(200_000).optional(),
  approvedToolApprovals: z.array(ApprovedToolApprovalSchema).optional(),
  approvalPolicy: ApprovalPolicySchema.optional(),
  permissionPresetId: PermissionPresetIdSchema.optional(),
  modelSlug: ModelSlugSchema.optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
});

export const BaseAgentSessionSettingsOpSchema = z.object({
  format: z.literal('base-agent-op-v1'),
  type: z.literal('session_settings'),
  agentId: NonEmptyStringSchema.optional(),
  sessionId: NonEmptyStringSchema,
  approvalPolicy: ApprovalPolicySchema.optional(),
  permissionPresetId: PermissionPresetIdSchema.optional(),
  modelSlug: ModelSlugSchema.optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
});

export const BaseAgentOpSchema = z.discriminatedUnion('type', [
  BaseAgentCreateSessionOpSchema,
  BaseAgentToolApprovalOpSchema,
  BaseAgentCancelRunOpSchema,
  BaseAgentInterruptOpSchema,
  BaseAgentShutdownOpSchema,
  BaseAgentUserInputOpSchema,
  BaseAgentSessionSettingsOpSchema,
]);

export type BaseAgentCancelRunOp = z.infer<typeof BaseAgentCancelRunOpSchema>;
export type BaseAgentInterruptOp = z.infer<typeof BaseAgentInterruptOpSchema>;
export type BaseAgentShutdownOp = z.infer<typeof BaseAgentShutdownOpSchema>;
export type BaseAgentUserInputOp = z.infer<typeof BaseAgentUserInputOpSchema>;
export type BaseAgentSessionSettingsOp = z.infer<
  typeof BaseAgentSessionSettingsOpSchema
>;

export type BaseAgentOp = z.infer<typeof BaseAgentOpSchema>;

export const BaseAgentSubmissionAckSchema = z.object({
  format: z.literal('base-agent-submission-ack-v1'),
  submissionId: NonEmptyStringSchema,
});

export type BaseAgentSubmissionAck = z.infer<
  typeof BaseAgentSubmissionAckSchema
>;

export const BaseAgentTurnSubmissionAckSchema = z.object({
  format: z.literal('base-agent-turn-submission-ack-v1'),
  submissionId: NonEmptyStringSchema,
  sessionId: NonEmptyStringSchema,
});

export type BaseAgentTurnSubmissionAck = z.infer<
  typeof BaseAgentTurnSubmissionAckSchema
>;

export function parseBaseAgentSubmitInput(input: unknown): {
  op: BaseAgentOp;
  trace?: string;
  traceState?: string;
} {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { op: BaseAgentOpSchema.parse(input) };
  }

  const record = input as Record<string, unknown>;
  const traceField = record.trace;
  const trace =
    typeof traceField === 'string' && traceField.trim().length > 0
      ? traceField.trim()
      : undefined;
  const traceStateField = record.traceState;
  const traceState =
    typeof traceStateField === 'string' && traceStateField.trim().length > 0
      ? traceStateField.trim()
      : undefined;
  const rest = { ...record };
  delete rest.trace;
  delete rest.traceState;
  return {
    op: BaseAgentOpSchema.parse(rest),
    ...(trace === undefined ? {} : { trace }),
    ...(traceState === undefined ? {} : { traceState }),
  };
}
