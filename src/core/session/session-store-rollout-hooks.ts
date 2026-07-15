import type { BaseAgentEvent } from '../../protocol/protocol';
import type { BaseAgentRolloutLine } from './session-rollout';
import type {
  CoreSessionSnapshot,
  CoreSessionStoreOptions,
} from './session-snapshot';
import { recordSessionRolloutLine } from './session-replay-io';
import { maybeCompactStoredHistory as maybeCompactStoredHistoryImpl } from './session-history';

export function recordRolloutLineForStore(
  options: CoreSessionStoreOptions,
  line: BaseAgentRolloutLine,
): void {
  recordSessionRolloutLine(options, line);
}

export function recordPendingInputsForStore(
  options: CoreSessionStoreOptions,
  session: CoreSessionSnapshot,
): void {
  recordRolloutLineForStore(options, {
    type: 'pending_inputs_updated',
    sessionId: session.sessionId,
    pendingUserInputs: session.pendingUserInputs,
  });
}

export function recordApprovalsForStore(
  options: CoreSessionStoreOptions,
  session: CoreSessionSnapshot,
): void {
  recordRolloutLineForStore(options, {
    type: 'approvals_updated',
    sessionId: session.sessionId,
    approvedToolApprovals: session.approvedToolApprovals,
    deniedToolApprovals: session.deniedToolApprovals,
  });
}

export function recordSessionSettingsForStore(
  options: CoreSessionStoreOptions,
  session: CoreSessionSnapshot,
): void {
  recordRolloutLineForStore(options, {
    type: 'session_settings_updated',
    sessionId: session.sessionId,
    approvalPolicy: session.approvalPolicy,
    permissionPresetId: session.permissionPresetId,
    modelSlug: session.modelSlug,
    reasoningEffort: session.reasoningEffort,
  });
}

export function maybeCompactStoredHistoryForStore(
  options: CoreSessionStoreOptions,
  session: CoreSessionSnapshot,
): BaseAgentEvent | undefined {
  return maybeCompactStoredHistoryImpl(
    session,
    (line) => recordRolloutLineForStore(options, line),
    options,
  );
}
