import { z } from 'zod';

export const ToolSchemaSchema: z.ZodType<Record<string, unknown>> = z
  .record(z.string(), z.unknown())
  .default({});

export const ToolDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  inputSchema: ToolSchemaSchema,
  inputMode: z.enum(['json', 'freeform']).optional(),
  readOnly: z.boolean(),
  requiredApprovals: z.array(z.string()).default([]),
  supportsParallel: z.boolean().default(false),
  executionScope: z
    .enum([
      'read',
      'session_introspection',
      'gated_write',
      'local',
      'shell',
      'network',
    ])
    .optional(),
});

export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;

export const ToolExecutionScopeSchema = z.enum([
  'read',
  'session_introspection',
  'gated_write',
  'local',
  'shell',
  'network',
]);

export type ToolExecutionScope = z.infer<typeof ToolExecutionScopeSchema>;

export const ToolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).default({}),
  input: z.string().optional(),
});

export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ToolResultSchema = z
  .object({
    toolCallId: z.string().min(1),
    name: z.string().min(1),
    status: z.enum(['observed', 'blocked', 'failed', 'approval_required']),
    content: z.string(),
    success: z.boolean().optional(),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .strip();

export type ToolResult = z.infer<typeof ToolResultSchema>;

export const ApprovedToolApprovalSchema = z.object({
  sessionId: z.string().trim().min(1),
  toolCallId: z.string().trim().min(1),
  toolName: z.string().trim().min(1),
  gateKeys: z.array(z.string().trim().min(1)).min(1),
});

export type ApprovedToolApproval = z.infer<typeof ApprovedToolApprovalSchema>;

export const DEFAULT_PROMPT_HISTORY_TOKEN_BUDGET = 4_000;
export const DEFAULT_PROMPT_HISTORY_OUTPUT_TOKEN_BUDGET = 600;
/** Compact model history before the active context dominates rollout cost. */
export const DEFAULT_AUTO_COMPACT_TOKEN_LIMIT = 60_000;
