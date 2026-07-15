import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AgentRegistry } from '../agents/registry';

export const SkillSummarySchema = z.object({
  name: z.string(),
  path: z.string(),
  digest: z.string(),
  description: z.string(),
});

export type SkillSummary = z.infer<typeof SkillSummarySchema>;

export const SkillDocumentSchema = SkillSummarySchema.extend({
  body: z.string(),
});

export type SkillDocument = z.infer<typeof SkillDocumentSchema>;

const LEGACY_SKILL_ROOTS = ['.agents/skills'];

@Injectable()
export class SkillRegistry {
  private readonly sharedRoots: string[];

  constructor(
    private readonly agents?: AgentRegistry,
    sharedRoots?: string[],
  ) {
    this.sharedRoots =
      sharedRoots ??
      (agents === undefined
        ? ['.agents/skills/shared']
        : agents.getSharedSkillRoots());
  }

  listSkills(agentId?: string): SkillSummary[] {
    const roots =
      this.agents === undefined
        ? LEGACY_SKILL_ROOTS
        : [
            ...this.sharedRoots,
            this.agents.requireAgent(agentId ?? this.agents.getDefaultAgentId())
              .skillRoot,
          ];
    return roots
      .flatMap((root) => this.listRootSkills(root))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  readSkill(name: string): SkillDocument;
  readSkill(agentId: string, name: string): SkillDocument;
  readSkill(agentIdOrName: string, maybeName?: string): SkillDocument {
    const agentId = maybeName === undefined ? undefined : agentIdOrName;
    const name = maybeName ?? agentIdOrName;
    const skill = this.listSkills(agentId).find(
      (candidate) => candidate.name === name,
    );

    if (skill === undefined) {
      throw new Error(
        agentId === undefined
          ? `Unknown skill ${name}.`
          : `Unknown skill ${name} for agent ${agentId}.`,
      );
    }

    const body = readFileSync(skill.path, 'utf8');
    return SkillDocumentSchema.parse({
      ...skill,
      body,
    });
  }

  private listRootSkills(root: string): SkillSummary[] {
    const absoluteRoot = resolve(process.cwd(), root);

    if (!existsSync(absoluteRoot)) {
      return [];
    }

    return readdirSync(absoluteRoot, { withFileTypes: true }).flatMap(
      (entry) => {
        if (!entry.isDirectory()) {
          return [];
        }

        const skillPath = join(absoluteRoot, entry.name, 'SKILL.md');
        if (!existsSync(skillPath)) {
          return [];
        }

        const body = readFileSync(skillPath, 'utf8');
        return [
          SkillSummarySchema.parse({
            name: entry.name,
            path: skillPath,
            digest: createHash('sha256').update(body).digest('hex'),
            description: extractDescription(body),
          }),
        ];
      },
    );
  }
}

function extractDescription(body: string): string {
  const frontmatterDescription = body.match(
    /^---\n[\s\S]*?^description:\s*(.+)$/m,
  )?.[1];

  if (frontmatterDescription !== undefined) {
    return frontmatterDescription.trim();
  }

  const firstMeaningfulLine = body
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0 && line !== '---' && !line.startsWith('#'));

  return firstMeaningfulLine ?? 'Agent skill instructions.';
}
