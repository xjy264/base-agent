import { createAvailableSkillsInstructionItem } from '../../skills/render';
import type { SkillRegistry } from '../../skills/registry';
import type { ResponseItem } from '../../protocol/protocol';

export function availableSkillsInstructionItemForTurn(deps: {
  skills: SkillRegistry;
  agentId?: string;
}): ResponseItem | undefined {
  return createAvailableSkillsInstructionItem(
    deps.skills.listSkills(deps.agentId),
  );
}

export function availableSkillsInstructionsTextForTurn(deps: {
  skills: SkillRegistry;
  agentId?: string;
}): string | undefined {
  const item = availableSkillsInstructionItemForTurn(deps);
  if (item === undefined || item.type !== 'message') {
    return undefined;
  }
  return item.content;
}
