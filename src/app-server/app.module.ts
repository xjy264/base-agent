import { Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { discoveredAgentRegistry } from '../agents/discovery';
import { AgentRegistry } from '../agents/registry';
import type { ReactModel } from '../protocol/protocol';
import { createReactModelFromEnv, REACT_MODEL } from '../openai/model-provider';
import { SkillRegistry } from '../skills/registry';
import { ToolHandlers } from '../tools/handlers';
import { ToolRegistry } from '../tools/registry';
import { ToolRouter } from '../tools/router';
import { ArtifactsController } from './controllers/artifacts.controller';
import { CatalogController } from './controllers/catalog.controller';
import { ProjectsController } from './controllers/projects.controller';
import { SessionsController } from './controllers/sessions.controller';
import { TurnsController } from './controllers/turns.controller';
import { AgentRuntimeRegistry } from './agent-runtime-registry';
import { resolveBaseAgentStateRootDir } from '../core/state-root';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
  ],
  controllers: [
    CatalogController,
    ProjectsController,
    SessionsController,
    ArtifactsController,
    TurnsController,
  ],
  providers: [
    { provide: AgentRegistry, useValue: discoveredAgentRegistry },
    {
      provide: SkillRegistry,
      useFactory: (agents: AgentRegistry) => new SkillRegistry(agents),
      inject: [AgentRegistry],
    },
    {
      provide: ToolRegistry,
      useFactory: (agents: AgentRegistry) => new ToolRegistry(agents),
      inject: [AgentRegistry],
    },
    {
      provide: ToolHandlers,
      useFactory: (skills: SkillRegistry, agents: AgentRegistry) =>
        new ToolHandlers(skills, agents),
      inject: [SkillRegistry, AgentRegistry],
    },
    ToolRouter,
    {
      provide: REACT_MODEL,
      useFactory: () => createReactModelFromEnv(),
    },
    {
      provide: AgentRuntimeRegistry,
      useFactory: (
        model: ReactModel,
        tools: ToolRouter,
        skills: SkillRegistry,
        agents: AgentRegistry,
      ) =>
        new AgentRuntimeRegistry(model, tools, skills, agents, {
          stateRootDir: resolveBaseAgentStateRootDir(),
        }),
      inject: [REACT_MODEL, ToolRouter, SkillRegistry, AgentRegistry],
    },
  ],
})
export class AppModule implements OnApplicationShutdown {
  constructor(private readonly runtimes: AgentRuntimeRegistry) {}

  async onApplicationShutdown(): Promise<void> {
    await this.runtimes.shutdown();
  }
}

export { resolveSessionRolloutSessionsDir } from '../core/session/session-rollout-paths';
