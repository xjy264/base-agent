import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const DEFAULT_AGENTS_MD_FILENAME = 'AGENTS.md';
export const LOCAL_AGENTS_MD_FILENAME = 'AGENTS.override.md';

export type LoadedAgentsMdInstructions = {
  cwd: string;
  text: string;
  sources: string[];
};

const DEFAULT_MAX_TOTAL_BYTES = 64 * 1024;
const PROJECT_ROOT_MARKERS = ['.git'] as const;
const CANDIDATE_FILENAMES = [
  LOCAL_AGENTS_MD_FILENAME,
  DEFAULT_AGENTS_MD_FILENAME,
] as const;

export function loadAgentsMdInstructions(input: {
  cwd: string;
  maxTotalBytes?: number;
}): LoadedAgentsMdInstructions | undefined {
  const cwd = normalizeAbsolutePath(input.cwd);
  const maxTotalBytes = input.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  if (maxTotalBytes <= 0) {
    return undefined;
  }

  const paths = agentsMdPaths(cwd);
  let remaining = maxTotalBytes;
  const sources: string[] = [];
  const parts: string[] = [];

  for (const path of paths) {
    if (remaining <= 0) {
      break;
    }
    if (!isReadableFile(path)) {
      continue;
    }
    const file = readFileSync(path);
    const truncated = file.subarray(0, remaining);
    remaining -= truncated.byteLength;
    const text = truncated.toString('utf8');
    if (text.trim().length === 0) {
      continue;
    }
    sources.push(path);
    parts.push(text);
  }

  if (parts.length === 0) {
    return undefined;
  }

  return {
    cwd,
    text: parts.join('\n\n'),
    sources,
  };
}

export function renderAgentsMdInstructions(
  instructions: LoadedAgentsMdInstructions,
): string {
  return [
    `# AGENTS.md instructions for ${instructions.cwd}`,
    '',
    '<INSTRUCTIONS>',
    instructions.text,
    '</INSTRUCTIONS>',
  ].join('\n');
}

function agentsMdPaths(cwd: string): string[] {
  const root = findProjectRoot(cwd);
  const searchDirs =
    root === undefined ? [cwd] : directoriesFromRootToCwd(root, cwd);
  const found: string[] = [];
  for (const dir of searchDirs) {
    const candidate = firstExistingCandidate(dir);
    if (candidate !== undefined) {
      found.push(candidate);
    }
  }
  return found;
}

function findProjectRoot(cwd: string): string | undefined {
  let current = cwd;
  while (true) {
    if (
      PROJECT_ROOT_MARKERS.some((marker) => existsSync(join(current, marker)))
    ) {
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

function firstExistingCandidate(dir: string): string | undefined {
  for (const filename of CANDIDATE_FILENAMES) {
    const candidate = join(dir, filename);
    if (isReadableFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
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
