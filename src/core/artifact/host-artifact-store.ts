import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { mediaTypeForArtifactPath } from './artifact-media-type';
import { resolveBaseAgentStateRootDir } from '../state-root';

export type ArtifactMediaType =
  | 'text/plain'
  | 'text/markdown'
  | 'text/csv'
  | 'text/html'
  | 'application/json'
  | 'image/svg+xml'
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp'
  | 'image/gif'
  | 'application/octet-stream';

export type HostArtifactFileInput = {
  path: string;
  mediaType: ArtifactMediaType;
  content: string;
};

export type HostArtifactWriteResult = {
  rootDir: string;
  writtenFiles: string[];
};

const GENERATED_ARTIFACTS_DIR = 'generated';

export function resolveHostArtifactsRootDir(
  env: Partial<Pick<NodeJS.ProcessEnv, 'BASE_AGENT_STATE_DIR'>> = process.env,
  cwd = process.cwd(),
): string {
  return join(resolveBaseAgentStateRootDir(env, cwd), GENERATED_ARTIFACTS_DIR);
}

export function hostArtifactBundleDir(input: {
  sessionId: string;
  callId: string;
  rootDir?: string;
}): string {
  assertSafePathComponent(input.sessionId, 'session id');
  assertSafePathComponent(input.callId, 'call id');
  const rootDir = input.rootDir ?? resolveHostArtifactsRootDir();
  const resolvedRoot = resolve(rootDir);
  const bundleDir = resolve(join(resolvedRoot, input.sessionId, input.callId));
  assertNoSymbolicLinkComponents(resolvedRoot, bundleDir);
  return bundleDir;
}

export function hostArtifactFilePath(input: {
  sessionId: string;
  callId: string;
  filePath: string;
  rootDir?: string;
}): string {
  const bundleDir = hostArtifactBundleDir(input);
  const resolved = resolve(bundleDir, input.filePath);
  if (resolved !== bundleDir && !resolved.startsWith(`${bundleDir}/`)) {
    throw new Error(
      `Blocked path traversal for artifact file ${input.filePath}.`,
    );
  }
  const rootDir = resolve(input.rootDir ?? resolveHostArtifactsRootDir());
  assertNoSymbolicLinkComponents(rootDir, resolved);
  return resolved;
}

export function writeHostArtifactFiles(input: {
  sessionId: string;
  callId: string;
  files: HostArtifactFileInput[];
  rootDir?: string;
}): HostArtifactWriteResult {
  const rootDir = hostArtifactBundleDir(input);
  const writtenFiles: string[] = [];
  for (const file of input.files) {
    const targetPath = hostArtifactFilePath({
      sessionId: input.sessionId,
      callId: input.callId,
      filePath: file.path,
      ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
    });
    mkdirSync(dirname(targetPath), { recursive: true });
    const checkedTargetPath = hostArtifactFilePath({
      sessionId: input.sessionId,
      callId: input.callId,
      filePath: file.path,
      ...(input.rootDir === undefined ? {} : { rootDir: input.rootDir }),
    });
    writeFileSync(checkedTargetPath, file.content, 'utf8');
    writtenFiles.push(targetPath);
  }
  return { rootDir, writtenFiles };
}

function assertNoSymbolicLinkComponents(
  rootDir: string,
  targetPath: string,
): void {
  const relativePath = relative(rootDir, targetPath);
  const components = [rootDir];
  let current = rootDir;
  for (const segment of relativePath.split('/').filter(Boolean)) {
    current = join(current, segment);
    components.push(current);
  }
  for (const component of components) {
    if (existsSync(component) && lstatSync(component).isSymbolicLink()) {
      throw new Error(`Blocked symbolic link in artifact path ${component}.`);
    }
  }
}

export function readHostArtifactFile(input: {
  sessionId: string;
  callId: string;
  filePath: string;
  rootDir?: string;
}): string | undefined {
  const bytes = readHostArtifactFileBytes(input);
  if (bytes === undefined) {
    return undefined;
  }
  return bytes.toString('utf8');
}

export function readHostArtifactFileBytes(input: {
  sessionId: string;
  callId: string;
  filePath: string;
  rootDir?: string;
}): Buffer | undefined {
  try {
    const targetPath = hostArtifactFilePath(input);
    if (!existsSync(targetPath)) {
      return undefined;
    }
    return readFileSync(targetPath);
  } catch {
    return undefined;
  }
}

export function statHostArtifactFile(input: {
  sessionId: string;
  callId: string;
  filePath: string;
  rootDir?: string;
}): { byteLength: number } | undefined {
  try {
    const targetPath = hostArtifactFilePath(input);
    if (!existsSync(targetPath)) {
      return undefined;
    }
    return { byteLength: statSync(targetPath).size };
  } catch {
    return undefined;
  }
}

export function hostArtifactFileExists(input: {
  sessionId: string;
  callId: string;
  filePath: string;
  rootDir?: string;
}): boolean {
  try {
    return existsSync(hostArtifactFilePath(input));
  } catch {
    return false;
  }
}

export function listHostArtifactBundleFiles(input: {
  sessionId: string;
  callId: string;
  rootDir?: string;
}): Array<{
  path: string;
  mediaType: ArtifactMediaType;
  byteLength: number;
}> {
  const bundleDir = hostArtifactBundleDir(input);
  if (!existsSync(bundleDir)) {
    return [];
  }
  const files: Array<{
    path: string;
    mediaType: ArtifactMediaType;
    byteLength: number;
  }> = [];
  collectHostArtifactBundleFiles(bundleDir, bundleDir, files);
  return files;
}

function collectHostArtifactBundleFiles(
  bundleDir: string,
  currentDir: string,
  files: Array<{
    path: string;
    mediaType: ArtifactMediaType;
    byteLength: number;
  }>,
): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const absolutePath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectHostArtifactBundleFiles(bundleDir, absolutePath, files);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    const relativePath = relative(bundleDir, absolutePath)
      .split('\\')
      .join('/');
    if (!isSafeHostArtifactRelativePath(relativePath)) {
      continue;
    }
    files.push({
      path: relativePath,
      mediaType: mediaTypeForArtifactPath(relativePath),
      byteLength: statSync(absolutePath).size,
    });
  }
}

function isSafeHostArtifactRelativePath(filePath: string): boolean {
  return (
    filePath.length > 0 &&
    !filePath.startsWith('/') &&
    !filePath.split('/').some((segment) => segment === '..' || segment === '')
  );
}

function assertSafePathComponent(value: string, label: string): void {
  if (
    value.length === 0 ||
    value === '.' ||
    value === '..' ||
    isAbsolute(value) ||
    value.includes('/') ||
    value.includes('\\')
  ) {
    throw new Error(`Blocked path traversal for artifact ${label} ${value}.`);
  }
}
