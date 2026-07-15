import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

export type CoreProjectSummary = {
  projectId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type CoreResolvedProject = CoreProjectSummary & {
  path: string;
};

export type CoreProjectListResponse = {
  format: 'base-agent-project-list-v1';
  projects: CoreProjectSummary[];
};

export type CoreProjectResponse = {
  format: 'base-agent-project-v1';
  project: CoreProjectSummary;
};

export type CoreProjectAgentsMdResponse = {
  format: 'base-agent-project-agents-md-v1';
  projectId: string;
  name: string;
  content: string;
  updatedAt?: string;
};

export type CoreProjectStoreOptions = {
  metadataFilePath?: string;
  projectRootDir?: string;
  defaultProjectPath?: string;
  now?: () => Date;
};

const PersistedProjectRecordSchema = z
  .object({
    projectId: z.string().trim().min(1),
    name: z.string().trim().min(1),
    path: z.string().trim().min(1),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const PersistedProjectsSchema = z
  .object({
    format: z.literal('base-agent-project-store-v1'),
    projects: z.array(PersistedProjectRecordSchema),
  })
  .strict();

const CreateProjectInputSchema = z
  .object({
    name: z.string().trim().min(1),
  })
  .strip();

const UpdateProjectAgentsMdInputSchema = z
  .object({
    content: z.string(),
  })
  .strip();

@Injectable()
export class CoreProjectStore {
  private readonly projects = new Map<string, CoreResolvedProject>();
  private readonly now: () => Date;
  private readonly defaultProjectPath: string;
  private readonly projectRootDir: string;

  constructor(private readonly options: CoreProjectStoreOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.defaultProjectPath = normalizeAbsolutePath(
      options.defaultProjectPath ?? process.cwd(),
    );
    this.projectRootDir = normalizeAbsolutePath(
      options.projectRootDir ??
        join(this.defaultProjectPath, '.base-agent', 'projects'),
    );
    if (
      options.metadataFilePath !== undefined &&
      existsSync(options.metadataFilePath)
    ) {
      this.hydrate(
        JSON.parse(readFileSync(options.metadataFilePath, 'utf8')) as unknown,
      );
    }
  }

  listProjects(): CoreProjectListResponse {
    return {
      format: 'base-agent-project-list-v1',
      projects: this.persistedProjects().map(publicProjectSummary),
    };
  }

  createProject(input: unknown): CoreProjectResponse {
    const parsed = CreateProjectInputSchema.parse(input);
    const slug = slugify(parsed.name);
    const projectId = `project-${slug}`;
    const existing = this.projects.get(projectId);
    if (existing !== undefined) {
      return {
        format: 'base-agent-project-v1',
        project: publicProjectSummary(existing),
      };
    }
    const projectPath = join(this.projectRootDir, slug);
    const timestamp = this.now().toISOString();
    this.ensureProjectRootDir();
    if (existsSync(projectPath) && !statSync(projectPath).isDirectory()) {
      throw new Error('Project path is not a directory.');
    }
    mkdirSync(projectPath, { recursive: true });
    const project: CoreResolvedProject = {
      projectId,
      name: parsed.name,
      path: projectPath,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.projects.set(project.projectId, project);
    this.persist();
    return {
      format: 'base-agent-project-v1',
      project: publicProjectSummary(project),
    };
  }

  resolveProject(input: {
    projectId?: string | undefined;
    cwd?: string | undefined;
  }): CoreResolvedProject {
    if (input.projectId !== undefined) {
      const project = this.getProject(input.projectId);
      if (project !== undefined) {
        return project;
      }
    }
    if (input.cwd !== undefined) {
      return projectFromPath(normalizeAbsolutePath(input.cwd), this.now);
    }
    return this.defaultProject();
  }

  getProject(projectId: string): CoreResolvedProject | undefined {
    return this.projects.get(projectId);
  }

  getProjectAgentsMd(
    projectId: string,
  ): CoreProjectAgentsMdResponse | undefined {
    const project = this.getProject(projectId);
    if (project === undefined) {
      return undefined;
    }
    return readProjectAgentsMd(project);
  }

  updateProjectAgentsMd(
    projectId: string,
    input: unknown,
  ): CoreProjectAgentsMdResponse | undefined {
    const project = this.getProject(projectId);
    if (project === undefined) {
      return undefined;
    }
    const parsed = UpdateProjectAgentsMdInputSchema.parse(input);
    mkdirSync(project.path, { recursive: true });
    writeFileSync(projectAgentsMdPath(project), parsed.content, 'utf8');
    if (this.projects.has(project.projectId)) {
      const updatedProject = {
        ...project,
        updatedAt: this.now().toISOString(),
      };
      this.projects.set(project.projectId, updatedProject);
      this.persist();
    }
    return readProjectAgentsMd(project);
  }

  private defaultProject(): CoreResolvedProject {
    return projectFromPath(this.defaultProjectPath, this.now);
  }

  private persistedProjects(): CoreResolvedProject[] {
    return [...this.projects.values()].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }

  private hydrate(input: unknown): void {
    const parsed = PersistedProjectsSchema.safeParse(input);
    if (!parsed.success) {
      return;
    }
    this.projects.clear();
    for (const project of parsed.data.projects) {
      this.projects.set(project.projectId, project);
    }
  }

  private persist(): void {
    if (this.options.metadataFilePath === undefined) {
      return;
    }
    mkdirSync(dirname(this.options.metadataFilePath), { recursive: true });
    const tempPath = `${this.options.metadataFilePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(
      tempPath,
      JSON.stringify({
        format: 'base-agent-project-store-v1',
        projects: this.persistedProjects(),
      }),
      'utf8',
    );
    renameSync(tempPath, this.options.metadataFilePath);
  }

  private ensureProjectRootDir(): void {
    if (
      existsSync(this.projectRootDir) &&
      !statSync(this.projectRootDir).isDirectory()
    ) {
      throw new Error('Project root path is not a directory.');
    }
    mkdirSync(this.projectRootDir, { recursive: true });
  }
}

function projectFromPath(path: string, now: () => Date): CoreResolvedProject {
  const timestamp = now().toISOString();
  const name = basename(path) || 'project';
  return {
    projectId: `project-${slugify(name)}`,
    name,
    path,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function publicProjectSummary(
  project: CoreResolvedProject,
): CoreProjectSummary {
  return {
    projectId: project.projectId,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length === 0 ? 'project' : slug;
}

function normalizeAbsolutePath(path: string): string {
  const normalized = resolve(path);
  if (!isAbsolute(normalized)) {
    throw new Error(`Project path must be absolute: ${path}`);
  }
  return normalized;
}

function projectAgentsMdPath(project: CoreResolvedProject): string {
  return join(project.path, 'AGENTS.md');
}

function readProjectAgentsMd(
  project: CoreResolvedProject,
): CoreProjectAgentsMdResponse {
  const path = projectAgentsMdPath(project);
  const content = existsSync(path) ? readFileSync(path, 'utf8') : '';
  return {
    format: 'base-agent-project-agents-md-v1',
    projectId: project.projectId,
    name: project.name,
    content,
    ...(existsSync(path)
      ? { updatedAt: statSync(path).mtime.toISOString() }
      : {}),
  };
}
