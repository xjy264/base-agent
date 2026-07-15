import type { ApprovalPolicy, ResponseItem } from '../../protocol/protocol';
import { renderPermissionsInstructions } from './permissions-instructions';
import { renderToolStrategyInstructions } from './tool-strategy-instructions';

export function buildDeveloperInstructionSections(input: {
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
  skillInstructions?: string | undefined;
}): string[] {
  const sections = [
    renderPermissionsInstructions(input),
    renderToolStrategyInstructions(),
    ...(input.skillInstructions === undefined ? [] : [input.skillInstructions]),
  ];
  return sections.filter((section) => section.trim().length > 0);
}

export function createDeveloperInstructionItem(input: {
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
  skillInstructions?: string | undefined;
}): ResponseItem | undefined {
  const sections = buildDeveloperInstructionSections(input);
  if (sections.length === 0) {
    return undefined;
  }
  return {
    type: 'message',
    role: 'developer',
    content: sections.join('\n\n'),
  };
}

export function developerInstructionItemForTurn(input: {
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
  skillInstructions?: string | undefined;
}): ResponseItem | undefined {
  return createDeveloperInstructionItem(input);
}
