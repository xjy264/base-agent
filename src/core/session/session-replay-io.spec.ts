import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoreSessionStore } from './session-store';
import { appendRolloutLine } from './session-rollout';
import { resolvePerSessionRolloutFilePath } from './session-rollout-paths';
import * as modelContextRollout from './model-context-rollout';

describe('session replay model context', () => {
  it('hydrates model history from the bounded suffix while preserving full transcript', () => {
    const dir = mkdtempSync(
      join(tmpdir(), 'base-agent-session-replay-context-'),
    );
    const sessionsDir = join(dir, 'sessions');
    const sessionId = 'session-context';
    const rolloutFilePath = resolvePerSessionRolloutFilePath(
      sessionId,
      sessionsDir,
    );
    const scanner = jest.spyOn(
      modelContextRollout,
      'readLatestModelContextRollout',
    );
    try {
      appendRolloutLine(rolloutFilePath, {
        type: 'history_appended',
        sessionId,
        items: [
          { type: 'message', role: 'user', content: 'old-prefix' },
          { type: 'message', role: 'assistant', content: 'old-answer' },
        ],
      });
      appendRolloutLine(rolloutFilePath, {
        type: 'history_compacted',
        sessionId,
        historyVersion: 1,
        contextWindowId: 'window-2',
        previousContextWindowId: 'window-1',
        audit: {
          omittedItemCount: 2,
          truncatedOutputCount: 0,
          retainedItemCount: 1,
        },
        replacementHistory: [
          { type: 'message', role: 'user', content: 'summary' },
        ],
        history: [{ type: 'message', role: 'user', content: 'summary' }],
      });
      appendRolloutLine(rolloutFilePath, {
        type: 'turn_began',
        sessionId,
        turnId: 'turn-2',
      });
      appendRolloutLine(rolloutFilePath, {
        type: 'turn_context',
        sessionId,
        turnId: 'turn-2',
        approvalPolicy: 'never',
        permissionPresetId: 'full-access',
        modelSlug: 'gpt-5.5',
        reasoningEffort: 'high',
        historyVersion: 1,
        contextWindowId: 'window-2',
      });
      appendRolloutLine(rolloutFilePath, {
        type: 'history_appended',
        sessionId,
        items: [
          { type: 'message', role: 'user', content: 'continue' },
          { type: 'message', role: 'assistant', content: 'done' },
        ],
      });
      appendRolloutLine(rolloutFilePath, {
        type: 'turn_finished',
        sessionId,
        turnId: 'turn-2',
      });

      const session = new CoreSessionStore({
        rolloutSessionsDir: sessionsDir,
      }).getSession(sessionId);

      expect(scanner).toHaveBeenCalledWith({ rolloutFilePath, sessionId });
      expect(session?.history).toEqual([
        { type: 'message', role: 'user', content: 'summary' },
        { type: 'message', role: 'user', content: 'continue' },
        { type: 'message', role: 'assistant', content: 'done' },
      ]);
      expect(session?.transcriptHistory).toEqual([
        { type: 'message', role: 'user', content: 'old-prefix' },
        { type: 'message', role: 'assistant', content: 'old-answer' },
        { type: 'message', role: 'user', content: 'continue' },
        { type: 'message', role: 'assistant', content: 'done' },
      ]);
    } finally {
      scanner.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
