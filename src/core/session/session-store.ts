import { Injectable } from '@nestjs/common';
import {
  type ApprovedToolApproval,
  type BaseAgentEvent,
  type ReactRuntimeEvent,
  type ResponseItem,
  type ToolResult,
  type ApprovalPolicy,
  type PermissionPresetId,
  normalizeSessionSettings,
} from '../../protocol/protocol';
import { cloneThreadState } from '../thread/thread-state';
export type {
  ReviewArtifactFilePayload,
  ReviewArtifactPayload,
  ReviewArtifactSummary,
} from '../artifact/artifact-projector';
export type {
  CoreSessionSnapshot,
  CoreSessionProjectContext,
  CoreSessionStoreOptions,
  ToolApprovalDecision,
} from './session-snapshot';
import {
  cloneProjectContext,
  type CoreSessionSnapshot,
  type CoreSessionProjectContext,
  type CoreSessionStoreOptions,
  type ToolApprovalDecision,
} from './session-snapshot';
import {
  createEmptySessionSnapshot,
  exportSessionStoreReplay,
  hydrateSessionStoreFromReplay,
  hydrateSessionStoreFromRolloutDir,
} from './session-replay-io';
import {
  maybeCompactStoredHistoryForStore,
  recordApprovalsForStore,
  recordPendingInputsForStore,
  recordRolloutLineForStore,
  recordSessionSettingsForStore,
} from './session-store-rollout-hooks';
import {
  type PendingToolApprovalWaiter,
  clearPendingToolApprovalWaiter as clearPendingToolApprovalWaiterImpl,
  recordApprovedToolApproval as recordApprovedToolApprovalImpl,
  recordDeniedToolApproval as recordDeniedToolApprovalImpl,
  resolvePendingToolApprovalsForSession as resolvePendingToolApprovalsForSessionImpl,
  resolveToolApprovalDecision as resolveToolApprovalDecisionImpl,
  waitForToolApproval as waitForToolApprovalImpl,
} from './session-approval-state';
import {
  type ActiveTurnFinishWaiter,
  type ActiveTurnRecord,
  abortActiveTurn as abortActiveTurnImpl,
  abortSignalForTurn as abortSignalForTurnImpl,
  cancellationSubmissionIdForTurn as cancellationSubmissionIdForTurnImpl,
  drainPendingInputForTurn as drainPendingInputForTurnImpl,
  enqueuePendingInput as enqueuePendingInputImpl,
  finishTurn as finishTurnImpl,
  getActiveTurn as getActiveTurnImpl,
  hasActiveTurn as hasActiveTurnImpl,
  hasPendingInputForTurn as hasPendingInputForTurnImpl,
  isTurnCancelled as isTurnCancelledImpl,
  resolveActiveTurnFinishWaiters as resolveActiveTurnFinishWaitersImpl,
  tryBeginTurn as tryBeginTurnImpl,
  waitForTurnToFinish as waitForTurnToFinishImpl,
} from './session-turn-state';
import {
  appendCanonicalTurnItems as appendCanonicalTurnItemsImpl,
  appendEvents as appendEventsImpl,
  appendHistory as appendHistoryImpl,
  appendTurn as appendTurnImpl,
  latestUserMessageForRetry as latestUserMessageForRetryImpl,
  prepareSessionHistoryForPrompt,
  pruneProtocolEventsForTurnInSession as pruneProtocolEventsForTurnInSessionImpl,
  replaceHistoryForAutoCompact as replaceHistoryForAutoCompactImpl,
  replaceLatestUserMessageForRetry as replaceLatestUserMessageForRetryImpl,
} from './session-history';
import type { PromptHistoryOptions } from '../history/history';
import {
  computeContextHistoryUpdates,
  type TurnReferenceContext,
} from '../instructions/reference-context';
import {
  createSessionRelayLogRecord,
  ensureSessionStreamState,
  listSessionStreamEntriesAfter,
  migrateLegacySessionStreamLog,
  publishAppendedSessionStreamEntries,
  rebuildSessionStreamLogFromBatches,
  type SessionStreamEntry,
} from './session-event-stream';
import {
  relayEntriesFromRolloutLines,
  readRolloutLinesWithDiagnostics,
  streamAppendBatchesFromRolloutLines,
} from './session-rollout';
import { resolvePerSessionRolloutFilePath } from './session-rollout-paths';
import {
  computeWorldStateUpdate,
  type WorldStateSnapshot,
} from '../context/world-state/world-state';

