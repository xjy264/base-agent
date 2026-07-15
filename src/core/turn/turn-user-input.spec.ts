import { describe, expect, it } from '@jest/globals';
import {
  turnRequestFromUserInputOp,
  userInputOpFromTurnRequest,
} from './turn-user-input';
import { ReactTurnRequestSchema } from '../../protocol/protocol';

describe('turn user input op mapping', () => {
  it('round-trips session budgets and model settings through user_input ops', () => {
    const request = ReactTurnRequestSchema.parse({
      sessionId: 'session-settings',
      message: 'configured turn',
      sessionSampleBudget: 3,
      sessionTokenBudget: 4096,
      modelSlug: 'gpt-5.5',
      reasoningEffort: 'high',
    });

    const op = userInputOpFromTurnRequest(request, 'session-settings');
    expect(op).toMatchObject({
      sessionSampleBudget: 3,
      sessionTokenBudget: 4096,
      modelSlug: 'gpt-5.5',
      reasoningEffort: 'high',
    });
    expect(turnRequestFromUserInputOp(op)).toMatchObject({
      sessionSampleBudget: 3,
      sessionTokenBudget: 4096,
      modelSlug: 'gpt-5.5',
      reasoningEffort: 'high',
    });
  });

  it('round-trips auto compaction settings through user_input ops', () => {
    const request = ReactTurnRequestSchema.parse({
      sessionId: 'session-compact',
      message: 'compact me',
      autoCompactionEnabled: false,
      autoCompactTokenLimit: 4_000,
    });

    const op = userInputOpFromTurnRequest(request, 'session-compact');
    expect(op).toMatchObject({
      type: 'user_input',
      sessionId: 'session-compact',
      autoCompactionEnabled: false,
      autoCompactTokenLimit: 4_000,
    });

    expect(turnRequestFromUserInputOp(op)).toMatchObject({
      sessionId: 'session-compact',
      message: 'compact me',
      autoCompactionEnabled: false,
      autoCompactTokenLimit: 4_000,
    });
  });
});
