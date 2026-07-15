import { z } from 'zod';
import { defaultModelSlugFromEnv } from '../protocol/model-settings';
import { baseUrl } from './responses-wire';

const CHAT_ENDPOINT_TYPES = new Set(['openai', 'anthropic', 'gemini']);

const NON_CHAT_ENDPOINT_TYPES = new Set([
  'image-generation',
  'openai-video',
  'video-generation',
  'audio-generation',
  'text-to-speech',
  'music-generation',
  'transcription',
]);

const OPENAI_CHAT_MODEL_ID_PATTERN =
  /^(?:gpt-(?!image)|openai\/gpt-(?!image)|o\d|chatgpt-)/i;

const NON_CHAT_MODEL_ID_MARKERS = [
  'text-to-speech',
  'transcribe',
  'whisper',
  'embedding',
  'gpt-image',
  'omni-video',
  'dall-e',
  'dalle',
  'sora',
  'flux',
  'stable-diffusion',
  'midjourney',
] as const;

function isOpenAiChatFamilyModelId(modelId: string): boolean {
  return OPENAI_CHAT_MODEL_ID_PATTERN.test(modelId.trim());
}

function isCompressionModelId(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  return id.includes('compact') || id.includes('compressed');
}

function isNonChatModelId(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  if (id.length === 0) {
    return true;
  }
  if (isCompressionModelId(id)) {
    return true;
  }
  if (isOpenAiChatFamilyModelId(id)) {
    return NON_CHAT_MODEL_ID_MARKERS.some((marker) => id.includes(marker));
  }
  if (id.startsWith('elevenlabs/') || id.startsWith('suno_')) {
    return true;
  }
  if (NON_CHAT_MODEL_ID_MARKERS.some((marker) => id.includes(marker))) {
    return true;
  }
  if (
    /_music$/.test(id) ||
    /-music$/.test(id) ||
    /_lyrics$/.test(id) ||
    /-lyrics$/.test(id)
  ) {
    return true;
  }
  if (
    /(?:^|[/_.-])image(?:[/_.-]|$)/.test(id) ||
    /-image(?:-preview)?$/.test(id)
  ) {
    return true;
  }
  if (/(?:^|[/_.-])video(?:[/_.-]|$)/.test(id) || /-video$/.test(id)) {
    return true;
  }
  return false;
}

const UpstreamModelRecordSchema = z.object({
  id: z.string().min(1),
  object: z.string().optional(),
  owned_by: z.string().optional(),
  supported_endpoint_types: z.array(z.string()).optional(),
});

const UpstreamModelsResponseSchema = z.object({
  data: z.array(UpstreamModelRecordSchema).default([]),
});

export type UpstreamModelRecord = z.infer<typeof UpstreamModelRecordSchema>;

export function isSelectableChatModel(model: UpstreamModelRecord): boolean {
  const endpointTypes = model.supported_endpoint_types ?? [];
  if (!endpointTypes.some((type) => CHAT_ENDPOINT_TYPES.has(type))) {
    return false;
  }
  if (endpointTypes.some((type) => NON_CHAT_ENDPOINT_TYPES.has(type))) {
    return false;
  }
  return !isNonChatModelId(model.id);
}

export function sortModelSlugs(
  modelSlugs: string[],
  preferredSlug: string,
): string[] {
  const unique = [
    ...new Set(modelSlugs.map((slug) => slug.trim()).filter(Boolean)),
  ];
  unique.sort((left, right) => left.localeCompare(right));
  if (!unique.includes(preferredSlug)) {
    return [preferredSlug, ...unique];
  }
  return [preferredSlug, ...unique.filter((slug) => slug !== preferredSlug)];
}

export function parseUpstreamModelsResponse(
  payload: unknown,
  preferredSlug: string = defaultModelSlugFromEnv(),
): string[] {
  const parsed = UpstreamModelsResponseSchema.parse(payload);
  const modelSlugs = parsed.data
    .filter(isSelectableChatModel)
    .map((model) => model.id);
  return sortModelSlugs(modelSlugs, preferredSlug);
}

export async function fetchUpstreamModelSlugs(input: {
  apiKey: string;
  baseUrl?: string;
  preferredSlug?: string;
  fetchImpl?: typeof fetch;
}): Promise<string[]> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const resolvedBaseUrl = (input.baseUrl ?? baseUrl()).replace(/\/$/, '');
  const response = await fetchImpl(`${resolvedBaseUrl}/models`, {
    headers: {
      authorization: `Bearer ${input.apiKey}`,
      accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error(
      `Upstream models request failed with ${response.status}: ${(
        await response.text()
      ).slice(0, 500)}`,
    );
  }
  const payload = (await response.json()) as unknown;
  return parseUpstreamModelsResponse(
    payload,
    input.preferredSlug ?? defaultModelSlugFromEnv(),
  );
}
