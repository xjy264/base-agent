import { z } from 'zod';
import {
  ApprovedToolApprovalSchema,
  BaseAgentEventSchema,
  ReactRuntimeEventSchema,
  ResponseItemSchema,
  DEFAULT_APPROVAL_POLICY,
  DEFAULT_PERMISSION_PRESET_ID,
  defaultModelSlugFromEnv,
  defaultReasoningEffortFromEnv,
  ModelSlugSchema,
  ModelTokenUsageSchema,
  ReasoningEffortSchema,
  type ApprovalPolicy,
  type PermissionPresetId,
  type ReasoningEffort,
  type BaseAgentEvent,
  type ReactRuntimeEvent,
  type ResponseItem,
  type ApprovedToolApproval,
  type ModelTokenUsage,
} from '../../protocol/protocol';
import type { ProjectedThreadState } from '../thread/thread-state';
import {
  TurnReferenceContextSchema,
  type TurnReferenceContext,
} from '../instructions/reference-context';
import type {
  SessionRelayLogRecord,
  SessionStreamEntry,
  SessionStreamKind,
} from './session-event-stream';
import { createInitialContextManagerState } from '../context/context-manager';
import {
  CanonicalTurnItemSchema,
  type CanonicalTurnItem,
} from '../../protocol/turn-items';
import {
  WorldStateSnapshotSchema,
  type WorldStateSnapshot,
} from '../context/world-state/world-state';

export const SessionStreamEntrySchema = z.object({
  streamSequence: z.number().int().min(1),
  recordedAt: z.string().datetime().optional(),
  kind: z.enum(['runtime', 'protocol', 'raw_response'] satisfies [
    SessionStreamKind,
    SessionStreamKind,
    SessionStreamKind,
  ]),
  eventType: z.string().min(1),
  payload: z.unknown(),
  submissionId: z.string().min(1).optional(),
  turnId: z.string().min(1).optional(),
  itemId: z.string().min(1).optional(),
  toolCallId: z.string().min(1).optional(),
  responseId: z.string().min(1).optional(),
  traceId: z.string().min(1).optional(),
  traceState: z.string().min(1).optional(),
});

export type CoreSessionSnapshot = {
  sessionId: string;
  agentId: string;
  project?: CoreSessionProjectContext;
  /** Append-only UI transcript; compaction does not truncate this history. */
  transcriptHistory: ResponseItem[];
  /** Append-only canonical lifecycle projection, independent of compaction. */
  canonicalTurnItems: CanonicalTurnItem[];
  /** Model-facing history used for the next model call. */
  history: ResponseItem[];
  events: ReactRuntimeEvent[];
  protocolEvents: BaseAgentEvent[];
  streamLog: SessionStreamEntry[];
  streamSequence: number;
  approvedToolApprovals: ApprovedToolApproval[];
  deniedToolApprovals: ApprovedToolApproval[];
  pendingUserInputs: ResponseItem[];
  threadState: ProjectedThreadState;
  approvalPolicy: ApprovalPolicy;
  permissionPresetId: PermissionPresetId;
  modelSlug: string;
  reasoningEffort: ReasoningEffort;
  activeTurnId?: string;
  referenceContextBaseline?: TurnReferenceContext;
  historyVersion: number;
  contextWindowId: string;
  previousContextWindowId?: string;
  worldStateBaselineId?: string;
  worldStateBaseline?: WorldStateSnapshot;
  /** Model-visible World State fragments for the active context window. */
  worldStateContext: ResponseItem[];
  /** Latest provider usage for the active Codex-like context window. */
  contextWindowUsage?: ModelTokenUsage;
  sessionSamplesUsed: number;
  sessionTokensUsed: number;
};

export type CoreSessionProjectContext = {
  projectId: string;
  projectName: string;
  projectPath: string;
  instructionSources: string[];
  instructionText?: string | undefined;
};

export type CoreSessionStoreOptions = {
  rolloutSessionsDir?: string;
  rolloutWriter?: import('./rollout-writer').SessionRolloutWriter;
  maxStoredHistoryItems?: number;
  maxStoredOutputChars?: number;
  sessionEventStreamHub?: import('./session-event-stream').SessionEventStreamHub;
  maxStreamEntries?: number;
  relayLogger?: (record: SessionRelayLogRecord) => void;
};

