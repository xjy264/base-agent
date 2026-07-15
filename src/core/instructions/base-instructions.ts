import { discoveredAgentRegistry } from '../../agents/discovery';
import type { AgentModule } from '../../agents/types';
import type { ResponseItem } from '../../protocol/protocol';
import { getHarnessInstructions } from './harness-instructions';
import {
  getModelHarnessOverlay,
  resolveModelHarnessProfile,
  resolveModelSlugFromEnv,
} from './model-harness';

export type RuntimeBaseInstructions = { text: string };

const SHARED_RUNTIME_INSTRUCTIONS = [
  'You are running inside a Codex-like ReAct runtime.',
  'Use only the tools listed for the active agent. Never invent hidden routing, workflow stages, or unlisted tools.',
  'Tool results must be observed before you give a final answer.',
  'Skills are optional context documents. Use read_agent_skill when a listed skill helps the current request.',
  '所有面向用户的 assistant 输出默认使用中文；只有用户明确要求其他语言时才切换。',
  'Ask only questions that materially change the result, and otherwise take the shortest verifiable path.',
].join('\n');

export function getBaseAgentBaseInstructions(
  agent: AgentModule,
  input?: { modelSlug?: string | undefined },
): RuntimeBaseInstructions {
  const modelSlug = input?.modelSlug ?? resolveModelSlugFromEnv();
  const modelOverlay = getModelHarnessOverlay(
    resolveModelHarnessProfile(modelSlug),
  );
  return {
    text: [
      SHARED_RUNTIME_INSTRUCTIONS,
      getHarnessInstructions().text,
      ['# Model guidance', modelOverlay.text].join('\n'),
      ['# Active agent', `id: ${agent.id}`, agent.instructions].join('\n'),
    ].join('\n\n'),
  };
}

export function createSystemInstructionItem(
  baseInstructions = getBaseAgentBaseInstructions(
    discoveredAgentRegistry.requireAgent(
      discoveredAgentRegistry.getDefaultAgentId(),
    ),
  ),
): ResponseItem {
  return {
    type: 'message',
    role: 'system',
    content: baseInstructions.text,
  };
}
