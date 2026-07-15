export function resolveListenHost(
  env: Partial<Pick<NodeJS.ProcessEnv, 'BASE_AGENT_HOST'>> = process.env,
): string {
  return env.BASE_AGENT_HOST?.trim() || '127.0.0.1';
}
