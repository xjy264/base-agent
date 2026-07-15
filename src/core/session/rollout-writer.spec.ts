import { SessionRolloutWriter } from './rollout-writer';

describe('SessionRolloutWriter durable projection hook', () => {
  it('runs the hook only after the durable append succeeds', async () => {
    const order: string[] = [];
    const writer = new SessionRolloutWriter(
      '/tmp/unused-rollout-dir',
      async () => {
        order.push('durable');
      },
      10,
      async () => {
        order.push('projected');
      },
    );

    writer.enqueue('session-1', {
      type: 'session_opened',
      sessionId: 'session-1',
    });
    await writer.flush();

    expect(order).toEqual(['durable', 'projected']);
  });

  it('does not run the hook when the durable append fails', async () => {
    const projected: string[] = [];
    const writer = new SessionRolloutWriter(
      '/tmp/unused-rollout-dir',
      async () => {
        throw new Error('append failed');
      },
      10,
      async () => {
        projected.push('projected');
      },
    );

    writer.enqueue('session-1', {
      type: 'session_opened',
      sessionId: 'session-1',
    });

    await expect(writer.flush()).rejects.toThrow('append failed');
    expect(projected).toEqual([]);
  });

  it('retries projection without appending the durable line twice', async () => {
    let appendCount = 0;
    let projectionCount = 0;
    const writer = new SessionRolloutWriter(
      '/tmp/unused-rollout-dir',
      async () => {
        appendCount += 1;
      },
      10,
      async () => {
        projectionCount += 1;
        if (projectionCount === 1) {
          throw new Error('sqlite temporarily unavailable');
        }
      },
    );
    writer.enqueue('session-1', {
      type: 'session_opened',
      sessionId: 'session-1',
    });

    await expect(writer.flush()).rejects.toThrow(
      'sqlite temporarily unavailable',
    );
    await writer.flush();

    expect(appendCount).toBe(1);
    expect(projectionCount).toBe(2);
  });
});
