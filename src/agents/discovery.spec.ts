import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillRegistry } from '../skills/registry';
import { ToolRegistry } from '../tools/registry';
import { discoverAgents } from './discovery';

function fixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'base-agent-discovery-'));
  mkdirSync(join(root, 'shared', 'skills'), { recursive: true });
  mkdirSync(join(root, 'shared', 'tools'), { recursive: true });
  return root;
}

function writeAgent(
  root: string,
  id: string,
  frontmatter = 'name: Starter\ndescription: Starter agent',
  instructions = 'Follow the user request.',
): void {
  const directory = join(root, id);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'AGENT.md'),
    `---\n${frontmatter}\n---\n${instructions}\n`,
  );
}

function writeSkill(root: string, owner: string, name: string): void {
  const directory = join(root, owner, 'skills', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} description\n---\nUse ${name}.\n`,
  );
}

function writeTool(
  root: string,
  owner: string,
  directoryName: string,
  definitionName = directoryName,
  moduleBody?: string,
): void {
  const directory = join(root, owner, 'tools', directoryName);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'index.ts'),
    moduleBody ??
      `module.exports.default = {
  definition: {
    name: '${definitionName}',
    description: '${definitionName} description',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    requiredApprovals: [],
    supportsParallel: true
  },
  execute(call) {
    return { toolCallId: call.id, name: call.name, status: 'observed', content: 'ok' };
  }
};\n`,
  );
}

describe('directory agent discovery', () => {
  it('builds an agent from AGENT.md and merges private and shared capabilities', () => {
    const root = fixtureRoot();
    writeAgent(root, 'starter');
    writeSkill(root, 'shared', 'shared-guide');
    writeSkill(root, 'starter', 'starter-guide');
    writeTool(root, 'shared', 'shared_tool');
    writeTool(root, 'starter', 'starter_tool');

    const agents = discoverAgents(root);
    const agent = agents.requireAgent('starter');
    const skills = new SkillRegistry(agents);
    const tools = new ToolRegistry(agents);

    expect(agent).toMatchObject({
      id: 'starter',
      name: 'Starter',
      description: 'Starter agent',
      instructions: 'Follow the user request.',
    });
    expect(skills.listSkills('starter').map((skill) => skill.name)).toEqual([
      'shared-guide',
      'starter-guide',
    ]);
    expect(tools.listTools('starter').map((tool) => tool.name)).toEqual([
      'list_agent_skills',
      'read_agent_skill',
      'shared_tool',
      'starter_tool',
    ]);
    expect(agents.getAgent('starter')).toMatchObject({
      skillCount: 2,
      toolCount: 4,
    });
  });

  it.each([
    ['missing name', 'description: Starter agent', 'Instructions'],
    ['missing description', 'name: Starter', 'Instructions'],
    [
      'malformed YAML',
      'name: [unterminated\ndescription: Starter agent',
      'Instructions',
    ],
    ['empty instructions', 'name: Starter\ndescription: Starter agent', '   '],
  ])('rejects AGENT.md with %s', (_label, frontmatter, instructions) => {
    const root = fixtureRoot();
    writeAgent(root, 'starter', frontmatter, instructions);

    expect(() => discoverAgents(root)).toThrow(/AGENT\.md/u);
  });

  it('rejects private and shared skill name collisions', () => {
    const root = fixtureRoot();
    writeAgent(root, 'starter');
    writeSkill(root, 'shared', 'same-skill');
    writeSkill(root, 'starter', 'same-skill');

    expect(() => discoverAgents(root)).toThrow(
      'Duplicate skill name same-skill for agent starter.',
    );
  });

  it('rejects private/shared and same-agent tool name collisions', () => {
    const sharedCollisionRoot = fixtureRoot();
    writeAgent(sharedCollisionRoot, 'starter');
    writeTool(sharedCollisionRoot, 'shared', 'shared-copy', 'same_tool');
    writeTool(sharedCollisionRoot, 'starter', 'private-copy', 'same_tool');
    expect(() => discoverAgents(sharedCollisionRoot)).toThrow(
      'Duplicate tool name same_tool for agent starter.',
    );

    const privateCollisionRoot = fixtureRoot();
    writeAgent(privateCollisionRoot, 'starter');
    writeTool(privateCollisionRoot, 'starter', 'first', 'same_tool');
    writeTool(privateCollisionRoot, 'starter', 'second', 'same_tool');
    expect(() => discoverAgents(privateCollisionRoot)).toThrow(
      'Duplicate tool name same_tool for agent starter.',
    );
  });

  it('rejects invalid tool definitions and modules without a default export', () => {
    const invalidSchemaRoot = fixtureRoot();
    writeAgent(invalidSchemaRoot, 'starter');
    writeTool(
      invalidSchemaRoot,
      'starter',
      'bad_schema',
      'bad_schema',
      "module.exports.default = { definition: { name: 'bad_schema' }, execute() {} };\n",
    );
    expect(() => discoverAgents(invalidSchemaRoot)).toThrow(/bad_schema/u);

    const missingDefaultRoot = fixtureRoot();
    writeAgent(missingDefaultRoot, 'starter');
    writeTool(
      missingDefaultRoot,
      'starter',
      'missing_default',
      'missing_default',
      'module.exports.named = {};\n',
    );
    expect(() => discoverAgents(missingDefaultRoot)).toThrow(/default export/u);
  });

  it('rejects a tool definition with invalid JSON Schema', () => {
    const root = fixtureRoot();
    writeAgent(root, 'starter');
    writeTool(
      root,
      'starter',
      'invalid_json_schema',
      'invalid_json_schema',
      `module.exports.default = {
  definition: {
    name: 'invalid_json_schema',
    description: 'Invalid JSON Schema',
    inputSchema: { type: 'not-a-json-schema-type' },
    readOnly: true,
    requiredApprovals: [],
    supportsParallel: true
  },
  execute() {}
};\n`,
    );

    expect(() => discoverAgents(root)).toThrow(/invalid_json_schema/u);
  });

  it('uses the directory name as id and requires every agent directory to have AGENT.md', () => {
    const root = fixtureRoot();
    writeAgent(root, 'directory-id');
    mkdirSync(join(root, 'broken-agent'));

    expect(() => discoverAgents(root)).toThrow(/broken-agent.*AGENT\.md/u);
  });

  it('keeps discovered instructions as the trimmed AGENT.md body', () => {
    const root = fixtureRoot();
    writeAgent(
      root,
      'starter',
      'name: Starter\ndescription: Starter agent',
      '\n  First line.\n\nSecond line.  \n',
    );

    expect(discoverAgents(root).requireAgent('starter').instructions).toBe(
      'First line.\n\nSecond line.',
    );
    expect(readFileSync(join(root, 'starter', 'AGENT.md'), 'utf8')).toContain(
      'First line.',
    );
  });
});
