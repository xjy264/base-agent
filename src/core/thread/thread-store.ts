import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { artifactSummariesFromHistory } from '../artifact/artifact-projector';
import { readSessionStreamSequence } from '../session/session-event-stream';
import type { CoreSessionSnapshot } from '../session/session-store';
import type { ProjectedThreadState } from './thread-state';
import {
  SessionIndexDb,
  shouldMigrateLegacyThreadMetadata,
} from './session-index-db';
import { materializeThreadHistoryFromRollout } from './thread-history-materialization';
import { resolvePerSessionRolloutFilePath } from '../session/session-rollout-paths';
import type { CanonicalTurnItem } from '../../protocol/turn-items';
import {
  decodeCanonicalCursor,
  encodeCanonicalCursor,
  type ThreadItemPage,
} from './thread-item-pagination';
import { threadHistoryItemFromCanonicalItem } from './thread-history-builder';

export type CoreThreadStoreOptions = {
  metadataFilePath?: string;
  indexDbPath?: string;
  rolloutSessionsDir?: string;
  now?: () => Date;
};

export type SessionListSort = 'createdAt' | 'updatedAt';
export type SessionListDirection = 'asc' | 'desc';

export type CoreSessionSummary = {
  sessionId: string;
  agentId: string;
  projectId?: string;
  projectName?: string;
  projectPath?: string;
  title: string;
  preview: string;
  status: 'idle' | 'running' | 'completed' | 'blocked' | 'failed' | 'cancelled';
  historyLength: number;
  eventCount: number;
  protocolEventCount: number;
  artifactCount: number;
  pendingUserInputCount: number;
  pendingApprovalCount: number;
  streamSequence: number;
  activeTurn?: ProjectedThreadState['activeTurn'];
  activeTurnId?: string;
  terminalTurn?: ProjectedThreadState['terminalTurn'];
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
};

export type CoreSessionListResponse = {
  format: 'base-agent-session-list-v1';
  sessions: CoreSessionSummary[];
  nextCursor?: string;
};

type ThreadMetadata = {
  createdAt: string;
  updatedAt: string;
  fingerprint: string;
  archivedAt?: string | undefined;
};

type PersistedThreadMetadata = {
  format: 'base-agent-thread-metadata-v1';
  sessions: Record<string, ThreadMetadata>;
};

const ThreadMetadataSchema = z.object({
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  fingerprint: z.string(),
  archivedAt: z.string().datetime().optional(),
});

const PersistedThreadMetadataSchema = z.object({
  format: z.literal('base-agent-thread-metadata-v1'),
  sessions: z.record(z.string(), ThreadMetadataSchema),
});

const CursorSchema = z.object({
  offset: z.number().int().min(0),
});

@Injectable()
export class CoreThreadStore {
  private readonly metadata = new Map<string, ThreadMetadata>();
  private readonly indexDb: SessionIndexDb | undefined;
  private readonly now: () => Date;

  constructor(private readonly options: CoreThreadStoreOptions = {}) {
    this.now = options.now ?? (() => new Date());
    if (options.indexDbPath !== undefined) {
      this.indexDb = new SessionIndexDb(options.indexDbPath);
      if (
        shouldMigrateLegacyThreadMetadata({
          indexDbPath: options.indexDbPath,
          metadataFilePath: options.metadataFilePath,
        }) &&
        options.metadataFilePath !== undefined
      ) {
        const parsed = PersistedThreadMetadataSchema.safeParse(
          JSON.parse(readFileSync(options.metadataFilePath, 'utf8')) as unknown,
        );
        if (parsed.success) {
          this.indexDb.importLegacyMetadata(parsed.data.sessions);
        }
      }
    }
    if (
      this.indexDb === undefined &&
      options.metadataFilePath !== undefined &&
      existsSync(options.metadataFilePath)
    ) {
      this.hydrateMetadata(
        JSON.parse(readFileSync(options.metadataFilePath, 'utf8')) as unknown,
      );
    }
  }

