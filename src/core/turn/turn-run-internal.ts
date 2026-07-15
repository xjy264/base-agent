import {
  ReactTurnRequestSchema,
  createBaseAgentTurnCompletedEvent,
  createBaseAgentTurnFailedEvent,
  createBaseAgentTurnStartedEvent,
  type BaseAgentEvent,
  type ReactRuntimeEvent,
  type ReactTurnResult,
  type ResponseItem,
  type ModelTokenUsage,
  type ToolResult,
} from '../../protocol/protocol';
import {
  createSystemInstructionItem,
  getBaseAgentBaseInstructions,
} from '../instructions/base-instructions';
import { contextualUserInstructionItemForTurn } from '../instructions/contextual-user-instructions';
import { developerInstructionItemForTurn } from '../instructions/developer-instructions';
import { resolveModelSettingsForTurn } from '../../protocol/model-settings';

import {
  estimatePromptTokenCount,
  runAutoCompactTurn,
} from '../history/auto-compact';
import { resolveCompactionBudget } from '../history/compaction-policy';
import { consumeResponsesSample } from './turn-model-sampling';
import { availableSkillsInstructionsTextForTurn } from '../instructions/skill-instructions';
import {
  createSessionProjectContext,
  isAbortLikeError,
  projectInstructionItemForTurn,
} from './turn-session';
import { TurnDiffTracker } from '../diff/turn-diff-tracker';
import { completeTurn } from './turn-lifecycle';
import {
  accumulateSessionTokenUsage,
  resolveBudgetExhaustionReason,
  resolveSessionBudgetLimits,
  weightedRolloutTokenUsage,
} from '../session/session-budget';
import { resolveMaxIterationTerminalReason } from './turn-terminal-reason';
import { commitToolResult } from './turn-tool-commit';
import {
  effectiveApprovalPolicy,
  effectivePermissionProfile,
  syncTurnRequestSessionSettings,
  uniqueApprovedGateKeys,
} from './turn-run-settings';
import {
  handleTurnEditRetry,
  initialTurnItemsForRequest,
} from './turn-run-edit-retry';
import { buildTurnReferenceContext } from '../instructions/reference-context';
import { createWorldStateStepSnapshot } from '../context/world-state/world-state';
import { createUuidV7 } from '../../protocol/uuid-v7';
import { permissionProfileForPreset } from '../../protocol/permission-profile';
import { discoveredAgentRegistry } from '../../agents/discovery';

export type { TurnRunInternalDeps } from './turn-run-deps';
import type { TurnRunInternalDeps } from './turn-run-deps';

