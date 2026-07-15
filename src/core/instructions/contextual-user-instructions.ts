import type { ResponseItem } from '../../protocol/protocol';
import {
  ENVIRONMENT_CONTEXT_CLOSE_TAG,
  ENVIRONMENT_CONTEXT_OPEN_TAG,
  createEnvironmentContextItem,
  type EnvironmentContextInput,
} from './environment-context';

export function buildContextualUserInstructionSections(input: {
  environment: EnvironmentContextInput;
  projectInstructions?: string | undefined;
}): string[] {
  const environmentItem = createEnvironmentContextItem(input.environment);
  if (environmentItem.type !== 'message') {
    throw new Error('Expected environment context message item.');
  }
  const sections = [environmentItem.content];
  if (
    input.projectInstructions !== undefined &&
    input.projectInstructions.trim().length > 0
  ) {
    sections.push(input.projectInstructions);
  }
  return sections;
}

export function createContextualUserInstructionItem(input: {
  environment: EnvironmentContextInput;
  projectInstructions?: string | undefined;
}): ResponseItem | undefined {
  const sections = buildContextualUserInstructionSections(input);
  if (sections.length === 0) {
    return undefined;
  }
  return {
    type: 'message',
    role: 'user',
    content: sections.join('\n\n'),
  };
}

export function contextualUserInstructionItemForTurn(input: {
  environment: EnvironmentContextInput;
  projectInstructions?: string | undefined;
}): ResponseItem | undefined {
  return createContextualUserInstructionItem(input);
}

export function isEnvironmentContextContent(content: string): boolean {
  return (
    content.includes(ENVIRONMENT_CONTEXT_OPEN_TAG) &&
    content.includes(ENVIRONMENT_CONTEXT_CLOSE_TAG)
  );
}
