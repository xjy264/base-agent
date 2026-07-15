import { CoreSessionStore } from '../session/session-store';
import { recordSubmissionDispatchFailure } from './turn-submission';

describe('recordSubmissionDispatchFailure', () => {
  it('appends op_dispatch_failed to the target session replay', () => {
    const sessions = new CoreSessionStore();
    sessions.getOrCreateSession('session-1');

    recordSubmissionDispatchFailure(
      { sessions },
      {
        submission: {
          id: 'submission-fail',
          op: {
            format: 'base-agent-op-v1',
            type: 'user_input',
            sessionId: 'session-1',
            message: '补充输入',
          },
          trace: 'trace-parent-1',
        },
        error: new Error('persist failed'),
      },
    );

    const events = sessions.getSession('session-1')?.protocolEvents ?? [];
    expect(events).toEqual([
      expect.objectContaining({
        type: 'op_dispatch_failed',
        submissionId: 'submission-fail',
        opType: 'user_input',
        sessionId: 'session-1',
        message: 'persist failed',
        trace: 'trace-parent-1',
      }),
    ]);
  });
});
