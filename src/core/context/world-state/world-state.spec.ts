import {
  applyWorldStateMergePatch,
  computeWorldStateUpdate,
  createWorldStateSnapshot,
  createWorldStateStepSnapshot,
  worldStateDiffFragments,
  worldStateSnapshotFromReferenceContext,
  type WorldStateReferenceContext,
} from './world-state';

describe('world state', () => {
  it('reconstructs latest snapshot from full baseline plus merge patch', () => {
    const baseline = createWorldStateSnapshot([
      { id: 'project_instructions', content: 'v1 instructions' },
      { id: 'permissions', content: 'permissions-a' },
    ]);
    const patched = applyWorldStateMergePatch(baseline, {
      project_instructions: 'v2 instructions',
    });

    expect(worldStateDiffFragments(baseline, patched)).toEqual([
      { id: 'project_instructions', content: 'v2 instructions' },
    ]);
    expect(patched.sections.find((s) => s.id === 'permissions')?.content).toBe(
      'permissions-a',
    );
  });

  it('captures runtime reference context as a stable world-state baseline', () => {
    const referenceContext = {
      cwd: '/tmp/project',
      projectPath: '/tmp/project',
      bridgeBaseUrl: 'http://127.0.0.1:4010',
      approvalPolicy: 'on-request',
      approvedGateKeys: ['write_project'],
      permissionPresetId: 'auto',
      permissionProfile: {
        workspaceRead: true,
        workspaceWrite: true,
        command: false,
        network: false,
      },
      modelSlug: 'gpt-5.5',
      reasoningEffort: 'medium',
    } satisfies WorldStateReferenceContext;
    const snapshot = worldStateSnapshotFromReferenceContext(referenceContext);
    expect(snapshot.sections).toEqual([
      {
        id: 'environment',
        content: JSON.stringify({
          cwd: '/tmp/project',
          projectPath: '/tmp/project',
          bridgeBaseUrl: 'http://127.0.0.1:4010',
          localAccessAllowed: true,
        }),
      },
      {
        id: 'permissions',
        content: JSON.stringify({
          approvalPolicy: 'on-request',
          approvedGateKeys: ['write_project'],
          permissionPresetId: 'auto',
          permissionProfile: referenceContext.permissionProfile,
        }),
      },
      {
        id: 'model_settings',
        content: JSON.stringify({
          modelSlug: 'gpt-5.5',
          reasoningEffort: 'medium',
        }),
      },
    ]);
  });

  it('emits a full model-visible baseline once and reinjects missing fragments', () => {
    const current = createWorldStateStepSnapshot({
      projectInstructions: 'project-v1',
      referenceContext: {
        cwd: '/tmp/project',
        projectPath: '/tmp/project',
        bridgeBaseUrl: 'http://127.0.0.1:4010',
        approvalPolicy: 'on-request',
        approvedGateKeys: [],
        modelSlug: 'gpt-5.5',
        reasoningEffort: 'medium',
      },
    });

    const first = computeWorldStateUpdate({
      current,
      history: [],
    });
    expect(first.rollout).toEqual({ kind: 'full', state: current });
    expect(first.items).toHaveLength(4);

    const retained = computeWorldStateUpdate({
      previous: current,
      current,
      history: first.items,
    });
    expect(retained).toEqual({ items: [] });

    const reinjected = computeWorldStateUpdate({
      previous: current,
      current,
      history: [],
    });
    expect(reinjected.items).toHaveLength(4);
    expect(reinjected.rollout).toBeUndefined();
  });

  it('emits only changed sections as a merge patch', () => {
    const previous = createWorldStateSnapshot([
      { id: 'project_instructions', content: 'v1' },
      { id: 'permissions', content: 'p1' },
    ]);
    const current = createWorldStateSnapshot([
      { id: 'project_instructions', content: 'v2' },
      { id: 'permissions', content: 'p1' },
    ]);
    const update = computeWorldStateUpdate({
      previous,
      current,
      history: [],
    });
    expect(update.rollout).toEqual({
      kind: 'patch',
      patch: { project_instructions: 'v2' },
    });
  });
});
