import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CoreSessionSummary } from './thread-store';
import {
  CanonicalTurnItemSchema,
  type CanonicalTurnItem,
} from '../../protocol/turn-items';

export type ThreadHistoryProjectionOperation =
  | { kind: 'none' }
  | { kind: 'append'; items: CanonicalTurnItem[] }
  | { kind: 'replace'; items: CanonicalTurnItem[] };

export type ThreadHistoryProjectionLine = {
  ordinal: number;
  operation: ThreadHistoryProjectionOperation;
};

export type ThreadHistoryProjectionState = {
  nextRolloutByteOffset: number;
  nextRolloutOrdinal: number;
  canonicalFingerprint: string;
};

export type CanonicalThreadItemPageRow = {
  canonicalIndex: number;
  item: CanonicalTurnItem;
};

export type CanonicalThreadItemPage = {
  rows: CanonicalThreadItemPageRow[];
  hasBefore: boolean;
  hasAfter: boolean;
};

export type SessionIndexRow = {
  sessionId: string;
  title: string;
  preview: string;
  status: CoreSessionSummary['status'];
  projectId?: string | undefined;
  projectName?: string | undefined;
  historyLength: number;
  streamSequence: number;
  fingerprint: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | undefined;
};

export class SessionIndexDb {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  upsert(row: SessionIndexRow): void {
    this.db
      .prepare(
        `INSERT INTO session_index (
          session_id, title, preview, status, project_id, project_name,
          history_length, stream_sequence, fingerprint,
          created_at, updated_at, archived_at
        ) VALUES (
          @sessionId, @title, @preview, @status, @projectId, @projectName,
          @historyLength, @streamSequence, @fingerprint,
          @createdAt, @updatedAt, @archivedAt
        )
        ON CONFLICT(session_id) DO UPDATE SET
          title = excluded.title,
          preview = excluded.preview,
          status = excluded.status,
          project_id = excluded.project_id,
          project_name = excluded.project_name,
          history_length = excluded.history_length,
          stream_sequence = excluded.stream_sequence,
          fingerprint = excluded.fingerprint,
          updated_at = excluded.updated_at,
          archived_at = excluded.archived_at`,
      )
      .run({
        sessionId: row.sessionId,
        title: row.title,
        preview: row.preview,
        status: row.status,
        projectId: row.projectId ?? null,
        projectName: row.projectName ?? null,
        historyLength: row.historyLength,
        streamSequence: row.streamSequence,
        fingerprint: row.fingerprint,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        archivedAt: row.archivedAt ?? null,
      });
  }

