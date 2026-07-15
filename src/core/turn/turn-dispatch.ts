import {
  createBaseAgentApprovalResolvedEvent,
  createBaseAgentOpSubmittedEvent,
  createBaseAgentSessionCreatedEvent,
  createBaseAgentSessionSettingsUpdatedEvent,
  createResponseMessageId,
  normalizeSessionSettings,
  type BaseAgentOp,
  type BaseAgentUserInputOp,
} from '../../protocol/protocol';
import { enqueueMailboxInput } from '../queue/input-queue';
import { dispatchInterruptOp } from './turn-interrupt';
import {
  CoreSessionStore,
  type ToolApprovalDecision,
} from '../session/session-store';
import type { CoreSubmission } from '../queue/submission-queue';
import {
  opSubmittedTraceFields,
  submissionRelayCorrelation,
} from './turn-submission';
import type { CancelRunResult } from './turn-session';
import { createUuidV7 } from '../../protocol/uuid-v7';

export type TurnDispatchDeps = {
  sessions: CoreSessionStore;
  cancelRun: (input: unknown) => CancelRunResult;
  spawnTurnFromIdleUserInput: (
    op: BaseAgentUserInputOp,
    submissionId: string,
    trace?: string,
    traceState?: string,
  ) => void;
  shutdownSubmissions: () => void;
};

function approvalResolvedEventsForFullAccess(
  sessions: CoreSessionStore,
  approvalPolicy: 'on-request' | 'never',
  input: { sessionId: string; submissionId: string },
): ReturnType<typeof createBaseAgentApprovalResolvedEvent>[] {
  if (approvalPolicy !== 'never') {
    return [];
  }
  return sessions
    .resolvePendingToolApprovalsForSession({
      sessionId: input.sessionId,
      submissionId: input.submissionId,
    })
    .map((decision: ToolApprovalDecision) =>
      createBaseAgentApprovalResolvedEvent({
        submissionId: input.submissionId,
        sessionId: input.sessionId,
        gateKeys: decision.gateKeys,
        decision: 'approved',
        ...(decision.approvalRequestId === undefined
          ? {}
          : { approvalRequestId: decision.approvalRequestId }),
        ...(decision.toolCallId === undefined
          ? {}
          : { toolCallId: decision.toolCallId }),
        ...(decision.toolName === undefined
          ? {}
          : { toolName: decision.toolName }),
      }),
    );
}

