import { z } from 'zod';
import {
  DEFAULT_PERMISSION_PRESET_ID,
  permissionProfileForPreset,
  type PermissionPresetId,
  type PermissionProfile,
  type ResponseItem,
} from '../../../protocol/protocol';

export const WORLD_STATE_SECTION_IDS = [
  'project_instructions',
  'environment',
  'permissions',
  'model_settings',
] as const;

export type WorldStateSectionId = (typeof WORLD_STATE_SECTION_IDS)[number];

export const WorldStateSectionSchema = z.object({
  id: z.enum(WORLD_STATE_SECTION_IDS),
  content: z.string(),
});

export const WorldStateSnapshotSchema = z.object({
  format: z.literal('base-agent-world-state-v1'),
  sections: z.array(WorldStateSectionSchema),
});

export type WorldStateSnapshot = z.infer<typeof WorldStateSnapshotSchema>;
export type WorldStateSection = z.infer<typeof WorldStateSectionSchema>;

export type WorldStateReferenceContext = {
  cwd: string;
  projectPath: string;
  bridgeBaseUrl: string;
  approvalPolicy: 'on-request' | 'never';
  approvedGateKeys: string[];
  permissionPresetId?: PermissionPresetId;
  permissionProfile?: PermissionProfile;
  modelSlug: string;
  reasoningEffort: string;
};

export type WorldStateRolloutUpdate =
  | { kind: 'full'; state: WorldStateSnapshot }
  | {
      kind: 'patch';
      patch: Partial<Record<WorldStateSectionId, string>>;
    };

const WORLD_STATE_SECTION_PATTERN = /<world_state_section id="([a-z_]+)">/g;

export function createWorldStateSnapshot(
  sections: WorldStateSection[],
): WorldStateSnapshot {
  return WorldStateSnapshotSchema.parse({
    format: 'base-agent-world-state-v1',
    sections,
  });
}

export function worldStateSnapshotFromReferenceContext(
  context: WorldStateReferenceContext,
): WorldStateSnapshot {
  const permissionPresetId =
    context.permissionPresetId ?? DEFAULT_PERMISSION_PRESET_ID;
  const permissionProfile =
    context.permissionProfile ?? permissionProfileForPreset(permissionPresetId);
  return createWorldStateSnapshot([
    {
      id: 'environment',
      content: JSON.stringify({
        cwd: context.cwd,
        projectPath: context.projectPath,
        bridgeBaseUrl: context.bridgeBaseUrl,
        localAccessAllowed: permissionProfile.workspaceWrite,
      }),
    },
    {
      id: 'permissions',
      content: JSON.stringify({
        approvalPolicy: context.approvalPolicy,
        approvedGateKeys: context.approvedGateKeys,
        permissionPresetId,
        permissionProfile,
      }),
    },
    {
      id: 'model_settings',
      content: JSON.stringify({
        modelSlug: context.modelSlug,
        reasoningEffort: context.reasoningEffort,
      }),
    },
  ]);
}

export function createWorldStateStepSnapshot(input: {
  projectInstructions?: string | undefined;
  referenceContext: WorldStateReferenceContext;
}): WorldStateSnapshot {
  const dynamic = worldStateSnapshotFromReferenceContext(
    input.referenceContext,
  );
  return createWorldStateSnapshot([
    {
      id: 'project_instructions',
      content: input.projectInstructions ?? '',
    },
    ...dynamic.sections,
  ]);
}

export function computeWorldStateUpdate(input: {
  previous?: WorldStateSnapshot | undefined;
  current: WorldStateSnapshot;
  history: ResponseItem[];
}): { items: ResponseItem[]; rollout?: WorldStateRolloutUpdate } {
  const retainedIds = retainedWorldStateSectionIds(input.history);
  const changedSections =
    input.previous === undefined
      ? input.current.sections
      : worldStateDiffFragments(input.previous, input.current);
  const sectionsToRender = new Map<WorldStateSectionId, WorldStateSection>();
  for (const section of changedSections) {
    sectionsToRender.set(section.id, section);
  }
  for (const section of input.current.sections) {
    if (!retainedIds.has(section.id)) {
      sectionsToRender.set(section.id, section);
    }
  }

  const rollout = worldStateRolloutUpdate(input.previous, input.current);
  return {
    items: [...sectionsToRender.values()].map(worldStateSectionItem),
    ...(rollout === undefined ? {} : { rollout }),
  };
}

export function retainedWorldStateSectionIds(
  history: ResponseItem[],
): Set<WorldStateSectionId> {
  const retained = new Set<WorldStateSectionId>();
  for (const item of history) {
    if (item.type !== 'message') {
      continue;
    }
    for (const match of item.content.matchAll(WORLD_STATE_SECTION_PATTERN)) {
      const id = match[1];
      if (id !== undefined && isWorldStateSectionId(id)) {
        retained.add(id);
      }
    }
  }
  return retained;
}

function worldStateRolloutUpdate(
  previous: WorldStateSnapshot | undefined,
  current: WorldStateSnapshot,
): WorldStateRolloutUpdate | undefined {
  if (previous === undefined) {
    return { kind: 'full', state: current };
  }
  const patch = Object.fromEntries(
    worldStateDiffFragments(previous, current).map((section) => [
      section.id,
      section.content,
    ]),
  ) as Partial<Record<WorldStateSectionId, string>>;
  return Object.keys(patch).length === 0 ? undefined : { kind: 'patch', patch };
}

function worldStateSectionItem(section: WorldStateSection): ResponseItem {
  return {
    type: 'message',
    role: 'developer',
    content: [
      `<world_state_section id="${section.id}">`,
      section.content,
      '</world_state_section>',
    ].join('\n'),
  };
}

function isWorldStateSectionId(value: string): value is WorldStateSectionId {
  return (WORLD_STATE_SECTION_IDS as readonly string[]).includes(value);
}

/** RFC 7386-style merge patch for section content by id. */
export function applyWorldStateMergePatch(
  baseline: WorldStateSnapshot,
  patch: Partial<Record<WorldStateSectionId, string>>,
): WorldStateSnapshot {
  const next = new Map(
    baseline.sections.map((section) => [section.id, section.content]),
  );
  for (const sectionId of WORLD_STATE_SECTION_IDS) {
    const content = patch[sectionId];
    if (content !== undefined) {
      next.set(sectionId, content);
    }
  }
  return createWorldStateSnapshot(
    WORLD_STATE_SECTION_IDS.flatMap((id) => {
      const content = next.get(id);
      return content === undefined ? [] : [{ id, content }];
    }),
  );
}

export function worldStateDiffFragments(
  baseline: WorldStateSnapshot,
  current: WorldStateSnapshot,
): WorldStateSection[] {
  const baselineById = new Map(
    baseline.sections.map((section) => [section.id, section.content]),
  );
  return current.sections.filter(
    (section) => baselineById.get(section.id) !== section.content,
  );
}

export function reinjectMissingFragments(
  baseline: WorldStateSnapshot,
  retainedSectionIds: Set<WorldStateSectionId>,
  current: WorldStateSnapshot,
): WorldStateSection[] {
  const required = WORLD_STATE_SECTION_IDS.filter(
    (id) => !retainedSectionIds.has(id),
  );
  const currentById = new Map(
    current.sections.map((section) => [section.id, section.content]),
  );
  const baselineById = new Map(
    baseline.sections.map((section) => [section.id, section.content]),
  );
  return required.flatMap((id) => {
    const content = currentById.get(id) ?? baselineById.get(id);
    return content === undefined ? [] : [{ id, content }];
  });
}