@Injectable()
export class CoreSessionStore {
  private readonly sessions = new Map<string, CoreSessionSnapshot>();
  private readonly activeTurns = new Map<string, ActiveTurnRecord>();
  private readonly pendingToolApprovalWaiters: PendingToolApprovalWaiter[] = [];
  private readonly activeTurnFinishWaiters = new Map<
    string,
    ActiveTurnFinishWaiter[]
  >();

  constructor(private readonly options: CoreSessionStoreOptions = {}) {
    if (this.options.rolloutSessionsDir !== undefined) {
      hydrateSessionStoreFromRolloutDir(
        this.sessions,
        this.activeTurns,
        this.options.rolloutSessionsDir,
      );
      const maxStreamEntries = this.options.maxStreamEntries ?? 4096;
      for (const session of this.sessions.values()) {
        if (session.streamLog.length > maxStreamEntries) {
          session.streamLog.splice(
            0,
            session.streamLog.length - maxStreamEntries,
          );
        }
      }
    }
  }

  static fromReplay(
    input: unknown,
    options?: {
      rolloutStreamBatches?: Map<
        string,
        import('./session-event-stream').SessionStreamAppendBatch[]
      >;
    },
  ): CoreSessionStore {
    const store = new CoreSessionStore();
    const rolloutStreamBatches = options?.rolloutStreamBatches;
    hydrateSessionStoreFromReplay(
      store.sessions,
      store.activeTurns,
      input,
      rolloutStreamBatches === undefined ? undefined : { rolloutStreamBatches },
    );
    return store;
  }

  getOrCreateSession(sessionId: string, agentId?: string): CoreSessionSnapshot {
    return this.clonePreparedSession(
      this.getOrCreateCanonicalSession(sessionId, agentId),
    );
  }

  private getOrCreateCanonicalSession(
    sessionId: string,
    agentId?: string,
  ): CoreSessionSnapshot {
    const existing = this.sessions.get(sessionId);
    if (existing !== undefined) {
      if (agentId !== undefined && existing.agentId !== agentId) {
        throw new Error(
          `Session ${sessionId} is bound to agent ${existing.agentId}.`,
        );
      }
      this.prepareCanonicalSessionStream(existing);
      return existing;
    }

    const created = createEmptySessionSnapshot(sessionId, agentId ?? 'general');
    this.prepareCanonicalSessionStream(created);
    this.sessions.set(sessionId, created);
    recordRolloutLineForStore(this.options, {
      type: 'session_opened',
      sessionId,
      agentId: created.agentId,
    });
    return created;
  }

  private prepareCanonicalSessionStream(session: CoreSessionSnapshot): void {
    ensureSessionStreamState(session);
    migrateLegacySessionStreamLog(session);
  }

