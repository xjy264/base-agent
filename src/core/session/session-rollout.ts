import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  truncateSync,
} from 'node:fs';
import {
  appendFile as appendFileAsync,
  mkdir as mkdirAsync,
  readFile as readFileAsync,
  truncate as truncateAsync,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  ApprovalPolicySchema,
  ApprovedToolApprovalSchema,
  BaseAgentEventSchema,
  PermissionPresetIdSchema,
  ReactRuntimeEventSchema,
  ResponseItemSchema,
  createBaseAgentHistoryCompactedEvent,
  DEFAULT_APPROVAL_POLICY,
  DEFAULT_PERMISSION_PRESET_ID,
  defaultModelSlugFromEnv,
  defaultReasoningEffortFromEnv,
  ModelSlugSchema,
  ModelTokenUsageSchema,
  ReasoningEffortSchema,
  CanonicalTurnItemSchema,
  type CanonicalTurnItem,
} from '../../protocol/protocol';
import { weightedRolloutTokenUsage } from './session-budget';
import { reconstructHistoriesFromSessionRolloutLines } from './rollout-reconstruction';
import type { SessionStreamEntry } from './session-event-stream';
import {
  applyWorldStateMergePatch,
  WorldStateSnapshotSchema,
  type WorldStateSnapshot,
} from '../context/world-state/world-state';

const RolloutProjectContextSchema = z
  .object({
    projectId: z.string().min(1),
    projectName: z.string().min(1),
    projectPath: z.string().min(1),
    instructionSources: z.array(z.string()).default([]),
    instructionText: z.string().optional(),
  })
  .strict();

export const BaseAgentRolloutLineSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('rollout_meta'),
    format: z.literal('base-agent-rollout-v1'),
  }),
  z.object({
    type: z.literal('session_opened'),
    sessionId: z.string().min(1),
    agentId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('project_bound'),
    sessionId: z.string().min(1),
    project: RolloutProjectContextSchema,
  }),
  z.object({
    type: z.literal('history_appended'),
    sessionId: z.string().min(1),
    items: z.array(ResponseItemSchema).min(1),
  }),
  z.object({
    type: z.literal('events_appended'),
    sessionId: z.string().min(1),
    events: z.array(ReactRuntimeEventSchema).default([]),
    protocolEvents: z.array(BaseAgentEventSchema).default([]),
    traceId: z.string().min(1).optional(),
    traceState: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('relay_event'),
    sessionId: z.string().min(1),
    streamSequence: z.number().int().min(1),
    recordedAt: z.string().datetime(),
    kind: z.enum(['runtime', 'protocol', 'raw_response']),
    eventType: z.string().min(1),
    payload: z.union([ReactRuntimeEventSchema, BaseAgentEventSchema]),
    submissionId: z.string().min(1).optional(),
    turnId: z.string().min(1).optional(),
    itemId: z.string().min(1).optional(),
    toolCallId: z.string().min(1).optional(),
    responseId: z.string().min(1).optional(),
    traceId: z.string().min(1).optional(),
    traceState: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('canonical_items_appended'),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    items: z.array(CanonicalTurnItemSchema),
  }),
  z.object({
    type: z.literal('approvals_updated'),
    sessionId: z.string().min(1),
    approvedToolApprovals: z.array(ApprovedToolApprovalSchema),
    deniedToolApprovals: z.array(ApprovedToolApprovalSchema),
  }),
  z.object({
    type: z.literal('pending_inputs_updated'),
    sessionId: z.string().min(1),
    pendingUserInputs: z.array(ResponseItemSchema),
  }),
  z.object({
    type: z.literal('turn_began'),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
  }),
  z.object({
    type: z.literal('turn_context'),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    approvalPolicy: ApprovalPolicySchema,
    permissionPresetId: PermissionPresetIdSchema,
    modelSlug: ModelSlugSchema,
    reasoningEffort: ReasoningEffortSchema,
    historyVersion: z.number().int().min(0),
    contextWindowId: z.string().min(1),
    previousContextWindowId: z.string().min(1).optional(),
    worldStateBaselineId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('turn_finished'),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
  }),
  z.object({
    type: z.literal('history_replaced'),
    sessionId: z.string().min(1),
    history: z.array(ResponseItemSchema),
    approvedToolApprovals: z.array(ApprovedToolApprovalSchema).default([]),
    deniedToolApprovals: z.array(ApprovedToolApprovalSchema).default([]),
    pendingUserInputs: z.array(ResponseItemSchema).default([]),
    canonicalTurnItems: z.array(CanonicalTurnItemSchema).optional(),
    artifacts: z.array(z.unknown()).optional(),
    artifactPayloads: z.array(z.unknown()).optional(),
  }),
  z.object({
    type: z.literal('history_compacted'),
    sessionId: z.string().min(1),
    historyVersion: z.number().int().min(0).optional(),
    contextWindowId: z.string().min(1).optional(),
    previousContextWindowId: z.string().min(1).optional(),
    worldStateBaselineId: z.string().min(1).optional(),
    audit: z.object({
      omittedItemCount: z.number().int().min(0),
      truncatedOutputCount: z.number().int().min(0),
      retainedItemCount: z.number().int().min(0),
    }),
    replacementHistory: z.array(ResponseItemSchema).optional(),
    history: z.array(ResponseItemSchema),
  }),
  z.object({
    type: z.literal('session_settings_updated'),
    sessionId: z.string().min(1),
    approvalPolicy: ApprovalPolicySchema,
    permissionPresetId: PermissionPresetIdSchema,
    modelSlug: ModelSlugSchema.optional(),
    reasoningEffort: ReasoningEffortSchema.optional(),
  }),
  z.object({
    type: z.literal('session_budget_updated'),
    sessionId: z.string().min(1),
    samples: z.number().int().min(0),
    tokens: z.number().min(0),
    accounting: z.enum(['raw_total', 'weighted_rollout']).optional(),
  }),
  z.object({
    type: z.literal('context_window_usage_updated'),
    sessionId: z.string().min(1),
    usage: ModelTokenUsageSchema.nullable(),
  }),
  z.object({
    type: z.literal('world_state_full'),
    sessionId: z.string().min(1),
    state: WorldStateSnapshotSchema,
  }),
  z.object({
    type: z.literal('world_state_patch'),
    sessionId: z.string().min(1),
    patch: z.record(z.string(), z.string()),
  }),
]);

