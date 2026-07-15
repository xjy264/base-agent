import { resolve } from 'node:path';

export function resolveBaseAgentStateRootDir(
  env: Partial<Pick<NodeJS.ProcessEnv, 'BASE_AGENT_STATE_DIR'>> = process.env,
  cwd = process.cwd(),
): string {
  const configured = env.BASE_AGENT_STATE_DIR?.trim();
  return resolve(
    cwd,
    configured === undefined || configured.length === 0
      ? '.base-agent'
      : configured,
  );
}
