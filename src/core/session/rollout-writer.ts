import {
  SessionRolloutAppender,
  type BaseAgentRolloutLine,
} from './session-rollout';
import { resolvePerSessionRolloutFilePath } from './session-rollout-paths';

export type RolloutWriteFn = (
  rolloutFilePath: string,
  line: BaseAgentRolloutLine,
) => void | Promise<void>;

export type RolloutAfterWriteFn = (
  sessionId: string,
  rolloutFilePath: string,
  line: BaseAgentRolloutLine,
) => void | Promise<void>;

type PendingRollout = {
  rolloutFilePath: string;
  line: BaseAgentRolloutLine;
  durableWritten: boolean;
};

export class SessionRolloutWriter {
  private readonly pendingBySession = new Map<string, PendingRollout[]>();
  private readonly maxQueueSize: number;
  private drainPromise: Promise<void> | undefined;
  private pendingError: Error | undefined;
  private accepting = true;
  private readonly appender: SessionRolloutAppender | undefined;

  constructor(
    private readonly sessionsDir: string,
    private readonly writeFn?: RolloutWriteFn,
    maxQueueSize = 1000,
    private readonly afterWrite?: RolloutAfterWriteFn,
  ) {
    if (!Number.isInteger(maxQueueSize) || maxQueueSize < 1) {
      throw new Error('Rollout writer queue limit must be a positive integer.');
    }
    this.appender =
      writeFn === undefined ? new SessionRolloutAppender() : undefined;
    this.maxQueueSize = maxQueueSize;
  }

  enqueue(sessionId: string, line: BaseAgentRolloutLine): void {
    if (!this.accepting) {
      throw new Error('Rollout writer is shutting down.');
    }
    if (this.retainedItems().length >= this.maxQueueSize) {
      throw new Error('Rollout writer queue is full.');
    }
    const pending = this.pendingBySession.get(sessionId) ?? [];
    pending.push({
      rolloutFilePath: resolvePerSessionRolloutFilePath(
        sessionId,
        this.sessionsDir,
      ),
      line,
      durableWritten: false,
    });
    this.pendingBySession.set(sessionId, pending);
    this.scheduleDrain();
  }

  async flush(): Promise<void> {
    await this.drainPromise;
    if (this.pendingError !== undefined) {
      const error = this.pendingError;
      this.pendingError = undefined;
      throw toError(error);
    }
    if (this.retainedItems().length === 0) {
      return;
    }
    this.scheduleDrain();
    await this.drainPromise;
    if (this.pendingError !== undefined) {
      const error = this.pendingError;
      this.pendingError = undefined;
      throw toError(error);
    }
  }

  async shutdown(): Promise<void> {
    this.accepting = false;
    await this.flush();
  }

  retainedItems(): Array<{ sessionId: string; line: BaseAgentRolloutLine }> {
    return [...this.pendingBySession.entries()].flatMap(
      ([sessionId, pending]) =>
        pending.map(({ line }) => ({ sessionId, line })),
    );
  }

  private scheduleDrain(): void {
    if (
      this.drainPromise !== undefined ||
      this.pendingError !== undefined ||
      this.retainedItems().length === 0
    ) {
      return;
    }
    this.drainPromise = Promise.resolve()
      .then(() => this.drainAll())
      .catch((error: unknown) => {
        this.pendingError =
          error instanceof Error ? error : new Error(String(error));
      })
      .finally(() => {
        this.drainPromise = undefined;
        if (
          this.pendingError === undefined &&
          this.retainedItems().length > 0
        ) {
          this.scheduleDrain();
        }
      });
  }

  private async drainAll(): Promise<void> {
    let firstError: Error | undefined;
    for (const sessionId of this.pendingBySession.keys()) {
      try {
        await this.drainSession(sessionId);
      } catch (error: unknown) {
        firstError ??=
          error instanceof Error ? error : new Error(String(error));
      }
    }
    if (firstError !== undefined) {
      throw firstError;
    }
  }

  private async drainSession(sessionId: string): Promise<void> {
    const pending = this.pendingBySession.get(sessionId);
    if (pending === undefined) {
      return;
    }
    while (pending.length > 0) {
      const next = pending[0];
      if (next === undefined) {
        break;
      }
      if (!next.durableWritten) {
        if (this.writeFn !== undefined) {
          await this.writeFn(next.rolloutFilePath, next.line);
        } else {
          await this.appender!.append(next.rolloutFilePath, next.line);
        }
        next.durableWritten = true;
      }
      await this.afterWrite?.(sessionId, next.rolloutFilePath, next.line);
      pending.shift();
    }
    if (pending.length === 0) {
      this.pendingBySession.delete(sessionId);
    }
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
