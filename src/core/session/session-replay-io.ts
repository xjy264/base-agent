import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createBaseAgentTurnCompletedEvent } from '../../protocol/protocol';
import {
  appendRolloutLine,
  readRolloutLines,
  reconstructReplayFromRollout,
  type BaseAgentRolloutLine,
} from './session-rollout';
import {
  DEFAULT_APPROVAL_POLICY,
  DEFAULT_PERMISSION_PRESET_ID,
} from '../../protocol/approval-presets';
import {
  defaultModelSlugFromEnv,
  defaultReasoningEffortFromEnv,
} from '../../protocol/model-settings';
import {
  createThreadState,
  rebuildThreadStateFromEvents,
} from '../thread/thread-state';
import {
  migrateLegacySessionStreamLog,
  type SessionStreamAppendBatch,
} from './session-event-stream';
import { streamAppendBatchesFromRolloutLines } from './session-rollout';
import { resolvePerSessionRolloutFilePath } from './session-rollout-paths';
import {
  cloneProjectContext,
  CoreSessionReplaySchema,
  type CoreSessionSnapshot,
} from './session-snapshot';
import { createInitialContextManagerState } from '../context/context-manager';
import { projectCanonicalTurnItems } from '../../protocol/canonical-turn-items';
import { readLatestModelContextRollout } from './model-context-rollout';
import { reconstructHistoriesFromSessionRolloutLines } from './rollout-reconstruction';

export function hydrateSessionStoreFromReplay(
  sessions: Map<string, CoreSessionSnapshot>,
  activeTurns: Map<string, unknown>,
  input: unknown,
  options?: {
    rolloutStreamBatches?: Map<string, SessionStreamAppendBatch[]>;
  },
): void {
  const replay =
    typeof input === 'string'
      ? CoreSessionReplaySchema.parse(JSON.parse(input) as unknown)
      : CoreSessionReplaySchema.parse(input);
  sessions.clear();
  activeTurns.clear();
  for (const session of replay.sessions) {
    const protocolEvents = [...session.protocolEvents];
    if (session.activeTurnId !== undefined) {
      protocolEvents.push(
        createBaseAgentTurnCompletedEvent({
          sessionId: session.sessionId,
          turnId: session.activeTurnId,
          status: 'cancelled',
          reason: 'runtime_restarted',
        }),
      );
    }
    const restoredStreamLog = [...(session.streamLog ?? [])];
    const restoredStreamSequence = session.streamSequence ?? 0;
    sessions.set(session.sessionId, {
      sessionId: session.sessionId,
      agentId: session.agentId,
      ...(session.project === undefined
        ? {}
        : { project: cloneProjectContext(session.project) }),
      transcriptHistory: [...session.transcriptHistory],
      canonicalTurnItems:
        session.canonicalTurnItems.length > 0
          ? [...session.canonicalTurnItems]
          : projectCanonicalTurnItems(protocolEvents),
      history: [...session.history],
      events: [...session.events],
      streamLog: restoredStreamLog,
      streamSequence: restoredStreamSequence,
      protocolEvents,
      approvedToolApprovals: [...session.approvedToolApprovals],
      deniedToolApprovals: [...session.deniedToolApprovals],
      pendingUserInputs: [...session.pendingUserInputs],
      approvalPolicy: session.approvalPolicy,
      permissionPresetId: session.permissionPresetId,
      modelSlug: session.modelSlug,
      reasoningEffort: session.reasoningEffort,
      threadState: rebuildThreadStateFromEvents(protocolEvents),
      ...(session.referenceContextBaseline === undefined
        ? {}
        : { referenceContextBaseline: session.referenceContextBaseline }),
      historyVersion: session.historyVersion ?? 0,
      contextWindowId: session.contextWindowId,
      ...(session.previousContextWindowId === undefined
        ? {}
        : { previousContextWindowId: session.previousContextWindowId }),
      ...(session.worldStateBaselineId === undefined
        ? {}
        : { worldStateBaselineId: session.worldStateBaselineId }),
      ...(session.worldStateBaseline === undefined
        ? {}
        : { worldStateBaseline: session.worldStateBaseline }),
      worldStateContext: [],
      ...(session.contextWindowUsage === undefined
        ? {}
        : { contextWindowUsage: { ...session.contextWindowUsage } }),
      sessionSamplesUsed: session.sessionSamplesUsed,
      sessionTokensUsed: session.sessionTokensUsed,
    });
    const hydrated = sessions.get(session.sessionId);
    if (hydrated !== undefined && hydrated.streamLog.length === 0) {
      migrateLegacySessionStreamLog(
        hydrated,
        options?.rolloutStreamBatches?.get(session.sessionId),
      );
    }
  }
}

