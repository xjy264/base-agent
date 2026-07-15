import {
  fetchUpstreamModelSlugs,
  isSelectableChatModel,
  parseUpstreamModelsResponse,
  sortModelSlugs,
} from './upstream-models';

describe('upstream models', () => {
  it('keeps openai chat models and excludes media-only endpoints', () => {
    expect(
      isSelectableChatModel({
        id: 'gpt-5.5',
        supported_endpoint_types: ['openai'],
      }),
    ).toBe(true);
    expect(
      isSelectableChatModel({
        id: 'agnes-image-2.1-flash',
        supported_endpoint_types: ['image-generation', 'openai'],
      }),
    ).toBe(false);
    expect(
      parseUpstreamModelsResponse({
        data: [
          {
            id: 'gpt-5.5',
            supported_endpoint_types: ['openai'],
          },
          {
            id: 'agnes-image-2.1-flash',
            supported_endpoint_types: ['image-generation', 'openai'],
          },
          {
            id: 'gpt-5.4',
            supported_endpoint_types: ['openai'],
          },
        ],
      }),
    ).toEqual(['gpt-5.5', 'gpt-5.4']);
  });

  it('excludes media models that only advertise the openai endpoint', () => {
    const mediaModels = [
      { id: 'gpt-image-2', supported_endpoint_types: ['openai'] },
      { id: 'openai/gpt-image-2', supported_endpoint_types: ['openai'] },
      {
        id: 'google/gemini-3.1-flash-image-preview',
        supported_endpoint_types: ['openai', 'gemini'],
      },
      { id: 'gemini-omni-video', supported_endpoint_types: ['openai'] },
      {
        id: 'elevenlabs/text-to-speech-flash-v2-5',
        supported_endpoint_types: ['openai'],
      },
      { id: 'suno_music', supported_endpoint_types: ['openai'] },
      { id: 'suno_lyrics', supported_endpoint_types: ['openai'] },
      { id: 'fish-transcribe-1', supported_endpoint_types: ['openai'] },
    ];

    for (const model of mediaModels) {
      expect(isSelectableChatModel(model)).toBe(false);
    }

    expect(
      isSelectableChatModel({
        id: 'google/gemini-2.5-pro',
        supported_endpoint_types: ['gemini', 'openai'],
      }),
    ).toBe(true);
    expect(
      isSelectableChatModel({
        id: 'anthropic/claude-sonnet-4.6',
        supported_endpoint_types: ['anthropic', 'openai'],
      }),
    ).toBe(true);
    expect(
      isSelectableChatModel({
        id: 'openai/gpt-5.5',
        supported_endpoint_types: ['openai'],
      }),
    ).toBe(true);
    expect(
      isSelectableChatModel({
        id: 'gpt-5.3-codex-openai-compact',
        supported_endpoint_types: ['openai'],
      }),
    ).toBe(false);
    expect(
      isSelectableChatModel({
        id: 'gpt-5.5-openai-compact',
        supported_endpoint_types: ['openai'],
      }),
    ).toBe(false);
    expect(
      isSelectableChatModel({
        id: 'o4-mini',
        supported_endpoint_types: ['openai'],
      }),
    ).toBe(true);
  });

  it('puts the preferred model first while preserving sorted remaining ids', () => {
    expect(
      sortModelSlugs(['gpt-5.4', 'gpt-5.5', 'kimi-k2.5'], 'gpt-5.5'),
    ).toEqual(['gpt-5.5', 'gpt-5.4', 'kimi-k2.5']);
  });

  it('fetches model ids from the upstream /v1/models endpoint', async () => {
    const modelSlugs = await fetchUpstreamModelSlugs({
      apiKey: 'test-key',
      baseUrl: 'https://example.test/v1',
      preferredSlug: 'gpt-5.4',
      fetchImpl: async (url, init) => {
        expect(url).toBe('https://example.test/v1/models');
        expect(init?.headers).toMatchObject({
          authorization: 'Bearer test-key',
        });
        return new Response(
          JSON.stringify({
            data: [
              { id: 'gpt-5.5', supported_endpoint_types: ['openai'] },
              { id: 'gpt-5.4', supported_endpoint_types: ['openai'] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    expect(modelSlugs).toEqual(['gpt-5.4', 'gpt-5.5']);
  });
});
