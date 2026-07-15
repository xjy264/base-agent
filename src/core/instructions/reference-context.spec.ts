import {
  buildTurnReferenceContext,
  computeContextHistoryUpdates,
  normalizeApprovedGateKeys,
} from './reference-context';

describe('reference context updates', () => {
  const base = buildTurnReferenceContext({
    cwd: '/proj',
    projectPath: '/proj',
    bridgeBaseUrl: 'http://127.0.0.1:4317',
    approvalPolicy: 'on-request',
    approvedGateKeys: [],
    modelSlug: 'gpt-5.2',
    reasoningEffort: 'medium',
  });

  it('normalizes and sorts approved gate keys', () => {
    expect(normalizeApprovedGateKeys(['b', 'a', 'b', ''])).toEqual(['a', 'b']);
  });

  it('sets baseline on first observation without history items', () => {
    const result = computeContextHistoryUpdates({
      previous: undefined,
      next: base,
    });
    expect(result.items).toEqual([]);
    expect(result.baseline).toEqual(base);
  });

  it('emits no items when context is unchanged', () => {
    const result = computeContextHistoryUpdates({
      previous: base,
      next: base,
    });
    expect(result.items).toEqual([]);
    expect(result.baseline).toEqual(base);
  });

  it('emits developer permissions update when gate keys change', () => {
    const next = buildTurnReferenceContext({
      ...base,
      approvedGateKeys: ['write_workspace_file'],
    });
    const result = computeContextHistoryUpdates({
      previous: base,
      next,
    });
    expect(result.items).toHaveLength(1);
    const [item] = result.items;
    expect(item).toMatchObject({
      type: 'message',
      role: 'developer',
    });
    if (item?.type !== 'message') {
      throw new Error('Expected developer message item.');
    }
    expect(item.content).toContain('<permissions instructions>');
    expect(item.content).toContain('write_workspace_file');
    expect(item.content).toContain('<permission_profile>');
  });

  it('emits a permissions update when the effective permission profile changes', () => {
    const next = buildTurnReferenceContext({
      ...base,
      permissionPresetId: 'full-access',
      permissionProfile: {
        workspaceRead: true,
        workspaceWrite: true,
        command: true,
        network: true,
      },
    });
    const result = computeContextHistoryUpdates({ previous: base, next });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      type: 'message',
      role: 'developer',
    });
  });

  it('emits environment user update when cwd changes', () => {
    const next = buildTurnReferenceContext({
      ...base,
      cwd: '/proj/boards/sensor',
      projectPath: '/proj/boards/sensor',
    });
    const result = computeContextHistoryUpdates({
      previous: base,
      next,
    });
    expect(result.items).toHaveLength(1);
    const [item] = result.items;
    if (item?.type !== 'message') {
      throw new Error('Expected user message item.');
    }
    expect(item.role).toBe('user');
    expect(item.content).toContain('<environment_context>');
    expect(item.content).toContain('/proj/boards/sensor');
  });

  it('emits model context update when model slug changes', () => {
    const next = buildTurnReferenceContext({
      ...base,
      modelSlug: 'gpt-5.5',
    });
    const result = computeContextHistoryUpdates({
      previous: base,
      next,
    });
    expect(result.items).toHaveLength(1);
    const [item] = result.items;
    if (item?.type !== 'message') {
      throw new Error('Expected user message item.');
    }
    expect(item.content).toContain('<model_context_update>');
    expect(item.content).toContain('gpt-5.5');
  });
});
