import {
  createBaseAgentTurnCompletedEvent,
  createBaseAgentTurnDiffUpdatedEvent,
  createBaseAgentTurnFailedEvent,
  createBaseAgentTurnStartedEvent,
  type BaseAgentEvent,
} from '../../protocol/protocol';
import {
  latestTurnDiffSnapshotFromProtocolEvents,
  pruneProtocolEventsForTurn,
  readFileDiffFromSnapshot,
  readOriginalContentFromSnapshot,
  resolveAbandonedTurnIdOnEditRetry,
} from './turn-diff-api';

describe('turn-diff-api', () => {
  const protocolEvents = [
    {
      format: 'base-agent-event-v1',
      type: 'turn_diff_updated',
      source: 'base_agent_runtime',
      sessionId: 'session-1',
      turnId: 'turn-1',
      diff: 'diff --git a/a.txt b/a.txt',
      changes: [
        {
          path: 'a.txt',
          kind: 'update',
          diff: 'diff --git a/a.txt b/a.txt',
        },
      ],
      baselines: [{ path: 'a.txt', content: 'before\n' }],
      bridgeBaseUrl: 'http://127.0.0.1:4317',
    },
  ] as BaseAgentEvent[];

  it('reconstructs the latest turn diff snapshot from protocol events', () => {
    const snapshot = latestTurnDiffSnapshotFromProtocolEvents(
      protocolEvents,
      'turn-1',
    );
    expect(snapshot).toMatchObject({
      turnId: 'turn-1',
      bridgeBaseUrl: 'http://127.0.0.1:4317',
      baselines: [{ path: 'a.txt', content: 'before\n' }],
    });
  });

  it('reads original content and per-file diff from a snapshot', () => {
    const snapshot = latestTurnDiffSnapshotFromProtocolEvents(
      protocolEvents,
      'turn-1',
    );
    expect(snapshot).toBeDefined();
    if (snapshot === undefined) {
      return;
    }
    expect(readOriginalContentFromSnapshot(snapshot, 'a.txt')).toBe('before\n');
    expect(readFileDiffFromSnapshot(snapshot, 'a.txt')).toContain('a.txt');
  });

  it('resolves the last completed turn as the abandoned turn on edit retry', () => {
    const events = [
      createBaseAgentTurnStartedEvent({
        sessionId: 'session-1',
        turnId: 'turn-old',
      }),
      createBaseAgentTurnCompletedEvent({
        sessionId: 'session-1',
        turnId: 'turn-old',
        status: 'completed',
      }),
      createBaseAgentTurnStartedEvent({
        sessionId: 'session-1',
        turnId: 'turn-new',
      }),
    ] as BaseAgentEvent[];

    expect(resolveAbandonedTurnIdOnEditRetry(events, 'turn-new')).toBe(
      'turn-old',
    );
    expect(resolveAbandonedTurnIdOnEditRetry(events)).toBe('turn-old');
  });

  it('resolves the last failed turn as the abandoned turn on edit retry', () => {
    const events = [
      createBaseAgentTurnStartedEvent({
        sessionId: 'session-1',
        turnId: 'turn-old',
      }),
      createBaseAgentTurnFailedEvent({
        sessionId: 'session-1',
        turnId: 'turn-old',
        message: 'tool failed',
      }),
    ] as BaseAgentEvent[];

    expect(resolveAbandonedTurnIdOnEditRetry(events, 'turn-new')).toBe(
      'turn-old',
    );
  });

  it('returns undefined when no terminal turn exists before edit retry', () => {
    const events = [
      createBaseAgentTurnStartedEvent({
        sessionId: 'session-1',
        turnId: 'turn-new',
      }),
    ] as BaseAgentEvent[];

    expect(
      resolveAbandonedTurnIdOnEditRetry(events, 'turn-new'),
    ).toBeUndefined();
  });

  it('prunes all protocol events that belong to the abandoned turn', () => {
    const events = [
      createBaseAgentTurnStartedEvent({
        sessionId: 'session-1',
        turnId: 'turn-old',
      }),
      createBaseAgentTurnDiffUpdatedEvent({
        sessionId: 'session-1',
        turnId: 'turn-old',
        diff: 'diff --git a/a.txt b/a.txt',
        changes: [
          {
            path: 'a.txt',
            kind: 'update',
            diff: 'diff --git a/a.txt b/a.txt',
          },
        ],
        baselines: [{ path: 'a.txt', content: 'before\n' }],
      }),
      createBaseAgentTurnCompletedEvent({
        sessionId: 'session-1',
        turnId: 'turn-old',
        status: 'completed',
      }),
      {
        format: 'base-agent-event-v1',
        type: 'history_replaced',
        source: 'base_agent_runtime',
        sessionId: 'session-1',
        reason: 'edit_retry',
        retryOfClientUserMessageId: 'client-old',
        clientUserMessageId: 'client-edited',
      },
    ] as BaseAgentEvent[];

    expect(pruneProtocolEventsForTurn(events, 'turn-old')).toEqual([events[3]]);
  });
});
