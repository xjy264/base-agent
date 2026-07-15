import { z } from 'zod';
import type { ArtifactMediaType } from './host-artifact-store';

export type ReviewArtifactSummary = {
  key: string;
  schema: string;
  summary: string;
};

export type ReviewArtifactFilePayload = {
  path: string;
  mediaType: ArtifactMediaType;
  content: string;
};

export type ReviewArtifactPayload = {
  key: string;
  kind: string;
  summary: Record<string, unknown>;
  files: ReviewArtifactFilePayload[];
  sourceToolCallId?: string | undefined;
  sourceDraft?: unknown;
};

export type ProjectedArtifactMetadata = {
  key: string;
  kind: string;
  summary: Record<string, unknown>;
  sourceToolCallId?: string;
  sourceDraftAvailable: boolean;
  files: Array<{
    path: string;
    mediaType: ReviewArtifactFilePayload['mediaType'];
    byteLength: number;
  }>;
  sourceDraft?: unknown;
};

export const ReviewArtifactSummarySchema = z.object({
  key: z.string().min(1),
  schema: z.string().min(1),
  summary: z.string().min(1),
});

export const ReviewArtifactFilePayloadSchema = z
  .object({
    path: z.string().min(1),
    mediaType: z.enum([
      'text/plain',
      'text/markdown',
      'text/csv',
      'text/html',
      'application/json',
      'image/svg+xml',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'application/octet-stream',
    ]),
    content: z.string(),
  })
  .strict();

export const ReviewArtifactPayloadSchema = z
  .object({
    key: z.string().min(1),
    kind: z.string().min(1),
    summary: z.record(z.string(), z.unknown()).default({}),
    files: z.array(ReviewArtifactFilePayloadSchema).default([]),
    sourceToolCallId: z.string().min(1).optional(),
    sourceDraft: z.unknown().optional(),
  })
  .strict();
