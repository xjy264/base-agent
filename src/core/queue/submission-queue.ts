import type { BaseAgentOp } from '../../protocol/protocol';

export class SubmissionQueueShutdownError extends Error {
  constructor() {
    super('Submission queue is shut down.');
    this.name = 'SubmissionQueueShutdownError';
  }
}

export type CoreSubmission = {
  id: string;
  op: BaseAgentOp;
  trace?: string;
  traceState?: string;
};

export type CoreSubmissionDispatchFailure = {
  submission: CoreSubmission;
  error: unknown;
};

type QueuedSubmission = {
  submission: CoreSubmission;
  settle: () => void;
};

export class CoreSubmissionQueue {
  private readonly queue: QueuedSubmission[] = [];
  private processing = false;
  private shutDown = false;

  constructor(
    private readonly dispatch: (
      submission: CoreSubmission,
    ) => void | Promise<void>,
    private readonly onDispatchFailed?: (
      failure: CoreSubmissionDispatchFailure,
    ) => void,
  ) {}

  enqueue(submission: CoreSubmission): Promise<void> {
    if (this.shutDown) {
      return Promise.reject(new SubmissionQueueShutdownError());
    }
    return new Promise((resolve) => {
      this.queue.push({
        submission,
        settle: resolve,
      });
      void this.drain();
    });
  }

  shutdown(): void {
    this.shutDown = true;
  }

  isShutDown(): boolean {
    return this.shutDown;
  }

  private async drain(): Promise<void> {
    if (this.processing) {
      return;
    }

    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const next = this.queue.shift();
        if (next === undefined) {
          continue;
        }

        try {
          await this.dispatch(next.submission);
        } catch (error) {
          this.onDispatchFailed?.({
            submission: next.submission,
            error,
          });
        }
        next.settle();
      }
    } finally {
      this.processing = false;
      if (this.queue.length > 0) {
        void this.drain();
      }
    }
  }
}
