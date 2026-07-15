import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolvePerSessionRolloutFilePath,
  resolveSessionRolloutSessionsDir,
} from './session-rollout-paths';
import { SessionRolloutWriter } from './rollout-writer';
import {
  createBaseAgentHistoryCompactedEvent,
  createBaseAgentTurnCompletedEvent,
  createBaseAgentTurnTokenUsageEvent,
  defaultModelSlugFromEnv,
  defaultReasoningEffortFromEnv,
} from '../../protocol/protocol';
import { CoreSessionStore } from './session-store';
import {
  appendRolloutLine,
  readRolloutLines,
  readRolloutLinesWithDiagnostics,
  reconstructReplayFromRollout,
  streamAppendBatchesFromRolloutLines,
  type BaseAgentRolloutLine,
} from './session-rollout';
import {
  listSessionStreamEntriesAfter,
  readSessionStreamSequence,
} from './session-event-stream';

describe('session-rollout', () => {
  it('keeps per-session rollout paths inside the sessions directory', () => {
    const sessionsDir = join(tmpdir(), 'base-agent-rollout-paths', 'sessions');

    expect(() =>
      resolvePerSessionRolloutFilePath('../outside', sessionsDir),
    ).toThrow('Invalid session id');
    expect(resolvePerSessionRolloutFilePath('session-safe', sessionsDir)).toBe(
      join(sessionsDir, 'session-safe.jsonl'),
    );
  });

  it('reconstructs replay state from append-only rollout lines', () => {
    const replay = reconstructReplayFromRollout([
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-1' },
      {
        type: 'history_appended',
        sessionId: 'session-1',
        items: [{ type: 'message', role: 'user', content: 'hello' }],
      },
      {
        type: 'events_appended',
        sessionId: 'session-1',
        events: [
          {
            type: 'turn.completed',
            sessionId: 'session-1',
            turnId: 'turn-1',
            status: 'completed',
          },
        ],
        protocolEvents: [
          createBaseAgentTurnCompletedEvent({
            sessionId: 'session-1',
            turnId: 'turn-1',
            status: 'completed',
          }),
        ],
      },
    ]);

    expect(replay).toEqual({
      format: 'base-agent-session-replay-v1',
      sessions: [
        {
          sessionId: 'session-1',
          agentId: 'general',
          transcriptHistory: [
            { type: 'message', role: 'user', content: 'hello' },
          ],
          history: [{ type: 'message', role: 'user', content: 'hello' }],
          events: [
            {
              type: 'turn.completed',
              sessionId: 'session-1',
              turnId: 'turn-1',
              status: 'completed',
            },
          ],
          protocolEvents: [
            createBaseAgentTurnCompletedEvent({
              sessionId: 'session-1',
              turnId: 'turn-1',
              status: 'completed',
            }),
          ],
          streamLog: [],
          streamSequence: 0,
          approvedToolApprovals: [],
          deniedToolApprovals: [],
          pendingUserInputs: [],
          canonicalTurnItems: [],
          approvalPolicy: 'on-request',
          permissionPresetId: 'auto',
          modelSlug: defaultModelSlugFromEnv(),
          reasoningEffort: defaultReasoningEffortFromEnv(),
          sessionSamplesUsed: 0,
          sessionTokensUsed: 0,
        },
      ],
    });
  });

  it('reconstructs active context-window usage from rollout lines', () => {
    const replay = reconstructReplayFromRollout([
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-context-window' },
      {
        type: 'context_window_usage_updated',
        sessionId: 'session-context-window',
        usage: { inputTokens: 120, outputTokens: 8, totalTokens: 128 },
      },
    ]);

    expect(replay.sessions[0]).toMatchObject({
      sessionId: 'session-context-window',
      contextWindowUsage: {
        inputTokens: 120,
        outputTokens: 8,
        totalTokens: 128,
      },
    });
  });

  it('recalculates legacy raw session budgets with cached-input weighting', () => {
    const replay = reconstructReplayFromRollout([
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-legacy-budget' },
      {
        type: 'events_appended',
        sessionId: 'session-legacy-budget',
        events: [],
        protocolEvents: [
          createBaseAgentTurnTokenUsageEvent({
            sessionId: 'session-legacy-budget',
            turnId: 'turn-1',
            usage: {
              inputTokens: 100,
              cachedInputTokens: 80,
              outputTokens: 10,
              totalTokens: 110,
            },
            turnUsage: {
              inputTokens: 100,
              cachedInputTokens: 80,
              outputTokens: 10,
              totalTokens: 110,
            },
          }),
        ],
      },
      {
        type: 'session_budget_updated',
        sessionId: 'session-legacy-budget',
        samples: 1,
        tokens: 110,
      },
    ]);

    expect(replay.sessions[0]).toMatchObject({
      sessionSamplesUsed: 1,
      sessionTokensUsed: 15,
    });
  });

  it('round-trips canonical completed items without lifecycle delta events', () => {
    const canonicalTurnItems = [
      {
        itemType: 'user_message' as const,
        itemId: 'msg-user',
        turnId: 'turn-1',
        status: 'completed' as const,
        content: 'hello',
      },
      {
        itemType: 'reasoning' as const,
        itemId: 'reasoning-1',
        turnId: 'turn-1',
        status: 'completed' as const,
        content: 'inspect first',
      },
      {
        itemType: 'model_message' as const,
        itemId: 'msg-assistant',
        turnId: 'turn-1',
        status: 'completed' as const,
        content: 'done',
      },
    ];
    const replay = reconstructReplayFromRollout([
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-canonical' },
      {
        type: 'canonical_items_appended',
        sessionId: 'session-canonical',
        turnId: 'turn-1',
        items: canonicalTurnItems,
      },
    ]);

    expect(replay.sessions[0]?.canonicalTurnItems).toEqual(canonicalTurnItems);
  });

  it('accepts legacy session_settings_updated rollout lines without model fields', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-rollout-legacy-'));
    const rolloutFilePath = join(dir, 'session-rollout.jsonl');
    try {
      const legacyLines = [
        { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
        { type: 'session_opened', sessionId: 'session-legacy' },
        {
          type: 'session_settings_updated',
          sessionId: 'session-legacy',
          approvalPolicy: 'on-request',
          permissionPresetId: 'auto',
        },
        {
          type: 'events_appended',
          sessionId: 'session-legacy',
          events: [],
          protocolEvents: [
            {
              format: 'base-agent-event-v1',
              type: 'session_settings_updated',
              source: 'base_agent_runtime',
              sessionId: 'session-legacy',
              approvalPolicy: 'on-request',
              permissionPresetId: 'auto',
            },
          ],
        },
      ] satisfies import('./session-rollout').BaseAgentRolloutLine[];

      for (const line of legacyLines) {
        appendRolloutLine(rolloutFilePath, line);
      }

      const lines = readRolloutLines(rolloutFilePath);
      const replay = reconstructReplayFromRollout(lines);

      expect(replay.sessions[0]?.approvalPolicy).toBe('on-request');
      expect(replay.sessions[0]?.permissionPresetId).toBe('auto');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reconstructs the latest world-state baseline from full and patch lines', () => {
    const replay = reconstructReplayFromRollout([
      {
        type: 'session_opened',
        sessionId: 'session-world-state',
      },
      {
        type: 'world_state_full',
        sessionId: 'session-world-state',
        state: {
          format: 'base-agent-world-state-v1',
          sections: [
            { id: 'project_instructions', content: 'v1' },
            { id: 'permissions', content: 'p1' },
          ],
        },
      },
      {
        type: 'world_state_patch',
        sessionId: 'session-world-state',
        patch: { project_instructions: 'v2' },
      },
    ]);

    expect(replay.sessions[0]?.worldStateBaseline).toEqual({
      format: 'base-agent-world-state-v1',
      sections: [
        { id: 'project_instructions', content: 'v2' },
        { id: 'permissions', content: 'p1' },
      ],
    });
  });

  it('preserves append-only transcript across history_compacted checkpoints', () => {
    const replay = reconstructReplayFromRollout([
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-compact' },
      {
        type: 'history_appended',
        sessionId: 'session-compact',
        items: [{ type: 'message', role: 'user', content: 'old-user' }],
      },
      {
        type: 'history_appended',
        sessionId: 'session-compact',
        items: [
          { type: 'message', role: 'assistant', content: 'old-assistant' },
        ],
      },
      {
        type: 'history_compacted',
        sessionId: 'session-compact',
        audit: {
          omittedItemCount: 2,
          truncatedOutputCount: 1,
          retainedItemCount: 2,
        },
        replacementHistory: [
          { type: 'message', role: 'user', content: 'recent' },
          { type: 'message', role: 'assistant', content: 'answer' },
        ],
        history: [
          { type: 'message', role: 'user', content: 'recent' },
          { type: 'message', role: 'assistant', content: 'answer' },
        ],
      },
      {
        type: 'history_appended',
        sessionId: 'session-compact',
        items: [{ type: 'message', role: 'user', content: 'new-user' }],
      },
    ]);

    expect(replay.sessions[0]?.transcriptHistory).toEqual([
      { type: 'message', role: 'user', content: 'old-user' },
      { type: 'message', role: 'assistant', content: 'old-assistant' },
      { type: 'message', role: 'user', content: 'new-user' },
    ]);
    expect(replay.sessions[0]?.history).toEqual([
      { type: 'message', role: 'user', content: 'recent' },
      { type: 'message', role: 'assistant', content: 'answer' },
      { type: 'message', role: 'user', content: 'new-user' },
    ]);
  });

  it('reconstructs history compaction audit events from rollout lines', () => {
    const replay = reconstructReplayFromRollout([
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-compact' },
      {
        type: 'history_compacted',
        sessionId: 'session-compact',
        audit: {
          omittedItemCount: 2,
          truncatedOutputCount: 1,
          retainedItemCount: 3,
        },
        history: [
          {
            type: 'message',
            role: 'system',
            content: 'Stored history compacted.',
          },
          { type: 'message', role: 'user', content: 'recent' },
          { type: 'message', role: 'assistant', content: 'answer' },
        ],
      },
    ]);

    expect(replay.sessions[0]?.protocolEvents).toEqual([
      createBaseAgentHistoryCompactedEvent({
        sessionId: 'session-compact',
        omittedItemCount: 2,
        truncatedOutputCount: 1,
        retainedItemCount: 3,
      }),
    ]);
  });

  it('includes history_compacted rollout lines in stream rebuild batches', () => {
    const lines = [
      { type: 'rollout_meta', format: 'base-agent-rollout-v1' },
      { type: 'session_opened', sessionId: 'session-rollout-stream' },
      {
        type: 'events_appended',
        sessionId: 'session-rollout-stream',
        events: [],
        protocolEvents: [
          {
            format: 'base-agent-event-v1',
            type: 'turn_started',
            source: 'base_agent_runtime',
            sessionId: 'session-rollout-stream',
            turnId: 'turn-1',
          },
        ],
      },
      {
        type: 'history_compacted',
        sessionId: 'session-rollout-stream',
        audit: {
          omittedItemCount: 1,
          truncatedOutputCount: 0,
          retainedItemCount: 2,
        },
        history: [
          { type: 'message', role: 'user', content: 'u' },
          { type: 'message', role: 'assistant', content: 'a' },
        ],
      },
    ] as import('./session-rollout').BaseAgentRolloutLine[];

    const batches = streamAppendBatchesFromRolloutLines(lines);
    expect(batches.get('session-rollout-stream')).toEqual([
      {
        events: [],
        protocolEvents: [
          expect.objectContaining({
            type: 'turn_started',
            turnId: 'turn-1',
          }),
        ],
      },
      {
        events: [],
        protocolEvents: [
          expect.objectContaining({
            type: 'history_compacted',
            omittedItemCount: 1,
          }),
        ],
      },
    ]);

    const store = CoreSessionStore.fromReplay(
      reconstructReplayFromRollout(lines),
      {
        rolloutStreamBatches: batches,
      },
    );
    const session = store.getSession('session-rollout-stream');
    expect(session).toBeDefined();
    expect(readSessionStreamSequence(session!)).toBe(2);
    expect(
      listSessionStreamEntriesAfter(session!, 0).map((e) => e.eventType),
    ).toEqual(['turn_started', 'history_compacted']);
  });

  it('skips malformed rollout lines without losing valid history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-rollout-malformed-'));
    const rolloutFilePath = join(dir, 'session-a.jsonl');
    try {
      appendRolloutLine(rolloutFilePath, {
        type: 'session_opened',
        sessionId: 'session-a',
      });
      appendRolloutLine(rolloutFilePath, {
        type: 'history_appended',
        sessionId: 'session-a',
        items: [{ type: 'message', role: 'user', content: 'valid' }],
      });
      appendFileSync(rolloutFilePath, '{not-json}\n', 'utf8');
      appendRolloutLine(rolloutFilePath, {
        type: 'history_appended',
        sessionId: 'session-a',
        items: [{ type: 'message', role: 'assistant', content: 'still valid' }],
      });

      const readResult = readRolloutLinesWithDiagnostics(rolloutFilePath);
      expect(readResult.parseFailureCount).toBe(1);
      const replay = reconstructReplayFromRollout(readResult.lines);
      expect(replay.sessions[0]?.history).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reconstructs non-empty history for the latest persisted session rollout', () => {
    const sessionsDir = resolveSessionRolloutSessionsDir();
    if (!existsSync(sessionsDir)) {
      return;
    }

    const rolloutLines = readdirSync(sessionsDir)
      .filter((entry) => entry.endsWith('.jsonl'))
      .flatMap((entry) => readRolloutLines(join(sessionsDir, entry)));
    if (rolloutLines.length === 0) {
      return;
    }

    const replay = reconstructReplayFromRollout(rolloutLines);
    const latest = [...replay.sessions]
      .reverse()
      .find((session) => session.history.length > 0);
    if (latest === undefined) {
      return;
    }

    expect(latest.history.some((item) => item.type === 'message')).toBe(true);
  });

  it('appends rollout lines without rewriting prior content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-rollout-'));
    const rolloutFilePath = join(dir, 'session-rollout.jsonl');
    try {
      appendRolloutLine(rolloutFilePath, {
        type: 'rollout_meta',
        format: 'base-agent-rollout-v1',
      });
      const afterMeta = readFileSync(rolloutFilePath, 'utf8');
      appendRolloutLine(rolloutFilePath, {
        type: 'session_opened',
        sessionId: 'session-1',
      });
      appendRolloutLine(rolloutFilePath, {
        type: 'history_appended',
        sessionId: 'session-1',
        items: [{ type: 'message', role: 'user', content: 'persist me' }],
      });

      const content = readFileSync(rolloutFilePath, 'utf8');
      expect(content.startsWith(afterMeta)).toBe(true);
      expect(readRolloutLines(rolloutFilePath)).toHaveLength(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CoreSessionStore rollout persistence', () => {
  it('persists ordered relay records and pages older entries after live-tail truncation', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-relay-tail-'));
    const rolloutSessionsDir = join(dir, 'sessions');
    try {
      const store = new CoreSessionStore({
        rolloutSessionsDir,
        maxStreamEntries: 2,
      });
      for (const turnId of ['turn-1', 'turn-2', 'turn-3']) {
        store.appendEvents({
          sessionId: 'session-relay-tail',
          events: [],
          protocolEvents: [
            createBaseAgentTurnCompletedEvent({
              sessionId: 'session-relay-tail',
              turnId,
              status: 'completed',
            }),
          ],
        });
      }

      const rolloutFilePath = resolvePerSessionRolloutFilePath(
        'session-relay-tail',
        rolloutSessionsDir,
      );
      const lines = readRolloutLines(rolloutFilePath);
      expect(lines.filter((line) => line.type === 'events_appended')).toEqual(
        [],
      );
      expect(lines.filter((line) => line.type === 'relay_event')).toHaveLength(
        3,
      );
      expect(
        store
          .getSession('session-relay-tail')
          ?.streamLog.map((entry) => entry.streamSequence),
      ).toEqual([2, 3]);

      const page = store.listRelayEntriesAfter('session-relay-tail', 0);
      expect(page.entries.map((entry) => entry.streamSequence)).toEqual([
        1, 2, 3,
      ]);
      expect(page.entries.map((entry) => entry.turnId)).toEqual([
        'turn-1',
        'turn-2',
        'turn-3',
      ]);

      const restored = new CoreSessionStore({
        rolloutSessionsDir,
        maxStreamEntries: 2,
      });
      expect(
        restored
          .listRelayEntriesAfter('session-relay-tail', 0)
          .entries.map((entry) => ({
            streamSequence: entry.streamSequence,
            recordedAt: entry.recordedAt,
            turnId: entry.turnId,
          })),
      ).toEqual(
        page.entries.map((entry) => ({
          streamSequence: entry.streamSequence,
          recordedAt: entry.recordedAt,
          turnId: entry.turnId,
        })),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('restores canonical completed items committed before auto compaction', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-rollout-compact-tail-'));
    const rolloutSessionsDir = join(dir, 'sessions');
    try {
      const store = new CoreSessionStore({ rolloutSessionsDir });
      store.appendCompletedTurnItems({
        sessionId: 'session-compact-tail',
        turnId: 'turn-compact-tail',
        items: [
          { type: 'message', id: 'user-1', role: 'user', content: 'inspect' },
          {
            type: 'function_call',
            id: 'call-item-1',
            callId: 'call-1',
            name: 'list_agent_skills',
            arguments: {},
          },
          {
            type: 'function_call_output',
            id: 'result-item-1',
            callId: 'call-1',
            name: 'list_agent_skills',
            output: '{"skills":[]}',
            status: 'observed',
          },
        ],
      });
      store.replaceHistoryForAutoCompact({
        sessionId: 'session-compact-tail',
        history: [
          {
            type: 'message',
            role: 'user',
            content: 'Compacted handoff summary.',
          },
        ],
        omittedItemCount: 2,
        activeTurnTail: [],
      });

      const restored = new CoreSessionStore({ rolloutSessionsDir });
      expect(
        restored
          .getSession('session-compact-tail')
          ?.canonicalTurnItems.map((item) => item.itemType),
      ).toEqual(['user_message', 'tool_call', 'tool_result']);
      expect(
        restored
          .getSession('session-compact-tail')
          ?.transcriptHistory.map((item) => item.type),
      ).toEqual(['message', 'function_call', 'function_call_output']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists effective turn context and restores compaction window identity', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-turn-context-rollout-'));
    const rolloutSessionsDir = join(dir, 'sessions');
    try {
      const store = new CoreSessionStore({ rolloutSessionsDir });
      store.getOrCreateSession('session-turn-context');
      store.updateSessionSettings({
        sessionId: 'session-turn-context',
        approvalPolicy: 'never',
        permissionPresetId: 'full-access',
        modelSlug: 'gpt-5.5',
        reasoningEffort: 'high',
      });
      expect(
        store.tryBeginTurn('session-turn-context', 'turn-context-1'),
      ).toEqual({ status: 'started' });
      store.finishTurn('session-turn-context', 'turn-context-1');
      store.replaceHistoryForAutoCompact({
        sessionId: 'session-turn-context',
        history: [
          { type: 'message', role: 'user', content: 'compacted context' },
        ],
        omittedItemCount: 1,
      });
      const before = store.getSession('session-turn-context');
      const lines = readRolloutLines(
        resolvePerSessionRolloutFilePath(
          'session-turn-context',
          rolloutSessionsDir,
        ),
      );

      expect(lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'turn_context',
            sessionId: 'session-turn-context',
            turnId: 'turn-context-1',
            modelSlug: 'gpt-5.5',
            reasoningEffort: 'high',
            contextWindowId: expect.any(String),
          }),
          expect.objectContaining({
            type: 'history_compacted',
            historyVersion: before?.historyVersion,
            contextWindowId: before?.contextWindowId,
            previousContextWindowId: before?.previousContextWindowId,
          }),
        ]),
      );

      const restored = new CoreSessionStore({ rolloutSessionsDir }).getSession(
        'session-turn-context',
      );
      expect(restored).toMatchObject({
        historyVersion: before?.historyVersion,
        contextWindowId: before?.contextWindowId,
        previousContextWindowId: before?.previousContextWindowId,
        modelSlug: 'gpt-5.5',
        reasoningEffort: 'high',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('hydrates persisted sessions from per-session rollout files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-rollout-store-'));
    const rolloutSessionsDir = join(dir, 'sessions');
    try {
      const store = new CoreSessionStore({ rolloutSessionsDir });
      store.appendHistory('session-file', [
        {
          type: 'message',
          role: 'user',
          content: 'persist me',
          clientId: 'client-file-1',
        },
      ]);

      const restored = new CoreSessionStore({ rolloutSessionsDir });

      expect(restored.getSession('session-file')?.history).toEqual([
        {
          type: 'message',
          role: 'user',
          content: 'persist me',
          clientId: 'client-file-1',
        },
      ]);
      expect(
        readRolloutLines(
          resolvePerSessionRolloutFilePath('session-file', rolloutSessionsDir),
        ).length,
      ).toBeGreaterThanOrEqual(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes timestamped ordinal records and repairs an invalid unterminated tail', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-rollout-ordinal-'));
    const rolloutFilePath = join(dir, 'session.jsonl');
    try {
      appendRolloutLine(rolloutFilePath, {
        type: 'session_opened',
        sessionId: 'session-ordinal',
      });
      appendFileSync(rolloutFilePath, '{"type":"broken"', 'utf8');
      appendRolloutLine(rolloutFilePath, {
        type: 'turn_began',
        sessionId: 'session-ordinal',
        turnId: 'turn-1',
      });

      const records = readFileSync(rolloutFilePath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(records.map((record) => record.ordinal)).toEqual([0, 1, 2]);
      expect(
        records.every((record) => typeof record.timestamp === 'string'),
      ).toBe(true);
      expect(readRolloutLinesWithDiagnostics(rolloutFilePath)).toMatchObject({
        parseFailureCount: 0,
        ordinalGapCount: 0,
        lastValidOrdinal: 2,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes independent rollout files for concurrent sessions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-rollout-concurrent-'));
    const rolloutSessionsDir = join(dir, 'sessions');
    const writer = new SessionRolloutWriter(rolloutSessionsDir);
    try {
      writer.enqueue('session-a', {
        type: 'session_opened',
        sessionId: 'session-a',
      });
      writer.enqueue('session-b', {
        type: 'session_opened',
        sessionId: 'session-b',
      });
      await writer.flush();

      expect(
        existsSync(
          resolvePerSessionRolloutFilePath('session-a', rolloutSessionsDir),
        ),
      ).toBe(true);
      expect(
        existsSync(
          resolvePerSessionRolloutFilePath('session-b', rolloutSessionsDir),
        ),
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps a cached per-session ordinal across background writer drains', async () => {
    const dir = mkdtempSync(
      join(tmpdir(), 'base-agent-rollout-ordinal-cache-'),
    );
    const sessionsDir = join(dir, 'sessions');
    const writer = new SessionRolloutWriter(sessionsDir);
    const sessionId = 'session-cached-ordinal';
    const rolloutFilePath = resolvePerSessionRolloutFilePath(
      sessionId,
      sessionsDir,
    );
    try {
      writer.enqueue(sessionId, { type: 'session_opened', sessionId });
      await writer.flush();
      writer.enqueue(sessionId, {
        type: 'turn_began',
        sessionId,
        turnId: 'turn-1',
      });
      await writer.flush();

      const records = readFileSync(rolloutFilePath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(records.map((record) => record.ordinal)).toEqual([0, 1, 2]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drains queued rollout lines in the background without an explicit flush', async () => {
    const written: BaseAgentRolloutLine[] = [];
    const writer = new SessionRolloutWriter(
      '/tmp/background-rollout',
      (_path, line) => {
        written.push(line);
      },
    );

    writer.enqueue('session-background', {
      type: 'session_opened',
      sessionId: 'session-background',
    });
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(written).toEqual([
      { type: 'session_opened', sessionId: 'session-background' },
    ]);
    expect(writer.retainedItems()).toEqual([]);
  });

  it('retries failed writes and clears retained items after durable success', async () => {
    let attempts = 0;
    const writer = new SessionRolloutWriter(
      join(tmpdir(), 'base-agent-rollout-retry'),
      () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('disk temporarily unavailable');
        }
      },
    );
    writer.enqueue('session-retry', {
      type: 'session_opened',
      sessionId: 'session-retry',
    });

    await expect(writer.flush()).rejects.toThrow(
      'disk temporarily unavailable',
    );
    await expect(writer.flush()).resolves.toBeUndefined();
    expect(writer.retainedItems()).toEqual([]);
  });

  it('rejects enqueue when the bounded queue is full', () => {
    const writer = new SessionRolloutWriter(
      join(tmpdir(), 'base-agent-rollout-bound'),
      () => {},
      1,
    );
    writer.enqueue('session-bound', {
      type: 'session_opened',
      sessionId: 'session-bound',
    });

    expect(() =>
      writer.enqueue('session-bound', {
        type: 'turn_began',
        sessionId: 'session-bound',
        turnId: 'turn-1',
      }),
    ).toThrow('Rollout writer queue is full');
  });
});
