import type {
  ApprovalRequest,
  ToolCall,
  ToolResult,
} from '../../protocol/protocol';
import { createUuidV7 } from '../../protocol/uuid-v7';

export function createApprovalRequest(input: {
  toolCall: ToolCall;
  gateKeys: string[];
}): ApprovalRequest {
  return {
    approvalRequestId: createUuidV7(),
    toolCallId: input.toolCall.id,
    toolName: input.toolCall.name,
    gateKeys: input.gateKeys,
    question: `Allow Base Agent to run ${input.toolCall.name}?`,
    summary: `Run ${input.toolCall.name} with reviewed arguments.`,
    actionLabel: 'Run and continue',
    argumentsPreview: previewToolArguments(input.toolCall.arguments),
  };
}

export function enrichApprovalRequiredToolResult(
  toolResult: ToolResult,
  approvalRequest: ApprovalRequest,
): ToolResult {
  return {
    ...toolResult,
    content: approvalRequest.question,
    data: {
      ...(toolResult.data ?? {}),
      requiredApprovals: approvalRequest.gateKeys,
      approvalRequest,
    },
  };
}

export function deniedApprovalToolResult(toolCall: ToolCall): ToolResult {
  return {
    toolCallId: toolCall.id,
    name: toolCall.name,
    status: 'blocked',
    content: `Approval denied for ${toolCall.name}.`,
  };
}

export function requiredGateKeysFromToolResult(
  toolResult: ToolResult,
  fallback: string[],
): string[] {
  const requiredApprovals = toolResult.data?.requiredApprovals;
  if (
    Array.isArray(requiredApprovals) &&
    requiredApprovals.every((value) => typeof value === 'string')
  ) {
    return [...new Set(requiredApprovals)];
  }
  return fallback;
}

export function previewToolArguments(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const preview: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args).slice(0, 12)) {
    preview[key] = previewValue(key, value, 0);
  }
  return preview;
}

export function previewValue(
  key: string,
  value: unknown,
  depth: number,
): unknown {
  if (isSensitiveKey(key)) {
    return '[redacted]';
  }
  if (typeof value === 'string') {
    return value.length > 240 ? `${value.slice(0, 237)}...` : value;
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    if (depth >= 2) {
      return `[array:${value.length}]`;
    }
    return value.slice(0, 6).map((item) => previewValue(key, item, depth + 1));
  }
  if (typeof value === 'object' && value !== null) {
    if (depth >= 2) {
      return '[object]';
    }
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 8)
        .map(([childKey, childValue]) => [
          childKey,
          previewValue(childKey, childValue, depth + 1),
        ]),
    );
  }
  if (typeof value === 'undefined') {
    return '[undefined]';
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'symbol') {
    return value.description === undefined
      ? '[symbol]'
      : `[symbol:${value.description}]`;
  }
  if (typeof value === 'function') {
    return '[function]';
  }
  return '[unknown]';
}

export function isSensitiveKey(key: string): boolean {
  return /token|secret|password|credential|authorization|cookie|api[-_]?key/i.test(
    key,
  );
}
