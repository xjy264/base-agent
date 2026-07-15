function secureRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues !== undefined) {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  // Node fallback for server/runtime tests (avoid top-level node:crypto for workbench).
  const { randomBytes } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- sync Node-only fallback
    require('node:crypto') as typeof import('node:crypto');
  return new Uint8Array(randomBytes(length));
}

/** RFC 9562 UUIDv7 (time-ordered, collision-resistant). */
export function createUuidV7(nowMs: number = Date.now()): string {
  const bytes = secureRandomBytes(16);
  const timestamp = BigInt(Math.trunc(nowMs)) & 0xffff_ffff_ffffn;

  bytes[0] = Number((timestamp >> 40n) & 0xffn);
  bytes[1] = Number((timestamp >> 32n) & 0xffn);
  bytes[2] = Number((timestamp >> 24n) & 0xffn);
  bytes[3] = Number((timestamp >> 16n) & 0xffn);
  bytes[4] = Number((timestamp >> 8n) & 0xffn);
  bytes[5] = Number(timestamp & 0xffn);

  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;

  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isUuidV7(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    id,
  );
}
