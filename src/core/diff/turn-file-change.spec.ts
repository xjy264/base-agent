import {
  emitTurnFileChangeEvents,
  readWorkspaceFileChangeFromToolResult,
} from './turn-file-change';
import { TurnDiffTracker } from './turn-diff-tracker';
import { isUuidV7 } from '../../protocol/uuid-v7';

describe('turn-file-change', () => {
  it('reads workspace file change metadata from an observed write result', () => {
    const parsed = readWorkspaceFileChangeFromToolResult({
      toolCallId: 'call-1',
      name: 'write_local_file',
      status: 'observed',
      content: '{}',
      data: {
        fileChange: {
          path: 'notes/a.txt',
          previousContent: 'old',
          newContent: 'new',
        },
      },
    });

    expect(parsed).toEqual({
      path: 'notes/a.txt',
      previousContent: 'old',
      newContent: 'new',
    });
  });

  it('emits file_change items and turn_diff_updated protocol events', () => {
    const tracker = new TurnDiffTracker();
    const emitted = emitTurnFileChangeEvents({
      sessionId: 'session-1',
      turnId: 'turn-1',
      tracker,
      fileChange: {
        path: 'notes/a.txt',
        previousContent: null,
        newContent: 'created\n',
      },
      bridgeBaseUrl: 'http://127.0.0.1:4317',
    });

    expect(emitted.events.map((event) => event.type)).toEqual([
      'item_started',
      'item_completed',
      'turn_diff_updated',
    ]);
    const itemStarted = emitted.events[0];
    if (itemStarted?.type !== 'item_started') {
      throw new Error('Expected file_change item_started event.');
    }
    expect(isUuidV7(itemStarted.itemId)).toBe(true);
    expect(emitted.snapshot.baselines).toEqual([
      { path: 'notes/a.txt', content: null },
    ]);
  });
});
