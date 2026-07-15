import {
  ReactTurnRequestSchema,
  createBaseAgentApprovalRequiredEvent,
  createBaseAgentArtifactUpdatedEvent,
  createBaseAgentToolResultEvent,
  createBaseAgentTurnCompletedEvent,
  createBaseAgentTurnItemCompletedEvent,
  createResponseItemId,
  type BaseAgentEvent,
  type ReactRuntimeEvent,
  type ReactTurnResult,
  type ResponseItem,
  type ToolCall,
  type ToolResult,
  type ApprovalPolicy,
  type ApprovalRequest,
  type ReactTurnRequest,
} from '../../protocol/protocol';
import { readArtifactUpdatedSnapshotFromToolResult } from '../artifact/artifact-updated-snapshot';
import { finalizeToolResultArtifacts } from '../artifact/finalize-tool-artifact';
import {
  CoreSessionStore,
  type ToolApprovalDecision,
} from '../session/session-store';
import { ToolRouter } from '../../tools/router';
import {
  createApprovalRequest,
  deniedApprovalToolResult,
  enrichApprovalRequiredToolResult,
  requiredGateKeysFromToolResult,
} from './turn-approval';
import {
  normalizeToolResultForHistory,
  readToolResultOutcome,
  serializeToolResultForHistory,
} from './turn-output';
import {
  dynamicToolCallContentItems,
  dynamicToolCallPayload,
  dynamicToolCallStatusFromResult,
  mapToolResultToTurnItemStatus,
} from './turn-model-sampling';
import { TurnDiffTracker } from '../diff/turn-diff-tracker';
import {
  emitTurnFileChangeEvents,
  readWorkspaceFileChangesFromToolResult,
} from '../diff/turn-file-change';
import { completeTurn } from './turn-lifecycle';

export type TurnToolCommitDeps = {
  tools: ToolRouter;
  sessions: CoreSessionStore;
  artifactRootDir?: string;
};

export function appendApprovalGatedHistorySnapshot(input: {
  toolCall: ToolCall;
  toolResult: ToolResult;
  outputItemId: string;
  toolResults: ToolResult[];
  turnItems: ResponseItem[];
}): void {
  input.toolResults.push(input.toolResult);
  input.turnItems.push(
    input.toolCall.input === undefined
      ? {
          type: 'function_call_output',
          id: createResponseItemId('fco'),
          callId: input.toolCall.id,
          name: input.toolCall.name,
          output: serializeToolResultForHistory(input.toolResult),
          status: 'approval_required',
        }
      : {
          type: 'custom_tool_call_output',
          id: createResponseItemId('ctco'),
          callId: input.toolCall.id,
          name: input.toolCall.name,
          output: serializeToolResultForHistory(input.toolResult),
          status: 'approval_required',
        },
  );
}

