import type { ApprovalPolicy } from '../../protocol/protocol';

export const PERMISSIONS_INSTRUCTIONS_OPEN_TAG = '<permissions instructions>';
export const PERMISSIONS_INSTRUCTIONS_CLOSE_TAG = '</permissions instructions>';

export function renderPermissionsInstructions(input: {
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
}): string {
  return [
    PERMISSIONS_INSTRUCTIONS_OPEN_TAG,
    `Approval policy: ${input.approvalPolicy}.`,
    `Approved gate keys: ${input.approvedGateKeys.join(', ') || 'none'}.`,
    'Never claim a gated action succeeded until its exact tool call receives approval.',
    PERMISSIONS_INSTRUCTIONS_CLOSE_TAG,
  ].join('\n');
}