  private clonePreparedSession(
    session: CoreSessionSnapshot,
  ): CoreSessionSnapshot {
    return {
      sessionId: session.sessionId,
      agentId: session.agentId,
      ...(session.project === undefined
        ? {}
        : { project: cloneProjectContext(session.project) }),
      transcriptHistory: [...session.transcriptHistory],
      canonicalTurnItems: [...session.canonicalTurnItems],
      history: [...session.history],
      events: [...session.events],
      protocolEvents: [...session.protocolEvents],
      streamLog: [...session.streamLog],
      streamSequence: session.streamSequence,
      approvedToolApprovals: [...session.approvedToolApprovals],
      deniedToolApprovals: [...session.deniedToolApprovals],
      pendingUserInputs: [...session.pendingUserInputs],
      approvalPolicy: session.approvalPolicy,
      permissionPresetId: session.permissionPresetId,
      modelSlug: session.modelSlug,
      reasoningEffort: session.reasoningEffort,
      threadState: cloneThreadState(session.threadState),
      ...(session.activeTurnId === undefined
        ? {}
        : { activeTurnId: session.activeTurnId }),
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
      worldStateContext: [...session.worldStateContext],
      ...(session.contextWindowUsage === undefined
        ? {}
        : { contextWindowUsage: { ...session.contextWindowUsage } }),
      sessionSamplesUsed: session.sessionSamplesUsed,
      sessionTokensUsed: session.sessionTokensUsed,
    };
  }

  sessionBudgetUsage(sessionId: string): { samples: number; tokens: number } {
    const session = this.getOrCreateCanonicalSession(sessionId);
    return {
      samples: session.sessionSamplesUsed,
      tokens: session.sessionTokensUsed,
    };
  }

  recordSessionBudgetUsage(
    sessionId: string,
    usage: { samples: number; tokens: number },
  ): void {
    const session = this.getOrCreateCanonicalSession(sessionId);
    session.sessionSamplesUsed = Math.max(0, Math.trunc(usage.samples));
    session.sessionTokensUsed = Math.max(0, usage.tokens);
    recordRolloutLineForStore(this.options, {
      type: 'session_budget_updated',
      sessionId,
      samples: session.sessionSamplesUsed,
      tokens: session.sessionTokensUsed,
      accounting: 'weighted_rollout',
    });
  }

  contextWindowUsage(
    sessionId: string,
  ): import('../../protocol/protocol').ModelTokenUsage | undefined {
    const usage =
      this.getOrCreateCanonicalSession(sessionId).contextWindowUsage;
    return usage === undefined ? undefined : { ...usage };
  }

  recordContextWindowUsage(
    sessionId: string,
    usage: import('../../protocol/protocol').ModelTokenUsage | undefined,
  ): void {
    const session = this.getOrCreateCanonicalSession(sessionId);
    if (usage === undefined) {
      delete session.contextWindowUsage;
    } else {
      session.contextWindowUsage = { ...usage };
    }
    recordRolloutLineForStore(this.options, {
      type: 'context_window_usage_updated',
      sessionId,
      usage: usage === undefined ? null : { ...usage },
    });
  }

  recordReferenceContextStep(
    sessionId: string,
    next: TurnReferenceContext,
  ): ResponseItem[] {
    const session = this.getOrCreateCanonicalSession(sessionId);
    const { items, baseline } = computeContextHistoryUpdates({
      previous: session.referenceContextBaseline,
      next,
    });
    session.referenceContextBaseline = baseline;
    if (items.length > 0) {
      this.appendHistory(sessionId, items);
    }
    return items;
  }

  recordWorldStateStep(
    sessionId: string,
    current: WorldStateSnapshot,
  ): ResponseItem[] {
    const session = this.getOrCreateCanonicalSession(sessionId);
    const update = computeWorldStateUpdate({
      previous: session.worldStateBaseline,
      current,
      history: session.worldStateContext,
    });
    session.worldStateBaseline = current;
    if (update.rollout?.kind === 'full') {
      recordRolloutLineForStore(this.options, {
        type: 'world_state_full',
        sessionId,
        state: update.rollout.state,
      });
    } else if (update.rollout?.kind === 'patch') {
      recordRolloutLineForStore(this.options, {
        type: 'world_state_patch',
        sessionId,
        patch: update.rollout.patch,
      });
    }
    session.worldStateContext.push(...update.items);
    return [...session.worldStateContext];
  }

