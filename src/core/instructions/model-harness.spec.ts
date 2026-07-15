import {
  getModelHarnessOverlay,
  resolveModelHarnessProfile,
  resolveModelSlugFromEnv,
} from './model-harness';

describe('model harness', () => {
  const originalModel = process.env.BASE_AGENT_OPENAI_MODEL;

  afterEach(() => {
    if (originalModel === undefined) {
      delete process.env.BASE_AGENT_OPENAI_MODEL;
    } else {
      process.env.BASE_AGENT_OPENAI_MODEL = originalModel;
    }
  });

  it('maps codex-like model slugs to the codex harness profile', () => {
    expect(resolveModelHarnessProfile('gpt-5.5')).toBe('codex');
    expect(resolveModelHarnessProfile('gpt-5.4-codex')).toBe('codex');
  });

  it('maps reasoning model slugs to the reasoning harness profile', () => {
    expect(resolveModelHarnessProfile('o3-mini')).toBe('reasoning');
  });

  it('reads the configured model slug from env', () => {
    process.env.BASE_AGENT_OPENAI_MODEL = 'gpt-5.5';
    expect(resolveModelSlugFromEnv()).toBe('gpt-5.5');
  });

  it('returns distinct overlays per profile', () => {
    expect(getModelHarnessOverlay('codex').text).toContain('Parallelize');
    expect(getModelHarnessOverlay('default').text).toContain('pragmatic');
  });
});
