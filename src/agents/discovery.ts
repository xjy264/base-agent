import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import Ajv from 'ajv';
import { ToolDefinitionSchema } from '../protocol/protocol';
import { AgentRegistry } from './registry';
import type { AgentModule, AgentTool } from './types';

const requireModule = createRequire(__filename);
const jsonSchemaValidator = new Ajv({ strict: true });

const AgentFrontmatterSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().min(1),
});

const AgentToolSchema = z.object({
  definition: ToolDefinitionSchema,
  execute: z.custom<AgentTool['execute']>(
    (value) => typeof value === 'function',
    'execute must be a function',
  ),
});

type AgentDocument = z.infer<typeof AgentFrontmatterSchema> & {
  instructions: string;
};

export function discoverAgents(
  agentRoot = resolveDefaultAgentRoot(),
): AgentRegistry {
  const root = resolve(agentRoot);
  if (!existsSync(root)) {
    throw new Error(`Agent root does not exist: ${root}.`);
  }

  const sharedRoot = join(root, 'shared');
  const sharedSkillRoot = join(sharedRoot, 'skills');
  const sharedSkillNames = readCapabilityNames(sharedSkillRoot, 'SKILL.md');
  const sharedTools = loadTools(join(sharedRoot, 'tools'));
  const modules = directories(root)
    .filter((entry) => entry !== 'shared')
    .map((id) => loadAgent(root, id, sharedSkillNames, sharedTools));

  if (modules.length === 0) {
    throw new Error(`No agents found under ${root}.`);
  }

  return new AgentRegistry(modules, undefined, [sharedSkillRoot]);
}

export function resolveDefaultAgentRoot(): string {
  const compiledRoot = dirname(__filename);
  if (existsSync(join(compiledRoot, 'shared'))) {
    return compiledRoot;
  }
  return resolve(process.cwd(), 'agents');
}

function loadAgent(
  root: string,
  id: string,
  sharedSkillNames: string[],
  sharedTools: AgentTool[],
): AgentModule {
  const agentRoot = join(root, id);
  const documentPath = join(agentRoot, 'AGENT.md');
  if (!existsSync(documentPath)) {
    throw new Error(`Invalid agent ${id}: missing AGENT.md.`);
  }

  const document = readAgentDocument(documentPath);
  const skillRoot = join(agentRoot, 'skills');
  const privateSkillNames = readCapabilityNames(skillRoot, 'SKILL.md');
  rejectDuplicateNames('skill', id, [
    ...sharedSkillNames,
    ...privateSkillNames,
  ]);

  const privateTools = loadTools(join(agentRoot, 'tools'));
  const tools = [...sharedTools, ...privateTools];
  rejectDuplicateNames(
    'tool',
    id,
    tools.map((tool) => tool.definition.name),
  );

  return {
    id,
    name: document.name,
    description: document.description,
    instructions: document.instructions,
    skillRoot,
    tools,
  };
}

function readAgentDocument(path: string): AgentDocument {
  try {
    const source = readFileSync(path, 'utf8');
    const match = source.match(
      /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/u,
    );
    if (match === null) {
      throw new Error('expected YAML frontmatter delimited by ---');
    }
    const metadata = AgentFrontmatterSchema.parse(parseYaml(match[1] ?? ''));
    const instructions = (match[2] ?? '').trim();
    if (instructions.length === 0) {
      throw new Error('instructions body must not be empty');
    }
    return { ...metadata, instructions };
  } catch (error) {
    throw new Error(`Invalid AGENT.md ${path}: ${errorMessage(error)}`);
  }
}

function readCapabilityNames(root: string, documentName: string): string[] {
  return directories(root).map((name) => {
    const path = join(root, name, documentName);
    if (!existsSync(path)) {
      throw new Error(`Missing ${documentName} for ${name} at ${path}.`);
    }
    return name;
  });
}

function loadTools(root: string): AgentTool[] {
  return directories(root).map((name) => {
    const directory = join(root, name);
    const modulePath = ['index.js', 'index.ts']
      .map((file) => join(directory, file))
      .find(existsSync);
    if (modulePath === undefined) {
      throw new Error(`Missing tool module ${join(directory, 'index.ts')}.`);
    }

    try {
      const loaded: unknown = requireModule(modulePath);
      if (
        typeof loaded !== 'object' ||
        loaded === null ||
        !Object.prototype.hasOwnProperty.call(loaded, 'default')
      ) {
        throw new Error('tool module must have a default export');
      }
      const tool = AgentToolSchema.parse(
        (loaded as { default: unknown }).default,
      );
      jsonSchemaValidator.compile(tool.definition.inputSchema);
      return tool;
    } catch (error) {
      throw new Error(
        `Invalid tool ${name} at ${modulePath}: ${errorMessage(error)}`,
      );
    }
  });
}

function directories(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

function rejectDuplicateNames(
  capability: 'skill' | 'tool',
  agentId: string,
  names: string[],
): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      throw new Error(
        `Duplicate ${capability} name ${name} for agent ${agentId}.`,
      );
    }
    seen.add(name);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const discoveredAgentRegistry = discoverAgents();