export type BaseAgentRolloutLine = z.infer<typeof BaseAgentRolloutLineSchema>;

export type RolloutReadResult = {
  lines: BaseAgentRolloutLine[];
  parseFailureCount: number;
  ordinalGapCount: number;
  lastValidOrdinal?: number;
};

type MutableRolloutSession = {
  sessionId: string;
  agentId: string;
  project?: z.infer<typeof RolloutProjectContextSchema>;
  transcriptHistory: z.infer<typeof ResponseItemSchema>[];
  history: z.infer<typeof ResponseItemSchema>[];
  events: z.infer<typeof ReactRuntimeEventSchema>[];
  protocolEvents: z.infer<typeof BaseAgentEventSchema>[];
  relayEntries: SessionStreamEntry[];
  approvedToolApprovals: z.infer<typeof ApprovedToolApprovalSchema>[];
  deniedToolApprovals: z.infer<typeof ApprovedToolApprovalSchema>[];
  pendingUserInputs: z.infer<typeof ResponseItemSchema>[];
  canonicalTurnItems: CanonicalTurnItem[];
  approvalPolicy: z.infer<typeof ApprovalPolicySchema>;
  permissionPresetId: z.infer<typeof PermissionPresetIdSchema>;
  modelSlug: string;
  reasoningEffort: z.infer<typeof ReasoningEffortSchema>;
  sessionSamplesUsed: number;
  sessionTokensUsed: number;
  sessionBudgetAccounting: 'raw_total' | 'weighted_rollout';
  contextWindowUsage?: z.infer<typeof ModelTokenUsageSchema>;
  worldStateBaseline?: WorldStateSnapshot;
  historyVersion?: number;
  contextWindowId?: string;
  previousContextWindowId?: string;
  worldStateBaselineId?: string;
  activeTurnId?: string;
};

export function readRolloutLines(
  rolloutFilePath: string,
): BaseAgentRolloutLine[] {
  return readRolloutLinesWithDiagnostics(rolloutFilePath).lines;
}

