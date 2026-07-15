import {
  createReactModelFromEnv,
  normalizeModelProviderId,
  REACT_MODEL_PROVIDER_ENV,
} from './model-provider';
import { ResponsesModel } from './responses-model';

describe('model-provider', () => {
  const originalProvider = process.env[REACT_MODEL_PROVIDER_ENV];

  afterEach(() => {
    if (originalProvider === undefined) {
      delete process.env[REACT_MODEL_PROVIDER_ENV];
    } else {
      process.env[REACT_MODEL_PROVIDER_ENV] = originalProvider;
    }
  });

  it('normalizes provider aliases to responses', () => {
    expect(normalizeModelProviderId('responses')).toBe('responses');
    expect(normalizeModelProviderId('openai')).toBe('responses');
    expect(normalizeModelProviderId('OPENAI')).toBe('responses');
  });

  it('defaults to responses when env is unset', () => {
    delete process.env[REACT_MODEL_PROVIDER_ENV];
    expect(createReactModelFromEnv()).toBeInstanceOf(ResponsesModel);
  });

  it('throws for unknown provider ids', () => {
    process.env[REACT_MODEL_PROVIDER_ENV] = 'anthropic';
    expect(() => createReactModelFromEnv()).toThrow(
      'Unsupported BASE_AGENT_MODEL_PROVIDER',
    );
  });
});