  reindexSessions(sessions: CoreSessionSnapshot[]): void {
    for (const session of sessions) {
      this.materializeSessionRollout(session.sessionId);
      this.summaryFromSession(session);
    }
  }

  materializeSessionRollout(
    sessionId: string,
    rolloutFilePath = this.options.rolloutSessionsDir === undefined
      ? undefined
      : resolvePerSessionRolloutFilePath(
          sessionId,
          this.options.rolloutSessionsDir,
        ),
  ): void {
    if (this.indexDb === undefined || rolloutFilePath === undefined) {
      return;
    }
    materializeThreadHistoryFromRollout({
      db: this.indexDb,
      sessionId,
      rolloutFilePath,
    });
  }

  listMaterializedCanonicalItemsPage(input: {
    sessionId: string;
    currentItems: CanonicalTurnItem[];
    cursor?: string;
    limit: number;
    direction: 'forward' | 'backward';
  }): ThreadItemPage | undefined {
    if (
      this.indexDb === undefined ||
      !this.indexDb.isCanonicalThreadProjectionCurrent(
        input.sessionId,
        input.currentItems,
      )
    ) {
      return undefined;
    }
    const cursor =
      input.cursor === undefined
        ? undefined
        : decodeCanonicalCursor(input.cursor, input.sessionId);
    const stored = this.indexDb.readCanonicalThreadItemPage({
      sessionId: input.sessionId,
      limit: input.limit,
      direction: input.direction,
      ...(cursor === undefined
        ? {}
        : {
            anchor: {
              canonicalIndex: cursor.canonicalIndex,
              itemId: cursor.itemId,
              turnId: cursor.turnId,
            },
          }),
    });
    const items = stored.rows.flatMap((row) => {
      const item = threadHistoryItemFromCanonicalItem(row.item);
      return item === undefined
        ? []
        : [
            {
              ...item,
              turnId: row.item.turnId,
              itemIndex: row.canonicalIndex,
            },
          ];
    });
    const first = stored.rows[0];
    const last = stored.rows.at(-1);
    return {
      items,
      ...(stored.hasAfter && last !== undefined
        ? {
            nextCursor: encodeCanonicalCursor(
              last.item,
              last.canonicalIndex,
              input.sessionId,
            ),
          }
        : {}),
      ...(stored.hasBefore && first !== undefined
        ? {
            prevCursor: encodeCanonicalCursor(
              first.item,
              first.canonicalIndex,
              input.sessionId,
            ),
          }
        : {}),
    };
  }

  listSessions(input: {
    sessions: CoreSessionSnapshot[];
    limit?: number | undefined;
    cursor?: string | undefined;
    search?: string | undefined;
    archived?: boolean | undefined;
    sort?: SessionListSort | undefined;
    direction?: SessionListDirection | undefined;
  }): CoreSessionListResponse {
    const summaries = input.sessions.map((session) =>
      this.summaryFromSession(session),
    );
    const archived = input.archived ?? false;
    const search = input.search?.trim().toLowerCase();
    const sort = input.sort ?? 'updatedAt';
    const direction = input.direction ?? 'desc';
    let filtered = summaries.filter((summary) => {
      if (archived) {
        if (summary.archivedAt === undefined) {
          return false;
        }
      } else if (summary.archivedAt !== undefined) {
        return false;
      }
      if (search === undefined || search.length === 0) {
        return true;
      }
      return (
        summary.title.toLowerCase().includes(search) ||
        summary.preview.toLowerCase().includes(search) ||
        summary.projectName?.toLowerCase().includes(search) === true ||
        summary.sessionId.toLowerCase().includes(search)
      );
    });
    if (
      this.indexDb !== undefined &&
      search !== undefined &&
      search.length > 0
    ) {
      const indexed = this.indexDb.listSessionIds({
        archived,
        search,
        sort,
        direction,
        limit: filtered.length,
        offset: 0,
      });
      const order = new Map(
        indexed.sessionIds.map((sessionId, index) => [sessionId, index]),
      );
      filtered = filtered
        .filter((summary) => order.has(summary.sessionId))
        .sort(
          (left, right) =>
            (order.get(left.sessionId) ?? 0) -
            (order.get(right.sessionId) ?? 0),
        );
    }
    filtered.sort((left, right) => {
      const comparison = left[sort].localeCompare(right[sort]);
      return direction === 'asc' ? comparison : -comparison;
    });

    const start = parseCursor(input.cursor);
    const limit = Math.max(1, input.limit ?? 25);
    const page = filtered.slice(start, start + limit);
    const nextOffset = start + limit;
    return {
      format: 'base-agent-session-list-v1',
      sessions: page,
      ...(nextOffset < filtered.length
        ? { nextCursor: encodeCursor(nextOffset) }
        : {}),
    };
  }

