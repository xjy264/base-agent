import { z } from 'zod';
import { NonEmptyStringSchema } from './shared';
import { MessagePhaseSchema } from './response-items';

export const TurnItemStatusSchema = z.enum([
  'in_progress',
  'completed',
  'blocked',
  'failed',
  'approval_required',
  'cancelled',
]);

export const CanonicalTurnItemTypeSchema = z.enum([
  'user_message',
  'model_message',
  'reasoning',
  'dynamic_tool_call',
  'file_change',
  'tool_call',
  'tool_result',
  'request_user_input',
  'runtime_metadata',
]);

export const CanonicalTurnItemSchema = z.object({
  itemType: CanonicalTurnItemTypeSchema,
  itemId: NonEmptyStringSchema,
  turnId: NonEmptyStringSchema,
  status: TurnItemStatusSchema,
  content: z.string().optional(),
  phase: MessagePhaseSchema.optional(),
  clientId: z.string().min(1).optional(),
  callId: z.string().min(1).optional(),
  name: z.string().optional(),
  arguments: z.record(z.string(), z.unknown()).optional(),
  toolStatus: z
    .enum(['observed', 'blocked', 'failed', 'approval_required'])
    .optional(),
  dynamicToolCall: z.unknown().optional(),
  fileChange: z.unknown().optional(),
});

export type CanonicalTurnItem = z.infer<typeof CanonicalTurnItemSchema>;