export async function runTurnInternal(
  deps: TurnRunInternalDeps,
  input: unknown,
  onStreamEvent?: (event: ReactRuntimeEvent | BaseAgentEvent) => void,
  internalOptions: {
    testSampleLimit?: number;
    turnId?: string;
    traceId?: string;
    traceState?: string;
  } = {},
): Promise<ReactTurnResult> {
  const request = ReactTurnRequestSchema.parse(input);
  const turnId = internalOptions.turnId ?? createUuidV7();
  const sessionId = request.sessionId ?? createUuidV7();
  const turnStartedAtMs = Date.now();
  const existingSession = deps.sessions.getSession(sessionId);
  const agents = deps.agents ?? discoveredAgentRegistry;
  const agentId =
    request.agentId ?? existingSession?.agentId ?? agents.getDefaultAgentId();
  const agent = agents.requireAgent(agentId);
  const terminalTiming = (): {
    startedAtMs: number;
    completedAtMs: number;
    durationMs: number;
  } => {
    const completedAtMs = Date.now();
    return {
      startedAtMs: turnStartedAtMs,
      completedAtMs,
      durationMs: Math.max(0, completedAtMs - turnStartedAtMs),
    };
  };
  deps.sessions.getOrCreateSession(sessionId, agentId);
  syncTurnRequestSessionSettings(deps, sessionId, request);
  const activeTurn = deps.sessions.tryBeginTurn(sessionId, turnId);
  const turnDiffTracker = new TurnDiffTracker();
  const events: ReactRuntimeEvent[] = [];
  const protocolEvents: BaseAgentEvent[] = [];
  let persistedRuntimeEventCount = 0;
  let persistedProtocolEventCount = 0;
  const pushRuntimeEvent = (event: ReactRuntimeEvent): void => {
    events.push(event);
    deps.sessions.appendEvents({
      sessionId,
      events: [event],
      protocolEvents: [],
      ...(internalOptions.traceId === undefined
        ? {}
        : { traceId: internalOptions.traceId }),
      ...(internalOptions.traceState === undefined
        ? {}
        : { traceState: internalOptions.traceState }),
    });
    persistedRuntimeEventCount = events.length;
    onStreamEvent?.(event);
  };
  const pushProtocolEvent = (event: BaseAgentEvent): void => {
    protocolEvents.push(event);
    deps.sessions.appendEvents({
      sessionId,
      events: [],
      protocolEvents: [event],
      ...(internalOptions.traceId === undefined
        ? {}
        : { traceId: internalOptions.traceId }),
      ...(internalOptions.traceState === undefined
        ? {}
        : { traceState: internalOptions.traceState }),
    });
    persistedProtocolEventCount = protocolEvents.length;
    onStreamEvent?.(event);
  };
  const persistProtocolEvents = (): void => {
    const pendingProtocolEvents = protocolEvents.slice(
      persistedProtocolEventCount,
    );
    if (pendingProtocolEvents.length === 0) {
      return;
    }
    deps.sessions.appendEvents({
      sessionId,
      events: [],
      protocolEvents: pendingProtocolEvents,
      ...(internalOptions.traceId === undefined
        ? {}
        : { traceId: internalOptions.traceId }),
      ...(internalOptions.traceState === undefined
        ? {}
        : { traceState: internalOptions.traceState }),
    });
    persistedProtocolEventCount = protocolEvents.length;
  };
  const toolResults: ToolResult[] = [];

  pushProtocolEvent(
    createBaseAgentTurnStartedEvent({
      sessionId,
      turnId,
      startedAtMs: turnStartedAtMs,
    }),
  );

  if (activeTurn.status === 'active') {
    const message = `Session ${sessionId} already has an active turn ${activeTurn.activeTurnId}.`;
    const timing = terminalTiming();
    const error = {
      code: 'active_turn_exists',
      message,
      retryable: true,
    } as const;
    pushRuntimeEvent({
      type: 'turn.started',
      turnId,
      sessionId,
    });
    pushRuntimeEvent({
      type: 'turn.completed',
      turnId,
      sessionId,
      status: 'failed',
    });
    pushProtocolEvent(
      createBaseAgentTurnFailedEvent({ sessionId, turnId, message, error }),
    );
    pushProtocolEvent(
      createBaseAgentTurnCompletedEvent({
        sessionId,
        turnId,
        status: 'failed',
        ...timing,
        error,
      }),
    );
    return completeTurn(deps, {
      turnId,
      sessionId,
      status: 'failed',
      finalMessage: message,
      events,
      protocolEvents,
      toolResults,
      turnItems: [],
      persistedRuntimeEventCount,
      persistedProtocolEventCount,
    });
  }

  const mailboxTurnItems =
    request.bootstrapFromMailbox === true
      ? deps.sessions.drainPendingInputForTurn(sessionId, turnId)
      : [];

  const sessionModelSettings = deps.sessions.sessionSettingsFor(sessionId);
  const modelSettings = resolveModelSettingsForTurn({
    request: {
      ...(request.modelSlug === undefined
        ? {}
        : { modelSlug: request.modelSlug }),
      ...(request.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: request.reasoningEffort }),
    },
    session: sessionModelSettings,
  });
  const systemItem = createSystemInstructionItem(
    getBaseAgentBaseInstructions(agent, { modelSlug: modelSettings.modelSlug }),
  );
  const resolvedProject = deps.projects.resolveProject({
    projectId: request.projectId,
    cwd: request.cwd,
  });
  const approvalPolicy = effectiveApprovalPolicy(deps, sessionId, request);
  const approvedGateKeys = uniqueApprovedGateKeys(
    deps.sessions.approvedToolApprovalsFor(sessionId),
    request.approvedToolApprovals,
  );
  // Codex snapshots skill availability before its sampling loop. The catalog
  // is stable developer context for this turn, not mutable World State.
  const skillInstructions = availableSkillsInstructionsTextForTurn({
    skills: deps.skills,
    agentId,
  });
  const developerInstructionItem = developerInstructionItemForTurn({
    approvalPolicy,
    approvedGateKeys,
    skillInstructions,
  });
  const projectInstructionItem = projectInstructionItemForTurn(
    { sessions: deps.sessions },
    {
      sessionId,
      project: resolvedProject,
    },
  );
  const contextualUserItem = contextualUserInstructionItemForTurn({
    environment: {
      cwd: request.cwd ?? resolvedProject.path,
      projectPath: resolvedProject.path,
      approvalPolicy,
      approvedGateKeys,
    },
    projectInstructions:
      projectInstructionItem?.type === 'message'
        ? projectInstructionItem.content
        : undefined,
  });
  if (request.retryOfClientUserMessageId !== undefined) {
    const editRetryResult = await handleTurnEditRetry({
      deps,
      request,
      turnId,
      sessionId,
      events,
      protocolEvents,
      toolResults,
      persistedProtocolEventCount,
      pushProtocolEvent,
      pushRuntimeEvent,
      persistProtocolEvents,
    });
    if (editRetryResult !== undefined) {
      return editRetryResult;
    }
  }

  const turnItems: ResponseItem[] = [
    ...initialTurnItemsForRequest(request),
    ...(request.retryOfClientUserMessageId === undefined
      ? mailboxTurnItems
      : []),
  ];
  const turnTokenUsageAccumulator: {
    turnUsage: ModelTokenUsage | undefined;
    lastSampleUsage: ModelTokenUsage | undefined;
  } = { turnUsage: undefined, lastSampleUsage: undefined };
  pushRuntimeEvent({
    type: 'turn.started',
    turnId,
    sessionId,
  });

  const budgetLimits = resolveSessionBudgetLimits(request);
  const storedBudgetUsage = deps.sessions.sessionBudgetUsage(sessionId);
  let sessionSamplesUsed = storedBudgetUsage.samples;
  let turnSamplesUsed = 0;
  let sessionTokensUsed = storedBudgetUsage.tokens;
  let previousTurnWeightedTokenUsage = 0;
  let iteration = 0;

  const preTurnContextUsage = deps.sessions.contextWindowUsage(sessionId);
  if (preTurnContextUsage !== undefined) {
    const storedHistory = deps.sessions.getSession(sessionId)?.history ?? [];
    const preTurnCompactionBudget = resolveCompactionBudget({
      providerTurnUsage: preTurnContextUsage,
      charEstimate: estimatePromptTokenCount({
        storedHistory,
        turnItems: [],
      }),
      autoCompactTokenLimit: request.autoCompactTokenLimit,
      autoCompactionEnabled: request.autoCompactionEnabled,
    });
    if (preTurnCompactionBudget.shouldCompact) {
      const compactResult = await runAutoCompactTurn({
        model: deps.model,
        storedHistory,
      });
      if (compactResult.status === 'compacted') {
        const compactedEvent = deps.sessions.replaceHistoryForAutoCompact({
          sessionId,
          history: compactResult.replacementHistory,
          omittedItemCount: Math.max(
            0,
            storedHistory.length - compactResult.replacementHistory.length,
          ),
          tokenBudget: {
            effectiveTokens: preTurnCompactionBudget.effectiveTokens,
            tokenSource: preTurnCompactionBudget.tokenSource,
            autoCompactTokenLimit:
              preTurnCompactionBudget.autoCompactTokenLimit,
          },
        });
        onStreamEvent?.(compactedEvent);
      }
    }
  }

  while (true) {
    const budgetReason = resolveBudgetExhaustionReason({
      samplesUsed: sessionSamplesUsed,
      sampleLimit: budgetLimits.sessionSampleBudget,
      tokensUsed: sessionTokensUsed,
      tokenLimit: budgetLimits.sessionTokenBudget,
    });
    if (budgetReason !== undefined) {
      break;
    }
    if (
      internalOptions.testSampleLimit !== undefined &&
      turnSamplesUsed >= internalOptions.testSampleLimit
    ) {
      break;
    }
    turnItems.push(
      ...deps.sessions.drainPendingInputForTurn(sessionId, turnId),
    );
    const iterationApprovalPolicy = effectiveApprovalPolicy(
      deps,
      sessionId,
      request,
    );
    const iterationGateKeys = uniqueApprovedGateKeys(
      deps.sessions.approvedToolApprovalsFor(sessionId),
      request.approvedToolApprovals,
    );
    const iterationSessionSettings =
      deps.sessions.sessionSettingsFor(sessionId);
    const referenceContext = buildTurnReferenceContext({
      cwd: request.cwd ?? resolvedProject.path,
      projectPath: resolvedProject.path,
      approvalPolicy: iterationApprovalPolicy,
      approvedGateKeys: iterationGateKeys,
      permissionPresetId: iterationSessionSettings.permissionPresetId,
      permissionProfile: permissionProfileForPreset(
        iterationSessionSettings.permissionPresetId,
      ),
      modelSlug: modelSettings.modelSlug,
      reasoningEffort: modelSettings.reasoningEffort,
    });
    deps.sessions.recordReferenceContextStep(sessionId, referenceContext);
    const currentProjectContext = createSessionProjectContext({
      project: resolvedProject,
    });
    const worldStateContext = deps.sessions.recordWorldStateStep(
      sessionId,
      createWorldStateStepSnapshot({
        projectInstructions: currentProjectContext.instructionText,
        referenceContext,
      }),
    );
    const historyOptions = {
      ...(request.maxHistoryItems === undefined
        ? {}
        : { maxItems: request.maxHistoryItems }),
      ...(request.maxHistoryTokens === undefined
        ? {}
        : { maxTokens: request.maxHistoryTokens }),
      ...(request.maxHistoryOutputTokens === undefined
        ? {}
        : { maxOutputTokens: request.maxHistoryOutputTokens }),
    };
    const promptHistory = deps.sessions.prepareHistoryForPrompt(
      sessionId,
      historyOptions,
    );
    const abortSignal = deps.sessions.abortSignalForTurn(sessionId, turnId);
    let sampleResult: Awaited<ReturnType<typeof consumeResponsesSample>>;
    try {
      sampleResult = await consumeResponsesSample(deps, {
        promptItems: [
          systemItem,
          ...(developerInstructionItem === undefined
            ? []
            : [developerInstructionItem]),
          ...(contextualUserItem === undefined ? [] : [contextualUserItem]),
          ...promptHistory,
          ...worldStateContext,
          ...turnItems,
        ],
        tools: listToolsForSample(
          deps.tools,
          [...promptHistory, ...turnItems],
          agentId,
        ),
        abortSignal,
        modelSlug: modelSettings.modelSlug,
        promptCacheKey: sessionId,
        reasoningEffort: modelSettings.reasoningEffort,
        ctx: {
          request,
          turnId,
          sessionId,
          turnItems,
          toolResults,
          events,
          protocolEvents,
          pushRuntimeEvent,
          pushProtocolEvent,
          persistProtocolEvents,
          turnTokenUsageAccumulator,
          recordContextWindowUsage: (usage) =>
            deps.sessions.recordContextWindowUsage(sessionId, usage),
          reasoningStartedAtMs: new Map<string, number>(),
          abortSignal,
          executeToolCall: async ({ outputItemId, toolCall, startedAtMs }) => {
            const approvalPolicy = effectiveApprovalPolicy(
              deps,
              sessionId,
              request,
            );
            const toolResult = await deps.tools.execute(
              toolCall,
              [
                ...deps.sessions.approvedToolApprovalsFor(sessionId),
                ...request.approvedToolApprovals,
              ],
              {
                sessionId,
                agentId,
                deniedToolApprovals:
                  deps.sessions.deniedToolApprovalsFor(sessionId),
                approvalPolicy,
                permissionProfile: effectivePermissionProfile(
                  deps,
                  sessionId,
                  request,
                ),
              },
            );
            return commitToolResult(deps, {
              request,
              turnId,
              sessionId,
              outputItemId,
              toolCall,
              toolResult,
              startedAtMs,
              turnItems,
              toolResults,
              events,
              protocolEvents,
              pushRuntimeEvent,
              pushProtocolEvent,
              persistedProtocolEventCount,
              persistProtocolEvents,
              abortSignal,
              turnDiffTracker,
              effectiveApprovalPolicy: (sid, req) =>
                effectiveApprovalPolicy(deps, sid, req),
              effectivePermissionProfile: (sid, req) =>
                effectivePermissionProfile(deps, sid, req),
              isLastIteration:
                internalOptions.testSampleLimit !== undefined &&
                iteration === internalOptions.testSampleLimit - 1,
            });
          },
        },
      });
    } catch (caught: unknown) {
      const cancelled =
        deps.sessions.isTurnCancelled(sessionId, turnId) ||
        isAbortLikeError(caught);
      const status = cancelled ? 'cancelled' : 'failed';
      const error = cancelled ? undefined : modelSamplingTurnError(caught);
      const message = cancelled ? 'Turn cancelled.' : error!.message;
      const cancellationSubmissionId = cancelled
        ? deps.sessions.cancellationSubmissionIdForTurn(sessionId, turnId)
        : undefined;
      const timing = terminalTiming();
      pushRuntimeEvent({
        type: 'turn.completed',
        turnId,
        sessionId,
        status,
      });
      if (!cancelled) {
        pushProtocolEvent(
          createBaseAgentTurnFailedEvent({
            sessionId,
            turnId,
            message,
            ...(error === undefined ? {} : { error }),
          }),
        );
      }
      pushProtocolEvent(
        createBaseAgentTurnCompletedEvent({
          ...(cancellationSubmissionId === undefined
            ? {}
            : { submissionId: cancellationSubmissionId }),
          sessionId,
          turnId,
          status,
          ...timing,
          ...(error === undefined ? {} : { error }),
          ...(cancelled ? { reason: 'user_cancelled' as const } : {}),
        }),
      );
      return completeTurn(deps, {
        turnId,
        sessionId,
        status,
        finalMessage: message,
        events,
        protocolEvents,
        toolResults,
        turnItems,
        persistedRuntimeEventCount,
        persistedProtocolEventCount,
      });
    }

    turnSamplesUsed += 1;
    sessionSamplesUsed += 1;
    sessionTokensUsed = accumulateSessionTokenUsage(
      sessionTokensUsed,
      turnTokenUsageAccumulator.turnUsage,
      previousTurnWeightedTokenUsage,
    );
    previousTurnWeightedTokenUsage =
      turnTokenUsageAccumulator.turnUsage === undefined
        ? previousTurnWeightedTokenUsage
        : weightedRolloutTokenUsage(turnTokenUsageAccumulator.turnUsage);
    deps.sessions.recordSessionBudgetUsage(sessionId, {
      samples: sessionSamplesUsed,
      tokens: sessionTokensUsed,
    });

    if (sampleResult.kind === 'terminal') {
      return sampleResult.result;
    }

    if (sampleResult.failureMessage !== undefined) {
      const message = sampleResult.failureMessage;
      const timing = terminalTiming();
      const error = {
        code: 'invalid_model_output',
        message,
        retryable: true,
      } as const;
      pushRuntimeEvent({
        type: 'turn.completed',
        turnId,
        sessionId,
        status: 'failed',
      });
      pushProtocolEvent(
        createBaseAgentTurnFailedEvent({ sessionId, turnId, message, error }),
      );
      pushProtocolEvent(
        createBaseAgentTurnCompletedEvent({
          sessionId,
          turnId,
          status: 'failed',
          ...timing,
          error,
        }),
      );
      return completeTurn(deps, {
        turnId,
        sessionId,
        status: 'failed',
        finalMessage: message,
        events,
        protocolEvents,
        toolResults,
        turnItems,
        persistedRuntimeEventCount,
        persistedProtocolEventCount,
      });
    }

    if (!sampleResult.needsFollowUp) {
      const timing = terminalTiming();
      pushRuntimeEvent({
        type: 'turn.completed',
        turnId,
        sessionId,
        status: 'completed',
      });
      pushProtocolEvent(
        createBaseAgentTurnCompletedEvent({
          sessionId,
          turnId,
          status: 'completed',
          ...timing,
        }),
      );
      return completeTurn(deps, {
        turnId,
        sessionId,
        status: 'completed',
        ...(sampleResult.finalMessage === undefined
          ? {}
          : { finalMessage: sampleResult.finalMessage }),
        events,
        protocolEvents,
        toolResults,
        turnItems,
        persistedRuntimeEventCount,
        persistedProtocolEventCount,
      });
    }

    const storedHistory = deps.sessions.getSession(sessionId)?.history ?? [];
    const charEstimate = estimatePromptTokenCount({
      storedHistory,
      turnItems,
      historyOptions,
    });
    const compactionBudget = resolveCompactionBudget({
      // `turnUsage` is cumulative across model samples for session-budget
      // accounting. Auto-compaction is scoped to the current context window,
      // so use only the latest provider sample after a successful replacement.
      providerTurnUsage: turnTokenUsageAccumulator.lastSampleUsage,
      charEstimate,
      autoCompactTokenLimit: request.autoCompactTokenLimit,
      autoCompactionEnabled: request.autoCompactionEnabled,
    });
    if (compactionBudget.shouldCompact) {
      const compactResult = await runAutoCompactTurn({
        model: deps.model,
        storedHistory: [...storedHistory, ...turnItems],
        ...(abortSignal === undefined ? {} : { abortSignal }),
      });
      if (compactResult.status === 'compacted') {
        const omittedItemCount = Math.max(
          0,
          storedHistory.length +
            turnItems.length -
            compactResult.replacementHistory.length,
        );
        const completedTurnItems = [...turnItems];
        deps.sessions.appendCompletedTurnItems({
          sessionId,
          turnId,
          items: completedTurnItems,
        });
        const compactedEvent = deps.sessions.replaceHistoryForAutoCompact({
          sessionId,
          history: compactResult.replacementHistory,
          omittedItemCount,
          activeTurnTail: completedTurnItems,
          tokenBudget: {
            effectiveTokens: compactionBudget.effectiveTokens,
            tokenSource: compactionBudget.tokenSource,
            autoCompactTokenLimit: compactionBudget.autoCompactTokenLimit,
          },
        });
        // Session store already persisted the event; also emit on the live turn
        // SSE so the workbench can place the marker without waiting for a session switch.
        onStreamEvent?.(compactedEvent);
        turnItems.length = 0;
        persistProtocolEvents();
      }
    }

    iteration += 1;
  }

  const terminalStatus = 'blocked' as const;
  const timing = terminalTiming();
  const terminalReason =
    (internalOptions.testSampleLimit !== undefined &&
    turnSamplesUsed >= internalOptions.testSampleLimit
      ? resolveMaxIterationTerminalReason({
          turnId,
          session: deps.sessions.getSession(sessionId),
        })
      : undefined) ??
    resolveBudgetExhaustionReason({
      samplesUsed: sessionSamplesUsed,
      sampleLimit: budgetLimits.sessionSampleBudget,
      tokensUsed: sessionTokensUsed,
      tokenLimit: budgetLimits.sessionTokenBudget,
    }) ??
    resolveMaxIterationTerminalReason({
      turnId,
      session: deps.sessions.getSession(sessionId),
    });
  pushRuntimeEvent({
    type: 'turn.completed',
    turnId,
    sessionId,
    status: terminalStatus,
  });
  pushProtocolEvent(
    createBaseAgentTurnCompletedEvent({
      sessionId,
      turnId,
      status: terminalStatus,
      ...timing,
      reason: terminalReason,
    }),
  );
  return completeTurn(deps, {
    turnId,
    sessionId,
    status: terminalStatus,
    events,
    protocolEvents,
    toolResults,
    turnItems,
    persistedRuntimeEventCount,
    persistedProtocolEventCount,
  });
}