export function dispatchSubmittedOp(
  deps: TurnDispatchDeps,
  submission: CoreSubmission,
): void {
  const op: BaseAgentOp = submission.op;
  const submissionId = submission.id;
  const traceFields = opSubmittedTraceFields(submission);
  const relayCorrelation = submissionRelayCorrelation(submission);
  switch (op.type) {
    case 'create_session': {
      const sessionId = createUuidV7();
      deps.sessions.getOrCreateSession(sessionId, op.agentId);
      deps.sessions.appendEvents({
        sessionId,
        events: [],
        ...relayCorrelation,
        protocolEvents: [
          createBaseAgentOpSubmittedEvent({
            submissionId,
            opType: op.type,
            sessionId,
            ...traceFields,
          }),
          createBaseAgentSessionCreatedEvent({
            submissionId,
            sessionId,
            prompt: op.prompt,
          }),
        ],
      });
      return;
    }
    case 'cancel_run':
    case 'interrupt': {
      dispatchInterruptOp(deps, submission, op);
      return;
    }
    case 'shutdown': {
      deps.shutdownSubmissions();
      return;
    }
    case 'tool_approval': {
      deps.sessions.getOrCreateSession(op.sessionId, op.agentId);
      const decision = op.decision ?? 'approved';
      if (op.toolCallId !== undefined && op.toolName !== undefined) {
        const scopedApproval = {
          sessionId: op.sessionId,
          toolCallId: op.toolCallId,
          toolName: op.toolName,
          gateKeys: op.gateKeys,
        };
        if (decision === 'approved') {
          deps.sessions.recordApprovedToolApproval(scopedApproval);
        } else {
          deps.sessions.recordDeniedToolApproval(scopedApproval);
        }
      }
      deps.sessions.appendEvents({
        sessionId: op.sessionId,
        events: [],
        ...relayCorrelation,
        protocolEvents: [
          createBaseAgentOpSubmittedEvent({
            submissionId,
            opType: op.type,
            sessionId: op.sessionId,
            ...traceFields,
            gateKeys: op.gateKeys,
            decision,
            ...(op.approvalRequestId === undefined
              ? {}
              : { approvalRequestId: op.approvalRequestId }),
            ...(op.toolCallId === undefined
              ? {}
              : { toolCallId: op.toolCallId }),
            ...(op.toolName === undefined ? {} : { toolName: op.toolName }),
            ...(op.operation === undefined ? {} : { operation: op.operation }),
            ...(op.objectIds === undefined ? {} : { objectIds: op.objectIds }),
          }),
          createBaseAgentApprovalResolvedEvent({
            submissionId,
            sessionId: op.sessionId,
            gateKeys: op.gateKeys,
            decision,
            ...(op.approvalRequestId === undefined
              ? {}
              : { approvalRequestId: op.approvalRequestId }),
            ...(op.toolCallId === undefined
              ? {}
              : { toolCallId: op.toolCallId }),
            ...(op.toolName === undefined ? {} : { toolName: op.toolName }),
            ...(op.operation === undefined ? {} : { operation: op.operation }),
            ...(op.objectIds === undefined ? {} : { objectIds: op.objectIds }),
          }),
        ],
      });
      deps.sessions.resolveToolApprovalDecision({
        submissionId,
        sessionId: op.sessionId,
        gateKeys: op.gateKeys,
        decision,
        ...(op.approvalRequestId === undefined
          ? {}
          : { approvalRequestId: op.approvalRequestId }),
        ...(op.toolCallId === undefined ? {} : { toolCallId: op.toolCallId }),
        ...(op.toolName === undefined ? {} : { toolName: op.toolName }),
      });
      return;
    }
    case 'session_settings': {
      deps.sessions.getOrCreateSession(op.sessionId, op.agentId);
      const settings = deps.sessions.updateSessionSettings({
        sessionId: op.sessionId,
        ...(op.approvalPolicy === undefined
          ? {}
          : { approvalPolicy: op.approvalPolicy }),
        ...(op.permissionPresetId === undefined
          ? {}
          : { permissionPresetId: op.permissionPresetId }),
        ...(op.modelSlug === undefined ? {} : { modelSlug: op.modelSlug }),
        ...(op.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: op.reasoningEffort }),
      });
      const normalized = normalizeSessionSettings(settings);
      const protocolEvents = [
        createBaseAgentOpSubmittedEvent({
          submissionId,
          opType: op.type,
          sessionId: op.sessionId,
          ...traceFields,
          approvalPolicy: normalized.approvalPolicy,
          permissionPresetId: normalized.permissionPresetId,
          modelSlug: normalized.modelSlug,
          reasoningEffort: normalized.reasoningEffort,
        }),
        createBaseAgentSessionSettingsUpdatedEvent({
          submissionId,
          sessionId: op.sessionId,
          approvalPolicy: normalized.approvalPolicy,
          permissionPresetId: normalized.permissionPresetId,
          modelSlug: normalized.modelSlug,
          reasoningEffort: normalized.reasoningEffort,
        }),
        ...approvalResolvedEventsForFullAccess(
          deps.sessions,
          normalized.approvalPolicy,
          {
            sessionId: op.sessionId,
            submissionId,
          },
        ),
      ];
      deps.sessions.appendEvents({
        sessionId: op.sessionId,
        events: [],
        ...relayCorrelation,
        protocolEvents,
      });
      return;
    }
    case 'user_input': {
      deps.sessions.getOrCreateSession(op.sessionId, op.agentId);
      const enqueueResult = enqueueMailboxInput(deps.sessions, {
        sessionId: op.sessionId,
        ...(op.expectedTurnId === undefined
          ? {}
          : { expectedTurnId: op.expectedTurnId }),
        item: {
          type: 'message',
          role: 'user',
          content: op.message,
          id: createResponseMessageId(),
          ...(op.clientUserMessageId === undefined
            ? {}
            : { clientId: op.clientUserMessageId }),
        },
      });
      const inputStatus =
        enqueueResult.status === 'turn_mismatch'
          ? ('rejected' as const)
          : enqueueResult.status;
      deps.sessions.appendEvents({
        sessionId: op.sessionId,
        events: [],
        ...relayCorrelation,
        protocolEvents: [
          createBaseAgentOpSubmittedEvent({
            submissionId,
            opType: op.type,
            sessionId: op.sessionId,
            ...traceFields,
            ...(op.expectedTurnId === undefined
              ? {}
              : { expectedTurnId: op.expectedTurnId }),
            ...(enqueueResult.status === 'turn_mismatch' &&
            enqueueResult.actualTurnId !== undefined
              ? { actualTurnId: enqueueResult.actualTurnId }
              : {}),
            ...(op.clientUserMessageId === undefined
              ? {}
              : { clientUserMessageId: op.clientUserMessageId }),
            inputStatus,
          }),
        ],
      });
      if (enqueueResult.status === 'queued') {
        deps.spawnTurnFromIdleUserInput(
          op,
          submissionId,
          submission.trace,
          submission.traceState,
        );
      }
      return;
    }
  }
}