export function readRolloutLinesWithDiagnostics(
  rolloutFilePath: string,
): RolloutReadResult {
  if (!existsSync(rolloutFilePath)) {
    return { lines: [], parseFailureCount: 0, ordinalGapCount: 0 };
  }

  const content = readFileSync(rolloutFilePath, 'utf8').trim();
  if (content.length === 0) {
    return { lines: [], parseFailureCount: 0, ordinalGapCount: 0 };
  }

  const lines: BaseAgentRolloutLine[] = [];
  let parseFailureCount = 0;
  let ordinalGapCount = 0;
  let lastValidOrdinal: number | undefined;
  for (const line of content.split('\n')) {
    if (line.trim().length === 0) {
      continue;
    }
    try {
      const parsed = JSON.parse(line) as unknown;
      const record = readRecord(parsed);
      const ordinal = readNonNegativeInteger(record?.ordinal);
      if (
        ordinal !== undefined &&
        lastValidOrdinal !== undefined &&
        ordinal !== lastValidOrdinal + 1
      ) {
        ordinalGapCount += 1;
      }
      if (ordinal !== undefined) {
        lastValidOrdinal = ordinal;
      }
      if (
        parsed !== null &&
        typeof parsed === 'object' &&
        'type' in parsed &&
        parsed.type === 'artifacts_updated'
      ) {
        continue;
      }
      lines.push(BaseAgentRolloutLineSchema.parse(parsed));
    } catch {
      parseFailureCount += 1;
    }
  }
  return {
    lines,
    parseFailureCount,
    ordinalGapCount,
    ...(lastValidOrdinal === undefined ? {} : { lastValidOrdinal }),
  };
}

export function appendRolloutLine(
  rolloutFilePath: string,
  line: BaseAgentRolloutLine,
): void {
  mkdirSync(dirname(rolloutFilePath), { recursive: true });
  repairRolloutTail(rolloutFilePath);
  let nextOrdinal = nextRolloutOrdinal(rolloutFilePath);
  if (
    line.type !== 'rollout_meta' &&
    (!existsSync(rolloutFilePath) ||
      readFileSync(rolloutFilePath, 'utf8').trim().length === 0)
  ) {
    appendFileSync(
      rolloutFilePath,
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        ordinal: nextOrdinal,
        type: 'rollout_meta',
        format: 'base-agent-rollout-v1',
      })}\n`,
      'utf8',
    );
    nextOrdinal += 1;
  }
  appendFileSync(
    rolloutFilePath,
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      ordinal: nextOrdinal,
      ...line,
    })}\n`,
    'utf8',
  );
}

type RolloutAppendState = {
  nextOrdinal: number;
  hasRecords: boolean;
};

/**
 * Stateful async append path used by the session rollout writer. Recovery
 * parsing happens only once when a session file is opened, never per event.
 */
export class SessionRolloutAppender {
  private readonly stateByPath = new Map<string, Promise<RolloutAppendState>>();

