import { z } from 'zod';
import {
  ApprovalPolicySchema,
  PermissionPresetIdSchema,
} from './approval-presets';
import { ModelSlugSchema, ReasoningEffortSchema } from './model-settings';
import { BaseAgentEventSchema } from './base-agent-events';
import {
  ApprovedToolApprovalSchema,
  DEFAULT_AUTO_COMPACT_TOKEN_LIMIT,
  DEFAULT_PROMPT_HISTORY_OUTPUT_TOKEN_BUDGET,
  DEFAULT_PROMPT_HISTORY_TOKEN_BUDGET,
  ToolCallSchema,
  ToolResultSchema,
} from './tools';

const ReactTurnRequestObjectSchema = z.object({
  sessionId: z.string().min(1).optional(),
  agentId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  message: z.string().min(1),
  clientUserMessageId: z.string().min(1).optional(),
  retryOfClientUserMessageId: z.string().min(1).optional(),
  bootstrapFromMailbox: z.boolean().optional(),
  sessionSampleBudget: z.number().int().min(1).optional(),
  sessionTokenBudget: z.number().int().min(1).optional(),
  maxHistoryItems: z.number().int().min(1).max(200).optional(),
  maxHistoryTokens: z
    .number()
    .int()
    .min(1)
    .max(200_000)
    .default(DEFAULT_PROMPT_HISTORY_TOKEN_BUDGET),
  maxHistoryOutputTokens: z
    .number()
    .int()
    .min(1)
    .max(50_000)
    .default(DEFAULT_PROMPT_HISTORY_OUTPUT_TOKEN_BUDGET),
  autoCompactionEnabled: z.boolean().default(true),
  autoCompactTokenLimit: z
    .number()
    .int()
    .min(1)
    .max(200_000)
    .default(DEFAULT_AUTO_COMPACT_TOKEN_LIMIT),
  approvedToolApprovals: z.array(ApprovedToolApprovalSchema).default([]),
  approvalPolicy: ApprovalPolicySchema.optional(),
  permissionPresetId: PermissionPresetIdSchema.optional(),
  modelSlug: ModelSlugSchema.optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
});

export const ReactTurnRequestSchema = z
  .unknown()
  .superRefine((input, ctx) => {
    if (
      input !== null &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      'maxIterations' in input
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxIterations'],
        message:
          'maxIterations is not a public turn setting; use session budgets.',
      });
    }
  })
  .pipe(ReactTurnRequestObjectSchema);

export type ReactTurnRequest = z.infer<typeof ReactTurnRequestSchema>;

export const ReactRuntimeEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('turn.started'),
    turnId: z.string(),
    sessionId: z.string(),
  }),
  z.object({
    type: z.literal('model.output'),
    turnId: z.string(),
    itemId: z.string(),
    content: z.string(),
  }),
  z.object({
    type: z.literal('model.output.delta'),
    turnId: z.string(),
    itemId: z.string(),
    content: z.string(),
  }),
  z.object({
    type: z.literal('tool.call'),
    turnId: z.string(),
    itemId: z.string(),
    toolCall: ToolCallSchema,
  }),
  z.object({
    type: z.literal('tool.result'),
    turnId: z.string(),
    itemId: z.string(),
    result: ToolResultSchema,
  }),
  z.object({
    type: z.literal('turn.completed'),
    turnId: z.string(),
    sessionId: z.string(),
    status: z.enum(['completed', 'blocked', 'failed', 'cancelled']),
  }),
]);

export type ReactRuntimeEvent = z.infer<typeof ReactRuntimeEventSchema>;

export const ReactTurnResultSchema = z
  .object({
    format: z.literal('base-agent-react-turn-result-v1'),
    turnId: z.string(),
    sessionId: z.string(),
    status: z.enum(['completed', 'blocked', 'failed', 'cancelled']),
    finalMessage: z.string().optional(),
    events: z.array(ReactRuntimeEventSchema),
    protocolEvents: z.array(z.lazy(() => BaseAgentEventSchema)).default([]),
    toolResults: z.array(ToolResultSchema),
    historyLength: z.number().int().min(0).default(0),
  })
  .strip();

export type ReactTurnResult = z.infer<typeof ReactTurnResultSchema>;
