import {
  loadProjectTaskInstructions,
  renderProjectTaskInstructions,
} from '../instructions/project-instructions';
import {
  CoreSessionStore,
  type CoreSessionProjectContext,
} from '../session/session-store';
import type { CoreResolvedProject } from '../project/project-store';
import type { ResponseItem } from '../../protocol/protocol';

export type CancelRunResult = {
  format: 'base-agent-cancel-run-result-v1';
  sessionId: string;
  status: 'cancelled' | 'idle';
  turnId?: string;
};

export function createSessionProjectContext(input: {
  project: CoreResolvedProject;
}): CoreSessionProjectContext {
  const loaded = loadProjectTaskInstructions({ cwd: input.project.path });
  return {
    projectId: input.project.projectId,
    projectName: input.project.name,
    projectPath: input.project.path,
    instructionSources: loaded?.sources ?? [],
    instructionText: renderProjectTaskInstructions(loaded),
  };
}

export function isAbortLikeError(caught: unknown): boolean {
  return (
    caught instanceof Error &&
    (caught.name === 'AbortError' ||
      caught.message.toLowerCase().includes('abort'))
  );
}

export function parseCancelRunInput(input: unknown): {
  sessionId: string;
  submissionId?: string;
} {
  if (
    input !== null &&
    typeof input === 'object' &&
    'sessionId' in input &&
    typeof input.sessionId === 'string' &&
    input.sessionId.trim().length > 0
  ) {
    return {
      sessionId: input.sessionId,
      ...('submissionId' in input &&
      typeof input.submissionId === 'string' &&
      input.submissionId.trim().length > 0
        ? { submissionId: input.submissionId }
        : {}),
    };
  }

  throw new Error('cancelRun requires a non-empty sessionId.');
}

export function projectInstructionItemForTurn(
  deps: { sessions: CoreSessionStore },
  input: {
    sessionId: string;
    project: CoreResolvedProject;
  },
): ResponseItem | undefined {
  const existing = deps.sessions.getSessionProject(input.sessionId);
  const project =
    existing ??
    createSessionProjectContext({
      project: input.project,
    });
  if (existing === undefined) {
    deps.sessions.bindSessionProject(input.sessionId, project);
  }
  if (
    project.instructionText === undefined ||
    project.instructionText.trim().length === 0
  ) {
    return undefined;
  }
  return {
    type: 'message',
    role: 'user',
    content: project.instructionText,
  };
}
