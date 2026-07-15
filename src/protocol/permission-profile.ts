import { z } from 'zod';
import type { PermissionPresetId } from './approval-presets';
import type { ToolExecutionScope } from './tools';

export const PermissionProfileSchema = z
  .object({
    workspaceRead: z.boolean(),
    workspaceWrite: z.boolean(),
    command: z.boolean(),
    network: z.boolean(),
  })
  .strict();

export type PermissionProfile = z.infer<typeof PermissionProfileSchema>;

export const PERMISSION_PROFILE_BY_PRESET: Record<
  PermissionPresetId,
  PermissionProfile
> = {
  auto: {
    workspaceRead: true,
    workspaceWrite: true,
    command: false,
    network: false,
  },
  'full-access': {
    workspaceRead: true,
    workspaceWrite: true,
    command: true,
    network: true,
  },
};

export function permissionProfileForPreset(
  presetId: PermissionPresetId,
): PermissionProfile {
  return PERMISSION_PROFILE_BY_PRESET[presetId];
}

export function isExecutionScopeAllowed(
  scope: ToolExecutionScope,
  profile: PermissionProfile,
): boolean {
  switch (scope) {
    case 'read':
    case 'session_introspection':
      return profile.workspaceRead;
    case 'gated_write':
    case 'local':
      return profile.workspaceWrite;
    case 'shell':
      return profile.command;
    case 'network':
      return profile.network;
  }
}
