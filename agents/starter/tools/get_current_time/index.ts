import type { AgentTool } from '../../../../src/agents/types';

const getCurrentTime: AgentTool = {
  definition: {
    name: 'get_current_time',
    description: 'Return the current ISO timestamp.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    readOnly: true,
    requiredApprovals: [],
    supportsParallel: true,
    inputMode: 'json',
  },
  execute: (call) => ({
    toolCallId: call.id,
    name: call.name,
    status: 'observed',
    success: true,
    content: new Date().toISOString(),
  }),
};

export default getCurrentTime;
