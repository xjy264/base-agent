import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoreProjectStore } from './project-store';

describe('CoreProjectStore', () => {
  it('creates named projects without exposing internal paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-project-store-'));
    try {
      const projectRootDir = join(dir, '.base-agent', 'projects');
      const store = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir,
        metadataFilePath: join(dir, '.base-agent', 'projects.json'),
        now: () => new Date('2026-06-29T00:00:00.000Z'),
      });

      const created = store.createProject({ name: 'Sensor Board' });
      const agentsPath = join(projectRootDir, 'sensor-board', 'AGENTS.md');

      expect(created.project).toEqual({
        projectId: 'project-sensor-board',
        name: 'Sensor Board',
        createdAt: '2026-06-29T00:00:00.000Z',
        updatedAt: '2026-06-29T00:00:00.000Z',
      });
      expect(created.project).not.toHaveProperty('path');
      expect(store.listProjects().projects).toEqual([created.project]);
      expect(store.listProjects().projects[0]).not.toHaveProperty('path');
      expect(existsSync(agentsPath)).toBe(false);
      const agentsMd = store.getProjectAgentsMd(created.project.projectId);
      expect(agentsMd).toMatchObject({
        format: 'base-agent-project-agents-md-v1',
        projectId: created.project.projectId,
        name: 'Sensor Board',
        content: '',
      });
      expect(agentsMd).not.toHaveProperty('path');
      expect(agentsMd).not.toHaveProperty('updatedAt');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('updates AGENTS.md through project id and keeps paths server-side', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-project-store-'));
    try {
      const metadataFilePath = join(dir, '.base-agent', 'projects.json');
      const projectRootDir = join(dir, '.base-agent', 'projects');
      const store = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir,
        metadataFilePath,
        now: () => new Date('2026-06-29T00:00:00.000Z'),
      });
      const created = store.createProject({ name: 'Operations Board' });
      const content = [
        '# Operations Board',
        '',
        '- 维护项目级运行约束。',
        '- 继续保持 review-only。',
        '',
      ].join('\n');

      const updated = store.updateProjectAgentsMd(created.project.projectId, {
        content,
      });

      expect(updated).toMatchObject({
        format: 'base-agent-project-agents-md-v1',
        projectId: created.project.projectId,
        name: 'Operations Board',
        content,
      });
      expect(updated).not.toHaveProperty('path');
      expect(typeof updated?.updatedAt).toBe('string');
      expect(
        readFileSync(
          join(projectRootDir, 'operations-board', 'AGENTS.md'),
          'utf8',
        ),
      ).toBe(content);

      const restored = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir,
        metadataFilePath,
      });
      expect(
        restored.getProjectAgentsMd(created.project.projectId)?.content,
      ).toBe(content);
      expect(
        restored.getProjectAgentsMd(created.project.projectId),
      ).not.toHaveProperty('path');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not expose the default cwd as a workbench project', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-project-store-'));
    try {
      const store = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir: join(dir, '.base-agent', 'projects'),
      });

      expect(store.listProjects()).toEqual({
        format: 'base-agent-project-list-v1',
        projects: [],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns the existing project when the same name is created twice', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-project-store-'));
    try {
      const store = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir: join(dir, '.base-agent', 'projects'),
        now: () => new Date('2026-06-29T00:00:00.000Z'),
      });

      const first = store.createProject({ name: 'Sensor Board' });
      const second = store.createProject({ name: 'Sensor Board' });

      expect(second).toEqual(first);
      expect(store.listProjects().projects).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns undefined for unknown project AGENTS.md resources', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-project-store-'));
    try {
      const store = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir: join(dir, '.base-agent', 'projects'),
      });

      expect(store.getProjectAgentsMd('project-missing')).toBeUndefined();
      expect(
        store.updateProjectAgentsMd('project-missing', {
          content: '# Missing',
        }),
      ).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unusable project names before creating internal directories', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-project-store-'));
    try {
      const store = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir: join(dir, '.base-agent', 'projects'),
      });

      expect(() => store.createProject({ name: '   ' })).toThrow();
      expect(store.listProjects().projects).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when an internal project path is occupied by a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-project-store-'));
    try {
      const projectRootDir = join(dir, '.base-agent', 'projects');
      mkdirSync(join(dir, '.base-agent'), { recursive: true });
      writeFileSync(projectRootDir, 'not a directory', 'utf8');
      const store = new CoreProjectStore({
        defaultProjectPath: dir,
        projectRootDir,
      });

      expect(() => store.createProject({ name: 'Blocked' })).toThrow(
        'Project root path is not a directory.',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
