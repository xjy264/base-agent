import {
  Body,
  Controller,
  Headers,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import {
  latestTurnDiffSnapshotFromProtocolEvents,
  revertTurnFileChanges,
} from '../../core/diff/turn-diff-api';
import type { CoreProjectStore } from '../../core/project/project-store';
import {
  assertNoConflictingAgent,
  ensureKnownSession,
  readClientUserMessageId,
  readExpectedTurnId,
  readMessage,
  readOptionalString,
  readSessionId,
} from './controller-helpers';
import { AgentRuntimeRegistry } from '../agent-runtime-registry';

@Controller('agents/:agentId')
export class TurnsController {
  constructor(private readonly runtimes: AgentRuntimeRegistry) {}

  @Post('turn')
  runTurn(
    @Param('agentId') agentId: string,
    @Body() body: unknown,
    @Headers('traceparent') traceparent?: string,
    @Headers('tracestate') tracestate?: string,
  ) {
    this.runtimes.assertKnown(agentId);
    const scopedBody = scopeAgentBody(agentId, body);
    const runtime = this.runtimes.require(agentId);
    ensureKnownSessionReference(runtime.sessions, body);
    assertKnownExplicitProject(runtime.projects, body);
    return runtime.core.submitTurn(scopedBody, {
      ...(traceparent === undefined ? {} : { traceparent }),
      ...(tracestate === undefined ? {} : { tracestate }),
    });
  }

  @Post('turn/cancel')
  cancelTurn(@Param('agentId') agentId: string, @Body() body: unknown) {
    this.runtimes.assertKnown(agentId);
    assertNoConflictingAgent(agentId, body);
    const runtime = this.runtimes.require(agentId);
    const sessionId = ensureKnownSessionReference(runtime.sessions, body);
    return runtime.core.submit({
      format: 'base-agent-op-v1',
      type: 'interrupt',
      agentId,
      sessionId,
    });
  }

  @Post('turn/steer')
  steerTurn(@Param('agentId') agentId: string, @Body() body: unknown) {
    this.runtimes.assertKnown(agentId);
    assertNoConflictingAgent(agentId, body);
    const runtime = this.runtimes.require(agentId);
    const sessionId = ensureKnownSessionReference(runtime.sessions, body);
    return runtime.core.submit({
      format: 'base-agent-op-v1',
      type: 'user_input',
      agentId,
      sessionId,
      expectedTurnId: readExpectedTurnId(body),
      clientUserMessageId: readClientUserMessageId(body),
      message: readMessage(body),
    });
  }

  @Post('ops')
  submit(@Param('agentId') agentId: string, @Body() body: unknown) {
    this.runtimes.assertKnown(agentId);
    const scopedBody = scopeAgentBody(agentId, body);
    const runtime = this.runtimes.require(agentId);
    const opType =
      body !== null && typeof body === 'object' && 'type' in body
        ? body.type
        : undefined;
    if (opType !== 'create_session' && opType !== 'shutdown') {
      ensureKnownSessionReference(runtime.sessions, body);
    }
    if (
      body !== null &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      'type' in body &&
      body.type === 'user_input'
    ) {
      assertKnownExplicitProject(runtime.projects, body);
    }
    return runtime.core.submit(scopedBody);
  }

  @Post('sessions/:id/turns/:turnId/revert')
  async revertTurnFileChangesRoute(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Param('turnId') turnId: string,
  ) {
    const session = ensureKnownSession(
      this.runtimes.require(agentId).sessions,
      sessionId,
    );
    const snapshot = latestTurnDiffSnapshotFromProtocolEvents(
      session.protocolEvents,
      turnId,
    );
    if (snapshot === undefined) {
      throw new NotFoundException(
        `No file changes recorded for turn ${turnId}.`,
      );
    }
    const result = await revertTurnFileChanges({ snapshot });
    return {
      format: 'base-agent-session-turn-revert-v1',
      sessionId,
      turnId,
      revertedPaths: result.revertedPaths,
      skippedNewPaths: result.skippedNewPaths,
    };
  }
}

function ensureKnownSessionReference(
  sessions: Parameters<typeof ensureKnownSession>[0],
  body: unknown,
): unknown {
  const sessionId = readSessionId(body);
  if (typeof sessionId === 'string') {
    ensureKnownSession(sessions, sessionId);
  }
  return sessionId;
}

function scopeAgentBody(agentId: string, body: unknown): unknown {
  assertNoConflictingAgent(agentId, body);
  return body !== null && typeof body === 'object' && !Array.isArray(body)
    ? { ...body, agentId }
    : body;
}

function assertKnownExplicitProject(
  projects: CoreProjectStore,
  body: unknown,
): void {
  const projectId =
    body !== null && typeof body === 'object' && 'projectId' in body
      ? readOptionalString(body.projectId)
      : undefined;
  if (projectId !== undefined && projects.getProject(projectId) === undefined) {
    throw new NotFoundException(`Unknown project ${projectId}.`);
  }
}
