import {
  accumulateSessionTokenUsage,
  isSampleBudgetExhausted,
  resolveBudgetExhaustionReason,
  resolveSessionBudgetLimits,
} from './session-budget';

describe('session budget', () => {
  it('uses a three-million-token default session budget', () => {
    expect(resolveSessionBudgetLimits({}).sessionTokenBudget).toBe(3_000_000);
  });

  it('exhausts sample budget at the configured limit', () => {
    const limits = resolveSessionBudgetLimits({ sessionSampleBudget: 3 });
    expect(isSampleBudgetExhausted(2, limits.sessionSampleBudget)).toBe(false);
    expect(isSampleBudgetExhausted(3, limits.sessionSampleBudget)).toBe(true);
    expect(
      resolveBudgetExhaustionReason({
        samplesUsed: 3,
        sampleLimit: limits.sessionSampleBudget,
        tokensUsed: 0,
        tokenLimit: limits.sessionTokenBudget,
      }),
    ).toBe('sample_budget_exhausted');
  });

  it('accumulates provider token usage for session budget accounting', () => {
    expect(
      accumulateSessionTokenUsage(100, {
        inputTokens: 40,
        outputTokens: 20,
        totalTokens: 60,
      }),
    ).toBe(130);
  });

  it('does not charge cached prompt tokens to the rollout budget', () => {
    expect(
      accumulateSessionTokenUsage(100, {
        inputTokens: 100,
        cachedInputTokens: 80,
        outputTokens: 10,
        totalTokens: 110,
      }),
    ).toBe(115);
  });

  it('counts only the weighted delta when turn usage is already cumulative', () => {
    expect(
      accumulateSessionTokenUsage(
        100,
        {
          inputTokens: 100,
          cachedInputTokens: 60,
          outputTokens: 20,
          totalTokens: 120,
        },
        25,
      ),
    ).toBe(105);
  });
});
