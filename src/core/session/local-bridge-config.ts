const DEFAULT_LOCAL_BRIDGE_BASE_URL = 'http://127.0.0.1:4317';

export function resolveServerBridgeBaseUrl(
  _modelProvidedUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return resolveLocalBridgeBaseUrl(env);
}

export function resolveLocalBridgeBaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured = env.LOV_LOCAL_BRIDGE_BASE_URL?.trim();
  if (configured === undefined || configured.length === 0) {
    return DEFAULT_LOCAL_BRIDGE_BASE_URL;
  }
  return configured.replace(/\/+$/g, '');
}

export function resolveLocalBridgeRoot(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): string {
  const configured = env.LOV_LOCAL_BRIDGE_ROOT?.trim();
  if (configured === undefined || configured.length === 0) {
    return cwd;
  }
  return configured;
}
