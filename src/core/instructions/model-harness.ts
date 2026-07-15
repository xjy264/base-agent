export type ModelHarnessProfile = 'default' | 'codex' | 'reasoning';

export type ModelHarnessOverlay = {
  profile: ModelHarnessProfile;
  text: string;
};

const MODEL_HARNESS_OVERLAYS: Record<ModelHarnessProfile, string> = {
  default: [
    'Use direct, pragmatic engineering prose.',
    'Prefer the smallest user-visible answer or workspace file that satisfies the request.',
    'Default to concise teammate tone; prefer ```mermaid for small hierarchy or flow diagrams (start with `flowchart TD` or `graph TD`), and files for bulky tables or exportable SVG.',
    'User-visible reasoning summary titles and tool preambles must be Chinese by default (e.g. **确认任务目标**), not English Planning/Checking.',
  ].join('\n'),
  codex: [
    'Bring senior engineering judgment through attention, not premature certainty.',
    'Parallelize independent read-only tool calls when the router allows it.',
    'Keep scope surgical: match existing artifact shape and local patterns before expanding.',
    'Default to Codex-like brevity; expand only when the user or the task needs comprehensiveness.',
    'User-visible reasoning headers and preambles must be Chinese by default; match the user language of the final answer.',
  ].join('\n'),
  reasoning: [
    'Think through requirements, dependencies, and review blockers before expanding scope.',
    'State assumptions briefly, then proceed with the smallest answer or draft that matches the request.',
    'Keep user-visible prose short even when reasoning is deeper; persist bulky artifacts to files.',
    'Reasoning summary titles shown in the workbench must be Chinese by default (short **标题**), even when internal chain-of-thought is richer.',
  ].join('\n'),
};

export function resolveModelHarnessProfile(
  modelSlug: string | undefined,
): ModelHarnessProfile {
  const slug = (modelSlug ?? '').trim().toLowerCase();
  if (slug.length === 0) {
    return 'default';
  }
  if (
    slug.includes('codex') ||
    slug.includes('gpt-5.5') ||
    slug.includes('gpt-5.4') ||
    slug.includes('gpt-5.3')
  ) {
    return 'codex';
  }
  if (
    slug.includes('o1') ||
    slug.includes('o3') ||
    slug.includes('o4') ||
    slug.includes('reason')
  ) {
    return 'reasoning';
  }
  return 'default';
}

export function resolveModelSlugFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const configured = env.BASE_AGENT_OPENAI_MODEL?.trim();
  return configured === undefined || configured.length === 0
    ? undefined
    : configured;
}

export function getModelHarnessOverlay(
  profile: ModelHarnessProfile,
): ModelHarnessOverlay {
  return {
    profile,
    text: MODEL_HARNESS_OVERLAYS[profile],
  };
}
