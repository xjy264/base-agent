import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentRegistry } from '../agents/registry';
import type { AgentModule } from '../agents/types';
import { SkillRegistry } from './registry';

function writeSkill(root: string, name: string, description: string): void {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`,
  );
}

describe('agent-scoped skills', () => {
  it('combines shared skills with only the selected agent skills', () => {
    const root = mkdtempSync(join(tmpdir(), 'base-agent-skills-'));
    const sharedRoot = join(root, 'shared');
    const alphaRoot = join(root, 'alpha');
    const betaRoot = join(root, 'beta');
    writeSkill(sharedRoot, 'shared-guide', 'Shared guide');
    writeSkill(alphaRoot, 'alpha-guide', 'Alpha guide');
    writeSkill(betaRoot, 'beta-guide', 'Beta guide');
    const modules: AgentModule[] = [
      {
        id: 'alpha',
        name: 'Alpha',
        description: 'Alpha agent',
        instructions: 'Alpha instructions',
        skillRoot: alphaRoot,
        tools: [],
      },
      {
        id: 'beta',
        name: 'Beta',
        description: 'Beta agent',
        instructions: 'Beta instructions',
        skillRoot: betaRoot,
        tools: [],
      },
    ];
    const skills = new SkillRegistry(new AgentRegistry(modules), [sharedRoot]);

    expect(skills.listSkills('alpha').map((skill) => skill.name)).toEqual([
      'alpha-guide',
      'shared-guide',
    ]);
    expect(skills.listSkills('beta').map((skill) => skill.name)).toEqual([
      'beta-guide',
      'shared-guide',
    ]);
    expect(() => skills.readSkill('alpha', 'beta-guide')).toThrow(
      'Unknown skill beta-guide for agent alpha.',
    );
  });
});