export async function commitToolResult(
  deps: TurnToolCommitDeps,
  input: {
    request: ReturnType<typeof ReactTurnRequestSchema.parse>;
    turnId: string;
    sessionId: string;
    outputItemId: string;
    toolCall: ToolCall;
    toolResult: ToolResult;
    startedAtMs: number;
    turnItems: ResponseItem[];
    toolResults: ToolResult[];
    events: ReactRuntimeEvent[];
    protocolEvents: BaseAgentEvent[];
    pushRuntimeEvent: (event: ReactRuntimeEvent) => void;
    pushProtocolEvent: (event: BaseAgentEvent) => void;
    persistedProtocolEventCount: number;
    persistProtocolEvents: () => void;
    abortSignal: AbortSignal | undefined;
    turnDiffTracker: TurnDiffTracker;
    effectiveApprovalPolicy: (
      sessionId: string,
      request: ReactTurnRequest,
    ) => ApprovalPolicy;
    effectivePermissionProfile: (
      sessionId: string,
      request: ReactTurnRequest,
    ) => import('../../protocol/protocol').PermissionProfile;
    isLastIteration?: boolean;
  },
): Promise<ReactTurnResult | undefined> {
  let toolResult = finalizeToolResultArtifacts({
    sessionId: input.sessionId,
    toolResult: input.toolResult,
    ...(deps.artifactRootDir === undefined
      ? {}
      : { rootDir: deps.artifactRootDir }),
  });
  if (toolResult.status === 'approval_required') {
    const approvalRequest = createApprovalRequest({
      toolCall: input.toolCall,
      gateKeys: requiredGateKeysFromToolResult(
        toolResult,
        requiredApprovalsFor(deps, input.toolCall.name),
      ),
    });
    toolResult = enrichApprovalRequiredToolResult(toolResult, approvalRequest);
    input.pushRuntimeEvent({
      type: 'tool.result',
      turnId: input.turnId,
      itemId: input.outputItemId,
      result: toolResult,
    });
    input.pushProtocolEvent(
      createBaseAgentToolResultEvent({
        sessionId: input.sessionId,
        turnId: input.turnId,
        toolCallId: input.toolCall.id,
        toolName: input.toolCall.name,
        status: toolResult.status,
        requiredGateKeys: approvalRequest.gateKeys,
      }),
    );
    input.pushProtocolEvent(
      createBaseAgentTurnItemCompletedEvent({
        sessionId: input.sessionId,
        turnId: input.turnId,
        itemId: input.outputItemId,
        itemType: 'dynamic_tool_call',
        name: input.toolCall.name,
        status: 'approval_required',
        dynamicToolCall: dynamicToolCallPayload({
          id: input.toolCall.id,
          tool: input.toolCall.name,
          arguments: input.toolCall.arguments,
          status: 'approval_required',
        }),
      }),
    );
    input.pushProtocolEvent(
      createBaseAgentApprovalRequiredEvent({
        sessionId: input.sessionId,
        toolCallId: input.toolCall.id,
        toolName: input.toolCall.name,
        gateKeys: approvalRequest.gateKeys,
        approvalRequestId: approvalRequest.approvalRequestId,
        approvalRequest,
      }),
    );
    input.persistProtocolEvents();
    if (input.isLastIteration === true) {
      appendApprovalGatedHistorySnapshot({
        toolCall: input.toolCall,
        toolResult,
        outputItemId: input.outputItemId,
        toolResults: input.toolResults,
        turnItems: input.turnItems,
      });
      return undefined;
    }
    const approvalDecision = await waitForToolApproval(deps, {
      sessionId: input.sessionId,
      turnId: input.turnId,
      approvalRequest,
      abortSignal: input.abortSignal,
    });
    if (approvalDecision === 'cancelled') {
      const cancellationSubmissionId =
        deps.sessions.cancellationSubmissionIdForTurn(
          input.sessionId,
          input.turnId,
        );
      const message = 'Turn cancelled.';
      input.pushRuntimeEvent({
        type: 'turn.completed',
        turnId: input.turnId,
        sessionId: input.sessionId,
        status: 'cancelled',
      });
      input.pushProtocolEvent(
        createBaseAgentTurnCompletedEvent({
          ...(cancellationSubmissionId === undefined
            ? {}
            : { submissionId: cancellationSubmissionId }),
          sessionId: input.sessionId,
          turnId: input.turnId,
          status: 'cancelled',
          reason: 'user_cancelled',
        }),
      );
      return completeTurn(deps, {
        turnId: input.turnId,
        sessionId: input.sessionId,
        status: 'cancelled',
        finalMessage: message,
        events: input.events,
        protocolEvents: input.protocolEvents,
        toolResults: input.toolResults,
        turnItems: input.turnItems,
        persistedProtocolEventCount: input.persistedProtocolEventCount,
      });
    }
    if (approvalDecision.decision === 'denied') {
      toolResult = deniedApprovalToolResult(input.toolCall);
    } else {
      toolResult = await deps.tools.execute(
        input.toolCall,
        [
          ...deps.sessions.approvedToolApprovalsFor(input.sessionId),
          ...input.request.approvedToolApprovals,
        ],
        {
          sessionId: input.sessionId,
          agentId:
            deps.sessions.getSession(input.sessionId)?.agentId ?? 'general',
          deniedToolApprovals: deps.sessions.deniedToolApprovalsFor(
            input.sessionId,
          ),
          approvalPolicy: input.effectiveApprovalPolicy(
            input.sessionId,
            input.request,
          ),
          permissionProfile: input.effectivePermissionProfile(
            input.sessionId,
            input.request,
          ),
        },
      );
    }
  }

  const historyResult = normalizeToolResultForHistory(toolResult);
  input.toolResults.push(historyResult);
  input.pushRuntimeEvent({
    type: 'tool.result',
    turnId: input.turnId,
    itemId: input.outputItemId,
    result: historyResult,
  });
  const durationMs = Math.max(0, Date.now() - input.startedAtMs);
  const dynamicStatus = dynamicToolCallStatusFromResult(historyResult);
  input.pushProtocolEvent(
    createBaseAgentToolResultEvent({
      sessionId: input.sessionId,
      turnId: input.turnId,
      toolCallId: input.toolCall.id,
      toolName: input.toolCall.name,
      status: historyResult.status,
      requiredGateKeys: requiredApprovalsFor(deps, input.toolCall.name),
    }),
  );
  input.pushProtocolEvent(
    createBaseAgentTurnItemCompletedEvent({
      sessionId: input.sessionId,
      turnId: input.turnId,
      itemId: input.outputItemId,
      itemType: 'dynamic_tool_call',
      name: input.toolCall.name,
      status: mapToolResultToTurnItemStatus(historyResult),
      dynamicToolCall: dynamicToolCallPayload({
        id: input.toolCall.id,
        tool: input.toolCall.name,
        arguments: input.toolCall.arguments,
        status: dynamicStatus,
        contentItems: dynamicToolCallContentItems(historyResult),
        success: readToolResultOutcome(historyResult) === 'observed',
        durationMs,
      }),
    }),
  );
  input.turnItems.push(
    input.toolCall.input === undefined
      ? {
          type: 'function_call_output',
          id: createResponseItemId('fco'),
          callId: input.toolCall.id,
          name: input.toolCall.name,
          output: serializeToolResultForHistory(toolResult),
          status: 'observed',
        }
      : {
          type: 'custom_tool_call_output',
          id: createResponseItemId('ctco'),
          callId: input.toolCall.id,
          name: input.toolCall.name,
          output: serializeToolResultForHistory(toolResult),
          status: 'observed',
        },
  );

  const artifactSnapshot =
    readArtifactUpdatedSnapshotFromToolResult(historyResult);
  if (artifactSnapshot !== undefined) {
    input.pushProtocolEvent(
      createBaseAgentArtifactUpdatedEvent({
        sessionId: input.sessionId,
        artifactId: artifactSnapshot.payloadKey,
        payloadKey: artifactSnapshot.payloadKey,
        kind: artifactSnapshot.kind,
        sourceToolCallId: input.toolCall.id,
        summary: artifactSnapshot.summary,
      }),
    );
  }

  const workspaceFileChanges =
    readWorkspaceFileChangesFromToolResult(historyResult);
  if (
    workspaceFileChanges.length > 0 &&
    (input.toolCall.name === 'write_local_file' ||
      input.toolCall.name === 'apply_patch')
  ) {
    const bridgeBaseUrl =
      typeof input.toolCall.arguments.bridgeBaseUrl === 'string'
        ? input.toolCall.arguments.bridgeBaseUrl
        : undefined;
    for (const workspaceFileChange of workspaceFileChanges) {
      const emitted = emitTurnFileChangeEvents({
        sessionId: input.sessionId,
        turnId: input.turnId,
        tracker: input.turnDiffTracker,
        fileChange: workspaceFileChange,
        ...(bridgeBaseUrl === undefined ? {} : { bridgeBaseUrl }),
      });
      for (const event of emitted.events) {
        input.pushProtocolEvent(event);
      }
    }
  }

  input.persistProtocolEvents();

  return undefined;
}

