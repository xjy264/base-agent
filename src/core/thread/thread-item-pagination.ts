import {
  threadHistoryItemFromCanonicalItem,
  type ThreadHistoryItem,
  type ThreadHistoryTurn,
} from './thread-history-builder';
import type { CanonicalTurnItem } from '../../protocol/turn-items';

export type ThreadItemPage = {
  items: Array<ThreadHistoryItem & { turnId: string; itemIndex: number }>;
  nextCursor?: string;
  prevCursor?: string;
};

type FlatItem = ThreadHistoryItem & { turnId: string; itemIndex: number };

export type CanonicalCursor = {
  version: 2;
  turnId: string;
  itemId: string;
  canonicalIndex: number;
  sessionId?: string;
};

function flattenTurnItems(turns: ThreadHistoryTurn[]): FlatItem[] {
  return turns.flatMap((turn) =>
    turn.items.map((item, itemIndex) => ({
      ...item,
      turnId: turn.id,
      itemIndex,
    })),
  );
}

function encodeCursor(turnId: string, itemId: string): string {
  return Buffer.from(
    JSON.stringify({ version: 1, turnId, itemId }),
    'utf8',
  ).toString('base64url');
}

export function encodeCanonicalCursor(
  item: CanonicalTurnItem,
  canonicalIndex: number,
  sessionId?: string,
): string {
  return Buffer.from(
    JSON.stringify({
      version: 2,
      turnId: item.turnId,
      itemId: item.itemId,
      canonicalIndex,
      ...(sessionId === undefined ? {} : { sessionId }),
    } satisfies CanonicalCursor),
    'utf8',
  ).toString('base64url');
}

export class ThreadPaginationCursorError extends Error {
  readonly code = 'invalid_cursor';

  constructor() {
    super('Invalid cursor.');
    this.name = 'ThreadPaginationCursorError';
  }
}

function decodeCursor(cursor: string): { turnId: string; itemId: string } {
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as unknown;
    if (
      decoded === null ||
      typeof decoded !== 'object' ||
      !('version' in decoded) ||
      decoded.version !== 1 ||
      !('turnId' in decoded) ||
      typeof decoded.turnId !== 'string' ||
      decoded.turnId.length === 0 ||
      !('itemId' in decoded) ||
      typeof decoded.itemId !== 'string' ||
      decoded.itemId.length === 0
    ) {
      throw new ThreadPaginationCursorError();
    }
    return { turnId: decoded.turnId, itemId: decoded.itemId };
  } catch (error) {
    if (error instanceof ThreadPaginationCursorError) {
      throw error;
    }
    throw new ThreadPaginationCursorError();
  }
}

export function decodeCanonicalCursor(
  cursor: string,
  expectedSessionId?: string,
): CanonicalCursor {
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as unknown;
    if (
      decoded === null ||
      typeof decoded !== 'object' ||
      !('version' in decoded) ||
      decoded.version !== 2 ||
      !('turnId' in decoded) ||
      typeof decoded.turnId !== 'string' ||
      !('itemId' in decoded) ||
      typeof decoded.itemId !== 'string' ||
      !('canonicalIndex' in decoded) ||
      typeof decoded.canonicalIndex !== 'number' ||
      !Number.isInteger(decoded.canonicalIndex) ||
      decoded.canonicalIndex < 0
    ) {
      throw new ThreadPaginationCursorError();
    }
    if (
      'sessionId' in decoded &&
      (typeof decoded.sessionId !== 'string' ||
        decoded.sessionId.length === 0 ||
        (expectedSessionId !== undefined &&
          decoded.sessionId !== expectedSessionId))
    ) {
      throw new ThreadPaginationCursorError();
    }
    return decoded as CanonicalCursor;
  } catch (error) {
    if (error instanceof ThreadPaginationCursorError) {
      throw error;
    }
    throw new ThreadPaginationCursorError();
  }
}

/**
 * Page completed items from the append-only canonical projection. Unlike the
 * legacy fallback, this does not replay events or materialize all turns.
 */
