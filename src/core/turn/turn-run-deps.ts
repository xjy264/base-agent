import type { ReactModel } from '../../protocol/protocol';
import type { CoreSessionStore } from '../session/session-store';
import type { CoreProjectStore } from '../project/project-store';
import type { ToolRouter } from '../../tools/router';
import type { SkillRegistry } from '../../skills/registry';
import type { AgentRegistry } from '../../agents/registry';

export type TurnRunInternalDeps = {
  model: ReactModel;
  tools: ToolRouter;
  sessions: CoreSessionStore;
  projects: CoreProjectStore;
  skills: SkillRegistry;
  agents?: AgentRegistry;
  artifactRootDir?: string;
};
