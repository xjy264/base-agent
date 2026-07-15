import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionIndexDb } from './session-index-db';
import type { CanonicalTurnItem } from '../../protocol/turn-items';

describe('SessionIndexDb', () => {
  let dir = '';
  let dbPath = '';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'base-agent-session-index-'));
    dbPath = join(dir, 'session-index.sqlite');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('upserts and reads session metadata', () => {
    const db = new SessionIndexDb(dbPath);
    db.upsert({
      sessionId: 'session-a',
      title: 'USB board',
      preview: 'USB board',
      status: 'completed',
      projectName: 'sensor',
      historyLength: 4,
      streamSequence: 2,
      fingerprint: 'fp-1',
      createdAt: '2026-07-04T00:00:00.000Z',
      updatedAt: '2026-07-04T00:01:00.000Z',
    });
    expect(db.readMetadata('session-a')).toMatchObject({
      sessionId: 'session-a',
      fingerprint: 'fp-1',
    });
    db.close();
  });

  it('searches sessions by title and respects archive filter', () => {
    const db = new SessionIndexDb(dbPath);
    db.upsert({
      sessionId: 'active-1',
      title: '医疗保险',
      preview: '医疗保险',
      status: 'idle',
      historyLength: 1,
      streamSequence: 1,
      fingerprint: 'a',
      createdAt: '2026-07-04T00:00:00.000Z',
      updatedAt: '2026-07-04T00:00:00.000Z',
    });
    db.upsert({
      sessionId: 'archived-1',
      title: '医疗保险 archive',
      preview: '医疗保险 archive',
      status: 'completed',
      historyLength: 1,
      streamSequence: 1,
      fingerprint: 'b',
      createdAt: '2026-07-04T00:00:00.000Z',
      updatedAt: '2026-07-04T00:00:00.000Z',
      archivedAt: '2026-07-04T01:00:00.000Z',
    });
    const active = db.listSessionIds({
      archived: false,
      search: '医疗',
      sort: 'updatedAt',
      direction: 'desc',
      limit: 10,
      offset: 0,
    });
    expect(active.sessionIds).toEqual(['active-1']);
    const archived = db.listSessionIds({
      archived: true,
      search: '医疗',
      sort: 'updatedAt',
      direction: 'desc',
      limit: 10,
      offset: 0,
    });
    expect(archived.sessionIds).toEqual(['archived-1']);
    db.close();
  });

  it('commits thread items and rollout checkpoint atomically', () => {
    const db = new SessionIndexDb(dbPath);
    const item = canonicalItem('item-1', 'turn-1', 'first');

    db.applyThreadHistoryProjection({
      sessionId: 'session-history',
      startOffset: 0,
      nextOffset: 128,
      lines: [
        { ordinal: 0, operation: { kind: 'none' } },
        { ordinal: 1, operation: { kind: 'append', items: [item] } },
      ],
    });

    expect(
      db.readThreadHistoryProjectionState('session-history'),
    ).toMatchObject({
      nextRolloutByteOffset: 128,
      nextRolloutOrdinal: 2,
    });
    expect(db.readCanonicalThreadItems('session-history')).toEqual([item]);
    db.close();
  });

  it('rejects stale offsets and ordinal gaps without advancing projection state', () => {
    const db = new SessionIndexDb(dbPath);
    db.applyThreadHistoryProjection({
      sessionId: 'session-history',
      startOffset: 0,
      nextOffset: 64,
      lines: [{ ordinal: 0, operation: { kind: 'none' } }],
    });

    expect(() =>
      db.applyThreadHistoryProjection({
        sessionId: 'session-history',
        startOffset: 0,
        nextOffset: 96,
        lines: [
          {
            ordinal: 2,
            operation: {
              kind: 'append',
              items: [canonicalItem('item-gap', 'turn-gap', 'gap')],
            },
          },
        ],
      }),
    ).toThrow('behind durable rollout');
    expect(
      db.readThreadHistoryProjectionState('session-history'),
    ).toMatchObject({
      nextRolloutByteOffset: 64,
      nextRolloutOrdinal: 1,
    });
    expect(db.readCanonicalThreadItems('session-history')).toEqual([]);
    db.close();
  });

  it('pages canonical items in sqlite with stable forward and backward anchors', () => {
    const db = new SessionIndexDb(dbPath);
    const items = Array.from({ length: 5 }, (_, index) =>
      canonicalItem(`item-${index}`, `turn-${index}`, `content-${index}`),
    );
    db.applyThreadHistoryProjection({
      sessionId: 'session-page',
      startOffset: 0,
      nextOffset: 256,
      lines: [{ ordinal: 0, operation: { kind: 'append', items } }],
    });

    const first = db.readCanonicalThreadItemPage({
      sessionId: 'session-page',
      limit: 2,
      direction: 'forward',
    });
    expect(first).toEqual({
      rows: [
        { canonicalIndex: 0, item: items[0] },
        { canonicalIndex: 1, item: items[1] },
      ],
      hasBefore: false,
      hasAfter: true,
    });

    const second = db.readCanonicalThreadItemPage({
      sessionId: 'session-page',
      limit: 2,
      direction: 'forward',
      anchor: { canonicalIndex: 1, itemId: 'item-1', turnId: 'turn-1' },
    });
    expect(second.rows.map((row) => row.item.itemId)).toEqual([
      'item-2',
      'item-3',
    ]);
    expect(second).toMatchObject({ hasBefore: true, hasAfter: true });

    const latest = db.readCanonicalThreadItemPage({
      sessionId: 'session-page',
      limit: 2,
      direction: 'backward',
    });
    expect(latest.rows.map((row) => row.item.itemId)).toEqual([
      'item-3',
      'item-4',
    ]);
    expect(latest).toMatchObject({ hasBefore: true, hasAfter: false });

    expect(() =>
      db.readCanonicalThreadItemPage({
        sessionId: 'session-page',
        limit: 2,
        direction: 'forward',
        anchor: {
          canonicalIndex: 1,
          itemId: 'wrong-item',
          turnId: 'turn-1',
        },
      }),
    ).toThrow('Invalid cursor');
    db.close();
  });

  it('uses a canonical content fingerprint instead of item count for freshness', () => {
    const db = new SessionIndexDb(dbPath);
    const items = [
      canonicalItem('item-1', 'turn-1', 'current'),
      canonicalItem('item-2', 'turn-2', 'second'),
    ];
    db.applyThreadHistoryProjection({
      sessionId: 'session-fingerprint',
      startOffset: 0,
      nextOffset: 128,
      lines: [{ ordinal: 0, operation: { kind: 'append', items } }],
    });

    expect(
      db.isCanonicalThreadProjectionCurrent('session-fingerprint', items),
    ).toBe(true);
    expect(
      db.isCanonicalThreadProjectionCurrent('session-fingerprint', [
        canonicalItem('item-1', 'turn-1', 'stale'),
        canonicalItem('item-2', 'turn-2', 'second'),
      ]),
    ).toBe(false);
    expect(
      db.isCanonicalThreadProjectionCurrent('session-fingerprint', [
        canonicalItem('other-1', 'turn-1', 'current'),
        canonicalItem('item-2', 'turn-2', 'second'),
      ]),
    ).toBe(false);
    db.close();
  });
});

function canonicalItem(
  itemId: string,
  turnId: string,
  content: string,
): CanonicalTurnItem {
  return {
    itemType: 'model_message',
    itemId,
    turnId,
    status: 'completed',
    content,
  };
}
