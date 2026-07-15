import type { ModelTokenUsage } from '../../protocol/protocol';
import { shouldAutoCompact } from './auto-compact';

export const CompactionTokenSourceSchema = {
  providerTotal: 'provider_total',
  charEstimate: 'char_estimate',
} as const;

export type CompactionTokenSource =
  (typeof CompactionTokenSourceSchema)[keyof typeof CompactionTokenSourceSchema];

export const CompactionKindSchema = {
  autoSummary: 'auto_summary',
  storedTail: 'stored_tail',
} as const;

export type CompactionKind =
  (typeof CompactionKindSchema)[keyof typeof CompactionKindSchema];

export type CompactionTokenBudget = {
  effectiveTokens: number;
  tokenSource: CompactionTokenSource;
  autoCompactTokenLimit: number;
};

export type CompactionBudgetDecision = CompactionTokenBudget & {
  shouldCompact: boolean;
};

export function resolveEffectiveCompactionTokens(input: {
  providerTurnUsage?: ModelTokenUsage | undefined;
  charEstimate: number;
}): { effectiveTokens: number; tokenSource: CompactionTokenSource } {
  const providerTotal = input.providerTurnUsage?.totalTokens;
  if (providerTotal !== undefined && providerTotal > 0) {
    return {
      effectiveTokens: providerTotal,
      tokenSource: CompactionTokenSourceSchema.providerTotal,
    };
  }
  return {
    effectiveTokens: input.charEstimate,
    tokenSource: CompactionTokenSourceSchema.charEstimate,
  };
}

export function resolveCompactionBudget(input: {
  providerTurnUsage?: ModelTokenUsage | undefined;
  charEstimate: number;
  autoCompactTokenLimit: number;
  autoCompactionEnabled: boolean;
}): CompactionBudgetDecision {
  const { effectiveTokens, tokenSource } = resolveEffectiveCompactionTokens({
    providerTurnUsage: input.providerTurnUsage,
    charEstimate: input.charEstimate,
  });
  const shouldCompact = shouldAutoCompact({
    estimatedTokens: effectiveTokens,
    autoCompactTokenLimit: input.autoCompactTokenLimit,
    autoCompactionEnabled: input.autoCompactionEnabled,
  });
  return {
    shouldCompact,
    effectiveTokens,
    tokenSource,
    autoCompactTokenLimit: input.autoCompactTokenLimit,
  };
}
