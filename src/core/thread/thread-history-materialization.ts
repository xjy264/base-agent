import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { BaseAgentRolloutLineSchema } from '../session/session-rollout';
import type {
  SessionIndexDb,
  ThreadHistoryProjectionLine,
  ThreadHistoryProjectionOperation,
} from './session-index-db';

export function materializeThreadHistoryFromRollout(input: {
  db: SessionIndexDb;
  sessionId: string;
  rolloutFilePath: string;
}): void {
  const state = input.db.readThreadHistoryProjectionState(input.sessionId);
  const startOffset = state?.nextRolloutByteOffset ?? 0;
  if (!existsSync(input.rolloutFilePath)) {
    if (startOffset === 0) {
      return;
    }
    throw new Error('Durable rollout disappeared after thread projection.');
  }
  const fileSize = statSync(input.rolloutFilePath).size;
  if (fileSize < startOffset) {
    throw new Error('Durable rollout shrank before projection.');
  }
  if (fileSize === startOffset) {
    return;
  }
  const suffixLength = fileSize - startOffset;
  const bytes = Buffer.allocUnsafe(suffixLength);
  const fd = openSync(input.rolloutFilePath, 'r');
  try {
    let totalRead = 0;
    while (totalRead < suffixLength) {
      const read = readSync(
        fd,
        bytes,
        totalRead,
        suffixLength - totalRead,
        startOffset + totalRead,
      );
      if (read === 0) {
        break;
      }
      totalRead += read;
    }
    if (totalRead !== suffixLength) {
      throw new Error('Durable rollout changed during projection.');
    }
  } finally {
    closeSync(fd);
  }
  const lastNewline = bytes.lastIndexOf(0x0a);
  if (lastNewline < 0) {
    return;
  }
  const completeBytes = bytes.subarray(0, lastNewline + 1);
  const nextOffset = startOffset + completeBytes.byteLength;
  const lines = parseProjectionLines(
    completeBytes.toString('utf8'),
    input.sessionId,
  );
  input.db.applyThreadHistoryProjection({
    sessionId: input.sessionId,
    startOffset,
    nextOffset,
    lines,
  });
}

function parseProjectionLines(
  text: string,
  sessionId: string,
): ThreadHistoryProjectionLine[] {
  const lines: ThreadHistoryProjectionLine[] = [];
  for (const rawLine of text.split('\n')) {
    if (rawLine.length === 0) {
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(rawLine) as unknown;
    } catch {
      continue;
    }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      continue;
    }
    const record = raw as Record<string, unknown>;
    if (
      typeof record.ordinal !== 'number' ||
      !Number.isSafeInteger(record.ordinal) ||
      record.ordinal < 0
    ) {
      continue;
    }
    const parsed = BaseAgentRolloutLineSchema.safeParse(raw);
    lines.push({
      ordinal: record.ordinal,
      operation: parsed.success
        ? projectionOperation(parsed.data, sessionId)
        : { kind: 'none' },
    });
  }
  return lines;
}

function projectionOperation(
  line: import('../session/session-rollout').BaseAgentRolloutLine,
  sessionId: string,
): ThreadHistoryProjectionOperation {
  if ('sessionId' in line && line.sessionId !== sessionId) {
    throw new Error(
      `Rollout session ${line.sessionId} does not match ${sessionId}.`,
    );
  }
  if (line.type === 'canonical_items_appended') {
    return { kind: 'append', items: line.items };
  }
  if (
    line.type === 'history_replaced' &&
    line.canonicalTurnItems !== undefined
  ) {
    return { kind: 'replace', items: line.canonicalTurnItems };
  }
  return { kind: 'none' };
}
