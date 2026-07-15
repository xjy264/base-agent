import {
  DEFAULT_AUTO_COMPACT_TOKEN_LIMIT,
  ReactTurnRequestSchema,
  type BaseAgentUserInputOp,
  type ReactTurnRequest,
} from '../../protocol/protocol';

export function userInputOpFromTurnRequest(
  request: ReactTurnRequest,
  sessionId: string,
): BaseAgentUserInputOp {
  return {
    format: 'base-agent-op-v1',
    type: 'user_input',
    sessionId,
    ...(request.agentId === undefined ? {} : { agentId: request.agentId }),
    message: request.message,
    ...(request.clientUserMessageId === undefined
      ? {}
      : { clientUserMessageId: request.clientUserMessageId }),
    ...(request.retryOfClientUserMessageId === undefined
      ? {}
      : { retryOfClientUserMessageId: request.retryOfClientUserMessageId }),
    ...(request.projectId === undefined
      ? {}
      : { projectId: request.projectId }),
    ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
    ...(request.sessionSampleBudget === undefined
      ? {}
      : { sessionSampleBudget: request.sessionSampleBudget }),
    ...(request.sessionTokenBudget === undefined
      ? {}
      : { sessionTokenBudget: request.sessionTokenBudget }),
    ...(request.maxHistoryItems === undefined
      ? {}
      : { maxHistoryItems: request.maxHistoryItems }),
    ...(request.maxHistoryTokens === undefined
      ? {}
      : { maxHistoryTokens: request.maxHistoryTokens }),
    ...(request.maxHistoryOutputTokens === undefined
      ? {}
      : { maxHistoryOutputTokens: request.maxHistoryOutputTokens }),
    ...(request.autoCompactionEnabled === true
      ? {}
      : { autoCompactionEnabled: request.autoCompactionEnabled }),
    ...(request.autoCompactTokenLimit === DEFAULT_AUTO_COMPACT_TOKEN_LIMIT
      ? {}
      : { autoCompactTokenLimit: request.autoCompactTokenLimit }),
    ...(request.approvedToolApprovals.length === 0
      ? {}
      : { approvedToolApprovals: request.approvedToolApprovals }),
    ...(request.approvalPolicy === undefined
      ? {}
      : { approvalPolicy: request.approvalPolicy }),
    ...(request.permissionPresetId === undefined
      ? {}
      : { permissionPresetId: request.permissionPresetId }),
    ...(request.modelSlug === undefined
      ? {}
      : { modelSlug: request.modelSlug }),
    ...(request.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: request.reasoningEffort }),
  };
}

export function turnRequestFromUserInputOp(
  op: BaseAgentUserInputOp,
): ReactTurnRequest {
  return ReactTurnRequestSchema.parse({
    sessionId: op.sessionId,
    ...(op.agentId === undefined ? {} : { agentId: op.agentId }),
    message: op.message,
    bootstrapFromMailbox: true,
    ...(op.clientUserMessageId === undefined
      ? {}
      : { clientUserMessageId: op.clientUserMessageId }),
    ...(op.retryOfClientUserMessageId === undefined
      ? {}
      : { retryOfClientUserMessageId: op.retryOfClientUserMessageId }),
    ...(op.projectId === undefined ? {} : { projectId: op.projectId }),
    ...(op.cwd === undefined ? {} : { cwd: op.cwd }),
    ...(op.sessionSampleBudget === undefined
      ? {}
      : { sessionSampleBudget: op.sessionSampleBudget }),
    ...(op.sessionTokenBudget === undefined
      ? {}
      : { sessionTokenBudget: op.sessionTokenBudget }),
    ...(op.maxHistoryItems === undefined
      ? {}
      : { maxHistoryItems: op.maxHistoryItems }),
    ...(op.maxHistoryTokens === undefined
      ? {}
      : { maxHistoryTokens: op.maxHistoryTokens }),
    ...(op.maxHistoryOutputTokens === undefined
      ? {}
      : { maxHistoryOutputTokens: op.maxHistoryOutputTokens }),
    ...(op.autoCompactionEnabled === undefined
      ? {}
      : { autoCompactionEnabled: op.autoCompactionEnabled }),
    ...(op.autoCompactTokenLimit === undefined
      ? {}
      : { autoCompactTokenLimit: op.autoCompactTokenLimit }),
    approvedToolApprovals: op.approvedToolApprovals ?? [],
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
}
