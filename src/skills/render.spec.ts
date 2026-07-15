import { buildAvailableSkillsBody } from './render';

describe('skill instructions', () => {
  it('uses the registered skill path without a legacy root', () => {
    const body = buildAvailableSkillsBody([
      {
        name: 'clear-writing',
        description: 'Write clearly.',
        path: '/repo/agents/writer/skills/clear-writing/SKILL.md',
        digest: 'digest',
      },
    ]);

    expect(body).toContain('/repo/agents/writer/skills/clear-writing/SKILL.md');
    expect(body).not.toContain('.agents/skills');
  });
});
