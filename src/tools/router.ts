import { Injectable } from '@nestjs/common';
import Ajv from 'ajv';
import { z } from 'zod';
import {
  ToolResultSchema,
  type ApprovedToolApproval,
  type ResponseItem,
  type ToolCall,
  type ToolDefinition,
  type ToolResult,
} from '../protocol/protocol';
import { ToolHandlers } from './handlers/index';
import { ToolRegistry } from './registry';
import {
  attachExecutionScopeToResult,
  resolveToolPreHandlerPhase,
  type ToolOrchestratorContext,
} from './tool-orchestrator';

@Injectable()
export class ToolRouter {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly handlers: ToolHandlers,
  ) {}

  listTools(agentId?: string): ToolDefinition[] {
    return this.registry.listTools(agentId);
  }

  listModelVisibleTools(
    _history: ResponseItem[],
    agentId?: string,
  ): ToolDefinition[] {
    return this.registry.listTools(agentId);
  }

  toolSupportsParallel(call: ToolCall, agentId?: string): boolean {
    const tool =
      agentId === undefined
        ? this.registry.getTool(call.name)
        : this.registry.getTool(agentId, call.name);
    return (
      tool?.supportsParallel === true &&
      tool.readOnly &&
      tool.requiredApprovals.length === 0
    );
  }

  async execute(
    call: ToolCall,
    approvedToolApprovals: ApprovedToolApproval[],
    context?: ToolOrchestratorContext,
  ): Promise<ToolResult> {
    const tool =
      context?.agentId === undefined
        ? this.registry.getTool(call.name)
        : this.registry.getTool(context.agentId, call.name);
    if (tool === undefined) {
      return failed(call, `Unknown tool ${call.name}.`);
    }

    const preHandler = resolveToolPreHandlerPhase({
      tool,
      call,
      approvedToolApprovals,
      ...(context === undefined ? {} : { context }),
    });
    if (preHandler.kind === 'terminal') {
      return preHandler.result;
    }

    const validationError = validateToolArguments(
      call.arguments,
      tool.inputSchema,
    );
    if (validationError !== undefined) {
      return respondToModel(
        call,
        `Tool input validation failed for ${call.name}: ${validationError}`,
      );
    }

    try {
      const result = await this.handlers.execute(call, context);
      return result.status === 'observed'
        ? attachExecutionScopeToResult(
            result,
            preHandler.scope,
            preHandler.autoApproved,
          )
        : result;
    } catch (caught) {
      return handleToolExecutionError(call, caught);
    }
  }
}

function handleToolExecutionError(call: ToolCall, caught: unknown): ToolResult {
  if (caught instanceof z.ZodError) {
    return respondToModel(
      call,
      `Tool input validation failed for ${call.name}: ${caught.message}`,
    );
  }
  return failed(
    call,
    caught instanceof Error ? caught.message : 'Tool execution failed.',
  );
}

function respondToModel(call: ToolCall, content: string): ToolResult {
  return ToolResultSchema.parse({
    toolCallId: call.id,
    name: call.name,
    status: 'observed',
    success: false,
    content,
    data: { respondToModel: true, outcome: 'failed' },
  });
}

function failed(call: ToolCall, content: string): ToolResult {
  return ToolResultSchema.parse({
    toolCallId: call.id,
    name: call.name,
    status: 'failed',
    content,
  });
}

function validateToolArguments(
  args: Record<string, unknown>,
  schema: Record<string, unknown>,
): string | undefined {
  try {
    const valid = jsonSchemaValidator.validate(schema, args);
    return valid
      ? undefined
      : jsonSchemaValidator.errorsText(jsonSchemaValidator.errors, {
          separator: ' ',
        });
  } catch (caught) {
    return `Invalid tool schema: ${caught instanceof Error ? caught.message : String(caught)}`;
  }
}

const jsonSchemaValidator = new Ajv({ allErrors: true, strict: false });
