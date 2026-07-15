import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { AgentModule, AgentTool } from '../agents/types';
import { AgentRegistry } from '../agents/registry';
import {
  createBaseAgentSessionCreatedEvent,
  ToolResultSchema,
  type ReactModel,
} from '../protocol/protocol';
import { SkillRegistry } from '../skills/registry';
import { ToolHandlers } from '../tools/handlers';
import { ToolRegistry } from '../tools/registry';
import { ToolRouter } from '../tools/router';
import { AgentRuntimeRegistry } from './agent-runtime-registry';
import { SessionsController } from './controllers/sessions.controller';
import { TurnsController } from './controllers/turns.controller';

describe('AgentRuntimeRegistry', () => {
  let stateRootDir: string;
  let runtimes: AgentRuntimeRegistry;

  beforeEach(() => {
    stateRootDir = mkdtempSync(join(tmpdir(), 'base-agent-runtimes-'));
    const agents = new AgentRegistry([agent('alpha'), agent('beta')], 'alpha');
    const skills = new SkillRegistry(agents, []);
    const tools = new ToolRouter(
      new ToolRegistry(agents),
      new ToolHandlers(skills, agents),
    );
    const complete: jest.MockedFunction<ReactModel['complete']> = jest
      .fn()
      .mockResolvedValue({ kind: 'message', content: 'done' });
    runtimes = new AgentRuntimeRegistry({ complete }, tools, skills, agents, {
      stateRootDir,
    });
  });

  afterEach(async () => {
    await runtimes.shutdown();
    rmSync(stateRootDir, { recursive: true, force: true });
  });

  it('injects the path agent into a new turn before acknowledging it', async () => {
    const controller = new TurnsController(runtimes);

    const ack = await controller.runTurn('alpha', {
      message: 'hello',
    });

    expect(ack.sessionId).toEqual(expect.any(String));
    expect(
      runtimes.require('alpha').sessions.getSession(ack.sessionId),
    ).toMatchObject({ agentId: 'alpha' });
  });

  it('rejects every unknown session reference before acknowledgement', () => {
    const controller = new TurnsController(runtimes);
    const unknown = 'unknown-session';

    expect(() =>
      controller.runTurn('alpha', { sessionId: unknown, message: 'continue' }),
    ).toThrow(NotFoundException);
    expect(() =>
      controller.cancelTurn('alpha', { sessionId: unknown }),
    ).toThrow(NotFoundException);
    expect(() =>
      controller.steerTurn('alpha', { sessionId: unknown, message: 'steer' }),
    ).toThrow(NotFoundException);
    for (const op of [
      {
        format: 'base-agent-op-v1',
        type: 'tool_approval',
        sessionId: unknown,
        gateKeys: ['gate'],
      },
      {
        format: 'base-agent-op-v1',
        type: 'session_settings',
        sessionId: unknown,
        reasoningEffort: 'high',
      },
      {
        format: 'base-agent-op-v1',
        type: 'user_input',
        sessionId: unknown,
        message: 'continue',
      },
    ]) {
      expect(() => controller.submit('alpha', op)).toThrow(NotFoundException);
    }
    expect(
      runtimes.require('alpha').sessions.getSession(unknown),
    ).toBeUndefined();
  });

  it('rejects a project owned by another agent before turn acknowledgement', () => {
    const betaProject = runtimes
      .require('beta')
      .projects.createProject({ name: 'Beta only' }).project;
    const controller = new TurnsController(runtimes);
    runtimes
      .require('alpha')
      .sessions.getOrCreateSession('cross-project-session', 'alpha');

    expect(() =>
      controller.runTurn('alpha', {
        sessionId: 'cross-project-session',
        projectId: betaProject.projectId,
        message: 'hello',
      }),
    ).toThrow(NotFoundException);
    expect(
      runtimes.require('alpha').sessions.getSession('cross-project-session'),
    ).toBeDefined();
  });

  it('rejects a project owned by another agent before user-input op acknowledgement', () => {
    const betaProject = runtimes
      .require('beta')
      .projects.createProject({ name: 'Beta ops only' }).project;
    const controller = new TurnsController(runtimes);
    runtimes
      .require('alpha')
      .sessions.getOrCreateSession('cross-project-op-session', 'alpha');

    expect(() =>
      controller.submit('alpha', {
        format: 'base-agent-op-v1',
        type: 'user_input',
        sessionId: 'cross-project-op-session',
        projectId: betaProject.projectId,
        message: 'hello',
      }),
    ).toThrow(NotFoundException);
    expect(
      runtimes.require('alpha').sessions.getSession('cross-project-op-session'),
    ).toBeDefined();
  });

  it('rejects unknown and conflicting agents before creating runtime state', () => {
    const controller = new TurnsController(runtimes);

    expect(() => controller.runTurn('missing', { message: 'hello' })).toThrow(
      NotFoundException,
    );
    expect(() =>
      controller.runTurn('alpha', { agentId: 'beta', message: 'hello' }),
    ).toThrow(BadRequestException);
    expect(runtimes.loadedAgentIds()).toEqual([]);
  });

  it('does not expose a session through another agent path', () => {
    runtimes.require('alpha').sessions.getOrCreateSession('shared-id', 'alpha');
    const controller = new SessionsController(runtimes);

    expect(controller.getSession('alpha', 'shared-id')).toMatchObject({
      sessionId: 'shared-id',
      agentId: 'alpha',
    });
    expect(() => controller.getSession('beta', 'shared-id')).toThrow(
      NotFoundException,
    );

    const beta = runtimes
      .require('beta')
      .sessions.getOrCreateSession('shared-id', 'beta');
    expect(beta.agentId).toBe('beta');
  });

  it('terminates the raw SSE response when a stream write throws', () => {
    const runtime = runtimes.require('alpha');
    runtime.sessions.getOrCreateSession('sse-session', 'alpha');
    runtime.sessions.appendEvents({
      sessionId: 'sse-session',
      events: [],
      protocolEvents: [
        createBaseAgentSessionCreatedEvent({ sessionId: 'sse-session' }),
      ],
    });
    const raw = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead: jest.fn(),
      write: jest.fn(() => {
        throw new Error('socket write failed');
      }),
      end: jest.fn(),
      destroy: jest.fn(),
    });
    const response = {
      hijack: jest.fn(),
      raw,
    } as unknown as FastifyReply;

    new SessionsController(runtimes).streamSessionEvents(
      'alpha',
      'sse-session',
      undefined,
      response,
    );

    expect(raw.end).toHaveBeenCalledTimes(1);
  });

  it('persists each runtime under its own agent directory', async () => {
    const alpha = runtimes.require('alpha');
    const beta = runtimes.require('beta');

    alpha.sessions.getOrCreateSession('same-session', 'alpha');
    beta.sessions.getOrCreateSession('same-session', 'beta');
    alpha.projects.createProject({ name: 'same project' });
    beta.projects.createProject({ name: 'same project' });
    await runtimes.flush();

    for (const agentId of ['alpha', 'beta']) {
      const root = join(stateRootDir, 'agents', agentId);
      expect(
        existsSync(join(root, 'replay', 'sessions', 'same-session.jsonl')),
      ).toBe(true);
      expect(
        existsSync(join(root, 'thread-store', 'session-index.sqlite')),
      ).toBe(true);
      expect(existsSync(join(root, 'project-store', 'projects.json'))).toBe(
        true,
      );
      expect(existsSync(join(root, 'projects', 'same-project'))).toBe(true);
    }
  });

  it('uses BASE_AGENT_STATE_DIR when no state root option is provided', async () => {
    const configuredRoot = join(stateRootDir, 'configured-state');
    const previous = process.env.BASE_AGENT_STATE_DIR;
    process.env.BASE_AGENT_STATE_DIR = configuredRoot;
    const agents = new AgentRegistry([agent('alpha')], 'alpha');
    const skills = new SkillRegistry(agents, []);
    const isolated = new AgentRuntimeRegistry(
      {
        complete: jest
          .fn()
          .mockResolvedValue({ kind: 'message', content: 'done' }),
      },
      new ToolRouter(
        new ToolRegistry(agents),
        new ToolHandlers(skills, agents),
      ),
      skills,
      agents,
    );
    try {
      isolated
        .require('alpha')
        .sessions.getOrCreateSession('env-session', 'alpha');
      await isolated.flush();
      expect(
        existsSync(
          join(
            configuredRoot,
            'agents',
            'alpha',
            'replay',
            'sessions',
            'env-session.jsonl',
          ),
        ),
      ).toBe(true);
    } finally {
      await isolated.shutdown();
      if (previous === undefined) delete process.env.BASE_AGENT_STATE_DIR;
      else process.env.BASE_AGENT_STATE_DIR = previous;
    }
  });

  it('isolates artifact payload files for matching session and call ids', async () => {
    const agents = new AgentRegistry(
      [
        artifactAgent('alpha', 'alpha content'),
        artifactAgent('beta', 'beta content'),
      ],
      'alpha',
    );
    const skills = new SkillRegistry(agents, []);
    const complete: jest.MockedFunction<ReactModel['complete']> = jest
      .fn()
      .mockResolvedValueOnce({
        kind: 'tool_call',
        toolCall: { id: 'same-call', name: 'emit_artifact', arguments: {} },
      })
      .mockResolvedValueOnce({ kind: 'message', content: 'done' })
      .mockResolvedValueOnce({
        kind: 'tool_call',
        toolCall: { id: 'same-call', name: 'emit_artifact', arguments: {} },
      })
      .mockResolvedValueOnce({ kind: 'message', content: 'done' });
    const isolated = new AgentRuntimeRegistry(
      { complete },
      new ToolRouter(
        new ToolRegistry(agents),
        new ToolHandlers(skills, agents),
      ),
      skills,
      agents,
      { stateRootDir },
    );
    try {
      await isolated.require('alpha').core.run({
        sessionId: 'same-session',
        agentId: 'alpha',
        message: 'emit',
      });
      await isolated.require('beta').core.run({
        sessionId: 'same-session',
        agentId: 'beta',
        message: 'emit',
      });
      expect(
        readFileSync(
          join(
            stateRootDir,
            'agents',
            'alpha',
            'artifacts',
            'same-session',
            'same-call',
            'out.txt',
          ),
          'utf8',
        ),
      ).toBe('alpha content');
      expect(
        readFileSync(
          join(
            stateRootDir,
            'agents',
            'beta',
            'artifacts',
            'same-session',
            'same-call',
            'out.txt',
          ),
          'utf8',
        ),
      ).toBe('beta content');
    } finally {
      await isolated.shutdown();
    }
  });

  it('rejects conflicting session settings agents and injects the path agent', async () => {
    const runtime = runtimes.require('alpha');
    runtime.sessions.getOrCreateSession('settings-session', 'alpha');
    const controller = new SessionsController(runtimes);

    expect(() =>
      controller.updateSessionSettings('alpha', 'settings-session', {
        agentId: 'beta',
        reasoningEffort: 'high',
      }),
    ).toThrow(BadRequestException);

    const submit = jest.spyOn(runtime.core, 'submit');
    await controller.updateSessionSettings('alpha', 'settings-session', {
      reasoningEffort: 'high',
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'session_settings',
        agentId: 'alpha',
        sessionId: 'settings-session',
      }),
    );
  });
});

function agent(id: string): AgentModule {
  return {
    id,
    name: id,
    description: `${id} agent`,
    instructions: `${id} instructions`,
    skillRoot: join(tmpdir(), `missing-${id}-skills`),
    tools: [],
  };
}

function artifactAgent(id: string, content: string): AgentModule {
  const tool: AgentTool = {
    definition: {
      name: 'emit_artifact',
      description: 'Emit one artifact.',
      inputSchema: { type: 'object', additionalProperties: false },
      readOnly: true,
      requiredApprovals: [],
      supportsParallel: false,
    },
    execute: (call) =>
      ToolResultSchema.parse({
        toolCallId: call.id,
        name: call.name,
        status: 'observed',
        content: JSON.stringify({
          artifact: {
            filePayloads: [
              { path: 'out.txt', mediaType: 'text/plain', content },
            ],
          },
        }),
      }),
  };
  return { ...agent(id), tools: [tool] };
}
