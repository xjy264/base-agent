import { describe, expect, it } from 'vitest';
import {
  createAgentRequestGuard,
  createLatestRequestGuard,
  readWorkbenchRoute,
} from './workbench-navigation';

describe('workbench navigation', () => {
  it('treats nested and malformed Agent paths as invalid routes', () => {
    expect(readWorkbenchRoute('/')).toEqual({ kind: 'home' });
    expect(readWorkbenchRoute('/agents/writer')).toEqual({
      kind: 'agent',
      agentId: 'writer',
    });
    expect(readWorkbenchRoute('/agents/a/extra')).toEqual({
      kind: 'invalid',
      pathname: '/agents/a/extra',
    });
    expect(readWorkbenchRoute('/agents/%E0%A4%A')).toEqual({
      kind: 'invalid',
      pathname: '/agents/%E0%A4%A',
    });
  });

  it('rejects a late Agent A response after switching to B or back to A', () => {
    const guard = createAgentRequestGuard('agent-a');
    const firstAgentARequest = guard.capture();

    guard.switchTo('agent-b');
    expect(guard.isCurrent(firstAgentARequest)).toBe(false);
    expect(guard.isCurrent(guard.capture())).toBe(true);

    guard.switchTo('agent-a');
    expect(guard.isCurrent(firstAgentARequest)).toBe(false);
  });

  it('accepts only the latest request within one Agent generation', () => {
    const guard = createLatestRequestGuard();
    const slowSession = guard.start();
    const latestSession = guard.start();

    expect(guard.isCurrent(slowSession)).toBe(false);
    expect(guard.isCurrent(latestSession)).toBe(true);
  });

  it('invalidates a pending submit when another session is opened or created', () => {
    const guard = createLatestRequestGuard();
    const submitBeforeOpen = guard.capture();

    guard.start();
    expect(guard.isCurrent(submitBeforeOpen)).toBe(false);

    const submitBeforeNew = guard.capture();
    guard.invalidate();
    expect(guard.isCurrent(submitBeforeNew)).toBe(false);
  });
});
