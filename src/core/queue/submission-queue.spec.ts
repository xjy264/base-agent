import { CoreSubmissionQueue, type CoreSubmission } from './submission-queue';

function createSubmission(id: string): CoreSubmission {
  return {
    id,
    op: {
      format: 'base-agent-op-v1',
      type: 'create_session',
      prompt: `session-${id}`,
    },
  };
}

describe('CoreSubmissionQueue', () => {
  it('dispatches submissions in FIFO order', async () => {
    const order: string[] = [];
    const queue = new CoreSubmissionQueue((submission) => {
      order.push(submission.id);
    });

    await queue.enqueue(createSubmission('first'));
    await queue.enqueue(createSubmission('second'));
    await queue.enqueue(createSubmission('third'));

    expect(order).toEqual(['first', 'second', 'third']);
  });

  it('resets processing after dispatch throws and drains remaining items', async () => {
    const order: string[] = [];
    const queue = new CoreSubmissionQueue((submission) => {
      order.push(submission.id);
      if (submission.id === 'fail') {
        throw new Error('dispatch failed');
      }
    });

    await queue.enqueue(createSubmission('before'));
    await queue.enqueue(createSubmission('fail'));
    await queue.enqueue(createSubmission('after'));

    expect(order).toEqual(['before', 'fail', 'after']);
  });

  it('notifies on dispatch failure and continues draining', async () => {
    const order: string[] = [];
    const failures: Array<{ id: string; message: string }> = [];
    const queue = new CoreSubmissionQueue(
      (submission) => {
        order.push(submission.id);
        if (submission.id === 'fail') {
          throw new Error('dispatch failed');
        }
      },
      (failure) => {
        failures.push({
          id: failure.submission.id,
          message:
            failure.error instanceof Error
              ? failure.error.message
              : String(failure.error),
        });
      },
    );

    await queue.enqueue(createSubmission('before'));
    await queue.enqueue(createSubmission('fail'));
    await queue.enqueue(createSubmission('after'));

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(order).toEqual(['before', 'fail', 'after']);
    expect(failures).toEqual([{ id: 'fail', message: 'dispatch failed' }]);
  });

  it('rejects new submissions after shutdown', async () => {
    const order: string[] = [];
    const queue = new CoreSubmissionQueue((submission) => {
      order.push(submission.id);
    });

    await queue.enqueue(createSubmission('before'));
    queue.shutdown();

    await expect(queue.enqueue(createSubmission('after'))).rejects.toThrow(
      'Submission queue is shut down.',
    );
    expect(order).toEqual(['before']);
    expect(queue.isShutDown()).toBe(true);
  });

  it('schedules another drain when enqueue happens during processing', async () => {
    const order: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const queue = new CoreSubmissionQueue(async (submission) => {
      order.push(submission.id);
      if (submission.id === 'first') {
        await firstGate;
        void queue.enqueue(createSubmission('nested'));
      }
    });

    const firstEnqueue = queue.enqueue(createSubmission('first'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['first']);

    releaseFirst?.();
    await firstEnqueue;
    await queue.enqueue(createSubmission('tail'));

    expect(order).toEqual(['first', 'nested', 'tail']);
  });
});