export function exportSessionStoreReplay(
  sessions: Map<string, CoreSessionSnapshot>,
): string {
  return JSON.stringify(
    CoreSessionReplaySchema.parse({
      format: 'base-agent-session-replay-v1',
      sessions: [...sessions.values()].map((session) => ({
        sessionId: session.sessionId,
        agentId: session.agentId,
        ...(session.project === undefined ? {} : { project: session.project }),
        transcriptHistory: session.transcriptHistory,
        canonicalTurnItems: session.canonicalTurnItems,
        history: session.history,
        events: session.events,
        protocolEvents: session.protocolEvents,
        streamLog: session.streamLog,
        streamSequence: session.streamSequence,
        approvedToolApprovals: session.approvedToolApprovals,
        deniedToolApprovals: session.deniedToolApprovals,
        pendingUserInputs: session.pendingUserInputs,
        approvalPolicy: session.approvalPolicy,
        permissionPresetId: session.permissionPresetId,
        modelSlug: session.modelSlug,
        reasoningEffort: session.reasoningEffort,
        ...(session.referenceContextBaseline === undefined
          ? {}
          : { referenceContextBaseline: session.referenceContextBaseline }),
        historyVersion: session.historyVersion,
        contextWindowId: session.contextWindowId,
        ...(session.previousContextWindowId === undefined
          ? {}
          : { previousContextWindowId: session.previousContextWindowId }),
        ...(session.worldStateBaselineId === undefined
          ? {}
          : { worldStateBaselineId: session.worldStateBaselineId }),
        ...(session.worldStateBaseline === undefined
          ? {}
          : { worldStateBaseline: session.worldStateBaseline }),
        ...(session.contextWindowUsage === undefined
          ? {}
          : { contextWindowUsage: { ...session.contextWindowUsage } }),
        sessionSamplesUsed: session.sessionSamplesUsed ?? 0,
        sessionTokensUsed: session.sessionTokensUsed ?? 0,
        ...(session.activeTurnId === undefined
          ? {}
          : { activeTurnId: session.activeTurnId }),
      })),
    }),
  );
}

export function hydrateSessionStoreFromRolloutFile(
  sessions: Map<string, CoreSessionSnapshot>,
  activeTurns: Map<string, unknown>,
  rolloutFilePath: string,
): void {
  if (!existsSync(rolloutFilePath)) {
    return;
  }
  const rolloutLines = readRolloutLines(rolloutFilePath);
  const modelContextLines = readModelContextLinesBySession(
    rolloutFilePath,
    rolloutLines,
  );
  hydrateSessionStoreFromReplay(
    sessions,
    activeTurns,
    reconstructReplayWithModelContexts(rolloutLines, modelContextLines),
    {
      rolloutStreamBatches: streamAppendBatchesFromRolloutLines(rolloutLines),
    },
  );
}

export function recordSessionRolloutLine(
  options: import('./session-snapshot').CoreSessionStoreOptions,
  line: BaseAgentRolloutLine,
): void {
  if (!('sessionId' in line)) {
    return;
  }
  if (options.rolloutWriter !== undefined) {
    options.rolloutWriter.enqueue(line.sessionId, line);
    return;
  }
  if (options.rolloutSessionsDir === undefined) {
    return;
  }
  appendRolloutLine(
    resolvePerSessionRolloutFilePath(
      line.sessionId,
      options.rolloutSessionsDir,
    ),
    line,
  );
}

