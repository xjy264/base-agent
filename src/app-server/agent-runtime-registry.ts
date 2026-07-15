import { join } from 'node:path';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AgentRegistry } from '../agents/registry';
import { CoreProjectStore } from '../core/project/project-store';
import { SessionEventStreamHub } from '../core/session/session-event-stream';
import { SessionRolloutWriter } from '../core/session/rollout-writer';
import { CoreSessionStore } from '../core/session/session-store';
import { CoreThreadStore } from '../core/thread/thread-store';
import { CoreTurnLoop } from '../core/turn/turn-loop';
import { resolveBaseAgentStateRootDir } from '../core/state-root';
import type { ReactModel } from '../protocol/protocol';
import { SkillRegistry } from '../skills/registry';
import { ToolRouter } from '../tools/router';

export type AgentRuntimeBundle = {
  agentId: string;
  core: CoreTurnLoop;
  sessions: CoreSessionStore;
  threads: CoreThreadStore;
  projects: CoreProjectStore;
  events: SessionEventStreamHub;
  rolloutWriter: SessionRolloutWriter;
  artifactRootDir: string;
};

export type AgentRuntimeRegistryOptions = {
  stateRootDir?: string;
  cwd?: string;
};

@Injectable()
export class AgentRuntimeRegistry {
  private readonly runtimes = new Map<string, AgentRuntimeBundle>();
  private readonly stateRootDir: string;

  constructor(
    private readonly model: ReactModel,
    private readonly tools: ToolRouter,
    private readonly skills: SkillRegistry,
    private readonly agents: AgentRegistry,
    options: AgentRuntimeRegistryOptions = {},
  ) {
    this.stateRootDir =
      options.stateRootDir ??
      resolveBaseAgentStateRootDir(process.env, options.cwd ?? process.cwd());
  }

  require(agentId: string): AgentRuntimeBundle {
    this.assertKnown(agentId);
    const existing = this.runtimes.get(agentId);
    if (existing !== undefined) return existing;
    const runtime = this.create(agentId);
    this.runtimes.set(agentId, runtime);
    return runtime;
  }

  assertKnown(agentId: string): void {
    if (this.agents.getAgent(agentId) === undefined) {
      throw new NotFoundException(`Unknown agent ${agentId}.`);
    }
  }

  loadedAgentIds(): string[] {
    return [...this.runtimes.keys()];
  }

  async flush(): Promise<void> {
    await Promise.all(
      [...this.runtimes.values()].map((runtime) =>
        runtime.rolloutWriter.flush(),
      ),
    );
  }

  async shutdown(): Promise<void> {
    await Promise.all(
      [...this.runtimes.values()].map((runtime) =>
        runtime.rolloutWriter.shutdown(),
      ),
    );
  }

  private create(agentId: string): AgentRuntimeBundle {
    const root = join(this.stateRootDir, 'agents', agentId);
    const artifactRootDir = join(root, 'artifacts');
    const rolloutSessionsDir = join(root, 'replay', 'sessions');
    const threads = new CoreThreadStore({
      metadataFilePath: join(root, 'thread-store', 'thread-metadata.json'),
      indexDbPath: join(root, 'thread-store', 'session-index.sqlite'),
      rolloutSessionsDir,
    });
    const rolloutWriter = new SessionRolloutWriter(
      rolloutSessionsDir,
      undefined,
      1000,
      (sessionId, rolloutFilePath) =>
        threads.materializeSessionRollout(sessionId, rolloutFilePath),
    );
    const events = new SessionEventStreamHub();
    const relayLogger = new Logger(`RuntimeRelay:${agentId}`);
    const sessions = new CoreSessionStore({
      rolloutSessionsDir,
      rolloutWriter,
      sessionEventStreamHub: events,
      relayLogger: (record) => relayLogger.debug(JSON.stringify(record)),
    });
    const projects = new CoreProjectStore({
      metadataFilePath: join(root, 'project-store', 'projects.json'),
      projectRootDir: join(root, 'projects'),
      defaultProjectPath: process.cwd(),
    });
    threads.reindexSessions(sessions.listSessions());
    return {
      agentId,
      sessions,
      threads,
      projects,
      events,
      rolloutWriter,
      artifactRootDir,
      core: new CoreTurnLoop(
        this.model,
        this.tools,
        sessions,
        projects,
        this.skills,
        this.agents,
        artifactRootDir,
      ),
    };
  }
}
