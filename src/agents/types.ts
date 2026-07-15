import type {
  ToolCall,
  ToolDefinition,
  ToolResult,
} from '../protocol/protocol';

export type AgentToolContext = {
  sessionId?: string;
};

export type AgentTool = {
  definition: ToolDefinition;
  execute(
    call: ToolCall,
    context: AgentToolContext,
  ): Promise<ToolResult> | ToolResult;
};

export type AgentModule = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  skillRoot: string;
  tools: AgentTool[];
};

export type AgentSummary = {
  id: string;
  name: string;
  description: string;
  skillCount: number;
  toolCount: number;
};