export type ToolApprovalDecision = {
  submissionId: string;
  sessionId: string;
  gateKeys: string[];
  decision: 'approved' | 'denied';
  approvalRequestId?: string;
  toolCallId?: string;
  toolName?: string;
};

export const CoreSessionSnapshotSchema = z
  .object({
    sessionId: z.string().min(1),
    agentId: z.string().min(1).default('general'),
    project: z
      .object({
        projectId: z.string().min(1),
        projectName: z.string().min(1),
        projectPath: z.string().min(1),
        instructionSources: z.array(z.string()).default([]),
        instructionText: z.string().optional(),
      })
      .strict()
      .optional(),
    transcriptHistory: z.array(ResponseItemSchema).default([]),
    canonicalTurnItems: z.array(CanonicalTurnItemSchema).default([]),
    history: z.array(ResponseItemSchema),
    events: z.array(ReactRuntimeEventSchema),
    protocolEvents: z.array(BaseAgentEventSchema),
    streamLog: z.array(SessionStreamEntrySchema).default([]),
    streamSequence: z.number().int().min(0).default(0),
    approvedToolApprovals: z.array(ApprovedToolApprovalSchema).default([]),
    deniedToolApprovals: z.array(ApprovedToolApprovalSchema).default([]),
    pendingUserInputs: z.array(ResponseItemSchema).default([]),
    approvalPolicy: z
      .enum(['on-request', 'never'])
      .default(DEFAULT_APPROVAL_POLICY),
    permissionPresetId: z
      .enum(['auto', 'full-access'])
      .default(DEFAULT_PERMISSION_PRESET_ID),
    modelSlug: ModelSlugSchema.default(defaultModelSlugFromEnv()),
    reasoningEffort: ReasoningEffortSchema.default(
      defaultReasoningEffortFromEnv(),
    ),
    activeTurnId: z.string().min(1).optional(),
    referenceContextBaseline: TurnReferenceContextSchema.optional(),
    historyVersion: z.number().int().min(0).default(0),
    contextWindowId: z.string().min(1).optional(),
    previousContextWindowId: z.string().min(1).optional(),
    worldStateBaselineId: z.string().min(1).optional(),
    worldStateBaseline: WorldStateSnapshotSchema.optional(),
    worldStateContext: z.array(ResponseItemSchema).default([]),
    contextWindowUsage: ModelTokenUsageSchema.optional(),
    sessionSamplesUsed: z.number().int().min(0).default(0),
    sessionTokensUsed: z.number().min(0).default(0),
    artifacts: z.array(z.unknown()).optional(),
    artifactPayloads: z.array(z.unknown()).optional(),
  })
  .transform((session) => {
    const {
      artifacts: _ignoredArtifacts,
      artifactPayloads: _ignoredArtifactPayloads,
      ...rest
    } = session;
    void _ignoredArtifacts;
    void _ignoredArtifactPayloads;
    const transcriptHistory =
      rest.transcriptHistory.length > 0
        ? rest.transcriptHistory
        : [...rest.history];
    const contextDefaults =
      rest.contextWindowId === undefined
        ? createInitialContextManagerState()
        : undefined;
    return {
      ...rest,
      transcriptHistory,
      canonicalTurnItems: rest.canonicalTurnItems,
      historyVersion: rest.historyVersion ?? 0,
      contextWindowId:
        rest.contextWindowId ?? contextDefaults?.contextWindowId ?? '',
    };
  });

export const CoreSessionReplaySchema = z.object({
  format: z.literal('base-agent-session-replay-v1'),
  sessions: z.array(CoreSessionSnapshotSchema),
});

export function cloneProjectContext(
  project: CoreSessionProjectContext,
): CoreSessionProjectContext {
  return {
    projectId: project.projectId,
    projectName: project.projectName,
    projectPath: project.projectPath,
    instructionSources: [...project.instructionSources],
    ...(project.instructionText === undefined
      ? {}
      : { instructionText: project.instructionText }),
  };
}
