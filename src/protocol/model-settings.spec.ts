import {
  catalogReasoningEffortOptions,
  defaultModelSlugFromEnv,
  mergeModelTokenUsage,
  normalizeModelSettings,
  resolveModelSettingsForTurn,
} from './model-settings';

describe('model settings', () => {
  it('accumulates cached and reasoning usage across samples', () => {
    expect(
      mergeModelTokenUsage(
        {
          inputTokens: 10,
          cachedInputTokens: 6,
          outputTokens: 5,
          reasoningOutputTokens: 3,
          totalTokens: 15,
        },
        {
          inputTokens: 8,
          cachedInputTokens: 4,
          outputTokens: 7,
          reasoningOutputTokens: 2,
          totalTokens: 15,
        },
      ),
    ).toEqual({
      inputTokens: 18,
      cachedInputTokens: 10,
      outputTokens: 12,
      reasoningOutputTokens: 5,
      totalTokens: 30,
    });
  });

  it('falls back to env defaults when model settings are omitted', () => {
    expect(
      normalizeModelSettings({
        env: {
          BASE_AGENT_OPENAI_MODEL: 'gpt-5.4',
          BASE_AGENT_REASONING_EFFORT: 'high',
        },
      }),
    ).toEqual({
      modelSlug: 'gpt-5.4',
      reasoningEffort: 'high',
    });
  });

  it('prefers turn request overrides over session defaults', () => {
    expect(
      resolveModelSettingsForTurn({
        request: {
          modelSlug: 'o4-mini',
          reasoningEffort: 'low',
        },
        session: {
          modelSlug: 'gpt-5.5',
          reasoningEffort: 'medium',
        },
      }),
    ).toEqual({
      modelSlug: 'o4-mini',
      reasoningEffort: 'low',
    });
  });

  it('exposes reasoning effort options from env defaults', () => {
    expect(
      catalogReasoningEffortOptions({
        BASE_AGENT_REASONING_EFFORT: 'medium',
      }),
    ).toEqual({
      defaultReasoningEffort: 'medium',
      reasoningEfforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
    });
    expect(defaultModelSlugFromEnv({})).toBe('gpt-5.5');
  });
});
