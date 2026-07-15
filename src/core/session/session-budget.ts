import type { ModelTokenUsage } from '../../protocol/model-settings';

export const DEFAULT_SESSION_SAMPLE_BUDGET = 256;
export const DEFAULT_SESSION_TOKEN_BUDGET = 3_000_000;
export const DEFAULT_SESSION_SAMPLING_TOKEN_WEIGHT = 1;
export const DEFAULT_SESSION_PREFILL_TOKEN_WEIGHT = 0.25;

export type SessionBudgetLimits = {
  sessionSampleBudget: number;
  sessionTokenBudget: number;
};

export function defaultSessionBudgetLimits(): SessionBudgetLimits {
  return {
    sessionSampleBudget: DEFAULT_SESSION_SAMPLE_BUDGET,
    sessionTokenBudget: DEFAULT_SESSION_TOKEN_BUDGET,
  };
}

export function resolveSessionBudgetLimits(input: {
  sessionSampleBudget?: number | undefined;
  sessionTokenBudget?: number | undefined;
}): SessionBudgetLimits {
  const defaults = defaultSessionBudgetLimits();
  return {
    sessionSampleBudget:
      input.sessionSampleBudget ?? defaults.sessionSampleBudget,
    sessionTokenBudget: input.sessionTokenBudget ?? defaults.sessionTokenBudget,
  };
}

export function isSampleBudgetExhausted(
  samplesUsed: number,
  limit: number,
): boolean {
  return samplesUsed >= limit;
}

export function isTokenBudgetExhausted(
  tokensUsed: number,
  limit: number,
): boolean {
  return tokensUsed >= limit;
}

export function accumulateSessionTokenUsage(
  current: number,
  usage: ModelTokenUsage | undefined,
  previousCumulativeWeightedUsage?: number,
): number {
  if (usage === undefined) {
    return current;
  }
  const cumulativeTotal = weightedRolloutTokenUsage(usage);
  const delta =
    previousCumulativeWeightedUsage === undefined
      ? cumulativeTotal
      : Math.max(0, cumulativeTotal - previousCumulativeWeightedUsage);
  return current + Math.max(0, delta);
}

/** Mirrors Codex rollout_budget: output plus non-cached prompt input. */
export function weightedRolloutTokenUsage(usage: ModelTokenUsage): number {
  const nonCachedInputTokens = Math.max(
    0,
    usage.inputTokens - (usage.cachedInputTokens ?? 0),
  );
  return (
    usage.outputTokens * DEFAULT_SESSION_SAMPLING_TOKEN_WEIGHT +
    nonCachedInputTokens * DEFAULT_SESSION_PREFILL_TOKEN_WEIGHT
  );
}

export type BudgetExhaustionReason =
  | 'sample_budget_exhausted'
  | 'token_budget_exhausted';

export function resolveBudgetExhaustionReason(input: {
  samplesUsed: number;
  sampleLimit: number;
  tokensUsed: number;
  tokenLimit: number;
}): BudgetExhaustionReason | undefined {
  if (isSampleBudgetExhausted(input.samplesUsed, input.sampleLimit)) {
    return 'sample_budget_exhausted';
  }
  if (isTokenBudgetExhausted(input.tokensUsed, input.tokenLimit)) {
    return 'token_budget_exhausted';
  }
  return undefined;
}