export function hydrateSessionStoreFromRolloutDir(
  sessions: Map<string, CoreSessionSnapshot>,
  activeTurns: Map<string, unknown>,
  sessionsDir: string,
): void {
  if (!existsSync(sessionsDir)) {
    return;
  }
  const rolloutFiles = readdirSync(sessionsDir)
    .filter((entry) => entry.endsWith('.jsonl'))
    .map((entry) => join(sessionsDir, entry));
  const rolloutFilesWithLines = rolloutFiles.map((rolloutFilePath) => ({
    rolloutFilePath,
    lines: readRolloutLines(rolloutFilePath),
  }));
  const rolloutLines = rolloutFilesWithLines.flatMap(({ lines }) => lines);
  if (rolloutLines.length === 0) {
    return;
  }
  const modelContextLines = new Map<string, BaseAgentRolloutLine[]>();
  for (const rollout of rolloutFilesWithLines) {
    for (const [sessionId, lines] of readModelContextLinesBySession(
      rollout.rolloutFilePath,
      rollout.lines,
    )) {
      modelContextLines.set(sessionId, lines);
    }
  }
  hydrateSessionStoreFromReplay(
    sessions,
    activeTurns,
    reconstructReplayWithModelContexts(rolloutLines, modelContextLines),
    {
      rolloutStreamBatches: streamAppendBatchesFromRolloutLines(rolloutLines),
    },
  );
}

function readModelContextLinesBySession(
  rolloutFilePath: string,
  rolloutLines: BaseAgentRolloutLine[],
): Map<string, BaseAgentRolloutLine[]> {
  const sessionIds = new Set(
    rolloutLines.flatMap((line) =>
      line.type === 'rollout_meta' ? [] : [line.sessionId],
    ),
  );
  return new Map(
    [...sessionIds].map((sessionId) => [
      sessionId,
      readLatestModelContextRollout({ rolloutFilePath, sessionId }).lines,
    ]),
  );
}

function reconstructReplayWithModelContexts(
  rolloutLines: BaseAgentRolloutLine[],
  modelContextLines: Map<string, BaseAgentRolloutLine[]>,
): ReturnType<typeof reconstructReplayFromRollout> {
  const replay = reconstructReplayFromRollout(rolloutLines);
  for (const session of replay.sessions) {
    const lines = modelContextLines.get(session.sessionId);
    if (lines === undefined) {
      continue;
    }
    session.history = reconstructHistoriesFromSessionRolloutLines(
      lines,
      session.sessionId,
    ).modelHistory;
  }
  return replay;
}

export function createEmptySessionSnapshot(
  sessionId: string,
  agentId = 'general',
): CoreSessionSnapshot {
  const contextState = createInitialContextManagerState();
  return {
    sessionId,
    agentId,
    transcriptHistory: [],
    canonicalTurnItems: [],
    worldStateContext: [],
    history: [],
    events: [],
    protocolEvents: [],
    streamLog: [],
    streamSequence: 0,
    approvedToolApprovals: [],
    deniedToolApprovals: [],
    pendingUserInputs: [],
    threadState: createThreadState(),
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    permissionPresetId: DEFAULT_PERMISSION_PRESET_ID,
    modelSlug: defaultModelSlugFromEnv(),
    reasoningEffort: defaultReasoningEffortFromEnv(),
    historyVersion: contextState.historyVersion,
    contextWindowId: contextState.contextWindowId,
    ...(contextState.previousContextWindowId === undefined
      ? {}
      : { previousContextWindowId: contextState.previousContextWindowId }),
    ...(contextState.worldStateBaselineId === undefined
      ? {}
      : { worldStateBaselineId: contextState.worldStateBaselineId }),
    sessionSamplesUsed: 0,
    sessionTokensUsed: 0,
  };
}
