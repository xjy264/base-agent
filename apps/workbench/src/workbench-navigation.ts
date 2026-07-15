export type WorkbenchRoute =
  | { kind: 'home' }
  | { kind: 'agent'; agentId: string }
  | { kind: 'invalid'; pathname: string };

export type AgentRequestToken = {
  agentId?: string;
  generation: number;
};

export function readWorkbenchRoute(pathname: string): WorkbenchRoute {
  if (pathname === '/') return { kind: 'home' };
  const match = pathname.match(/^\/agents\/([^/]+)\/?$/u);
  if (match?.[1] === undefined) return { kind: 'invalid', pathname };
  try {
    return { kind: 'agent', agentId: decodeURIComponent(match[1]) };
  } catch {
    return { kind: 'invalid', pathname };
  }
}

export function createAgentRequestGuard(initialAgentId?: string) {
  let current: AgentRequestToken = { agentId: initialAgentId, generation: 0 };
  return {
    capture: (): AgentRequestToken => ({ ...current }),
    switchTo(agentId?: string): void {
      current = { agentId, generation: current.generation + 1 };
    },
    isCurrent(token: AgentRequestToken): boolean {
      return (
        token.agentId === current.agentId &&
        token.generation === current.generation
      );
    },
  };
}

export function createLatestRequestGuard() {
  let current = 0;
  return {
    capture(): number {
      return current;
    },
    start(): number {
      current += 1;
      return current;
    },
    invalidate(): void {
      current += 1;
    },
    isCurrent(request: number): boolean {
      return request === current;
    },
  };
}
