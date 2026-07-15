import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  formatSessionStreamSseChunk,
  parseAfterSequenceQuery,
  readSessionStreamSequence,
  type SessionStreamEntry,
} from '../../core/session/session-event-stream';
import { beginSseStream } from './session-sse-stream';
import { buildTurnsFromReplay } from '../../core/thread/thread-history-builder';
import {
  paginateCanonicalThreadItems,
  paginateThreadItems,
  paginateThreadTurns,
} from '../../core/thread/thread-item-pagination';
import { AgentRuntimeRegistry } from '../agent-runtime-registry';
import {
  assertNoConflictingAgent,
  artifactMetadata,
  artifactSummaries,
  ensureKnownSession,
  readApprovalPolicy,
  readBoolean,
  readDirection,
  readItemDirection,
  readLimit,
  readModelSlug,
  readOptionalString,
  readPermissionPresetId,
  readReasoningEffort,
  readSort,
} from './controller-helpers';

@Controller('agents/:agentId')
export class SessionsController {
  constructor(private readonly runtimes: AgentRuntimeRegistry) {}

  @Get('sessions')
  listSessions(
    @Param('agentId') agentId: string,
    @Query() query: Record<string, unknown> = {},
  ) {
    const runtime = this.runtimes.require(agentId);
    return runtime.threads.listSessions({
      sessions: runtime.sessions.listSessions(),
      limit: readLimit(query.limit),
      cursor: readOptionalString(query.cursor),
      search: readOptionalString(query.search),
      archived: readBoolean(query.archived),
      sort: readSort(query.sort),
      direction: readDirection(query.direction),
    });
  }

  @Get('sessions/:id')
  getSession(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = runtime.sessions.getSession(sessionId);
    if (session === undefined) {
      throw new NotFoundException(`Unknown session ${sessionId}.`);
    }
    return {
      format: 'base-agent-session-summary-v1',
      sessionId,
      agentId: session.agentId,
      historyLength: session.history.length,
      eventCount: session.events.length,
      protocolEventCount: session.protocolEvents.length,
      streamSequence: readSessionStreamSequence(session),
      artifacts: artifactSummaries(session, undefined, runtime.artifactRootDir),
      threadState: session.threadState,
    };
  }

  @Post('sessions/:id/archive')
  archiveSession(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
  ) {
    const runtime = this.runtimes.require(agentId);
    ensureKnownSession(runtime.sessions, sessionId);
    runtime.threads.archiveSession(sessionId);
    return {
      format: 'base-agent-session-metadata-update-v1',
      sessionId,
      archived: true,
    };
  }

  @Post('sessions/:id/unarchive')
  unarchiveSession(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
  ) {
    const runtime = this.runtimes.require(agentId);
    ensureKnownSession(runtime.sessions, sessionId);
    runtime.threads.unarchiveSession(sessionId);
    return {
      format: 'base-agent-session-metadata-update-v1',
      sessionId,
      archived: false,
    };
  }

