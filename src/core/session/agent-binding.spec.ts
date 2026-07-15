import { CoreSessionStore } from './session-store';
import { CoreThreadStore } from '../thread/thread-store';

describe('session agent binding', () => {
  it('persists one agent id and rejects switching an existing session', () => {
    const sessions = new CoreSessionStore();

    expect(sessions.getOrCreateSession('session-1', 'writer').agentId).toBe(
      'writer',
    );
    expect(sessions.getSession('session-1')?.agentId).toBe('writer');
    expect(() => sessions.getOrCreateSession('session-1', 'general')).toThrow(
      'Session session-1 is bound to agent writer.',
    );
    expect(
      new CoreThreadStore().listSessions({ sessions: sessions.listSessions() })
        .sessions[0]?.agentId,
    ).toBe('writer');
  });
});
