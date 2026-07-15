import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { AgentRuntimeRegistry } from '../agent-runtime-registry';

@Controller('agents/:agentId')
export class ProjectsController {
  constructor(private readonly runtimes: AgentRuntimeRegistry) {}

  @Get('projects')
  listProjects(@Param('agentId') agentId: string) {
    return this.runtimes.require(agentId).projects.listProjects();
  }

  @Post('projects')
  createProject(@Param('agentId') agentId: string, @Body() body: unknown) {
    return this.runtimes.require(agentId).projects.createProject(body);
  }

  @Get('projects/:id/agents-md')
  getProjectAgentsMd(
    @Param('agentId') agentId: string,
    @Param('id') projectId: string,
  ) {
    const agentsMd = this.runtimes
      .require(agentId)
      .projects.getProjectAgentsMd(projectId);
    if (agentsMd === undefined) {
      throw new NotFoundException(`Unknown project ${projectId}.`);
    }
    return agentsMd;
  }

  @Post('projects/:id/agents-md')
  updateProjectAgentsMd(
    @Param('agentId') agentId: string,
    @Param('id') projectId: string,
    @Body() body: unknown,
  ) {
    const agentsMd = this.runtimes
      .require(agentId)
      .projects.updateProjectAgentsMd(projectId, body);
    if (agentsMd === undefined) {
      throw new NotFoundException(`Unknown project ${projectId}.`);
    }
    return agentsMd;
  }
}
