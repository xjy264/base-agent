import { Injectable } from '@nestjs/common';
import {
  BaseAgentSubmissionAckSchema,
  BaseAgentTurnSubmissionAckSchema,
  ReactTurnRequestSchema,
  parseBaseAgentSubmitInput,
  type BaseAgentSubmissionAck,
  type BaseAgentTurnSubmissionAck,
  type BaseAgentUserInputOp,
  type ReactModel,
  type BaseAgentEvent,
  type ReactRuntimeEvent,
  type ReactTurnResult,
  type RuntimeStreamEvent,
} from '../../protocol/protocol';
import { CoreSessionStore } from '../session/session-store';
import { CoreSubmissionQueue } from '../queue/submission-queue';
import { CoreProjectStore } from '../project/project-store';
import { SkillRegistry } from '../../skills/registry';
import { ToolRouter } from '../../tools/router';
import { dispatchSubmittedOp } from './turn-dispatch';
import {
  recordSubmissionDispatchFailure,
  traceIdFromTraceparent,
} from './turn-submission';
import { runTurnInternal, type TurnRunInternalDeps } from './turn-run-internal';
import { parseCancelRunInput, type CancelRunResult } from './turn-session';
import {
  turnRequestFromUserInputOp,
  userInputOpFromTurnRequest,
} from './turn-user-input';
import { createUuidV7 } from '../../protocol/uuid-v7';
import { discoveredAgentRegistry } from '../../agents/discovery';
import { AgentRegistry } from '../../agents/registry';

export type { CancelRunResult };

type TurnCompletionWaiter = {
  resolve: (result: ReactTurnResult) => void;
  reject: (error: Error) => void;
  onStreamEvent?: (event: ReactRuntimeEvent | BaseAgentEvent) => void;
};

@Injectable()
export class CoreTurnLoop {
  private readonly submissions: CoreSubmissionQueue;
  private readonly turnWaiters = new Map<string, TurnCompletionWaiter[]>();
  private readonly testSampleLimits = new Map<string, number[]>();

  constructor(
    private readonly model: ReactModel,
    private readonly tools: ToolRouter,
    private readonly sessions: CoreSessionStore,
    private readonly projects: CoreProjectStore = new CoreProjectStore(),
    private readonly skills: SkillRegistry = new SkillRegistry(),
    private readonly agents: AgentRegistry = discoveredAgentRegistry,
    private readonly artifactRootDir?: string,
  ) {
    this.submissions = new CoreSubmissionQueue(
      (submission) =>
        dispatchSubmittedOp(
          {
            sessions: this.sessions,
            cancelRun: (input) => this.cancelRun(input),
            spawnTurnFromIdleUserInput: (op, submissionId, trace, traceState) =>
              this.spawnTurnFromIdleUserInput(
                op,
                submissionId,
                trace,
                traceState,
              ),
            shutdownSubmissions: () => this.submissions.shutdown(),
          },
          submission,
        ),
      (failure) =>
        recordSubmissionDispatchFailure({ sessions: this.sessions }, failure),
    );
  }

  async run(input: unknown): Promise<ReactTurnResult> {
    const request = parseTurnRequest(input);
    const sessionId = request.sessionId ?? createUuidV7();
    const turnRequest = {
      ...request,
      sessionId,
    };
    const cancellationWait = this.waitForCancellingActiveTurn(sessionId);
    if (cancellationWait !== undefined) {
      await cancellationWait;
    }
    const completion = this.registerTurnCompletionWaiter(sessionId);
    const testSampleLimit = readTestSampleLimit(input);
    this.enqueueTestSampleLimit(sessionId, testSampleLimit);
    try {
      await this.submit(userInputOpFromTurnRequest(turnRequest, sessionId));
    } catch (error) {
      if (testSampleLimit !== undefined) {
        this.discardQueuedTestSampleLimit(sessionId);
      }
      throw error;
    }
    return completion.wait();
  }

  async submitTurn(
    input: unknown,
    traceContext: { traceparent?: string; tracestate?: string } = {},
  ): Promise<BaseAgentTurnSubmissionAck> {
    const request = parseTurnRequest(input);
    const sessionId = request.sessionId ?? createUuidV7();
    const ack = await this.submit({
      ...userInputOpFromTurnRequest({ ...request, sessionId }, sessionId),
      ...(traceContext.traceparent === undefined
        ? {}
        : { trace: traceContext.traceparent }),
      ...(traceContext.tracestate === undefined
        ? {}
        : { traceState: traceContext.tracestate }),
    });
    return BaseAgentTurnSubmissionAckSchema.parse({
      format: 'base-agent-turn-submission-ack-v1',
      submissionId: ack.submissionId,
      sessionId,
    });
  }