export function paginateCanonicalThreadItems(input: {
  canonicalItems: CanonicalTurnItem[];
  sessionId?: string;
  cursor?: string;
  limit: number;
  direction?: 'forward' | 'backward';
}): ThreadItemPage {
  const direction = input.direction ?? 'forward';
  const pageSize = Number.isFinite(input.limit)
    ? Math.min(200, Math.max(1, Math.trunc(input.limit)))
    : 50;
  let startIndex =
    direction === 'forward'
      ? 0
      : Math.max(0, input.canonicalItems.length - pageSize);
  let endIndex =
    direction === 'forward'
      ? Math.min(input.canonicalItems.length, pageSize)
      : input.canonicalItems.length;
  if (input.cursor !== undefined) {
    const cursor = decodeCanonicalCursor(input.cursor, input.sessionId);
    const anchor = input.canonicalItems[cursor.canonicalIndex];
    if (
      anchor === undefined ||
      anchor.turnId !== cursor.turnId ||
      anchor.itemId !== cursor.itemId
    ) {
      throw new ThreadPaginationCursorError();
    }
    if (direction === 'forward') {
      startIndex = cursor.canonicalIndex + 1;
      endIndex = Math.min(input.canonicalItems.length, startIndex + pageSize);
    } else {
      endIndex = cursor.canonicalIndex;
      startIndex = Math.max(0, endIndex - pageSize);
    }
  }
  const slice = input.canonicalItems.slice(startIndex, endIndex);
  const items = slice.flatMap((item, itemIndex) => {
    const threadItem = threadHistoryItemFromCanonicalItem(item);
    return threadItem === undefined
      ? []
      : [
          {
            ...threadItem,
            turnId: item.turnId,
            itemIndex: startIndex + itemIndex,
          },
        ];
  });
  const page: ThreadItemPage = { items };
  const first = input.canonicalItems[startIndex];
  const last = input.canonicalItems[endIndex - 1];
  if (last !== undefined && endIndex < input.canonicalItems.length) {
    page.nextCursor = encodeCanonicalCursor(
      last,
      endIndex - 1,
      input.sessionId,
    );
  }
  if (first !== undefined && startIndex > 0) {
    page.prevCursor = encodeCanonicalCursor(first, startIndex, input.sessionId);
  }
  return page;
}

export function paginateThreadItems(input: {
  turns: ThreadHistoryTurn[];
  cursor?: string;
  limit: number;
  direction?: 'forward' | 'backward';
}): ThreadItemPage {
  const flat = flattenTurnItems(input.turns);
  const direction = input.direction ?? 'forward';
  const pageSize = Number.isFinite(input.limit)
    ? Math.min(200, Math.max(1, Math.trunc(input.limit)))
    : 50;
  let startIndex =
    direction === 'forward' ? 0 : Math.max(0, flat.length - pageSize);
  let endIndex =
    direction === 'forward' ? Math.min(flat.length, pageSize) : flat.length;
  if (input.cursor !== undefined) {
    const decoded = decodeCursor(input.cursor);
    const anchor = flat.findIndex(
      (item) => item.turnId === decoded.turnId && item.id === decoded.itemId,
    );
    if (anchor === -1) {
      throw new ThreadPaginationCursorError();
    }
    if (direction === 'forward') {
      startIndex = anchor + 1;
      endIndex = Math.min(flat.length, startIndex + pageSize);
    } else {
      endIndex = anchor;
      startIndex = Math.max(0, endIndex - pageSize);
    }
  }
  const slice = flat.slice(startIndex, endIndex);
  const last = slice.at(-1);
  const first = slice[0];
  const page: ThreadItemPage = { items: slice };
  if (last !== undefined && startIndex + slice.length < flat.length) {
    page.nextCursor = encodeCursor(last.turnId, last.id);
  }
  if (first !== undefined && startIndex > 0) {
    page.prevCursor = encodeCursor(first.turnId, first.id);
  }
  return page;
}

export function paginateThreadTurns(input: {
  turns: ThreadHistoryTurn[];
  cursor?: string;
  limit: number;
}): { turns: ThreadHistoryTurn[]; nextCursor?: string } {
  let startIndex = 0;
  if (input.cursor !== undefined) {
    const decoded = decodeCursor(input.cursor);
    const anchor = input.turns.findIndex((turn) => turn.id === decoded.turnId);
    if (anchor === -1) {
      throw new Error('Invalid cursor.');
    }
    startIndex = anchor + 1;
  }
  const slice = input.turns.slice(startIndex, startIndex + input.limit);
  const last = slice.at(-1);
  return {
    turns: slice,
    ...(last === undefined || startIndex + slice.length >= input.turns.length
      ? {}
      : { nextCursor: encodeCursor(last.id, last.id) }),
  };
}