function listToolsForSample(
  tools: import('../../tools/router').ToolRouter,
  history: ResponseItem[],
  agentId: string,
): import('../../protocol/protocol').ToolDefinition[] {
  const deferred = tools as import('../../tools/router').ToolRouter & {
    listModelVisibleTools?: (
      items: ResponseItem[],
      agentId?: string,
    ) => import('../../protocol/protocol').ToolDefinition[];
  };
  return (
    deferred.listModelVisibleTools?.(history, agentId) ??
    tools.listTools(agentId)
  );
}

function modelSamplingTurnError(caught: unknown): {
  code: 'model_sampling_failed';
  message: string;
  retryable: boolean;
  providerStatus?: number;
  providerRequestId?: string;
} {
  const record =
    caught !== null && typeof caught === 'object'
      ? (caught as Record<string, unknown>)
      : undefined;
  const message = sanitizeTurnErrorMessage(
    caught instanceof Error ? caught.message : 'Model sampling failed.',
  );
  const providerStatus =
    typeof record?.providerStatus === 'number' &&
    Number.isInteger(record.providerStatus) &&
    record.providerStatus >= 100 &&
    record.providerStatus <= 599
      ? record.providerStatus
      : undefined;
  const providerRequestId =
    typeof record?.providerRequestId === 'string' &&
    record.providerRequestId.trim().length > 0
      ? record.providerRequestId.trim().slice(0, 256)
      : undefined;
  return {
    code: 'model_sampling_failed',
    message,
    retryable: record?.retryable === true,
    ...(providerStatus === undefined ? {} : { providerStatus }),
    ...(providerRequestId === undefined ? {} : { providerRequestId }),
  };
}

function sanitizeTurnErrorMessage(message: string): string {
  const sanitized = message
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .trim()
    .slice(0, 2_000);
  return sanitized.length > 0 ? sanitized : 'Model sampling failed.';
}
