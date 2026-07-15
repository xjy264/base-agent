import { join } from 'node:path';
import { resolveBaseAgentStateRootDir } from '../state-root';

export function resolveSessionRolloutSessionsDir(
  env: Partial<Pick<NodeJS.ProcessEnv, 'BASE_AGENT_STATE_DIR'>> = process.env,
  cwd = process.cwd(),
): string {
  const replayDir = join(resolveBaseAgentStateRootDir(env, cwd), 'replay');
  return join(replayDir, 'sessions');
}

export function resolvePerSessionRolloutFilePath(
  sessionId: string,
  sessionsDir = resolveSessionRolloutSessionsDir(),
): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(sessionId)) {
    throw new Error('Invalid session id for rollout path.');
  }
  return join(sessionsDir, `${sessionId}.jsonl`);
}

/** @deprecated Shared rollout file; migrate with scripts/migrate/migrate-shared-rollout.mjs */
export function resolveLegacySharedRolloutFilePath(
  env: Partial<Pick<NodeJS.ProcessEnv, 'BASE_AGENT_STATE_DIR'>> = process.env,
  cwd = process.cwd(),
): string {
  const replayDir = join(resolveBaseAgentStateRootDir(env, cwd), 'replay');
  return join(replayDir, 'session-rollout.jsonl');
}
