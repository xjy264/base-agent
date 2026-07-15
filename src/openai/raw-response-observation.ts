import { createHash } from 'node:crypto';

const MAX_INLINE_STRING_BYTES = 64 * 1024;
const SENSITIVE_KEY =
  /^(authorization|proxy-authorization|cookie|set-cookie|api[-_]?key|access[-_]?token|refresh[-_]?token|signature|secret)$/i;

export function sanitizeRawResponsePayload(value: unknown): unknown {
  return sanitizeValue(value, 0);
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > 24) {
    return '[MAX_DEPTH]';
  }
  if (typeof value === 'string') {
    const byteLength = Buffer.byteLength(value);
    if (byteLength <= MAX_INLINE_STRING_BYTES) {
      return value;
    }
    const digest = createHash('sha256').update(value).digest('hex');
    return {
      contentRef: `sha256:${digest}`,
      byteLength,
      omitted: true,
    };
  }
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeValue(entry, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        SENSITIVE_KEY.test(key)
          ? '[REDACTED]'
          : sanitizeValue(entry, depth + 1),
      ]),
    );
  }
  return value;
}
