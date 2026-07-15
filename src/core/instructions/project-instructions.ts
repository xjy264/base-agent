import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  DEFAULT_AGENTS_MD_FILENAME,
  LOCAL_AGENTS_MD_FILENAME,
} from './agents-md';

export const DEFAULT_PROJECT_MD_FILENAME = 'PROJECT.md';
export const REPOSITORY_GUIDELINES_MARKER = 'Repository Guidelines';

const DEFAULT_MAX_TOTAL_BYTES = 32 * 1024;

const DEV_ONLY_AGENTS_SECTIONS = new Set([
  'Current Architecture',
  'Active Source Of Truth',
  'Project Structure',
  'Non-Negotiable Runtime Rules',
  'Codex Source Research Gate',
  'Development Priority',
  'Build And Test Commands',
  'Worktree And Commit Discipline',
  'TDD Development Discipline',
  'Coding Style',
  'Git Safety',
  'Skill Standard',
  'Tool Standard',
]);

export const DEFAULT_PROJECT_TASK_INSTRUCTIONS = [
  '## Workspace task behavior',
  '- Match the depth of the user request in this workspace.',
  '- Keep replies concise by default and use registered tools only when they help.',
  '- Do not repeat results already present in session history unless the user asks for a revision.',
  '- Follow repository AGENTS.md or PROJECT.md instructions when present.',
].join('\n');

export type LoadedProjectTaskInstructions = {
  cwd: string;
  text: string;
  sources: string[];
};

export function loadProjectTaskInstructions(input: {
  cwd: string;
  maxTotalBytes?: number;
}): LoadedProjectTaskInstructions {
  const cwd = normalizeAbsolutePath(input.cwd);
  const maxTotalBytes = input.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  if (maxTotalBytes <= 0) {
    return {
      cwd,
      text: DEFAULT_PROJECT_TASK_INSTRUCTIONS,
      sources: [],
    };
  }

  const projectPaths = projectInstructionPaths(cwd);
  let remaining = maxTotalBytes;
  const sources: string[] = [];
  const parts: string[] = [];

  for (const path of projectPaths) {
    if (remaining <= 0) {
      break;
    }
    const loaded = readBoundedTextFile(path, remaining);
    if (loaded === undefined) {
      continue;
    }
    remaining -= loaded.byteLength;
    if (loaded.text.trim().length === 0) {
      continue;
    }
    sources.push(path);
    parts.push(loaded.text);
  }

  if (parts.length === 0) {
    return {
      cwd,
      text: DEFAULT_PROJECT_TASK_INSTRUCTIONS,
      sources: [],
    };
  }

  const merged = parts.join('\n\n--- project-doc ---\n\n');
  return {
    cwd,
    text: normalizeProjectTaskText(merged),
    sources,
  };
}

export function renderProjectTaskInstructions(
  instructions: LoadedProjectTaskInstructions,
): string {
  return [
    `# AGENTS.md instructions for ${instructions.cwd}`,
    '',
    '<INSTRUCTIONS>',
    instructions.text,
    '</INSTRUCTIONS>',
  ].join('\n');
}

export function normalizeProjectTaskText(text: string): string {
  if (text.includes(REPOSITORY_GUIDELINES_MARKER)) {
    const filtered = filterAgentsMdForModel(text);
    return filtered.trim().length > 0
      ? filtered
      : DEFAULT_PROJECT_TASK_INSTRUCTIONS;
  }
  return text;
}

export function filterAgentsMdForModel(text: string): string {
  const lines = text.split('\n');
  const kept: string[] = [];
  let skipSection = false;

  for (const line of lines) {
    const sectionMatch = /^##\s+(.+)$/.exec(line.trim());
    if (sectionMatch !== null) {
      const sectionName = sectionMatch[1]?.trim() ?? '';
      skipSection = DEV_ONLY_AGENTS_SECTIONS.has(sectionName);
    }
    if (line.trim() === `# ${REPOSITORY_GUIDELINES_MARKER}`) {
      skipSection = true;
      continue;
    }
    if (!skipSection) {
      kept.push(line);
    }
  }

  return kept.join('\n').trim();
}

function projectInstructionPaths(cwd: string): string[] {
  const root = findProjectRoot(cwd);
  const searchDirs =
    root === undefined ? [cwd] : directoriesFromRootToCwd(root, cwd);
  const found: string[] = [];
  for (const dir of searchDirs) {
    for (const filename of [
      DEFAULT_PROJECT_MD_FILENAME,
      LOCAL_AGENTS_MD_FILENAME,
      DEFAULT_AGENTS_MD_FILENAME,
    ]) {
      const candidate = join(dir, filename);
      if (isReadableFile(candidate)) {
        found.push(candidate);
        break;
      }
    }
  }
  return found;
}

function readBoundedTextFile(
  path: string,
  maxBytes: number,
): { text: string; byteLength: number } | undefined {
  if (!isReadableFile(path)) {
    return undefined;
  }
  const file = readFileSync(path);
  const truncated = file.subarray(0, maxBytes);
  return {
    text: truncated.toString('utf8'),
    byteLength: truncated.byteLength,
  };
}

function findProjectRoot(cwd: string): string | undefined {
  let current = cwd;
  while (true) {
    if (existsSync(join(current, '.git'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

function directoriesFromRootToCwd(root: string, cwd: string): string[] {
  const dirs: string[] = [];
  let current = cwd;
  while (true) {
    dirs.push(current);
    if (current === root) {
      break;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return dirs.reverse();
}

function isReadableFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function normalizeAbsolutePath(path: string): string {
  const normalized = resolve(path);
  if (!isAbsolute(normalized)) {
    throw new Error(`Project cwd must be an absolute path: ${path}`);
  }
  return normalized;
}
