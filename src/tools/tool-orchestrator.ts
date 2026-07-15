import {
  ToolResultSchema,
  type ApprovalPolicy,
  type ApprovedToolApproval,
  type PermissionProfile,
  type ToolCall,
  type ToolDefinition,
  type ToolExecutionScope,
  type ToolResult,
} from '../protocol/protocol';
import { isExecutionScopeAllowed } from '../protocol/permission-profile';

export type ToolOrchestratorContext = {
  sessionId: string;
  agentId?: string;
  deniedToolApprovals?: ApprovedToolApproval[];
  approvalPolicy?: ApprovalPolicy;
  permissionProfile?: PermissionProfile;
};

export type ToolPreHandlerDecision =
  | { kind: 'execute'; scope: ToolExecutionScope; autoApproved: boolean }
  | { kind: 'terminal'; result: ToolResult };

export function deriveToolExecutionScope(
  tool: ToolDefinition,
): ToolExecutionScope {
  if (tool.executionScope !== undefined) return tool.executionScope;
  if (tool.readOnly && tool.requiredApprovals.length === 0) return 'read';
  return 'gated_write';
}

export function resolveToolPreHandlerPhase(input: {
  tool: ToolDefinition;
  call: ToolCall;
  approvedToolApprovals: ApprovedToolApproval[];
  context?: ToolOrchestratorContext;
}): ToolPreHandlerDecision {
  const { tool, call, approvedToolApprovals, context } = input;
  const scope = deriveToolExecutionScope(tool);
  if (
    context?.permissionProfile !== undefined &&
    !isExecutionScopeAllowed(scope, context.permissionProfile)
  ) {
    return {
      kind: 'terminal',
      result: blocked(
        call,
        `Permission profile does not allow ${scope} execution for ${call.name}.`,
      ),
    };
  }
  if (
    context !== undefined &&
    hasScopedDecision(
      context.deniedToolApprovals ?? [],
      context.sessionId,
      call,
    )
  ) {
    return {
      kind: 'terminal',
      result: blocked(call, `Approval denied for ${call.name}.`),
    };
  }

  const autoApproved =
    context?.approvalPolicy === 'never' && tool.requiredApprovals.length > 0;
  const missingApproval = autoApproved
    ? undefined
    : tool.requiredApprovals.find(
        (approval) =>
          !hasScopedApproval(
            approval,
            approvedToolApprovals,
            context?.sessionId,
            call,
          ),
      );
  if (missingApproval !== undefined) {
    return {
      kind: 'terminal',
      result: ToolResultSchema.parse({
        toolCallId: call.id,
        name: call.name,
        status: 'approval_required',
        content: `Approval required: ${missingApproval}.`,
        data: {
          requiredApprovals: tool.requiredApprovals,
          executionScope: scope,
        },
      }),
    };
  }
  return { kind: 'execute', scope, autoApproved };
}

export function attachExecutionScopeToResult(
  result: ToolResult,
  scope: ToolExecutionScope,
  autoApproved: boolean,
): ToolResult {
  return ToolResultSchema.parse({
    ...result,
    data: {
      ...(result.data ?? {}),
      executionScope: result.data?.executionScope ?? scope,
      autoApproved,
    },
  });
}

function hasScopedApproval(
  approval: string,
  approvals: ApprovedToolApproval[],
  sessionId: string | undefined,
  call: ToolCall,
): boolean {
  return (
    sessionId !== undefined &&
    approvals.some(
      (candidate) =>
        candidate.sessionId === sessionId &&
        candidate.toolCallId === call.id &&
        candidate.toolName === call.name &&
        candidate.gateKeys.includes(approval),
    )
  );
}

function hasScopedDecision(
  approvals: ApprovedToolApproval[],
  sessionId: string,
  call: ToolCall,
): boolean {
  return approvals.some(
    (candidate) =>
      candidate.sessionId === sessionId &&
      candidate.toolCallId === call.id &&
      candidate.toolName === call.name,
  );
}

function blocked(call: ToolCall, content: string): ToolResult {
  return ToolResultSchema.parse({
    toolCallId: call.id,
    name: call.name,
    status: 'blocked',
    content,
  });
}
