import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  listToolCallArtifactFiles,
  resolveArtifactSourceDraft,
} from '../../core/artifact/artifact-api';
import { AgentRuntimeRegistry } from '../agent-runtime-registry';
import {
  latestTurnDiffSnapshotFromProtocolEvents,
  readFileDiffFromSnapshot,
  readOriginalContentFromSnapshot,
} from '../../core/diff/turn-diff-api';
import {
  artifactMetadata,
  ensureKnownSession,
  readArtifactFileDisposition,
  sendArtifactFileResponse,
} from './controller-helpers';

@Controller('agents/:agentId')
export class ArtifactsController {
  constructor(private readonly runtimes: AgentRuntimeRegistry) {}

  @Get('sessions/:id/artifacts')
  listSessionArtifacts(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Query('includeSourceDraft') includeSourceDraft?: string,
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = ensureKnownSession(runtime.sessions, sessionId);
    return {
      format: 'base-agent-session-artifacts-v2',
      sessionId,
      artifacts: artifactMetadata(
        session,
        includeSourceDraft,
        runtime.artifactRootDir,
      ),
    };
  }

  @Get('sessions/:id/artifacts/:artifactKey/source-draft')
  getArtifactSourceDraft(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Param('artifactKey') artifactKey: string,
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = ensureKnownSession(runtime.sessions, sessionId);
    const sourceDraft = resolveArtifactSourceDraft({
      sessionId,
      history: session.history,
      protocolEvents: session.protocolEvents,
      artifactKey,
      rootDir: runtime.artifactRootDir,
    });
    if (sourceDraft === undefined) {
      throw new NotFoundException(
        `Unknown artifact source draft ${artifactKey}.`,
      );
    }
    return {
      format: 'base-agent-session-artifact-source-draft-v1',
      sessionId,
      ...sourceDraft,
    };
  }

  @Get('sessions/:id/artifacts/:artifactKey/files/:filePath')
  getSessionArtifactFile(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Param('artifactKey') artifactKey: string,
    @Param('filePath') filePath: string,
    @Query('disposition') disposition: string | undefined,
    @Res() response: FastifyReply,
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = ensureKnownSession(runtime.sessions, sessionId);
    sendArtifactFileResponse(response, {
      sessionId,
      history: session.history,
      protocolEvents: session.protocolEvents,
      artifactKey,
      filePath,
      disposition: readArtifactFileDisposition(disposition),
      rootDir: runtime.artifactRootDir,
    });
  }

  @Get('sessions/:id/tool-calls/:callId/files')
  listToolCallArtifactFilesRoute(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Param('callId') callId: string,
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = ensureKnownSession(runtime.sessions, sessionId);
    return {
      format: 'base-agent-session-tool-call-artifact-files-v1',
      sessionId,
      callId,
      files: listToolCallArtifactFiles({
        sessionId,
        history: session.history,
        protocolEvents: session.protocolEvents,
        callId,
        rootDir: runtime.artifactRootDir,
      }),
    };
  }

  @Get('sessions/:id/tool-calls/:callId/files/:filePath')
  getToolCallArtifactFile(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Param('callId') callId: string,
    @Param('filePath') filePath: string,
    @Query('disposition') disposition: string | undefined,
    @Res() response: FastifyReply,
  ) {
    const runtime = this.runtimes.require(agentId);
    const session = ensureKnownSession(runtime.sessions, sessionId);
    sendArtifactFileResponse(response, {
      sessionId,
      history: session.history,
      protocolEvents: session.protocolEvents,
      callId,
      filePath,
      disposition: readArtifactFileDisposition(disposition),
      rootDir: runtime.artifactRootDir,
    });
  }

  @Get('sessions/:id/turns/:turnId/file-changes')
  getTurnFileChanges(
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
    return {
      format: 'base-agent-session-turn-file-changes-v1',
      sessionId,
      turnId,
      diff: snapshot.diff,
      changes: snapshot.changes,
      baselines: snapshot.baselines,
      bridgeBaseUrl: snapshot.bridgeBaseUrl,
    };
  }

  @Get('sessions/:id/turns/:turnId/file-changes/:filePath/original')
  getTurnFileOriginal(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Param('turnId') turnId: string,
    @Param('filePath') filePath: string,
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
    const decodedPath = decodeURIComponent(filePath);
    const original = readOriginalContentFromSnapshot(snapshot, decodedPath);
    if (original === undefined) {
      throw new NotFoundException(
        `No original content recorded for ${decodedPath}.`,
      );
    }
    return {
      format: 'base-agent-session-turn-file-original-v1',
      sessionId,
      turnId,
      path: decodedPath,
      content: original,
      existedBeforeTurn: original !== null,
    };
  }

  @Get('sessions/:id/turns/:turnId/file-changes/:filePath/diff')
  getTurnFileDiff(
    @Param('agentId') agentId: string,
    @Param('id') sessionId: string,
    @Param('turnId') turnId: string,
    @Param('filePath') filePath: string,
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
    const decodedPath = decodeURIComponent(filePath);
    const diff = readFileDiffFromSnapshot(snapshot, decodedPath);
    if (diff === undefined) {
      throw new NotFoundException(`No diff recorded for ${decodedPath}.`);
    }
    return {
      format: 'base-agent-session-turn-file-diff-v1',
      sessionId,
      turnId,
      path: decodedPath,
      diff,
    };
  }
}
