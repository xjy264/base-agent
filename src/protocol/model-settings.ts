import { z } from 'zod';

export const ReasoningEffortSchema = z.enum([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
]);

export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const ModelSlugSchema = z.string().min(1);

export type ModelSlug = z.infer<typeof ModelSlugSchema>;

export const ModelTokenUsageSchema = z
  .object({
    inputTokens: z.number().int().min(0),
    cachedInputTokens: z.number().int().min(0).optional(),
    outputTokens: z.number().int().min(0),
    reasoningOutputTokens: z.number().int().min(0).optional(),
    totalTokens: z.number().int().min(0).optional(),
  })
  .strict();

export type ModelTokenUsage = z.infer<typeof ModelTokenUsageSchema>;

export function mergeModelTokenUsage(
  accumulated: ModelTokenUsage | undefined,
  sample: ModelTokenUsage,
): ModelTokenUsage {
  const inputTokens = (accumulated?.inputTokens ?? 0) + sample.inputTokens;
  const cachedInputTokens =
    (accumulated?.cachedInputTokens ?? 0) + (sample.cachedInputTokens ?? 0);
  const outputTokens = (accumulated?.outputTokens ?? 0) + sample.outputTokens;
  const reasoningOutputTokens =
    (accumulated?.reasoningOutputTokens ?? 0) +
    (sample.reasoningOutputTokens ?? 0);
  const totalTokens = inputTokens + outputTokens;
  return {
    inputTokens,
    ...(accumulated?.cachedInputTokens !== undefined ||
    sample.cachedInputTokens !== undefined
      ? { cachedInputTokens }
      : {}),
    outputTokens,
    ...(accumulated?.reasoningOutputTokens !== undefined ||
    sample.reasoningOutputTokens !== undefined
      ? { reasoningOutputTokens }
      : {}),
    totalTokens,
  };
}

export const BUILTIN_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
] as const satisfies readonly ReasoningEffort[];

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'medium';
export const DEFAULT_REASONING_SUMMARY = 'auto';

export function defaultModelSlugFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured = env.BASE_AGENT_OPENAI_MODEL?.trim();
  return configured === undefined || configured.length === 0
    ? 'gpt-5.5'
    : configured;
}

export function defaultReasoningEffortFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ReasoningEffort {
  const configured = env.BASE_AGENT_REASONING_EFFORT?.trim() ?? 'medium';
  const parsed = ReasoningEffortSchema.safeParse(configured);
  return parsed.success ? parsed.data : DEFAULT_REASONING_EFFORT;
}

export function normalizeModelSlug(
  modelSlug: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const candidate = modelSlug?.trim();
  return candidate === undefined || candidate.length === 0
    ? defaultModelSlugFromEnv(env)
    : candidate;
}

export function normalizeReasoningEffort(
  reasoningEffort: ReasoningEffort | undefined,
  env: NodeJS.ProcessEnv = process.env,
): ReasoningEffort {
  if (reasoningEffort === undefined) {
    return defaultReasoningEffortFromEnv(env);
  }
  return ReasoningEffortSchema.parse(reasoningEffort);
}

export function normalizeModelSettings(input: {
  modelSlug?: string;
  reasoningEffort?: ReasoningEffort;
  env?: NodeJS.ProcessEnv;
}): { modelSlug: string; reasoningEffort: ReasoningEffort } {
  const env = input.env ?? process.env;
  return {
    modelSlug: normalizeModelSlug(input.modelSlug, env),
    reasoningEffort: normalizeReasoningEffort(input.reasoningEffort, env),
  };
}

export function resolveModelSettingsForTurn(input: {
  request?: {
    modelSlug?: string;
    reasoningEffort?: ReasoningEffort;
  };
  session: {
    modelSlug: string;
    reasoningEffort: ReasoningEffort;
  };
  env?: NodeJS.ProcessEnv;
}): { modelSlug: string; reasoningEffort: ReasoningEffort } {
  return normalizeModelSettings({
    modelSlug: input.request?.modelSlug ?? input.session.modelSlug,
    reasoningEffort:
      input.request?.reasoningEffort ?? input.session.reasoningEffort,
    ...(input.env === undefined ? {} : { env: input.env }),
  });
}

export function catalogReasoningEffortOptions(
  env: NodeJS.ProcessEnv = process.env,
): {
  defaultReasoningEffort: ReasoningEffort;
  reasoningEfforts: ReasoningEffort[];
} {
  return {
    defaultReasoningEffort: defaultReasoningEffortFromEnv(env),
    reasoningEfforts: [...BUILTIN_REASONING_EFFORTS],
  };
}
