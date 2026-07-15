import {
  CompactionTokenSourceSchema,
  resolveCompactionBudget,
  resolveEffectiveCompactionTokens,
} from './compaction-policy';

describe('compaction policy', () => {
  it('prefers provider totalTokens when present', () => {
    expect(
      resolveEffectiveCompactionTokens({
        providerTurnUsage: {
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 3_200,
        },
        charEstimate: 500,
      }),
    ).toEqual({
      effectiveTokens: 3_200,
      tokenSource: CompactionTokenSourceSchema.providerTotal,
    });
  });

  it('falls back to char estimate when provider usage is missing', () => {
    expect(
      resolveEffectiveCompactionTokens({
        charEstimate: 1_200,
      }),
    ).toEqual({
      effectiveTokens: 1_200,
      tokenSource: CompactionTokenSourceSchema.charEstimate,
    });
  });

  it('triggers compaction from provider totals even when char estimate is low', () => {
    const decision = resolveCompactionBudget({
      providerTurnUsage: {
        inputTokens: 2_000,
        outputTokens: 1_000,
        totalTokens: 3_000,
      },
      charEstimate: 400,
      autoCompactTokenLimit: 2_800,
      autoCompactionEnabled: true,
    });
    expect(decision.shouldCompact).toBe(true);
    expect(decision.tokenSource).toBe(
      CompactionTokenSourceSchema.providerTotal,
    );
    expect(decision.effectiveTokens).toBe(3_000);
  });

  it('does not compact when under limit', () => {
    const decision = resolveCompactionBudget({
      charEstimate: 1_000,
      autoCompactTokenLimit: 2_800,
      autoCompactionEnabled: true,
    });
    expect(decision.shouldCompact).toBe(false);
    expect(decision.effectiveTokens).toBe(1_000);
  });
});
