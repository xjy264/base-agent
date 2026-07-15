import { z } from 'zod';
import {
  DEFAULT_PERMISSION_PRESET_ID,
  ModelSlugSchema,
  PermissionPresetIdSchema,
  PermissionProfileSchema,
  ReasoningEffortSchema,
  permissionProfileForPreset,
  type ApprovalPolicy,
  type PermissionPresetId,
  type PermissionProfile,
  type ReasoningEffort,
  type ResponseItem,
} from '../../protocol/protocol';

export const TurnReferenceContextSchema = z
  .object({
    cwd: z.string(),
    projectPath: z.string(),
    bridgeBaseUrl: z.string(),
    approvalPolicy: z.enum(['on-request', 'never']),
    approvedGateKeys: z.array(z.string()),
    permissionPresetId: PermissionPresetIdSchema.default(
      DEFAULT_PERMISSION_PRESET_ID,
    ),
    permissionProfile: PermissionProfileSchema.default(
      permissionProfileForPreset(DEFAULT_PERMISSION_PRESET_ID),
    ),
    modelSlug: ModelSlugSchema,
    reasoningEffort: ReasoningEffortSchema,
  })
  .strict();
import { resolveLocalBridgeBaseUrl } from '../session/local-bridge-config';
import { createEnvironmentContextItem } from './environment-context';
import { renderPermissionsInstructions } from './permissions-instructions';

export type TurnReferenceContext = {
  cwd: string;
  projectPath: string;
  bridgeBaseUrl: string;
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
  permissionPresetId: PermissionPresetId;
  permissionProfile: PermissionProfile;
  modelSlug: string;
  reasoningEffort: ReasoningEffort;
};

export function normalizeApprovedGateKeys(gateKeys: string[]): string[] {
  return [...new Set(gateKeys.map((key) => key.trim()).filter(Boolean))].sort();
}

export function buildTurnReferenceContext(input: {
  cwd: string;
  projectPath: string;
  bridgeBaseUrl?: string | undefined;
  approvalPolicy: ApprovalPolicy;
  approvedGateKeys: string[];
  permissionPresetId?: PermissionPresetId;
  permissionProfile?: PermissionProfile;
  modelSlug: string;
  reasoningEffort: ReasoningEffort;
}): TurnReferenceContext {
  const permissionPresetId =
    input.permissionPresetId ?? DEFAULT_PERMISSION_PRESET_ID;
  return {
    cwd: input.cwd,
    projectPath: input.projectPath,
    bridgeBaseUrl: input.bridgeBaseUrl ?? resolveLocalBridgeBaseUrl(),
    approvalPolicy: input.approvalPolicy,
    approvedGateKeys: normalizeApprovedGateKeys(input.approvedGateKeys),
    permissionPresetId,
    permissionProfile:
      input.permissionProfile ?? permissionProfileForPreset(permissionPresetId),
    modelSlug: input.modelSlug,
    reasoningEffort: input.reasoningEffort,
  };
}

function environmentFingerprint(context: TurnReferenceContext): string {
  return JSON.stringify({
    cwd: context.cwd,
    projectPath: context.projectPath,
    bridgeBaseUrl: context.bridgeBaseUrl,
  });
}

function permissionsFingerprint(context: TurnReferenceContext): string {
  return JSON.stringify({
    approvalPolicy: context.approvalPolicy,
    approvedGateKeys: context.approvedGateKeys,
    permissionPresetId: context.permissionPresetId,
    permissionProfile: context.permissionProfile,
  });
}

function modelFingerprint(context: TurnReferenceContext): string {
  return JSON.stringify({
    modelSlug: context.modelSlug,
    reasoningEffort: context.reasoningEffort,
  });
}

export function computeContextHistoryUpdates(input: {
  previous: TurnReferenceContext | undefined;
  next: TurnReferenceContext;
}): { items: ResponseItem[]; baseline: TurnReferenceContext } {
  const { previous, next } = input;
  if (previous === undefined) {
    return { items: [], baseline: next };
  }

  const items: ResponseItem[] = [];

  if (environmentFingerprint(previous) !== environmentFingerprint(next)) {
    const environmentItem = createEnvironmentContextItem({
      cwd: next.cwd,
      projectPath: next.projectPath,
      bridgeBaseUrl: next.bridgeBaseUrl,
      approvalPolicy: next.approvalPolicy,
      approvedGateKeys: next.approvedGateKeys,
    });
    items.push(environmentItem);
  }

  if (permissionsFingerprint(previous) !== permissionsFingerprint(next)) {
    const permissionsText = renderPermissionsInstructions({
      approvalPolicy: next.approvalPolicy,
      approvedGateKeys: next.approvedGateKeys,
    });
    items.push({
      type: 'message',
      role: 'developer',
      content: [
        permissionsText,
        '<permission_profile>',
        JSON.stringify({
          permissionPresetId: next.permissionPresetId,
          ...next.permissionProfile,
        }),
        '</permission_profile>',
      ].join('\n'),
    });
  }

  if (modelFingerprint(previous) !== modelFingerprint(next)) {
    items.push({
      type: 'message',
      role: 'user',
      content: [
        '<model_context_update>',
        `  <model_slug>${next.modelSlug}</model_slug>`,
        `  <reasoning_effort>${next.reasoningEffort}</reasoning_effort>`,
        '</model_context_update>',
      ].join('\n'),
    });
  }

  return { items, baseline: next };
}
