import {
  approvalPolicyForPreset,
  normalizeSessionSettings,
  presetIdForApprovalPolicy,
} from './approval-presets';

describe('approval presets', () => {
  it('maps preset ids to approval policies', () => {
    expect(approvalPolicyForPreset('auto')).toBe('on-request');
    expect(approvalPolicyForPreset('full-access')).toBe('never');
    expect(presetIdForApprovalPolicy('never')).toBe('full-access');
    expect(presetIdForApprovalPolicy('on-request')).toBe('auto');
  });

  it('normalizes session settings from either field', () => {
    expect(
      normalizeSessionSettings({
        permissionPresetId: 'full-access',
      }),
    ).toEqual({
      approvalPolicy: 'never',
      permissionPresetId: 'full-access',
      modelSlug: 'gpt-5.5',
      reasoningEffort: 'medium',
    });
    expect(
      normalizeSessionSettings({
        approvalPolicy: 'never',
        modelSlug: 'o4-mini',
        reasoningEffort: 'high',
      }),
    ).toEqual({
      approvalPolicy: 'never',
      permissionPresetId: 'full-access',
      modelSlug: 'o4-mini',
      reasoningEffort: 'high',
    });
  });
});
