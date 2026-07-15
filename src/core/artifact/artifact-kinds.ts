export type ReviewArtifactPackageKind = string;

export function isReviewArtifactPackageKind(
  kind: string,
): kind is ReviewArtifactPackageKind {
  return kind.trim().length > 0;
}

export function isReviewRenderableArtifactKind(kind: string): boolean {
  return isReviewArtifactPackageKind(kind);
}