  archiveSession(sessionId: string): void {
    const metadata = this.metadataFor(sessionId, '');
    if (metadata.archivedAt === undefined) {
      metadata.archivedAt = this.now().toISOString();
      metadata.updatedAt = metadata.archivedAt;
      this.persistMetadata();
      this.indexDb?.setArchived(
        sessionId,
        metadata.archivedAt,
        metadata.updatedAt,
      );
    }
  }

  unarchiveSession(sessionId: string): void {
    const metadata = this.metadataFor(sessionId, '');
    if (metadata.archivedAt !== undefined) {
      delete metadata.archivedAt;
      metadata.updatedAt = this.now().toISOString();
      this.persistMetadata();
      this.indexDb?.setArchived(sessionId, null, metadata.updatedAt);
    }
  }

  private summaryFromSession(session: CoreSessionSnapshot): CoreSessionSummary {
    const fingerprint = sessionFingerprint(session);
    const metadata = this.metadataFor(session.sessionId, fingerprint);
    if (metadata.fingerprint !== fingerprint) {
      metadata.fingerprint = fingerprint;
      metadata.updatedAt = this.now().toISOString();
      this.persistMetadata();
    }
    const text = firstMessageText(session);
    const summary: CoreSessionSummary = {
      sessionId: session.sessionId,
      agentId: session.agentId,
      ...(session.project === undefined
        ? {}
        : {
            projectId: session.project.projectId,
            projectName: session.project.projectName,
            projectPath: session.project.projectPath,
          }),
      title: text,
      preview: text,
      status: sessionStatus(session),
      historyLength: session.history.length,
      eventCount: session.events.length,
      protocolEventCount: session.protocolEvents.length,
      artifactCount: artifactSummariesFromHistory(
        session.sessionId,
        session.history,
      ).length,
      pendingUserInputCount: session.pendingUserInputs.length,
      pendingApprovalCount: session.threadState.pendingApprovals.length,
      streamSequence: readSessionStreamSequence(session),
      ...(session.threadState.activeTurn === undefined
        ? {}
        : {
            activeTurn: cloneActiveTurn(session.threadState.activeTurn),
            activeTurnId: session.threadState.activeTurn.turnId,
          }),
      ...(session.threadState.terminalTurn === undefined
        ? {}
        : { terminalTurn: { ...session.threadState.terminalTurn } }),
      createdAt: metadata.createdAt,
      updatedAt: metadata.updatedAt,
      ...(metadata.archivedAt === undefined
        ? {}
        : { archivedAt: metadata.archivedAt }),
    };
    this.indexDb?.upsert({
      sessionId: summary.sessionId,
      title: summary.title,
      preview: summary.preview,
      status: summary.status,
      ...(summary.projectId === undefined
        ? {}
        : { projectId: summary.projectId }),
      ...(summary.projectName === undefined
        ? {}
        : { projectName: summary.projectName }),
      historyLength: summary.historyLength,
      streamSequence: summary.streamSequence,
      fingerprint: metadata.fingerprint,
      createdAt: summary.createdAt,
      updatedAt: summary.updatedAt,
      ...(summary.archivedAt === undefined
        ? {}
        : { archivedAt: summary.archivedAt }),
    });
    return summary;
  }

