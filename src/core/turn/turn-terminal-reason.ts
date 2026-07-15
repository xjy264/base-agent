import type { CoreSessionSnapshot } from '../session/session-store';

export function resolveMaxIterationTerminalReason(input: {
  turnId: string;
  session: CoreSessionSnapshot | undefined;
}): 'approval_required' | 'max_iterations' {
  const pendingForActiveTurn =
    input.session?.threadState.activeTurn?.turnId === input.turnId
      ? input.session.threadState.pendingApprovals.length
      : 0;
  return pendingForActiveTurn > 0 ? 'approval_required' : 'max_iterations';
}
