export type AgentSummary = {
  id: string;
  name: string;
  description: string;
  skillCount: number;
  toolCount: number;
};

export type AgentListResponse = {
  format: 'base-agent-list-v1';
  defaultAgentId: string;
  agents: AgentSummary[];
};

export type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  inputMode?: 'json' | 'freeform';
  readOnly: boolean;
  requiredApprovals: string[];
  supportsParallel?: boolean;
  executionScope?:
    | 'read'
    | 'session_introspection'
    | 'gated_write'
    | 'local'
    | 'shell'
    | 'network';
};

export type SkillSummary = {
  name: string;
  path?: string;
  digest?: string;
  description: string;
};

export type ToolListResponse = {
  format: 'base-agent-tool-list-v1';
  agentId: string;
  tools: ToolDefinition[];
};

export type SkillListResponse = {
  format: 'base-agent-skill-list-v1';
  agentId: string;
  skills: SkillSummary[];
};

export type SessionSummary = {
  sessionId: string;
  agentId: string;
  title: string;
  preview: string;
  status: string;
  updatedAt: string;
};

export type SessionListResponse = {
  format: 'base-agent-session-list-v1';
  sessions: SessionSummary[];
  nextCursor?: string;
};

export type ResponseItem =
  | {
      type: 'message';
      role: 'system' | 'developer' | 'user' | 'assistant';
      content: string;
    }
  | {
      type: 'function_call';
      callId: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | {
      type: 'function_call_output';
      callId: string;
      name?: string;
      output: string;
      status?: string;
    };

export type SessionEventsResponse = {
  format: 'base-agent-session-events-v1';
  sessionId: string;
  agentId: string;
  transcriptHistory?: ResponseItem[];
  history: ResponseItem[];
  streamSequence: number;
};

export type TurnSubmissionAck = {
  format: 'base-agent-turn-submission-ack-v1';
  sessionId: string;
  submissionId: string;
};

export type RuntimeEventEnvelope = { event: string; data: unknown };
