import type { ReactModel } from '../protocol/protocol';
import { ResponsesModel } from './responses-model';

export const REACT_MODEL_PROVIDER_ENV = 'BASE_AGENT_MODEL_PROVIDER';

export const REACT_MODEL = Symbol('REACT_MODEL');

export type ModelProviderId = 'responses';

export function normalizeModelProviderId(
  raw: string | undefined,
): ModelProviderId {
  const normalized = (raw ?? 'responses').trim().toLowerCase();
  if (normalized === 'responses' || normalized === 'openai') {
    return 'responses';
  }
  throw new Error(
    `Unsupported BASE_AGENT_MODEL_PROVIDER "${raw ?? ''}". Supported: responses, openai.`,
  );
}

export function modelProviderIdFromEnv(): ModelProviderId {
  return normalizeModelProviderId(process.env[REACT_MODEL_PROVIDER_ENV]);
}

export function createReactModelFromEnv(): ReactModel {
  const providerId = modelProviderIdFromEnv();
  switch (providerId) {
    case 'responses':
      return new ResponsesModel();
    default: {
      const unreachable: never = providerId;
      throw new Error(`Unhandled model provider: ${String(unreachable)}`);
    }
  }
}
