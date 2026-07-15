import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import {
  BaseAgentRolloutLineSchema,
  readRolloutLines,
  type BaseAgentRolloutLine,
} from './session-rollout';

const DEFAULT_CHUNK_BYTES = 64 * 1024;

export type ModelContextRolloutReadResult = {
  lines: BaseAgentRolloutLine[];
  bounded: boolean;
  bytesRead: number;
};

type ActiveTurnSegment = {
  turnId?: string;
  hasFinished: boolean;
  hasUserTurn: boolean;
  hasTurnContext: boolean;
};

/**
 * Reads a rollout from EOF and stops only after the suffix proves both a valid
 * compaction checkpoint and the context of a completed real user turn.
 * Unsupported legacy/rollback shapes conservatively fall back to full replay.
 */
export function readLatestModelContextRollout(input: {
  rolloutFilePath: string;
  sessionId: string;
  chunkBytes?: number;
}): ModelContextRolloutReadResult {
  if (!existsSync(input.rolloutFilePath)) {
    return { lines: [], bounded: false, bytesRead: 0 };
  }
  const fileSize = statSync(input.rolloutFilePath).size;
  if (fileSize === 0) {
    return { lines: [], bounded: false, bytesRead: 0 };
  }

  const chunkBytes = Math.max(
    1,
    Math.floor(input.chunkBytes ?? DEFAULT_CHUNK_BYTES),
  );
  const scan = new ModelContextRolloutScan(input.sessionId);
  const collectedNewestFirst: BaseAgentRolloutLine[] = [];
  let carry = Buffer.alloc(0);
  let position = fileSize;
  let bytesRead = 0;
  let reachedCutoff = false;
  const file = openSync(input.rolloutFilePath, 'r');

  try {
    while (position > 0 && !reachedCutoff) {
      const start = Math.max(0, position - chunkBytes);
      const buffer = Buffer.allocUnsafe(position - start);
      const count = readSync(file, buffer, 0, buffer.length, start);
      if (count !== buffer.length) {
        scan.requireFullReplay();
      }
      bytesRead += count;
      position = start;

      const combined = Buffer.concat([buffer.subarray(0, count), carry]);
      if (start + count === fileSize && combined.at(-1) !== 0x0a) {
        scan.requireFullReplay();
      }

      const firstNewline = combined.indexOf(0x0a);
      const completeLines =
        start === 0
          ? combined
          : firstNewline === -1
            ? Buffer.alloc(0)
            : combined.subarray(firstNewline + 1);
      carry =
        start === 0
          ? Buffer.alloc(0)
          : firstNewline === -1
            ? combined
            : combined.subarray(0, firstNewline + 1);

      const lineBuffers = newlineTerminatedLines(completeLines);
      for (let index = lineBuffers.length - 1; index >= 0; index -= 1) {
        const lineBuffer = lineBuffers[index];
        if (lineBuffer === undefined) {
          continue;
        }
        const parsed = parseRolloutLine(lineBuffer);
        if (parsed.status === 'ignored') {
          continue;
        }
        if (parsed.status === 'invalid') {
          scan.requireFullReplay();
          continue;
        }
        collectedNewestFirst.push(parsed.line);
        if (scan.push(parsed.line)) {
          reachedCutoff = true;
          break;
        }
      }
    }
  } finally {
    closeSync(file);
  }

  if (!reachedCutoff || scan.mustReplayFully) {
    return {
      lines: readRolloutLines(input.rolloutFilePath),
      bounded: false,
      bytesRead: fileSize,
    };
  }

  return {
    lines: collectedNewestFirst.reverse(),
    bounded: true,
    bytesRead,
  };
}

function newlineTerminatedLines(buffer: Buffer): Buffer[] {
  const lines: Buffer[] = [];
  let start = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    if (buffer[index] !== 0x0a) {
      continue;
    }
    const line = buffer.subarray(start, index);
    if (line.toString('utf8').trim().length > 0) {
      lines.push(line);
    }
    start = index + 1;
  }
  return lines;
}

type ParsedRolloutLine =
  | { status: 'parsed'; line: BaseAgentRolloutLine }
  | { status: 'ignored' }
  | { status: 'invalid' };

function parseRolloutLine(buffer: Buffer): ParsedRolloutLine {
  try {
    const value = JSON.parse(buffer.toString('utf8')) as unknown;
    if (
      value !== null &&
      typeof value === 'object' &&
      'type' in value &&
      value.type === 'artifacts_updated'
    ) {
      return { status: 'ignored' };
    }
    const parsed = BaseAgentRolloutLineSchema.safeParse(value);
    return parsed.success
      ? { status: 'parsed', line: parsed.data }
      : { status: 'invalid' };
  } catch {
    return { status: 'invalid' };
  }
}

class ModelContextRolloutScan {
  private sawCompaction = false;
  private sawCompletedTurnContext = false;
  private activeSegment: ActiveTurnSegment = this.emptySegment();
  mustReplayFully = false;

  constructor(private readonly sessionId: string) {}

  requireFullReplay(): void {
    this.mustReplayFully = true;
  }

  push(line: BaseAgentRolloutLine): boolean {
    if (line.type !== 'rollout_meta' && line.sessionId !== this.sessionId) {
      this.requireFullReplay();
      return false;
    }
    if (this.mustReplayFully) {
      return false;
    }

    switch (line.type) {
      case 'history_compacted':
        if (
          line.replacementHistory === undefined ||
          line.historyVersion === undefined ||
          line.contextWindowId === undefined
        ) {
          this.requireFullReplay();
        } else {
          this.sawCompaction = true;
        }
        break;
      case 'history_replaced':
        this.requireFullReplay();
        break;
      case 'turn_finished':
        this.observeTurnId(line.turnId);
        this.activeSegment.hasFinished = true;
        break;
      case 'turn_context':
        this.observeTurnId(line.turnId);
        this.activeSegment.hasTurnContext = true;
        break;
      case 'canonical_items_appended':
        this.observeTurnId(line.turnId);
        this.activeSegment.hasUserTurn ||= line.items.some(
          (item) =>
            item.itemType === 'user_message' && item.turnId === line.turnId,
        );
        break;
      case 'history_appended':
        this.activeSegment.hasUserTurn ||= line.items.some(
          (item) => item.type === 'message' && item.role === 'user',
        );
        break;
      case 'turn_began':
        this.observeTurnId(line.turnId);
        if (
          this.activeSegment.hasFinished &&
          this.activeSegment.hasUserTurn &&
          this.activeSegment.hasTurnContext
        ) {
          this.sawCompletedTurnContext = true;
        }
        this.activeSegment = this.emptySegment();
        break;
      default:
        break;
    }

    return (
      !this.mustReplayFully &&
      this.sawCompaction &&
      this.sawCompletedTurnContext
    );
  }

  private observeTurnId(turnId: string): void {
    if (
      this.activeSegment.turnId !== undefined &&
      this.activeSegment.turnId !== turnId
    ) {
      this.requireFullReplay();
      return;
    }
    this.activeSegment.turnId = turnId;
  }

  private emptySegment(): ActiveTurnSegment {
    return {
      hasFinished: false,
      hasUserTurn: false,
      hasTurnContext: false,
    };
  }
}
