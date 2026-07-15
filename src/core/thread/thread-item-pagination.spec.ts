import {
  paginateCanonicalThreadItems,
  paginateThreadItems,
} from './thread-item-pagination';
import type { ThreadHistoryTurn } from './thread-history-builder';

describe('thread item pagination', () => {
  it('pages append-only canonical items backward without rebuilding turns', () => {
    const canonicalItems = Array.from({ length: 205 }, (_, index) => ({
      itemType: 'model_message' as const,
      itemId: `item-${index + 1}`,
      turnId: `turn-${Math.floor(index / 2) + 1}`,
      status: 'completed' as const,
      content: `message ${index + 1}`,
    }));

    const newest = paginateCanonicalThreadItems({
      canonicalItems,
      limit: 100,
      direction: 'backward',
    });

    expect(newest.items.map((item) => item.id)).toEqual(
      Array.from({ length: 100 }, (_, index) => `item-${106 + index}`),
    );
    expect(newest.prevCursor).toBeDefined();

    const older = paginateCanonicalThreadItems({
      canonicalItems,
      limit: 100,
      direction: 'backward',
      ...(newest.prevCursor === undefined ? {} : { cursor: newest.prevCursor }),
    });

    expect(older.items.map((item) => item.id)).toEqual(
      Array.from({ length: 100 }, (_, index) => `item-${6 + index}`),
    );
    expect(older.prevCursor).toBeDefined();
  });

  const turns: ThreadHistoryTurn[] = [
    {
      id: 'turn-1',
      items: [
        { kind: 'user_message', id: 'u1', content: 'one' },
        { kind: 'assistant_message', id: 'a1', content: 'two' },
      ],
    },
    {
      id: 'turn-2',
      items: [{ kind: 'user_message', id: 'u2', content: 'three' }],
    },
  ];

  it('returns forward pages without gaps or duplicates', () => {
    const first = paginateThreadItems({ turns, limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeDefined();

    const second = paginateThreadItems({
      turns,
      limit: 2,
      ...(first.nextCursor === undefined ? {} : { cursor: first.nextCursor }),
    });
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.id).toBe('u2');
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual([
      'u1',
      'a1',
      'u2',
    ]);
  });

  it('rejects invalid cursors', () => {
    expect(() =>
      paginateThreadItems({ turns, limit: 2, cursor: 'not-valid' }),
    ).toThrow('Invalid cursor.');
  });

  it('returns backward pages without gaps or duplicates', () => {
    const last = paginateThreadItems({
      turns,
      limit: 2,
      direction: 'backward',
    });
    expect(last.items.map((item) => item.id)).toEqual(['a1', 'u2']);
    expect(last.prevCursor).toBeDefined();

    const previous = paginateThreadItems({
      turns,
      limit: 2,
      direction: 'backward',
      ...(last.prevCursor === undefined ? {} : { cursor: last.prevCursor }),
    });
    expect(previous.items.map((item) => item.id)).toEqual(['u1']);
    expect([...previous.items, ...last.items].map((item) => item.id)).toEqual([
      'u1',
      'a1',
      'u2',
    ]);
  });

  it('anchors cursors to stable item ids when earlier items are inserted', () => {
    const first = paginateThreadItems({ turns, limit: 1 });
    const updatedTurns: ThreadHistoryTurn[] = [
      {
        id: 'turn-1',
        items: [
          { kind: 'user_message', id: 'inserted', content: 'new' },
          ...turns[0]!.items,
        ],
      },
      turns[1]!,
    ];
    const second = paginateThreadItems({
      turns: updatedTurns,
      limit: 2,
      ...(first.nextCursor === undefined ? {} : { cursor: first.nextCursor }),
    });
    expect(second.items.map((item) => item.id)).toEqual(['a1', 'u2']);
  });
});