  @Get('sessions/:id/items')
  listSessionItems(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Query() query: Record<string, unknown> = {},
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = runtime.sessions.getSession(sessionId);
    if (session === undefined) {
      throw new NotFoundException(`Unknown session ${sessionId}.`);
    }
    try {
      const cursor = readOptionalString(query.cursor);
      const direction = readItemDirection(query.direction);
      const paginationInput = {
        limit: readLimit(query.limit) ?? 50,
        ...(cursor === undefined ? {} : { cursor }),
        ...(direction === undefined ? {} : { direction }),
      };
      const materializedPage =
        runtime.threads.listMaterializedCanonicalItemsPage({
          sessionId,
          currentItems: session.canonicalTurnItems,
          ...paginationInput,
          direction: paginationInput.direction ?? 'forward',
        });
      const page =
        materializedPage ??
        (session.canonicalTurnItems.length > 0
          ? paginateCanonicalThreadItems({
              canonicalItems: session.canonicalTurnItems,
              sessionId,
              ...paginationInput,
            })
          : paginateThreadItems({
              turns: buildTurnsFromReplay({
                history: session.transcriptHistory,
                events: session.events,
                protocolEvents: session.protocolEvents,
                canonicalTurnItems: session.canonicalTurnItems,
              }),
              ...paginationInput,
            }));
      return {
        format: 'base-agent-session-items-page-v1',
        sessionId,
        streamSequence: readSessionStreamSequence(session),
        ...page,
      };
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'invalid_cursor'
      ) {
        throw new BadRequestException({
          code: 'invalid_cursor',
          message: error.message,
        });
      }
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid cursor.',
      );
    }
  }

  @Get('sessions/:id/turns')
  listSessionTurns(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Query() query: Record<string, unknown> = {},
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = runtime.sessions.getSession(sessionId);
    if (session === undefined) {
      throw new NotFoundException(`Unknown session ${sessionId}.`);
    }
    try {
      const turns = buildTurnsFromReplay({
        history: session.transcriptHistory,
        events: session.events,
        protocolEvents: session.protocolEvents,
        canonicalTurnItems: session.canonicalTurnItems,
      });
      const cursor = readOptionalString(query.cursor);
      const page = paginateThreadTurns({
        turns,
        limit: readLimit(query.limit) ?? 50,
        ...(cursor === undefined ? {} : { cursor }),
      });
      return {
        format: 'base-agent-session-turns-page-v1',
        sessionId,
        ...page,
      };
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid cursor.',
      );
    }
  }

  @Get('sessions/:id/events')
  getSessionEvents(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Query('includeSourceDraft') includeSourceDraft?: string,
    @Query('includeReplay') includeReplay?: string,
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = runtime.sessions.getSession(sessionId);
    if (session === undefined) {
      throw new NotFoundException(`Unknown session ${sessionId}.`);
    }
    const includeFullReplay = includeReplay !== 'false';
    return {
      format: 'base-agent-session-events-v1',
      sessionId,
      agentId: session.agentId,
      transcriptHistory: includeFullReplay ? session.transcriptHistory : [],
      history: includeFullReplay ? session.history : [],
      events: includeFullReplay ? session.events : [],
      protocolEvents: includeFullReplay
        ? session.protocolEvents.filter(
            (event) => event.type !== 'raw_response',
          )
        : [],
      canonicalTurnItems: includeFullReplay ? session.canonicalTurnItems : [],
      artifacts: artifactMetadata(
        session,
        includeSourceDraft,
        runtime.artifactRootDir,
      ),
      pendingUserInputs: session.pendingUserInputs,
      threadState: session.threadState,
      approvalPolicy: session.approvalPolicy,
      permissionPresetId: session.permissionPresetId,
      modelSlug: session.modelSlug,
      reasoningEffort: session.reasoningEffort,
      streamSequence: readSessionStreamSequence(session),
    };
  }

  @Get('sessions/:id/relay')
  listSessionRelay(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Query() query: Record<string, unknown> = {},
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = runtime.sessions.getSession(sessionId);
    if (session === undefined) {
      throw new NotFoundException(`Unknown session ${sessionId}.`);
    }
    const afterSequence = parseRelayAfterSequence(query.afterSequence);
    const limit = parseRelayLimit(query.limit);
    const includeRawEvents =
      query.rawEvents === 'true' &&
      process.env.BASE_AGENT_DEBUG_RAW_EVENTS === '1';
    const kind = readOptionalString(query.kind);
    const eventType = readOptionalString(query.eventType);
    const turnId = readOptionalString(query.turnId);
    const toolCallId = readOptionalString(query.toolCallId);
    const responseId = readOptionalString(query.responseId);
    const relaySource = runtime.sessions.listRelayEntriesAfter(
      sessionId,
      afterSequence,
    );
    const matching = relaySource.entries.filter(
      (entry) =>
        (includeRawEvents || entry.kind !== 'raw_response') &&
        (kind === undefined || entry.kind === kind) &&
        (eventType === undefined || entry.eventType === eventType) &&
        (turnId === undefined || entry.turnId === turnId) &&
        (toolCallId === undefined || entry.toolCallId === toolCallId) &&
        (responseId === undefined || entry.responseId === responseId),
    );
    const entries = matching.slice(0, limit);
    return {
      format: 'base-agent-session-relay-page-v1',
      sessionId,
      snapshotSequence: readSessionStreamSequence(session),
      diagnostics: relaySource.diagnostics,
      entries,
      ...(matching.length <= limit || entries.length === 0
        ? {}
        : { nextAfterSequence: entries.at(-1)?.streamSequence }),
    };
  }

  @Get('sessions/:id/events/stream')
  streamSessionEvents(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Query('afterSequence') afterSequenceRaw: string | undefined,
    @Res() response: FastifyReply,
    @Query('rawEvents') rawEventsRaw?: string,
  ): void {
    const runtime = this.runtimes.require(agentId);
    const session = runtime.sessions.getSession(sessionId);
    if (session === undefined) {
      throw new NotFoundException(`Unknown session ${sessionId}.`);
    }
    let afterSequence: number;
    try {
      afterSequence = parseAfterSequenceQuery(afterSequenceRaw);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid afterSequence.',
      );
    }
    const includeRawEvents =
      rawEventsRaw === 'true' &&
      process.env.BASE_AGENT_DEBUG_RAW_EVENTS === '1';
    beginSseStream(response);
    let streamClosed = false;
    let unsubscribe: () => void = () => {};
    let replaying = true;
    let lastWrittenSequence = afterSequence;
    const pendingLiveEntries: SessionStreamEntry[] = [];
    const pendingWrites: SessionStreamEntry[] = [];
    let backpressured = false;

    const closeStream = (): void => {
      if (streamClosed) {
        return;
      }
      streamClosed = true;
      clearInterval(heartbeat);
      unsubscribe();
    };
    const terminateStream = (): void => {
      closeStream();
      try {
        response.raw.end();
      } catch (error) {
        response.raw.destroy(error instanceof Error ? error : undefined);
      }
    };
    const heartbeat = setInterval(() => {
      if (streamClosed) return;
      try {
        response.raw.write(': heartbeat\n\n');
      } catch {
        terminateStream();
      }
    }, 15_000);
    heartbeat.unref();
    const writeStreamEntry = (entry: SessionStreamEntry): void => {
      if (streamClosed || entry.streamSequence <= lastWrittenSequence) {
        return;
      }
      if (entry.kind === 'raw_response' && !includeRawEvents) {
        return;
      }
      if (backpressured) {
        if (pendingWrites.length >= 256) {
          terminateStream();
          return;
        }
        pendingWrites.push(entry);
        return;
      }
      try {
        backpressured =
          response.raw.write(formatSessionStreamSseChunk(entry)) === false;
        lastWrittenSequence = entry.streamSequence;
      } catch {
        terminateStream();
      }
    };
    const flushPendingWrites = (): void => {
      backpressured = false;
      while (!backpressured && pendingWrites.length > 0 && !streamClosed) {
        const next = pendingWrites.shift();
        if (next !== undefined) writeStreamEntry(next);
      }
    };
    unsubscribe = runtime.events.subscribe(sessionId, (entry) => {
      if (replaying) {
        pendingLiveEntries.push(entry);
        return;
      }
      writeStreamEntry(entry);
    });
    for (const entry of runtime.sessions.listRelayEntriesAfter(
      sessionId,
      afterSequence,
    ).entries) {
      writeStreamEntry(entry);
    }
    replaying = false;
    pendingLiveEntries
      .sort((left, right) => left.streamSequence - right.streamSequence)
      .forEach(writeStreamEntry);
    response.raw.on('close', closeStream);
    response.raw.on('error', closeStream);
    response.raw.on('drain', flushPendingWrites);
  }

  @Post('sessions/:id/settings')
  updateSessionSettings(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Body() body: unknown,
  ) {
    const runtime = this.runtimes.require(agentId);
    assertNoConflictingAgent(agentId, body);
    ensureKnownSession(runtime.sessions, sessionId);
    return runtime.core.submit({
      format: 'base-agent-op-v1',
      type: 'session_settings',
      agentId,
      sessionId,
      ...(readApprovalPolicy(body) === undefined
        ? {}
        : { approvalPolicy: readApprovalPolicy(body) }),
      ...(readPermissionPresetId(body) === undefined
        ? {}
        : { permissionPresetId: readPermissionPresetId(body) }),
      ...(readModelSlug(body) === undefined
        ? {}
        : { modelSlug: readModelSlug(body) }),
      ...(readReasoningEffort(body) === undefined
        ? {}
        : { reasoningEffort: readReasoningEffort(body) }),
    });
  }
}

function parseRelayAfterSequence(value: unknown): number {
  try {
    return parseAfterSequenceQuery(
      typeof value === 'string' ? value : undefined,
    );
  } catch (error) {
    throw new BadRequestException(
      error instanceof Error ? error.message : 'Invalid afterSequence.',
    );
  }
}

function parseRelayLimit(value: unknown): number {
  if (value === undefined || value === '') {
    return 100;
  }
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseInt(value, 10)
        : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
    throw new BadRequestException('limit must be an integer from 1 to 200.');
  }
  return parsed;
}
