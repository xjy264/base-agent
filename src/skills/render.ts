import type { ResponseItem } from '../protocol/protocol';
import type { SkillSummary } from './registry';

export const SKILLS_INSTRUCTIONS_OPEN_TAG = '<skills_instructions>';
export const SKILLS_INSTRUCTIONS_CLOSE_TAG = '</skills_instructions>';

const DEFAULT_SKILL_METADATA_CHAR_BUDGET = 8_000;
const MAX_DEFAULT_CONTEXT_SKILL_DESCRIPTION_CHARS = 1_024;
const TRUNCATED_SKILL_DESCRIPTION_SUFFIX = '...';

const SKILLS_INTRO =
  'A skill is an optional reasoning guide stored in a `SKILL.md` file. Below is the list of skills available to the active agent. Each entry includes its name, description, and file path.';

const SKILLS_HOW_TO_USE = `- Discovery: The list above is the skills available to the active agent (name + description + path). Do not call list_agent_skills unless this catalog is missing or stale.
- Trigger rules: If the user names a skill or the task clearly matches a skill description shown above, that skill is an optional reasoning guide for this turn.
- How to use a skill:
  1) When a skill would help, call read_agent_skill with the exact skill name.
  2) Prefer direct answers and workspace files when they satisfy the user. Later work should read prior tool outputs from history instead of inventing checkpoint tools.
- Context hygiene: Do not reload skills you already read in this session unless requirements changed.
- Anti-repeat: Do not regenerate results already present in history unless the user asks for a revision.`;

export function buildAvailableSkillsBody(
  skills: SkillSummary[],
  budget = DEFAULT_SKILL_METADATA_CHAR_BUDGET,
): string | undefined {
  if (skills.length === 0) {
    return undefined;
  }

  const skillLines = skills.map((skill) => renderSkillLine(skill));
  const body = renderAvailableSkillsBody(skillLines);
  if (body.length > budget) {
    const minimumLines = skills.map(
      (skill) => `- ${skill.name}: (file: ${skill.path})`,
    );
    return wrapSkillsInstructions(renderAvailableSkillsBody(minimumLines));
  }

  return wrapSkillsInstructions(body);
}

export function createAvailableSkillsInstructionItem(
  skills: SkillSummary[],
): ResponseItem | undefined {
  const content = buildAvailableSkillsBody(skills);
  if (content === undefined) {
    return undefined;
  }

  return {
    type: 'message',
    role: 'user',
    content,
  };
}

function renderAvailableSkillsBody(skillLines: string[]): string {
  const lines = [
    '## Skills',
    SKILLS_INTRO,
    '### Available skills',
    ...skillLines,
    '### How to use skills',
    SKILLS_HOW_TO_USE,
  ];

  return `\n${lines.join('\n')}\n`;
}

function wrapSkillsInstructions(body: string): string {
  return [
    SKILLS_INSTRUCTIONS_OPEN_TAG,
    body.trimStart(),
    SKILLS_INSTRUCTIONS_CLOSE_TAG,
  ].join('\n');
}

function renderSkillLine(skill: SkillSummary): string {
  const description = truncateSkillDescription(skill.description);
  if (description.length === 0) {
    return `- ${skill.name}: (file: ${skill.path})`;
  }
  return `- ${skill.name}: ${description} (file: ${skill.path})`;
}

function truncateSkillDescription(description: string): string {
  if (description.length <= MAX_DEFAULT_CONTEXT_SKILL_DESCRIPTION_CHARS) {
    return description;
  }

  const prefix = description.slice(
    0,
    MAX_DEFAULT_CONTEXT_SKILL_DESCRIPTION_CHARS -
      TRUNCATED_SKILL_DESCRIPTION_SUFFIX.length,
  );
  return `${prefix}${TRUNCATED_SKILL_DESCRIPTION_SUFFIX}`;
}