  getSession(sessionId: string): CoreSessionSnapshot | undefined {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return undefined;
    }
    this.prepareCanonicalSessionStream(session);
    return this.clonePreparedSession(session);
  }

  listRelayEntriesAfter(
    sessionId: string,
    afterSequence: number,
  ): {
    entries: SessionStreamEntry[];
    diagnostics: {
      parseFailureCount: number;
      ordinalGapCount: number;
      lastValidOrdinal?: number;
    };
  } {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return {
        entries: [],
        diagnostics: { parseFailureCount: 0, ordinalGapCount: 0 },
      };
    }
    this.prepareCanonicalSessionStream(session);
    let entries = listSessionStreamEntriesAfter(session, afterSequence);
    const diagnostics = {
      parseFailureCount: 0,
      ordinalGapCount: 0,
    } as {
      parseFailureCount: number;
      ordinalGapCount: number;
      lastValidOrdinal?: number;
    };
    const earliestInMemory = session.streamLog[0]?.streamSequence ?? 1;
    if (
      this.options.rolloutSessionsDir !== undefined &&
      afterSequence < earliestInMemory - 1
    ) {
      const readResult = readRolloutLinesWithDiagnostics(
        resolvePerSessionRolloutFilePath(
          sessionId,
          this.options.rolloutSessionsDir,
        ),
      );
      diagnostics.parseFailureCount = readResult.parseFailureCount;
      diagnostics.ordinalGapCount = readResult.ordinalGapCount;
      if (readResult.lastValidOrdinal !== undefined) {
        diagnostics.lastValidOrdinal = readResult.lastValidOrdinal;
      }
      const batches = streamAppendBatchesFromRolloutLines(readResult.lines).get(
        sessionId,
      );
      const persistedRelayEntries = relayEntriesFromRolloutLines(
        readResult.lines,
      ).get(sessionId);
      if (persistedRelayEntries !== undefined) {
        const bySequence = new Map<number, SessionStreamEntry>();
        for (const entry of [
          ...persistedRelayEntries.filter(
            (candidate) => candidate.streamSequence > afterSequence,
          ),
          ...entries,
        ]) {
          bySequence.set(entry.streamSequence, entry);
        }
        entries = [...bySequence.values()].sort(
          (left, right) => left.streamSequence - right.streamSequence,
        );
      } else if (batches !== undefined) {
        const replaySession = createEmptySessionSnapshot(sessionId);
        rebuildSessionStreamLogFromBatches(replaySession, batches);
        const bySequence = new Map<number, SessionStreamEntry>();
        for (const entry of [
          ...listSessionStreamEntriesAfter(replaySession, afterSequence),
          ...entries,
        ]) {
          bySequence.set(entry.streamSequence, entry);
        }
        entries = [...bySequence.values()].sort(
          (left, right) => left.streamSequence - right.streamSequence,
        );
      }
    }
    return { entries, diagnostics };
  }

  listSessions(): CoreSessionSnapshot[] {
    return [...this.sessions.keys()].flatMap((sessionId) => {
      const session = this.getSession(sessionId);
      return session === undefined ? [] : [session];
    });
  }

  exportReplay(): string {
    return exportSessionStoreReplay(this.sessions);
  }

  bindSessionProject(
    sessionId: string,
    project: CoreSessionProjectContext,
  ): void {
    const session = this.getOrCreateCanonicalSession(sessionId);
    session.project = cloneProjectContext(project);
    recordRolloutLineForStore(this.options, {
      type: 'project_bound',
      sessionId,
      project: session.project,
    });
  }

  getSessionProject(sessionId: string): CoreSessionProjectContext | undefined {
    const project = this.sessions.get(sessionId)?.project;
    return project === undefined ? undefined : cloneProjectContext(project);
  }

  hasActiveTurn(sessionId: string): boolean {
    return hasActiveTurnImpl(this.activeTurns, sessionId);
  }

  getActiveTurn(
    sessionId: string,
  ): { turnId: string; cancelled: boolean } | undefined {
    return getActiveTurnImpl(this.activeTurns, sessionId);
  }

  waitForTurnToFinish(sessionId: string, turnId: string): Promise<void> {
    return waitForTurnToFinishImpl(
      this.activeTurns,
      this.activeTurnFinishWaiters,
      sessionId,
      turnId,
    );
  }

  tryBeginTurn(
    sessionId: string,
    turnId: string,
  ): { status: 'started' } | { status: 'active'; activeTurnId: string } {
    const session = this.getOrCreateCanonicalSession(sessionId);
    return tryBeginTurnImpl(
      session,
      this.activeTurns,
      (line) => recordRolloutLineForStore(this.options, line),
      sessionId,
      turnId,
    );
  }

  finishTurn(sessionId: string, turnId: string): void {
    const session = this.getOrCreateCanonicalSession(sessionId);
    finishTurnImpl(
      session,
      this.activeTurns,
      (line) => recordRolloutLineForStore(this.options, line),
      (input) => this.clearPendingToolApprovalWaiter(input),
      sessionId,
      turnId,
    );
  }

  abortActiveTurn(
    sessionId: string,
    cancellationSubmissionId?: string,
  ): { status: 'idle' } | { status: 'cancelled'; turnId: string } {
    return abortActiveTurnImpl(
      this.activeTurns,
      sessionId,
      cancellationSubmissionId,
    );
  }

  abortSignalForTurn(
    sessionId: string,
    turnId: string,
  ): AbortSignal | undefined {
    return abortSignalForTurnImpl(this.activeTurns, sessionId, turnId);
  }

  isTurnCancelled(sessionId: string, turnId: string): boolean {
    return isTurnCancelledImpl(this.activeTurns, sessionId, turnId);
  }

  cancellationSubmissionIdForTurn(
    sessionId: string,
    turnId: string,
  ): string | undefined {
    return cancellationSubmissionIdForTurnImpl(
      this.activeTurns,
      sessionId,
      turnId,
    );
  }

  enqueuePendingInput(input: {
    sessionId: string;
    expectedTurnId?: string;
    item: ResponseItem;
  }):
    | { status: 'accepted'; turnId: string }
    | { status: 'queued' }
    | { status: 'turn_mismatch'; actualTurnId?: string } {
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    return enqueuePendingInputImpl(
      session,
      this.activeTurns,
      (s) => recordPendingInputsForStore(this.options, s),
      input,
    );
  }

  hasPendingInputForTurn(sessionId: string, turnId: string): boolean {
    return hasPendingInputForTurnImpl(
      this.activeTurns,
      this.sessions,
      sessionId,
      turnId,
    );
  }

  drainPendingInputForTurn(sessionId: string, turnId: string): ResponseItem[] {
    const session = this.getOrCreateCanonicalSession(sessionId);
    return drainPendingInputForTurnImpl(
      session,
      this.activeTurns,
      (s) => recordPendingInputsForStore(this.options, s),
      sessionId,
      turnId,
    );
  }

  recordApprovedToolApproval(approval: ApprovedToolApproval): void {
    const session = this.getOrCreateCanonicalSession(approval.sessionId);
    recordApprovedToolApprovalImpl(
      session,
      (s) => recordApprovalsForStore(this.options, s),
      approval,
    );
  }

  recordDeniedToolApproval(approval: ApprovedToolApproval): void {
    const session = this.getOrCreateCanonicalSession(approval.sessionId);
    recordDeniedToolApprovalImpl(
      session,
      (s) => recordApprovalsForStore(this.options, s),
      approval,
    );
  }

  approvedToolApprovalsFor(sessionId: string): ApprovedToolApproval[] {
    return [
      ...this.getOrCreateCanonicalSession(sessionId).approvedToolApprovals,
    ];
  }

  deniedToolApprovalsFor(sessionId: string): ApprovedToolApproval[] {
    return [...this.getOrCreateCanonicalSession(sessionId).deniedToolApprovals];
  }

  sessionSettingsFor(sessionId: string): {
    approvalPolicy: ApprovalPolicy;
    permissionPresetId: PermissionPresetId;
    modelSlug: string;
    reasoningEffort: import('../../protocol/model-settings').ReasoningEffort;
  } {
    const session = this.getOrCreateCanonicalSession(sessionId);
    return {
      approvalPolicy: session.approvalPolicy,
      permissionPresetId: session.permissionPresetId,
      modelSlug: session.modelSlug,
      reasoningEffort: session.reasoningEffort,
    };
  }

  updateSessionSettings(input: {
    sessionId: string;
    approvalPolicy?: ApprovalPolicy;
    permissionPresetId?: PermissionPresetId;
    modelSlug?: string;
    reasoningEffort?: import('../../protocol/model-settings').ReasoningEffort;
  }): {
    approvalPolicy: ApprovalPolicy;
    permissionPresetId: PermissionPresetId;
    modelSlug: string;
    reasoningEffort: import('../../protocol/model-settings').ReasoningEffort;
  } {
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    const normalized = normalizeSessionSettings({
      approvalPolicy: input.approvalPolicy ?? session.approvalPolicy,
      permissionPresetId:
        input.permissionPresetId ?? session.permissionPresetId,
      modelSlug: input.modelSlug ?? session.modelSlug,
      reasoningEffort: input.reasoningEffort ?? session.reasoningEffort,
    });
    session.approvalPolicy = normalized.approvalPolicy;
    session.permissionPresetId = normalized.permissionPresetId;
    session.modelSlug = normalized.modelSlug;
    session.reasoningEffort = normalized.reasoningEffort;
    recordSessionSettingsForStore(this.options, session);
    return normalized;
  }

  waitForToolApproval(input: {
    sessionId: string;
    turnId: string;
    approvalRequestId: string;
    toolCallId: string;
    toolName: string;
  }): Promise<ToolApprovalDecision> {
    return waitForToolApprovalImpl(
      this.pendingToolApprovalWaiters,
      (i) => this.clearPendingToolApprovalWaiter(i),
      input,
    );
  }

  resolveToolApprovalDecision(decision: ToolApprovalDecision): boolean {
    return resolveToolApprovalDecisionImpl(
      this.pendingToolApprovalWaiters,
      decision,
    );
  }

  resolvePendingToolApprovalsForSession(input: {
    sessionId: string;
    submissionId: string;
  }): ToolApprovalDecision[] {
    return resolvePendingToolApprovalsForSessionImpl(
      this.sessions,
      this.pendingToolApprovalWaiters,
      (approval) => this.recordApprovedToolApproval(approval),
      (decision) => this.resolveToolApprovalDecision(decision),
      input,
    );
  }

  clearPendingToolApprovalWaiter(input: {
    sessionId: string;
    turnId?: string;
    approvalRequestId?: string;
  }): void {
    clearPendingToolApprovalWaiterImpl(this.pendingToolApprovalWaiters, input);
  }

  pruneProtocolEventsForTurnInSession(input: {
    sessionId: string;
    turnId: string;
  }): void {
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    pruneProtocolEventsForTurnInSessionImpl(session, input);
  }

  latestUserMessageForRetry(
    sessionId: string,
  ): { clientId: string; content: string } | undefined {
    const session = this.sessions.get(sessionId);
    return session === undefined
      ? undefined
      : latestUserMessageForRetryImpl(session);
  }

  recordCanonicalTurnItems(input: {
    sessionId: string;
    turnId: string;
    items: ResponseItem[];
  }): void {
    if (input.items.length === 0) {
      return;
    }
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    appendCanonicalTurnItemsImpl(
      session,
      (line) => recordRolloutLineForStore(this.options, line),
      input,
    );
  }

  replaceLatestUserMessageForRetry(input: {
    sessionId: string;
    retryOfClientUserMessageId: string;
    item: ResponseItem;
  }): { status: 'replaced' } | { status: 'not_found' | 'not_latest_user' } {
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    return replaceLatestUserMessageForRetryImpl(
      session,
      (line) => recordRolloutLineForStore(this.options, line),
      input,
    );
  }

  replaceHistoryForAutoCompact(input: {
    sessionId: string;
    history: ResponseItem[];
    omittedItemCount: number;
    activeTurnTail?: ResponseItem[];
    tokenBudget?: {
      effectiveTokens: number;
      tokenSource: 'provider_total' | 'char_estimate';
      autoCompactTokenLimit: number;
    };
  }): import('../../protocol/protocol').BaseAgentEvent {
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    const protocolEvent = replaceHistoryForAutoCompactImpl(
      session,
      (line) => recordRolloutLineForStore(this.options, line),
      input,
    );
    this.recordContextWindowUsage(input.sessionId, undefined);
    session.worldStateContext = [];
    this.appendEvents({
      sessionId: input.sessionId,
      events: [],
      protocolEvents: [protocolEvent],
    });
    return protocolEvent;
  }

  appendHistory(sessionId: string, items: ResponseItem[]): void {
    const session = this.getOrCreateCanonicalSession(sessionId);
    const compactedEvent = appendHistoryImpl(
      session,
      (line) => recordRolloutLineForStore(this.options, line),
      (s) => maybeCompactStoredHistoryForStore(this.options, s),
      sessionId,
      items,
    );
    if (compactedEvent !== undefined) {
      this.appendEvents({
        sessionId,
        events: [],
        protocolEvents: [compactedEvent],
      });
    }
  }

  appendCompletedTurnItems(input: {
    sessionId: string;
    turnId: string;
    items: ResponseItem[];
  }): void {
    if (input.items.length === 0) {
      return;
    }
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    appendCanonicalTurnItemsImpl(
      session,
      (line) => recordRolloutLineForStore(this.options, line),
      input,
    );
    this.appendHistory(input.sessionId, input.items);
  }

  prepareHistoryForPrompt(
    sessionId: string,
    options: PromptHistoryOptions = {},
  ): ResponseItem[] {
    const session = this.getOrCreateCanonicalSession(sessionId);
    return prepareSessionHistoryForPrompt(session, options);
  }

  appendEvents(input: {
    sessionId: string;
    events: ReactRuntimeEvent[];
    protocolEvents: BaseAgentEvent[];
    traceId?: string;
    traceState?: string;
  }): void {
    const session = this.getOrCreateCanonicalSession(input.sessionId);
    const appendedEntries = appendEventsImpl(
      session,
      (line) => recordRolloutLineForStore(this.options, line),
      input,
    );
    const maxStreamEntries = this.options.maxStreamEntries ?? 4096;
    if (session.streamLog.length > maxStreamEntries) {
      session.streamLog.splice(0, session.streamLog.length - maxStreamEntries);
    }
    for (const entry of appendedEntries) {
      this.options.relayLogger?.(
        createSessionRelayLogRecord(input.sessionId, entry),
      );
    }
    publishAppendedSessionStreamEntries({
      hub: this.options.sessionEventStreamHub,
      sessionId: input.sessionId,
      appendedEntries,
    });
  }

  appendTurn(
    sessionId: string,
    input: {
      turnId: string;
      history: ResponseItem[];
      events: ReactRuntimeEvent[];
      protocolEvents: BaseAgentEvent[];
      toolResults: ToolResult[];
    },
  ): CoreSessionSnapshot {
    const session = this.getOrCreateCanonicalSession(sessionId);
    appendTurnImpl(
      session,
      (line) => recordRolloutLineForStore(this.options, line),
      (id, items) => this.appendHistory(id, items),
      (evt) => this.appendEvents(evt),
      sessionId,
      input,
    );
    const snapshot = this.getSession(sessionId);
    if (snapshot === undefined) {
      throw new Error(`Session ${sessionId} was not persisted.`);
    }
    return snapshot;
  }

  resolveActiveTurnFinishWaiters(sessionId: string, turnId: string): void {
    resolveActiveTurnFinishWaitersImpl(
      this.activeTurnFinishWaiters,
      sessionId,
      turnId,
    );
  }
}