  async append(
    rolloutFilePath: string,
    line: BaseAgentRolloutLine,
  ): Promise<void> {
    const state = await this.stateFor(rolloutFilePath);
    const records: Array<Record<string, unknown>> = [];
    if (!state.hasRecords && line.type !== 'rollout_meta') {
      records.push({
        timestamp: new Date().toISOString(),
        ordinal: state.nextOrdinal,
        type: 'rollout_meta',
        format: 'base-agent-rollout-v1',
      });
      state.nextOrdinal += 1;
      state.hasRecords = true;
    }
    records.push({
      timestamp: new Date().toISOString(),
      ordinal: state.nextOrdinal,
      ...line,
    });
    const payload = `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
    await appendFileAsync(rolloutFilePath, payload, 'utf8');
    state.nextOrdinal += 1;
    state.hasRecords = true;
  }

  private stateFor(rolloutFilePath: string): Promise<RolloutAppendState> {
    const existing = this.stateByPath.get(rolloutFilePath);
    if (existing !== undefined) {
      return existing;
    }
    const initialized = initializeRolloutAppendState(rolloutFilePath);
    this.stateByPath.set(rolloutFilePath, initialized);
    void initialized.catch(() => {
      if (this.stateByPath.get(rolloutFilePath) === initialized) {
        this.stateByPath.delete(rolloutFilePath);
      }
    });
    return initialized;
  }
}

async function initializeRolloutAppendState(
  rolloutFilePath: string,
): Promise<RolloutAppendState> {
  await mkdirAsync(dirname(rolloutFilePath), { recursive: true });
  let content: string;
  try {
    content = await readFileAsync(rolloutFilePath, 'utf8');
  } catch (error) {
    if (isMissingFileError(error)) {
      return { nextOrdinal: 0, hasRecords: false };
    }
    throw error;
  }
  if (content.length > 0 && !content.endsWith('\n')) {
    const tailStart = content.lastIndexOf('\n') + 1;
    const tail = content.slice(tailStart);
    try {
      JSON.parse(tail);
      await appendFileAsync(rolloutFilePath, '\n', 'utf8');
      content = `${content}\n`;
    } catch {
      const repaired = content.slice(0, tailStart);
      await truncateAsync(rolloutFilePath, Buffer.byteLength(repaired));
      content = repaired;
    }
  }
  const trimmed = content.trim();
  const lastRecord =
    trimmed.length === 0
      ? undefined
      : trimmed.slice(trimmed.lastIndexOf('\n') + 1);
  let nextOrdinal = 0;
  if (lastRecord !== undefined) {
    try {
      const record = readRecord(JSON.parse(lastRecord) as unknown);
      const ordinal =
        record === undefined
          ? undefined
          : readNonNegativeInteger(record.ordinal);
      if (ordinal !== undefined) {
        nextOrdinal = ordinal + 1;
      }
    } catch {
      // A repaired file only retains complete JSON lines; an unrecognized legacy
      // tail restarts ordinal assignment at zero just like a new file.
    }
  }
  return { nextOrdinal, hasRecords: trimmed.length > 0 };
}

function isMissingFileError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}

function repairRolloutTail(rolloutFilePath: string): void {
  if (!existsSync(rolloutFilePath)) {
    return;
  }
  const content = readFileSync(rolloutFilePath, 'utf8');
  if (content.length === 0 || content.endsWith('\n')) {
    return;
  }
  const tailStart = content.lastIndexOf('\n') + 1;
  const tail = content.slice(tailStart);
  try {
    JSON.parse(tail);
    appendFileSync(rolloutFilePath, '\n', 'utf8');
  } catch {
    truncateSync(
      rolloutFilePath,
      Buffer.byteLength(content.slice(0, tailStart)),
    );
  }
}

function nextRolloutOrdinal(rolloutFilePath: string): number {
  if (!existsSync(rolloutFilePath)) {
    return 0;
  }
  const validRecords = readFileSync(rolloutFilePath, 'utf8')
    .split('\n')
    .filter((entry) => entry.trim().length > 0)
    .flatMap((entry) => {
      try {
        const record = readRecord(JSON.parse(entry) as unknown);
        return record === undefined ? [] : [record];
      } catch {
        return [];
      }
    });
  const lastOrdinal = validRecords.reduce<number | undefined>(
    (latest, record) => readNonNegativeInteger(record.ordinal) ?? latest,
    undefined,
  );
  return lastOrdinal === undefined ? validRecords.length : lastOrdinal + 1;
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

export function streamAppendBatchesFromRolloutLines(
  lines: BaseAgentRolloutLine[],
): Map<
  string,
  Array<{
    events: z.infer<typeof ReactRuntimeEventSchema>[];
    protocolEvents: z.infer<typeof BaseAgentEventSchema>[];
    traceId?: string;
    traceState?: string;
  }>
> {
  const batches = new Map<
    string,
    Array<{
      events: z.infer<typeof ReactRuntimeEventSchema>[];
      protocolEvents: z.infer<typeof BaseAgentEventSchema>[];
      traceId?: string;
      traceState?: string;
    }>
  >();
  for (const line of lines) {
    if (line.type === 'events_appended') {
      const bucket = batches.get(line.sessionId) ?? [];
      bucket.push({
        events: [...line.events],
        protocolEvents: [...line.protocolEvents],
        ...(line.traceId === undefined ? {} : { traceId: line.traceId }),
        ...(line.traceState === undefined
          ? {}
          : { traceState: line.traceState }),
      });
      batches.set(line.sessionId, bucket);
      continue;
    }
    if (line.type === 'relay_event') {
      const bucket = batches.get(line.sessionId) ?? [];
      bucket.push({
        events:
          line.kind === 'runtime'
            ? [ReactRuntimeEventSchema.parse(line.payload)]
            : [],
        protocolEvents:
          line.kind === 'runtime'
            ? []
            : [BaseAgentEventSchema.parse(line.payload)],
        ...(line.traceId === undefined ? {} : { traceId: line.traceId }),
        ...(line.traceState === undefined
          ? {}
          : { traceState: line.traceState }),
      });
      batches.set(line.sessionId, bucket);
      continue;
    }
    if (line.type === 'history_compacted') {
      const bucket = batches.get(line.sessionId) ?? [];
      bucket.push({
        events: [],
        protocolEvents: [
          createBaseAgentHistoryCompactedEvent({
            sessionId: line.sessionId,
            omittedItemCount: line.audit.omittedItemCount,
            truncatedOutputCount: line.audit.truncatedOutputCount,
            retainedItemCount: line.audit.retainedItemCount,
          }),
        ],
      });
      batches.set(line.sessionId, bucket);
    }
  }
  return batches;
}

export function relayEntriesFromRolloutLines(
  lines: BaseAgentRolloutLine[],
): Map<string, SessionStreamEntry[]> {
  const entries = new Map<string, SessionStreamEntry[]>();
  for (const line of lines) {
    if (line.type !== 'relay_event') continue;
    const bucket = entries.get(line.sessionId) ?? [];
    bucket.push({
      streamSequence: line.streamSequence,
      recordedAt: line.recordedAt,
      kind: line.kind,
      eventType: line.eventType,
      payload: line.payload,
      ...(line.submissionId === undefined
        ? {}
        : { submissionId: line.submissionId }),
      ...(line.turnId === undefined ? {} : { turnId: line.turnId }),
      ...(line.itemId === undefined ? {} : { itemId: line.itemId }),
      ...(line.toolCallId === undefined ? {} : { toolCallId: line.toolCallId }),
      ...(line.responseId === undefined ? {} : { responseId: line.responseId }),
      ...(line.traceId === undefined ? {} : { traceId: line.traceId }),
      ...(line.traceState === undefined ? {} : { traceState: line.traceState }),
    });
    entries.set(line.sessionId, bucket);
  }
  return entries;
}

export function reconstructReplayFromRollout(lines: BaseAgentRolloutLine[]): {
  format: 'base-agent-session-replay-v1';
  sessions: Array<{
    sessionId: string;
    agentId: string;
    project?: z.infer<typeof RolloutProjectContextSchema>;
    transcriptHistory: z.infer<typeof ResponseItemSchema>[];
    history: z.infer<typeof ResponseItemSchema>[];
    events: z.infer<typeof ReactRuntimeEventSchema>[];
    protocolEvents: z.infer<typeof BaseAgentEventSchema>[];
    streamLog: SessionStreamEntry[];
    streamSequence: number;
    approvedToolApprovals: z.infer<typeof ApprovedToolApprovalSchema>[];
    deniedToolApprovals: z.infer<typeof ApprovedToolApprovalSchema>[];
    pendingUserInputs: z.infer<typeof ResponseItemSchema>[];
    canonicalTurnItems: CanonicalTurnItem[];
    approvalPolicy: z.infer<typeof ApprovalPolicySchema>;
    permissionPresetId: z.infer<typeof PermissionPresetIdSchema>;
    modelSlug: string;
    reasoningEffort: z.infer<typeof ReasoningEffortSchema>;
    activeTurnId?: string;
    worldStateBaseline?: WorldStateSnapshot;
    historyVersion?: number;
    contextWindowId?: string;
    previousContextWindowId?: string;
    worldStateBaselineId?: string;
  }>;
} {
  const sessions = new Map<string, MutableRolloutSession>();
  for (const line of lines) {
    applyRolloutLine(sessions, line);
  }

  return {
    format: 'base-agent-session-replay-v1',
    sessions: [...sessions.values()].map((session) => {
      const { transcriptHistory, modelHistory } =
        reconstructHistoriesFromSessionRolloutLines(lines, session.sessionId);
      return {
        sessionId: session.sessionId,
        agentId: session.agentId,
        ...(session.project === undefined ? {} : { project: session.project }),
        transcriptHistory,
        history: modelHistory,
        events: session.events,
        protocolEvents: session.protocolEvents,
        streamLog: session.relayEntries,
        streamSequence: session.relayEntries.at(-1)?.streamSequence ?? 0,
        approvedToolApprovals: session.approvedToolApprovals,
        deniedToolApprovals: session.deniedToolApprovals,
        pendingUserInputs: session.pendingUserInputs,
        canonicalTurnItems: session.canonicalTurnItems,
        approvalPolicy: session.approvalPolicy,
        permissionPresetId: session.permissionPresetId,
        modelSlug: session.modelSlug,
        reasoningEffort: session.reasoningEffort,
        sessionSamplesUsed: session.sessionSamplesUsed,
        sessionTokensUsed:
          session.sessionBudgetAccounting === 'raw_total'
            ? weightedRolloutUsageFromProtocolEvents(session.protocolEvents)
            : session.sessionTokensUsed,
        ...(session.contextWindowUsage === undefined
          ? {}
          : { contextWindowUsage: session.contextWindowUsage }),
        ...(session.worldStateBaseline === undefined
          ? {}
          : { worldStateBaseline: session.worldStateBaseline }),
        ...(session.historyVersion === undefined
          ? {}
          : { historyVersion: session.historyVersion }),
        ...(session.contextWindowId === undefined
          ? {}
          : { contextWindowId: session.contextWindowId }),
        ...(session.previousContextWindowId === undefined
          ? {}
          : { previousContextWindowId: session.previousContextWindowId }),
        ...(session.worldStateBaselineId === undefined
          ? {}
          : { worldStateBaselineId: session.worldStateBaselineId }),
        ...(session.activeTurnId === undefined
          ? {}
          : { activeTurnId: session.activeTurnId }),
      };
    }),
  };
}

function applyRolloutLine(
  sessions: Map<string, MutableRolloutSession>,
  line: BaseAgentRolloutLine,
): void {
  switch (line.type) {
    case 'rollout_meta':
      return;
    case 'session_opened':
      ensureRolloutSession(sessions, line.sessionId).agentId =
        line.agentId ?? 'general';
      return;
    case 'project_bound': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.project = line.project;
      return;
    }
    case 'history_appended': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.transcriptHistory.push(...line.items);
      return;
    }
    case 'events_appended': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.events.push(...line.events);
      session.protocolEvents.push(...line.protocolEvents);
      return;
    }
    case 'relay_event': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      const entries = relayEntriesFromRolloutLines([line]).get(line.sessionId);
      const entry = entries?.[0];
      if (entry !== undefined) session.relayEntries.push(entry);
      if (line.kind === 'runtime') {
        session.events.push(ReactRuntimeEventSchema.parse(line.payload));
      } else {
        session.protocolEvents.push(BaseAgentEventSchema.parse(line.payload));
      }
      return;
    }
    case 'canonical_items_appended': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.canonicalTurnItems.push(...line.items);
      return;
    }
    case 'approvals_updated': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.approvedToolApprovals = [...line.approvedToolApprovals];
      session.deniedToolApprovals = [...line.deniedToolApprovals];
      return;
    }
    case 'pending_inputs_updated': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.pendingUserInputs = [...line.pendingUserInputs];
      return;
    }
    case 'turn_began': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.activeTurnId = line.turnId;
      return;
    }
    case 'turn_context': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.approvalPolicy = line.approvalPolicy;
      session.permissionPresetId = line.permissionPresetId;
      session.modelSlug = line.modelSlug;
      session.reasoningEffort = line.reasoningEffort;
      session.historyVersion = line.historyVersion;
      session.contextWindowId = line.contextWindowId;
      if (line.previousContextWindowId === undefined) {
        delete session.previousContextWindowId;
      } else {
        session.previousContextWindowId = line.previousContextWindowId;
      }
      if (line.worldStateBaselineId === undefined) {
        delete session.worldStateBaselineId;
      } else {
        session.worldStateBaselineId = line.worldStateBaselineId;
      }
      return;
    }
    case 'turn_finished': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      if (session.activeTurnId === line.turnId) {
        delete session.activeTurnId;
      }
      return;
    }
    case 'history_replaced': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.transcriptHistory = [...line.history];
      session.approvedToolApprovals = [...line.approvedToolApprovals];
      session.deniedToolApprovals = [...line.deniedToolApprovals];
      session.pendingUserInputs = [...line.pendingUserInputs];
      if (line.canonicalTurnItems !== undefined) {
        session.canonicalTurnItems = [...line.canonicalTurnItems];
      }
      return;
    }
    case 'history_compacted': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      if (line.historyVersion !== undefined) {
        session.historyVersion = line.historyVersion;
      }
      if (line.contextWindowId !== undefined) {
        session.contextWindowId = line.contextWindowId;
      }
      if (line.previousContextWindowId !== undefined) {
        session.previousContextWindowId = line.previousContextWindowId;
      }
      if (line.worldStateBaselineId !== undefined) {
        session.worldStateBaselineId = line.worldStateBaselineId;
      }
      session.protocolEvents.push(
        createBaseAgentHistoryCompactedEvent({
          sessionId: line.sessionId,
          omittedItemCount: line.audit.omittedItemCount,
          truncatedOutputCount: line.audit.truncatedOutputCount,
          retainedItemCount: line.audit.retainedItemCount,
        }),
      );
      return;
    }
    case 'session_settings_updated': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.approvalPolicy = line.approvalPolicy;
      session.permissionPresetId = line.permissionPresetId;
      session.modelSlug =
        line.modelSlug ?? session.modelSlug ?? defaultModelSlugFromEnv();
      session.reasoningEffort =
        line.reasoningEffort ??
        session.reasoningEffort ??
        defaultReasoningEffortFromEnv();
      return;
    }
    case 'session_budget_updated': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.sessionSamplesUsed = line.samples;
      session.sessionTokensUsed = line.tokens;
      session.sessionBudgetAccounting = line.accounting ?? 'raw_total';
      return;
    }
    case 'context_window_usage_updated': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      if (line.usage === null) {
        delete session.contextWindowUsage;
      } else {
        session.contextWindowUsage = line.usage;
      }
      return;
    }
    case 'world_state_full': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      session.worldStateBaseline = line.state;
      return;
    }
    case 'world_state_patch': {
      const session = ensureRolloutSession(sessions, line.sessionId);
      if (session.worldStateBaseline !== undefined) {
        session.worldStateBaseline = applyWorldStateMergePatch(
          session.worldStateBaseline,
          line.patch,
        );
      }
      return;
    }
  }
}

function ensureRolloutSession(
  sessions: Map<string, MutableRolloutSession>,
  sessionId: string,
): MutableRolloutSession {
  const existing = sessions.get(sessionId);
  if (existing !== undefined) {
    return existing;
  }

  const created: MutableRolloutSession = {
    sessionId,
    agentId: 'general',
    transcriptHistory: [],
    history: [],
    events: [],
    protocolEvents: [],
    relayEntries: [],
    approvedToolApprovals: [],
    deniedToolApprovals: [],
    pendingUserInputs: [],
    canonicalTurnItems: [],
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    permissionPresetId: DEFAULT_PERMISSION_PRESET_ID,
    modelSlug: defaultModelSlugFromEnv(),
    reasoningEffort: defaultReasoningEffortFromEnv(),
    sessionSamplesUsed: 0,
    sessionTokensUsed: 0,
    sessionBudgetAccounting: 'raw_total',
  };
  sessions.set(sessionId, created);
  return created;
}

function weightedRolloutUsageFromProtocolEvents(
  events: z.infer<typeof BaseAgentEventSchema>[],
): number {
  return events.reduce((total, event) => {
    if (event.type !== 'turn_token_usage') {
      return total;
    }
    return total + weightedRolloutTokenUsage(event.usage);
  }, 0);
}
