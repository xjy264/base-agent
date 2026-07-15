import { ToolDefinitionSchema } from '../protocol/protocol';
import {
  attachExecutionScopeToResult,
  deriveToolExecutionScope,
  resolveToolPreHandlerPhase,
} from './tool-orchestrator';

describe('ToolOrchestrator', () => {
  const writeTool = ToolDefinitionSchema.parse({
    name: 'save_note',
    description: 'Save one note.',
    inputSchema: { type: 'object' },
    readOnly: false,
    requiredApprovals: ['write_note'],
    executionScope: 'local',
  });

  it('derives a declared scope and defaults safe tools to read', () => {
    expect(deriveToolExecutionScope(writeTool)).toBe('local');
    expect(
      deriveToolExecutionScope(
        ToolDefinitionSchema.parse({
          name: 'read_note',
          description: 'Read a note.',
          inputSchema: {},
          readOnly: true,
          requiredApprovals: [],
        }),
      ),
    ).toBe('read');
  });

  it('returns a visible approval request before handler execution', () => {
    const decision = resolveToolPreHandlerPhase({
      tool: writeTool,
      call: { id: 'call-1', name: 'save_note', arguments: {} },
      approvedToolApprovals: [],
      context: { sessionId: 'session-1', approvalPolicy: 'on-request' },
    });
    expect(decision.kind).toBe('terminal');
    if (decision.kind === 'terminal') {
      expect(decision.result).toMatchObject({
        status: 'approval_required',
        data: { executionScope: 'local' },
      });
    }
  });

  it('attaches the execution scope to observed results', () => {
    expect(
      attachExecutionScopeToResult(
        {
          toolCallId: 'call-1',
          name: 'read_note',
          status: 'observed',
          content: 'ok',
        },
        'read',
        false,
      ).data,
    ).toMatchObject({ executionScope: 'read', autoApproved: false });
  });
});
