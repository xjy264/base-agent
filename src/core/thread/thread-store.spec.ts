import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoreThreadStore } from './thread-store';
import {
  CoreSessionStore,
  type CoreSessionSnapshot,
} from '../session/session-store';
import { createEmptySessionSnapshot } from '../session/session-replay-io';
import { createThreadState } from './thread-state';
import {
  createBaseAgentTurnCompletedEvent,
  DEFAULT_APPROVAL_POLICY,
  DEFAULT_PERMISSION_PRESET_ID,
  defaultModelSlugFromEnv,
  defaultReasoningEffortFromEnv,
} from '../../protocol/protocol';
import { appendRolloutLine } from '../session/session-rollout';
import { resolvePerSessionRolloutFilePath } from '../session/session-rollout-paths';

describe('CoreThreadStore', () => {
  it('includes streamSequence on session list summaries', () => {
    const threadStore = new CoreThreadStore();
    const sessionStore = new CoreSessionStore();
    sessionStore.getOrCreateSession('session-seq');
    sessionStore.appendEvents({
      sessionId: 'session-seq',
      events: [
        {
          type: 'turn.started',
          turnId: 'turn-session-seq',
          sessionId: 'session-seq',
        },
      ],
      protocolEvents: [
        {
          format: 'base-agent-event-v1',
          type: 'turn_started',
          source: 'base_agent_runtime',
          sessionId: 'session-seq',
          turnId: 'turn-session-seq',
        },
      ],
    });
    const session = sessionStore.getSession('session-seq');
    expect(session).toBeDefined();

    expect(
      threadStore.listSessions({ sessions: [session!], limit: 25 }).sessions[0]
        ?.streamSequence,
    ).toBe(2);
  });

  it('projects session summaries from replay snapshots and keeps updated ordering', () => {
    const now = sequenceNow([
      '2026-06-28T00:00:00.000Z',
      '2026-06-28T00:01:00.000Z',
      '2026-06-28T00:02:00.000Z',
      '2026-06-28T00:03:00.000Z',
    ]);
    const store = new CoreThreadStore({ now });
    const first = sessionSnapshot({
      sessionId: 'session-old',
      history: [
        {
          type: 'message',
          role: 'user',
          content: 'Create review-only requirements for a USB-C sensor board.',
        },
      ],
      status: 'completed',
    });
    const second = sessionSnapshot({
      sessionId: 'session-new',
      history: [
        {
          type: 'message',
          role: 'user',
          content: '医疗保险为什么会失败？',
        },
      ],
      status: 'failed',
    });

    expect(
      store.listSessions({ sessions: [first], limit: 25 }).sessions,
    ).toEqual([
      expect.objectContaining({
        sessionId: 'session-old',
        title: 'Create review-only requirements for a USB-C sensor board.',
        preview: 'Create review-only requirements for a USB-C sensor board.',
        status: 'completed',
        historyLength: 1,
        protocolEventCount: 1,
        pendingApprovalCount: 0,
        terminalTurn: {
          sessionId: 'session-old',
          turnId: 'turn-session-old',
          status: 'completed',
        },
        createdAt: '2026-06-28T00:00:00.000Z',
        updatedAt: '2026-06-28T00:00:00.000Z',
      }),
    ]);

    const active = sessionSnapshot({
      sessionId: 'session-active',
      history: [
        {
          type: 'message',
          role: 'user',
          content: 'Continue current board review.',
        },
      ],
      status: 'completed',
    });
    active.threadState.activeTurn = {
      sessionId: 'session-active',
      turnId: 'turn-active',
      status: 'in_progress',
      activeItemIds: ['item-active'],
    };

    expect(
      store.listSessions({ sessions: [active], limit: 25 }).sessions[0],
    ).toMatchObject({
      sessionId: 'session-active',
      status: 'running',
      activeTurn: {
        sessionId: 'session-active',
        turnId: 'turn-active',
        status: 'in_progress',
        activeItemIds: ['item-active'],
      },
    });

    expect(
      store
        .listSessions({ sessions: [first, second], limit: 25 })
        .sessions.map((session) => session.sessionId),
    ).toEqual(['session-new', 'session-old']);

    const changedFirst = {
      ...first,
      history: [
        ...first.history,
        {
          type: 'message' as const,
          role: 'assistant' as const,
          content: 'Requirements drafted.',
        },
      ],
    };

    const updated = store.listSessions({
      sessions: [changedFirst, second],
      limit: 25,
    });

    expect(updated.sessions.map((session) => session.sessionId)).toEqual([
      'session-old',
      'session-new',
    ]);
    expect(updated.sessions[0]).toMatchObject({
      sessionId: 'session-old',
      updatedAt: '2026-06-28T00:03:00.000Z',
      historyLength: 2,
    });
  });

  it('reindexes hydrated sessions into sqlite on startup backfill', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-thread-index-'));
    try {
      const indexDbPath = join(dir, 'session-index.sqlite');
      const store = new CoreThreadStore({ indexDbPath });
      const snapshot = sessionSnapshot({
        sessionId: 'session-reindex',
        history: [
          {
            type: 'message',
            role: 'user',
            content: 'Backfill after rollout hydrate',
          },
        ],
        status: 'completed',
      });
      store.reindexSessions([snapshot]);
      const restarted = new CoreThreadStore({ indexDbPath });
      expect(
        restarted
          .listSessions({
            sessions: [snapshot],
            limit: 25,
            search: 'backfill',
          })
          .sessions.map((session) => session.sessionId),
      ).toEqual(['session-reindex']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('materializes canonical items from rollout and resumes them after restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-thread-history-index-'));
    try {
      const indexDbPath = join(dir, 'session-index.sqlite');
      const rolloutSessionsDir = join(dir, 'sessions');
      const sessionId = 'session-materialized';
      const item = {
        itemType: 'model_message' as const,
        itemId: 'assistant-materialized',
        turnId: 'turn-materialized',
        status: 'completed' as const,
        content: 'persisted page',
      };
      appendRolloutLine(
        resolvePerSessionRolloutFilePath(sessionId, rolloutSessionsDir),
        {
          type: 'canonical_items_appended',
          sessionId,
          turnId: item.turnId,
          items: [item],
        },
      );
      const snapshot = sessionSnapshot({
        sessionId,
        history: [],
        status: 'completed',
      });
      snapshot.canonicalTurnItems = [item];

      const store = new CoreThreadStore({
        indexDbPath,
        rolloutSessionsDir,
      });
      store.reindexSessions([snapshot]);
      expect(
        store.listMaterializedCanonicalItemsPage({
          sessionId,
          currentItems: snapshot.canonicalTurnItems,
          limit: 50,
          direction: 'forward',
        })?.items,
      ).toEqual([
        expect.objectContaining({
          id: item.itemId,
          content: item.content,
          itemIndex: 0,
        }),
      ]);

      const restarted = new CoreThreadStore({
        indexDbPath,
        rolloutSessionsDir,
      });
      restarted.reindexSessions([snapshot]);
      expect(
        restarted.listMaterializedCanonicalItemsPage({
          sessionId,
          currentItems: snapshot.canonicalTurnItems,
          limit: 50,
          direction: 'forward',
        })?.items,
      ).toEqual([expect.objectContaining({ id: item.itemId, itemIndex: 0 })]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports cursor pagination, search, archive, and restart persistence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-thread-store-'));
    try {
      const metadataFilePath = join(dir, 'thread-metadata.json');
      const store = new CoreThreadStore({
        metadataFilePath,
        now: sequenceNow([
          '2026-06-28T00:00:00.000Z',
          '2026-06-28T00:01:00.000Z',
          '2026-06-28T00:02:00.000Z',
          '2026-06-28T00:03:00.000Z',
        ]),
      });
      const sessions = [
        sessionSnapshot({
          sessionId: 'session-a',
          history: [
            {
              type: 'message',
              role: 'user',
              content: 'USB-C sensor board',
            },
          ],
          status: 'completed',
        }),
        sessionSnapshot({
          sessionId: 'session-b',
          history: [
            {
              type: 'message',
              role: 'user',
              content: 'Battery powered logger',
            },
          ],
          status: 'blocked',
        }),
        sessionSnapshot({
          sessionId: 'session-c',
          history: [
            {
              type: 'message',
              role: 'user',
              content: 'Medical insurance question',
            },
          ],
          status: 'failed',
        }),
      ];

      const firstPage = store.listSessions({ sessions, limit: 2 });

      expect(firstPage.sessions).toHaveLength(2);
      expect(firstPage.nextCursor).toEqual(expect.any(String));
      expect(firstPage.nextCursor).not.toBe('2');
      expect(
        JSON.parse(
          Buffer.from(firstPage.nextCursor ?? '', 'base64url').toString('utf8'),
        ) as unknown,
      ).toEqual({ offset: 2 });
      expect(
        store.listSessions({
          sessions,
          limit: 2,
          cursor: firstPage.nextCursor,
        }).sessions,
      ).toHaveLength(1);
      expect(
        store
          .listSessions({
            sessions,
            limit: 25,
            search: 'sensor',
          })
          .sessions.map((session) => session.sessionId),
      ).toEqual(['session-a']);

      store.archiveSession('session-a');
      expect(
        store
          .listSessions({ sessions, limit: 25 })
          .sessions.map((session) => session.sessionId),
      ).not.toContain('session-a');
      expect(
        store.listSessions({
          sessions,
          limit: 25,
          archived: true,
        }).sessions,
      ).toEqual([
        expect.objectContaining({
          sessionId: 'session-a',
          archivedAt: '2026-06-28T00:03:00.000Z',
        }),
      ]);

      const restored = new CoreThreadStore({ metadataFilePath });
      expect(
        restored.listSessions({
          sessions,
          limit: 25,
          archived: true,
        }).sessions,
      ).toEqual([
        expect.objectContaining({
          sessionId: 'session-a',
          archivedAt: '2026-06-28T00:03:00.000Z',
        }),
      ]);

      restored.unarchiveSession('session-a');
      expect(
        restored
          .listSessions({ sessions, limit: 25 })
          .sessions.map((session) => session.sessionId),
      ).toContain('session-a');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function sessionSnapshot(input: {
  sessionId: string;
  history: CoreSessionSnapshot['history'];
  status: 'completed' | 'blocked' | 'failed' | 'cancelled';
}): CoreSessionSnapshot {
  const turnId = `turn-${input.sessionId}`;
  const protocolEvents = [
    createBaseAgentTurnCompletedEvent({
      sessionId: input.sessionId,
      turnId,
      status: input.status,
    }),
  ];
  const empty = createEmptySessionSnapshot(input.sessionId);
  return {
    ...empty,
    sessionId: input.sessionId,
    transcriptHistory: input.history,
    history: input.history,
    events: [],
    protocolEvents,
    streamLog: [],
    streamSequence: 0,
    approvedToolApprovals: [],
    deniedToolApprovals: [],
    pendingUserInputs: [],
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    permissionPresetId: DEFAULT_PERMISSION_PRESET_ID,
    modelSlug: defaultModelSlugFromEnv(),
    reasoningEffort: defaultReasoningEffortFromEnv(),
    threadState: {
      ...createThreadState(),
      sessionId: input.sessionId,
      terminalTurn: {
        sessionId: input.sessionId,
        turnId,
        status: input.status,
      },
    },
  };
}

function sequenceNow(values: string[]): () => Date {
  let index = 0;
  return () => new Date(values[Math.min(index++, values.length - 1)] ?? 0);
}
