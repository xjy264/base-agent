import type { ArtifactMediaType } from './host-artifact-store';

const HOST_ARTIFACT_MEDIA_TYPES = new Set<ArtifactMediaType>([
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
]);

export function isHostArtifactMediaType(
  value: unknown,
): value is ArtifactMediaType {
  return (
    typeof value === 'string' &&
    HOST_ARTIFACT_MEDIA_TYPES.has(value as ArtifactMediaType)
  );
}

export function mediaTypeForArtifactPath(path: string): ArtifactMediaType {
  const lower = path.toLowerCase();
  if (lower.endsWith('.connections.json')) {
    return 'application/json';
  }
  if (lower.endsWith('.json')) {
    return 'application/json';
  }
  if (lower.endsWith('.md')) {
    return 'text/markdown';
  }
  if (lower.endsWith('.csv')) {
    return 'text/csv';
  }
  if (lower.endsWith('.html')) {
    return 'text/html';
  }
  if (lower.endsWith('.svg')) {
    return 'image/svg+xml';
  }
  if (lower.endsWith('.png')) {
    return 'image/png';
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lower.endsWith('.webp')) {
    return 'image/webp';
  }
  if (lower.endsWith('.gif')) {
    return 'image/gif';
  }
  return 'text/plain';
}