  private metadataFor(sessionId: string, fingerprint: string): ThreadMetadata {
    const indexed = this.indexDb?.readMetadata(sessionId);
    if (indexed !== undefined) {
      return {
        createdAt: indexed.createdAt,
        updatedAt: indexed.updatedAt,
        fingerprint: indexed.fingerprint,
        ...(indexed.archivedAt === undefined
          ? {}
          : { archivedAt: indexed.archivedAt }),
      };
    }
    const existing = this.metadata.get(sessionId);
    if (existing !== undefined) {
      return existing;
    }
    const timestamp = this.now().toISOString();
    const created: ThreadMetadata = {
      createdAt: timestamp,
      updatedAt: timestamp,
      fingerprint,
    };
    this.metadata.set(sessionId, created);
    this.persistMetadata();
    if (this.indexDb !== undefined) {
      this.indexDb.upsert({
        sessionId,
        title: sessionId,
        preview: sessionId,
        status: 'idle',
        historyLength: 0,
        streamSequence: 0,
        fingerprint,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
    return created;
  }

  private hydrateMetadata(input: unknown): void {
    const parsed = PersistedThreadMetadataSchema.safeParse(input);
    if (!parsed.success) {
      return;
    }
    for (const [sessionId, metadata] of Object.entries(parsed.data.sessions)) {
      this.metadata.set(sessionId, metadata);
    }
  }

  private persistMetadata(): void {
    if (this.indexDb !== undefined) {
      return;
    }
    if (this.options.metadataFilePath === undefined) {
      return;
    }
    mkdirSync(dirname(this.options.metadataFilePath), { recursive: true });
    const tempPath = `${this.options.metadataFilePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tempPath, JSON.stringify(this.toJSON()), 'utf8');
    renameSync(tempPath, this.options.metadataFilePath);
  }

  private toJSON(): PersistedThreadMetadata {
    return PersistedThreadMetadataSchema.parse({
      format: 'base-agent-thread-metadata-v1',
      sessions: Object.fromEntries(this.metadata.entries()),
    });
  }
}

function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor.trim().length === 0) {
    return 0;
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as unknown;
    return CursorSchema.parse(decoded).offset;
  } catch {
    return 0;
  }
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset })).toString('base64url');
}

function firstMessageText(session: CoreSessionSnapshot): string {
  const message = session.history.find(
    (item) => item.type === 'message' && item.role !== 'system',
  );
  if (message?.type === 'message') {
    return message.content.trim() || session.sessionId;
  }
  return session.sessionId;
}

function sessionStatus(
  session: CoreSessionSnapshot,
): CoreSessionSummary['status'] {
  if (session.threadState.activeTurn !== undefined) {
    return 'running';
  }
  const terminalStatus = session.threadState.terminalTurn?.status;
  return terminalStatus === 'in_progress'
    ? 'running'
    : (terminalStatus ?? 'idle');
}

function sessionFingerprint(session: CoreSessionSnapshot): string {
  return JSON.stringify({
    history: session.history,
    agentId: session.agentId,
    events: session.events,
    protocolEvents: session.protocolEvents,
    project: session.project,
    pendingUserInputs: session.pendingUserInputs,
    pendingApprovals: session.threadState.pendingApprovals,
    terminalTurn: session.threadState.terminalTurn,
    activeTurn: session.threadState.activeTurn,
  });
}

function cloneActiveTurn(
  activeTurn: NonNullable<ProjectedThreadState['activeTurn']>,
): NonNullable<ProjectedThreadState['activeTurn']> {
  return {
    ...activeTurn,
    ...(activeTurn.activeItemIds === undefined
      ? {}
      : { activeItemIds: [...activeTurn.activeItemIds] }),
  };
}
