import type { ApprovalPolicy, ResponseItem } from '../../protocol/protocol';
import { resolveLocalBridgeBaseUrl } from '../session/local-bridge-config';

export const ENVIRONMENT_CONTEXT_OPEN_TAG = '<environment_context>';
export const ENVIRONMENT_CONTEXT_CLOSE_TAG = '</environment_context>';

export type EnvironmentContextInput = {
  cwd: string;
  projectPath: string;
  bridgeBaseUrl?: string | undefined;
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
};

export function createEnvironmentContextItem(
  input: EnvironmentContextInput,
): ResponseItem {
  const bridgeBaseUrl = input.bridgeBaseUrl ?? resolveLocalBridgeBaseUrl();
  const lines = [
    ENVIRONMENT_CONTEXT_OPEN_TAG,
    `  <cwd>${escapeXmlText(input.cwd)}</cwd>`,
    `  <project_path>${escapeXmlText(input.projectPath)}</project_path>`,
    `  <bridge_base_url>${escapeXmlText(bridgeBaseUrl)}</bridge_base_url>`,
    `  <approval_policy>${escapeXmlText(input.approvalPolicy)}</approval_policy>`,
  ];
  if (input.approvedGateKeys.length > 0) {
    lines.push(
      `  <approved_gate_keys>${escapeXmlText(input.approvedGateKeys.join(','))}</approved_gate_keys>`,
    );
  }
  lines.push(ENVIRONMENT_CONTEXT_CLOSE_TAG);

  return {
    type: 'message',
    role: 'user',
    content: lines.join('\n'),
  };
}

export function environmentContextItemForTurn(input: {
  cwd: string;
  projectPath: string;
  bridgeBaseUrl?: string | undefined;
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
}): ResponseItem {
  return createEnvironmentContextItem(input);
}

function escapeXmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