  readMetadata(
    sessionId: string,
  ):
    | Omit<
        SessionIndexRow,
        | 'title'
        | 'preview'
        | 'status'
        | 'historyLength'
        | 'streamSequence'
        | 'projectId'
        | 'projectName'
      >
    | undefined {
    const row = this.db
      .prepare(
        `SELECT session_id AS sessionId, fingerprint, created_at AS createdAt,
                updated_at AS updatedAt, archived_at AS archivedAt
         FROM session_index WHERE session_id = ?`,
      )
      .get(sessionId) as
      | {
          sessionId: string;
          fingerprint: string;
          createdAt: string;
          updatedAt: string;
          archivedAt: string | null;
        }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    return {
      sessionId: row.sessionId,
      fingerprint: row.fingerprint,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.archivedAt === null ? {} : { archivedAt: row.archivedAt }),
    };
  }

  setArchived(
    sessionId: string,
    archivedAt: string | null,
    updatedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE session_index SET archived_at = ?, updated_at = ? WHERE session_id = ?`,
      )
      .run(archivedAt, updatedAt, sessionId);
  }

  listSessionIds(input: {
    archived: boolean;
    search?: string | undefined;
    sort: 'createdAt' | 'updatedAt';
    direction: 'asc' | 'desc';
    limit: number;
    offset: number;
  }): { sessionIds: string[]; total: number } {
    const conditions: string[] = [];
    const params: Record<string, string | number> = {
      limit: input.limit,
      offset: input.offset,
    };
    if (input.archived) {
      conditions.push('archived_at IS NOT NULL');
    } else {
      conditions.push('archived_at IS NULL');
    }
    const search = input.search?.trim();
    if (search !== undefined && search.length > 0) {
      conditions.push(
        `(lower(title) LIKE @search OR lower(preview) LIKE @search OR lower(project_name) LIKE @search OR lower(session_id) LIKE @search)`,
      );
      params.search = `%${search.toLowerCase()}%`;
    }
    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sortColumn = input.sort === 'createdAt' ? 'created_at' : 'updated_at';
    const direction = input.direction === 'asc' ? 'ASC' : 'DESC';
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM session_index ${where}`)
      .get(params) as { count: number };
    const rows = this.db
      .prepare(
        `SELECT session_id AS sessionId FROM session_index ${where}
         ORDER BY ${sortColumn} ${direction}
         LIMIT @limit OFFSET @offset`,
      )
      .all(params) as Array<{ sessionId: string }>;
    return {
      sessionIds: rows.map((row) => row.sessionId),
      total: totalRow.count,
    };
  }

  importLegacyMetadata(
    sessions: Record<
      string,
      {
        createdAt: string;
        updatedAt: string;
        fingerprint: string;
        archivedAt?: string | undefined;
      }
    >,
  ): void {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO session_index (
        session_id, title, preview, status, history_length, stream_sequence,
        fingerprint, created_at, updated_at, archived_at
      ) VALUES (
        @sessionId, @sessionId, @sessionId, 'idle', 0, 0,
        @fingerprint, @createdAt, @updatedAt, @archivedAt
      )`,
    );
    const tx = this.db.transaction(
      (entries: Array<[string, (typeof sessions)[string]]>) => {
        for (const [sessionId, metadata] of entries) {
          insert.run({
            sessionId,
            fingerprint: metadata.fingerprint,
            createdAt: metadata.createdAt,
            updatedAt: metadata.updatedAt,
            archivedAt: metadata.archivedAt ?? null,
          });
        }
      },
    );
    tx(Object.entries(sessions));
  }

  readThreadHistoryProjectionState(
    sessionId: string,
  ): ThreadHistoryProjectionState | undefined {
    const row = this.db
      .prepare(
        `SELECT next_rollout_byte_offset AS nextRolloutByteOffset,
                next_rollout_ordinal AS nextRolloutOrdinal,
                canonical_fingerprint AS canonicalFingerprint
         FROM thread_history_projection_state
         WHERE session_id = ?`,
      )
      .get(sessionId) as ThreadHistoryProjectionState | undefined;
    return row;
  }

  readCanonicalThreadItems(sessionId: string): CanonicalTurnItem[] {
    const rows = this.db
      .prepare(
        `SELECT item_json AS itemJson
         FROM thread_items
         WHERE session_id = ?
         ORDER BY canonical_index ASC`,
      )
      .all(sessionId) as Array<{ itemJson: string }>;
    return rows.map((row) =>
      CanonicalTurnItemSchema.parse(JSON.parse(row.itemJson) as unknown),
    );
  }

  isCanonicalThreadProjectionCurrent(
    sessionId: string,
    currentItems: CanonicalTurnItem[],
  ): boolean {
    const state = this.readThreadHistoryProjectionState(sessionId);
    if (state === undefined) {
      return false;
    }
    const storedFingerprint =
      state.canonicalFingerprint.length > 0
        ? state.canonicalFingerprint
        : this.refreshCanonicalFingerprint(sessionId);
    return storedFingerprint === canonicalItemsFingerprint(currentItems);
  }

  readCanonicalThreadItemPage(input: {
    sessionId: string;
    limit: number;
    direction: 'forward' | 'backward';
    anchor?: {
      canonicalIndex: number;
      itemId: string;
      turnId: string;
    };
  }): CanonicalThreadItemPage {
    if (
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 200
    ) {
      throw new Error('Page limit must be an integer from 1 to 200.');
    }
    if (input.anchor !== undefined) {
      const anchor = this.db
        .prepare(
          `SELECT item_id AS itemId, turn_id AS turnId
           FROM thread_items
           WHERE session_id = ? AND canonical_index = ?`,
        )
        .get(input.sessionId, input.anchor.canonicalIndex) as
        | { itemId: string; turnId: string }
        | undefined;
      if (
        anchor === undefined ||
        anchor.itemId !== input.anchor.itemId ||
        anchor.turnId !== input.anchor.turnId
      ) {
        throw new Error('Invalid cursor.');
      }
    }
    const comparator = input.direction === 'forward' ? '>' : '<';
    const order = input.direction === 'forward' ? 'ASC' : 'DESC';
    const anchorClause =
      input.anchor === undefined
        ? ''
        : `AND canonical_index ${comparator} @canonicalIndex`;
    const rows = this.db
      .prepare(
        `SELECT canonical_index AS canonicalIndex, item_json AS itemJson
         FROM thread_items
         WHERE session_id = @sessionId ${anchorClause}
         ORDER BY canonical_index ${order}
         LIMIT @limit`,
      )
      .all({
        sessionId: input.sessionId,
        canonicalIndex: input.anchor?.canonicalIndex ?? 0,
        limit: input.limit + 1,
      }) as Array<{ canonicalIndex: number; itemJson: string }>;
    const hasMore = rows.length > input.limit;
    rows.length = Math.min(rows.length, input.limit);
    if (input.direction === 'backward') {
      rows.reverse();
    }
    return {
      rows: rows.map((row) => ({
        canonicalIndex: row.canonicalIndex,
        item: CanonicalTurnItemSchema.parse(
          JSON.parse(row.itemJson) as unknown,
        ),
      })),
      hasBefore:
        input.direction === 'backward' ? hasMore : input.anchor !== undefined,
      hasAfter:
        input.direction === 'forward' ? hasMore : input.anchor !== undefined,
    };
  }

  applyThreadHistoryProjection(input: {
    sessionId: string;
    startOffset: number;
    nextOffset: number;
    lines: ThreadHistoryProjectionLine[];
  }): void {
    assertNonNegativeSafeInteger(input.startOffset, 'rollout byte offset');
    assertNonNegativeSafeInteger(input.nextOffset, 'rollout byte offset');
    if (input.nextOffset < input.startOffset) {
      throw new Error('Durable rollout shrank before projection.');
    }
    const apply = this.db.transaction(() => {
      const state = this.readThreadHistoryProjectionState(input.sessionId);
      const expectedOffset = state?.nextRolloutByteOffset ?? 0;
      let nextOrdinal = state?.nextRolloutOrdinal ?? 0;
      if (expectedOffset !== input.startOffset) {
        throw new Error(
          `Thread history projection for ${input.sessionId} is behind durable rollout.`,
        );
      }
      for (const line of input.lines) {
        assertNonNegativeSafeInteger(line.ordinal, 'rollout ordinal');
        if (line.ordinal !== nextOrdinal) {
          throw new Error(
            `Thread history projection for ${input.sessionId} expected ordinal ${nextOrdinal}, got ${line.ordinal}.`,
          );
        }
        this.applyThreadHistoryOperation(input.sessionId, line.operation);
        nextOrdinal += 1;
      }
      const canonicalFingerprint = this.storedCanonicalFingerprint(
        input.sessionId,
      );
      this.db
        .prepare(
          `INSERT INTO thread_history_projection_state (
             session_id, next_rollout_byte_offset, next_rollout_ordinal,
             canonical_fingerprint
           ) VALUES (?, ?, ?, ?)
           ON CONFLICT(session_id) DO UPDATE SET
             next_rollout_byte_offset = excluded.next_rollout_byte_offset,
             next_rollout_ordinal = excluded.next_rollout_ordinal,
             canonical_fingerprint = excluded.canonical_fingerprint`,
        )
        .run(
          input.sessionId,
          input.nextOffset,
          nextOrdinal,
          canonicalFingerprint,
        );
    });
    apply.immediate();
  }

  private applyThreadHistoryOperation(
    sessionId: string,
    operation: ThreadHistoryProjectionOperation,
  ): void {
    if (operation.kind === 'none') {
      return;
    }
    if (operation.kind === 'replace') {
      this.db
        .prepare('DELETE FROM thread_items WHERE session_id = ?')
        .run(sessionId);
    }
    const nextIndexRow = this.db
      .prepare(
        `SELECT COALESCE(MAX(canonical_index) + 1, 0) AS nextIndex
         FROM thread_items WHERE session_id = ?`,
      )
      .get(sessionId) as { nextIndex: number };
    let nextIndex = nextIndexRow.nextIndex;
    const findExisting = this.db.prepare(
      `SELECT canonical_index AS canonicalIndex
       FROM thread_items WHERE session_id = ? AND item_id = ?`,
    );
    const insert = this.db.prepare(
      `INSERT INTO thread_items (
         session_id, canonical_index, turn_id, item_id, item_json
       ) VALUES (?, ?, ?, ?, ?)`,
    );
    const update = this.db.prepare(
      `UPDATE thread_items
       SET turn_id = ?, item_json = ?
       WHERE session_id = ? AND item_id = ?`,
    );
    for (const rawItem of operation.items) {
      const item = CanonicalTurnItemSchema.parse(rawItem);
      const itemJson = JSON.stringify(item);
      const existing = findExisting.get(sessionId, item.itemId) as
        | { canonicalIndex: number }
        | undefined;
      if (existing === undefined) {
        insert.run(sessionId, nextIndex, item.turnId, item.itemId, itemJson);
        nextIndex += 1;
      } else {
        update.run(item.turnId, itemJson, sessionId, item.itemId);
      }
    }
  }

  private storedCanonicalFingerprint(sessionId: string): string {
    return canonicalItemsFingerprint(this.readCanonicalThreadItems(sessionId));
  }

  private refreshCanonicalFingerprint(sessionId: string): string {
    const fingerprint = this.storedCanonicalFingerprint(sessionId);
    this.db
      .prepare(
        `UPDATE thread_history_projection_state
         SET canonical_fingerprint = ? WHERE session_id = ?`,
      )
      .run(fingerprint, sessionId);
    return fingerprint;
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS session_index (
        session_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        preview TEXT NOT NULL,
        status TEXT NOT NULL,
        project_id TEXT,
        project_name TEXT,
        history_length INTEGER NOT NULL DEFAULT 0,
        stream_sequence INTEGER NOT NULL DEFAULT 0,
        fingerprint TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_session_index_updated ON session_index(updated_at);
      CREATE INDEX IF NOT EXISTS idx_session_index_archived ON session_index(archived_at);
      CREATE TABLE IF NOT EXISTS thread_items (
        session_id TEXT NOT NULL,
        canonical_index INTEGER NOT NULL,
        turn_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        item_json TEXT NOT NULL,
        PRIMARY KEY (session_id, canonical_index),
        UNIQUE (session_id, item_id)
      );
      CREATE INDEX IF NOT EXISTS idx_thread_items_turn ON thread_items(session_id, turn_id);
      CREATE TABLE IF NOT EXISTS thread_history_projection_state (
        session_id TEXT PRIMARY KEY,
        next_rollout_byte_offset INTEGER NOT NULL,
        next_rollout_ordinal INTEGER NOT NULL,
        canonical_fingerprint TEXT NOT NULL DEFAULT ''
      );
    `);
    const projectionColumns = this.db
      .prepare('PRAGMA table_info(thread_history_projection_state)')
      .all() as Array<{ name: string }>;
    if (
      !projectionColumns.some(
        (column) => column.name === 'canonical_fingerprint',
      )
    ) {
      this.db.exec(
        "ALTER TABLE thread_history_projection_state ADD COLUMN canonical_fingerprint TEXT NOT NULL DEFAULT ''",
      );
    }
  }
}

function canonicalItemsFingerprint(items: CanonicalTurnItem[]): string {
  const canonical = items.map((item) => CanonicalTurnItemSchema.parse(item));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function assertNonNegativeSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer.`);
  }
}

export function shouldMigrateLegacyThreadMetadata(input: {
  indexDbPath: string;
  metadataFilePath?: string | undefined;
}): boolean {
  return (
    !existsSync(input.indexDbPath) &&
    input.metadataFilePath !== undefined &&
    existsSync(input.metadataFilePath)
  );
}