  cancelRun(input: unknown): CancelRunResult {
    const { sessionId, submissionId } = parseCancelRunInput(input);
    const result = this.sessions.abortActiveTurn(sessionId, submissionId);
    return {
      format: 'base-agent-cancel-run-result-v1',
      sessionId,
      status: result.status,
      ...(result.status === 'cancelled' ? { turnId: result.turnId } : {}),
    };
  }

  async submit(input: unknown): Promise<BaseAgentSubmissionAck> {
    const { op, trace, traceState } = parseBaseAgentSubmitInput(input);
    if (op.agentId !== undefined) {
      this.agents.requireAgent(op.agentId);
    }
    let submittedOp = op;
    if (op.type === 'user_input') {
      const existing = this.sessions.getSession(op.sessionId);
      const agentId =
        op.agentId ?? existing?.agentId ?? this.agents.getDefaultAgentId();
      this.agents.requireAgent(agentId);
      if (existing !== undefined && existing.agentId !== agentId) {
        throw new Error(
          `Session ${op.sessionId} is bound to agent ${existing.agentId}.`,
        );
      }
      submittedOp = { ...op, agentId };
    }
    const submissionId = createUuidV7();
    await this.submissions.enqueue({
      id: submissionId,
      op: submittedOp,
      ...(trace === undefined ? {} : { trace }),
      ...(traceState === undefined ? {} : { traceState }),
    });
    return BaseAgentSubmissionAckSchema.parse({
      format: 'base-agent-submission-ack-v1',
      submissionId,
    });
  }

  isSubmissionQueueShutDown(): boolean {
    return this.submissions.isShutDown();
  }

  async *stream(input: unknown): AsyncGenerator<RuntimeStreamEvent> {
    const request = parseTurnRequest(input);
    const sessionId = request.sessionId ?? createUuidV7();
    const turnRequest = {
      ...request,
      sessionId,
    };
    const cancellationWait = this.waitForCancellingActiveTurn(sessionId);
    if (cancellationWait !== undefined) {
      await cancellationWait;
    }
    const queue: RuntimeStreamEvent[] = [];
    let notify: (() => void) | undefined;
    let done = false;
    let thrown: Error | undefined;
    const wake = (): void => {
      notify?.();
      notify = undefined;
    };
    const push = (event: RuntimeStreamEvent): void => {
      queue.push(event);
      wake();
    };

    const completion = this.registerTurnCompletionWaiter(sessionId, (event) => {
      push(event);
    });

    const testSampleLimit = readTestSampleLimit(input);
    this.enqueueTestSampleLimit(sessionId, testSampleLimit);

    const submitPromise = this.submit(
      userInputOpFromTurnRequest(turnRequest, sessionId),
    )
      .then(() => undefined)
      .catch((caught: unknown) => {
        if (testSampleLimit !== undefined) {
          this.discardQueuedTestSampleLimit(sessionId);
        }
        thrown = caught instanceof Error ? caught : new Error(String(caught));
        done = true;
        wake();
      });

    const completionPromise = completion.wait().then(
      (result) => {
        push({ type: 'turn.result', result });
      },
      (error: Error) => {
        thrown = error;
      },
    );

    await submitPromise;
    if (thrown !== undefined) {
      throw thrown;
    }

    while (!done || queue.length > 0) {
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
        if (next.type === 'turn.result') {
          done = true;
        }
        continue;
      }
      if (done) {
        break;
      }
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }

    await completionPromise;
    if (thrown !== undefined) {
      const streamError: Error = thrown;
      throw streamError;
    }
  }

  private spawnTurnFromIdleUserInput(
    op: BaseAgentUserInputOp,
    submissionId: string,
    trace?: string,
    traceState?: string,
  ): void {
    if (this.sessions.hasActiveTurn(op.sessionId)) {
      return;
    }

    const request = turnRequestFromUserInputOp(op);
    const testSampleLimit = this.takeTestSampleLimit(op.sessionId);
    const traceId = traceIdFromTraceparent(trace);
    void runTurnInternal(
      this.turnDeps(),
      request,
      (event) => {
        this.notifyTurnStreamEvent(op.sessionId, event);
      },
      {
        turnId: submissionId,
        ...(traceId === undefined ? {} : { traceId }),
        ...(traceState === undefined ? {} : { traceState }),
        ...(testSampleLimit === undefined ? {} : { testSampleLimit }),
      },
    )
      .then((result) => {
        this.resolveTurnCompletion(op.sessionId, result);
        this.sessions.resolveActiveTurnFinishWaiters(
          op.sessionId,
          result.turnId,
        );
      })
      .catch((caught: unknown) => {
        const error =
          caught instanceof Error ? caught : new Error(String(caught));
        this.rejectTurnCompletion(op.sessionId, error);
      });
  }

  private registerTurnCompletionWaiter(
    sessionId: string,
    onStreamEvent?: (event: ReactRuntimeEvent | BaseAgentEvent) => void,
  ): { wait: () => Promise<ReactTurnResult> } {
    let resolve!: (result: ReactTurnResult) => void;
    let reject!: (error: Error) => void;
    const waitPromise = new Promise<ReactTurnResult>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const waiter: TurnCompletionWaiter = {
      resolve,
      reject,
      ...(onStreamEvent === undefined ? {} : { onStreamEvent }),
    };
    const existing = this.turnWaiters.get(sessionId) ?? [];
    existing.push(waiter);
    this.turnWaiters.set(sessionId, existing);
    return {
      wait: () => waitPromise,
    };
  }

  private resolveTurnCompletion(
    sessionId: string,
    result: ReactTurnResult,
  ): void {
    const waiters = this.turnWaiters.get(sessionId);
    if (waiters === undefined || waiters.length === 0) {
      return;
    }
    this.turnWaiters.delete(sessionId);
    for (const waiter of waiters) {
      waiter.resolve(result);
    }
  }

  private rejectTurnCompletion(sessionId: string, error: Error): void {
    const waiters = this.turnWaiters.get(sessionId);
    if (waiters === undefined || waiters.length === 0) {
      return;
    }
    this.turnWaiters.delete(sessionId);
    for (const waiter of waiters) {
      waiter.reject(error);
    }
  }

  private notifyTurnStreamEvent(
    sessionId: string,
    event: ReactRuntimeEvent | BaseAgentEvent,
  ): void {
    const waiters = this.turnWaiters.get(sessionId);
    if (waiters === undefined) {
      return;
    }
    for (const waiter of waiters) {
      waiter.onStreamEvent?.(event);
    }
  }

  private waitForCancellingActiveTurn(
    sessionId: string,
  ): Promise<void> | undefined {
    const activeTurn = this.sessions.getActiveTurn(sessionId);
    if (activeTurn?.cancelled !== true) {
      return undefined;
    }

    return this.sessions.waitForTurnToFinish(sessionId, activeTurn.turnId);
  }

  private turnDeps(): TurnRunInternalDeps {
    return {
      model: this.model,
      tools: this.tools,
      sessions: this.sessions,
      projects: this.projects,
      skills: this.skills,
      agents: this.agents,
      ...(this.artifactRootDir === undefined
        ? {}
        : { artifactRootDir: this.artifactRootDir }),
    };
  }

  private enqueueTestSampleLimit(
    sessionId: string,
    testSampleLimit: number | undefined,
  ): void {
    if (testSampleLimit === undefined) {
      return;
    }
    const limits = this.testSampleLimits.get(sessionId) ?? [];
    limits.push(testSampleLimit);
    this.testSampleLimits.set(sessionId, limits);
  }

  private takeTestSampleLimit(sessionId: string): number | undefined {
    const limits = this.testSampleLimits.get(sessionId);
    const limit = limits?.shift();
    if (limits !== undefined && limits.length === 0) {
      this.testSampleLimits.delete(sessionId);
    }
    return limit;
  }

  private discardQueuedTestSampleLimit(sessionId: string): void {
    this.takeTestSampleLimit(sessionId);
  }
}

function readTestSampleLimit(input: unknown): number | undefined {
  if (
    process.env.NODE_ENV !== 'test' ||
    input === null ||
    typeof input !== 'object' ||
    !('maxIterations' in input)
  ) {
    return undefined;
  }
  const value = input.maxIterations;
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : undefined;
}

function parseTurnRequest(input: unknown) {
  if (
    process.env.NODE_ENV === 'test' &&
    input !== null &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    'maxIterations' in input
  ) {
    const { maxIterations: _testOnlyMaxIterations, ...publicInput } = input;
    void _testOnlyMaxIterations;
    return ReactTurnRequestSchema.parse(publicInput);
  }
  return ReactTurnRequestSchema.parse(input);
}