async function waitForToolApproval(
  deps: TurnToolCommitDeps,
  input: {
    sessionId: string;
    turnId: string;
    approvalRequest: ApprovalRequest;
    abortSignal: AbortSignal | undefined;
  },
): Promise<ToolApprovalDecision | 'cancelled'> {
  const approvalPromise = deps.sessions.waitForToolApproval({
    sessionId: input.sessionId,
    turnId: input.turnId,
    approvalRequestId: input.approvalRequest.approvalRequestId,
    toolCallId: input.approvalRequest.toolCallId,
    toolName: input.approvalRequest.toolName,
  });
  if (input.abortSignal === undefined) {
    return approvalPromise;
  }
  if (input.abortSignal.aborted) {
    deps.sessions.clearPendingToolApprovalWaiter({
      sessionId: input.sessionId,
      turnId: input.turnId,
      approvalRequestId: input.approvalRequest.approvalRequestId,
    });
    return 'cancelled';
  }
  return Promise.race([
    approvalPromise,
    new Promise<'cancelled'>((resolve) => {
      input.abortSignal?.addEventListener(
        'abort',
        () => {
          deps.sessions.clearPendingToolApprovalWaiter({
            sessionId: input.sessionId,
            turnId: input.turnId,
            approvalRequestId: input.approvalRequest.approvalRequestId,
          });
          resolve('cancelled');
        },
        { once: true },
      );
    }),
  ]);
}

function requiredApprovalsFor(
  deps: TurnToolCommitDeps,
  toolName: string,
): string[] {
  return (
    deps.tools.listTools().find((tool) => tool.name === toolName)
      ?.requiredApprovals ?? []
  );
}
