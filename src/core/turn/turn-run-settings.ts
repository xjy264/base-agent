import {
  permissionProfileForPreset,
  type ApprovalPolicy,
  type PermissionProfile,
  type ReactTurnRequest,
} from '../../protocol/protocol';
import type { TurnRunInternalDeps } from './turn-run-deps';

export function syncTurnRequestSessionSettings(
  deps: TurnRunInternalDeps,
  sessionId: string,
  request: ReactTurnRequest,
): void {
  deps.sessions.updateSessionSettings({
    sessionId,
    ...(request.approvalPolicy === undefined
      ? {}
      : { approvalPolicy: request.approvalPolicy }),
    ...(request.permissionPresetId === undefined
      ? {}
      : { permissionPresetId: request.permissionPresetId }),
    ...(request.modelSlug === undefined
      ? {}
      : { modelSlug: request.modelSlug }),
    ...(request.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: request.reasoningEffort }),
  });
}

export function effectiveApprovalPolicy(
  deps: TurnRunInternalDeps,
  sessionId: string,
  request: ReactTurnRequest,
): ApprovalPolicy {
  return (
    request.approvalPolicy ??
    deps.sessions.sessionSettingsFor(sessionId).approvalPolicy
  );
}

export function effectivePermissionProfile(
  deps: TurnRunInternalDeps,
  sessionId: string,
  request: ReactTurnRequest,
): PermissionProfile {
  const presetId =
    request.permissionPresetId ??
    deps.sessions.sessionSettingsFor(sessionId).permissionPresetId;
  return permissionProfileForPreset(presetId);
}

export function uniqueApprovedGateKeys(
  sessionApprovals: Array<{ gateKeys: string[] }>,
  requestApprovals: Array<{ gateKeys: string[] }>,
): string[] {
  const gateKeys = new Set<string>();
  for (const approval of [...sessionApprovals, ...requestApprovals]) {
    for (const gateKey of approval.gateKeys) {
      gateKeys.add(gateKey);
    }
  }
  return [...gateKeys].sort();
}
