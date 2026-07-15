import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AgentModule, AgentSummary } from './types';

export class AgentRegistry {
  private readonly agents: Map<string, AgentModule>;
  private readonly defaultAgentId: string;
  private readonly sharedSkillRoots: string[];

  constructor(
    modules: AgentModule[],
    defaultAgentId?: string,
    sharedSkillRoots: string[] = [],
  ) {
    this.agents = new Map();
    for (const agent of modules) {
      if (this.agents.has(agent.id)) {
        throw new Error(`Duplicate agent id ${agent.id}.`);
      }
      this.agents.set(agent.id, agent);
    }
    this.sharedSkillRoots = [...sharedSkillRoots];
    const firstAgentId = this.listAgents()[0]?.id;
    this.defaultAgentId = defaultAgentId ?? firstAgentId ?? '';
    if (
      this.defaultAgentId.length > 0 &&
      !this.agents.has(this.defaultAgentId)
    ) {
      throw new Error(`Unknown default agent ${this.defaultAgentId}.`);
    }
  }

  listAgents(): AgentSummary[] {
    return [...this.agents.values()]
      .map((agent) => this.toSummary(agent))
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  getAgent(id: string): AgentSummary | undefined {
    const agent = this.agents.get(id);
    return agent === undefined ? undefined : this.toSummary(agent);
  }

  requireAgent(id: string): AgentModule {
    const agent = this.agents.get(id);
    if (agent === undefined) {
      throw new Error(`Unknown agent ${id}.`);
    }
    return agent;
  }

  getDefaultAgentId(): string {
    if (this.defaultAgentId.length === 0) {
      throw new Error('No agents are registered.');
    }
    return this.defaultAgentId;
  }

  getSharedSkillRoots(): string[] {
    return [...this.sharedSkillRoots];
  }

  private toSummary(agent: AgentModule): AgentSummary {
    const skillCount = [agent.skillRoot, ...this.sharedSkillRoots].reduce(
      (total, root) => total + countSkillDocuments(root),
      0,
    );
    return {
      id: agent.id,
      name: agent.name,
      description: agent.description,
      skillCount,
      toolCount: agent.tools.length + 2,
    };
  }
}

function countSkillDocuments(root: string): number {
  const absoluteRoot = resolve(process.cwd(), root);
  if (!existsSync(absoluteRoot)) return 0;
  return readdirSync(absoluteRoot, { withFileTypes: true }).filter(
    (entry) =>
      entry.isDirectory() &&
      existsSync(join(absoluteRoot, entry.name, 'SKILL.md')),
  ).length;
}
