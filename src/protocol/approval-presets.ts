import { z } from 'zod';
import { normalizeModelSettings, type ReasoningEffort } from './model-settings';

export const ApprovalPolicySchema = z.enum(['on-request', 'never']);
export type ApprovalPolicy = z.infer<typeof ApprovalPolicySchema>;

export const PermissionPresetIdSchema = z.enum(['auto', 'full-access']);
export type PermissionPresetId = z.infer<typeof PermissionPresetIdSchema>;

export const DEFAULT_APPROVAL_POLICY: ApprovalPolicy = 'on-request';
export const DEFAULT_PERMISSION_PRESET_ID: PermissionPresetId = 'auto';

export type ApprovalPreset = {
  id: PermissionPresetId;
  label: string;
  description: string;
  approvalPolicy: ApprovalPolicy;
};

export const BUILTIN_APPROVAL_PRESETS: readonly ApprovalPreset[] = [
  {
    id: 'auto',
    label: '请求批准',
    description: 'Agent 可读写工作区文件；命令和网络能力需要切换到完全访问。',
    approvalPolicy: 'on-request',
  },
  {
    id: 'full-access',
    label: '完全访问',
    description: '跳过批准门控，自动执行受保护操作。请谨慎使用。',
    approvalPolicy: 'never',
  },
] as const;

export function approvalPresetById(
  presetId: PermissionPresetId,
): ApprovalPreset | undefined {
  return BUILTIN_APPROVAL_PRESETS.find((preset) => preset.id === presetId);
}

export function approvalPolicyForPreset(
  presetId: PermissionPresetId,
): ApprovalPolicy {
  return (
    approvalPresetById(presetId)?.approvalPolicy ?? DEFAULT_APPROVAL_POLICY
  );
}

export function presetIdForApprovalPolicy(
  approvalPolicy: ApprovalPolicy,
): PermissionPresetId {
  return approvalPolicy === 'never' ? 'full-access' : 'auto';
}

export function normalizeSessionSettings(input: {
  approvalPolicy?: ApprovalPolicy;
  permissionPresetId?: PermissionPresetId;
  modelSlug?: string;
  reasoningEffort?: ReasoningEffort;
  env?: NodeJS.ProcessEnv;
}): {
  approvalPolicy: ApprovalPolicy;
  permissionPresetId: PermissionPresetId;
  modelSlug: string;
  reasoningEffort: ReasoningEffort;
} {
  const permissionPresetId =
    input.permissionPresetId ??
    (input.approvalPolicy === undefined
      ? DEFAULT_PERMISSION_PRESET_ID
      : presetIdForApprovalPolicy(input.approvalPolicy));
  const approvalPolicy =
    input.approvalPolicy ?? approvalPolicyForPreset(permissionPresetId);
  const modelSettings = normalizeModelSettings({
    ...(input.modelSlug === undefined ? {} : { modelSlug: input.modelSlug }),
    ...(input.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: input.reasoningEffort }),
    ...(input.env === undefined ? {} : { env: input.env }),
  });
  return {
    approvalPolicy,
    permissionPresetId,
    modelSlug: modelSettings.modelSlug,
    reasoningEffort: modelSettings.reasoningEffort,
  };
}
