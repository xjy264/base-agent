export function normalizeBridgeBaseUrl(value: string): string {
  return value.replace(/\/+$/g, '');
}

export function formatLocalBridgeFetchError(input: {
  operation: 'read' | 'write' | 'exec';
  bridgeBaseUrl: string;
  error: unknown;
}): string {
  const message =
    input.error instanceof Error ? input.error.message : String(input.error);
  const causeCode =
    input.error instanceof Error &&
    input.error.cause !== null &&
    typeof input.error.cause === 'object' &&
    'code' in input.error.cause &&
    typeof input.error.cause.code === 'string'
      ? input.error.cause.code
      : undefined;
  const unreachable =
    message.includes('fetch failed') ||
    causeCode === 'ECONNREFUSED' ||
    causeCode === 'ECONNRESET';
  if (unreachable) {
    return [
      `Local workspace bridge is not reachable at ${input.bridgeBaseUrl}.`,
      'Start it in another terminal with: npm run start:local-bridge',
      'Then retry the local file tool with bridgeBaseUrl from <environment_context>.',
    ].join(' ');
  }
  if (message.startsWith(`local bridge ${input.operation} failed:`)) {
    return message;
  }
  return `local bridge ${input.operation} failed: ${message}`;
}

async function bridgeFetch(
  operation: 'read' | 'write' | 'exec',
  bridgeBaseUrl: string,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    throw new Error(
      formatLocalBridgeFetchError({ operation, bridgeBaseUrl, error }),
    );
  }
}

export function assertRelativeBridgePath(path: string): void {
  if (path.length === 0 || path.startsWith('/') || path.includes('..')) {
    throw new Error('Local bridge paths must be non-empty and relative.');
  }
}

export type LocalBridgeDirectoryEntry = {
  name: string;
  entryType: 'file' | 'directory';
  byteLength?: number;
};

export async function listDirectoryFromLocalBridge(input: {
  bridgeBaseUrl: string;
  path: string;
  limit?: number;
}): Promise<{ path: string; entries: LocalBridgeDirectoryEntry[] }> {
  assertRelativeBridgePath(input.path);
  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  const limit =
    input.limit === undefined
      ? undefined
      : Math.min(Math.max(input.limit, 1), 200);
  const query = new URLSearchParams({ path: input.path });
  if (limit !== undefined) {
    query.set('limit', String(limit));
  }
  const response = await bridgeFetch(
    'read',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/files/list?${query.toString()}`,
  );
  if (!response.ok) {
    throw new Error(
      `local bridge list failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }

  const body = (await response.json()) as Record<string, unknown>;
  const responsePath =
    typeof body.path === 'string' && body.path.length > 0
      ? body.path
      : input.path;
  if (!Array.isArray(body.entries)) {
    throw new Error('local bridge list response missing entries.');
  }

  const entries = body.entries.flatMap((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      return [];
    }
    const candidate = entry as Record<string, unknown>;
    if (typeof candidate.name !== 'string' || candidate.name.length === 0) {
      return [];
    }
    const rawType =
      typeof candidate.entry_type === 'string'
        ? candidate.entry_type
        : typeof candidate.entryType === 'string'
          ? candidate.entryType
          : undefined;
    if (rawType !== 'file' && rawType !== 'directory') {
      return [];
    }
    const entryType: LocalBridgeDirectoryEntry['entryType'] = rawType;
    const byteLength =
      typeof candidate.byte_length === 'number'
        ? candidate.byte_length
        : typeof candidate.byteLength === 'number'
          ? candidate.byteLength
          : undefined;
    return [
      {
        name: candidate.name,
        entryType,
        ...(byteLength === undefined ? {} : { byteLength }),
      },
    ];
  });

  return { path: responsePath, entries };
}

export type LocalBridgeGlobMatch = {
  path: string;
  byteLength: number;
};

export type LocalBridgeTextMatch = {
  path: string;
  line: number;
  text: string;
};

export async function searchTextFromLocalBridge(input: {
  bridgeBaseUrl: string;
  path: string;
  query: string;
  pattern?: string;
  isRegex?: boolean;
  limit?: number;
}): Promise<{
  basePath: string;
  query: string;
  matches: LocalBridgeTextMatch[];
  truncated: boolean;
}> {
  assertRelativeBridgePath(input.path);
  if (input.query.trim().length === 0) {
    throw new Error('Search query must not be empty.');
  }
  if (input.pattern?.startsWith('/') || input.pattern?.includes('..')) {
    throw new Error(
      'Search pattern must be relative and stay within bridge root.',
    );
  }
  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  const query = new URLSearchParams({ path: input.path, query: input.query });
  if (input.pattern !== undefined) query.set('pattern', input.pattern);
  if (input.isRegex === true) query.set('is_regex', 'true');
  if (input.limit !== undefined)
    query.set('limit', String(Math.min(Math.max(input.limit, 1), 100)));
  const response = await bridgeFetch(
    'read',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/files/search?${query.toString()}`,
  );
  if (!response.ok) {
    throw new Error(
      `local bridge search failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }
  const body = (await response.json()) as Record<string, unknown>;
  if (!Array.isArray(body.matches)) {
    throw new Error('local bridge search response missing matches.');
  }
  return {
    basePath: typeof body.base_path === 'string' ? body.base_path : input.path,
    query: typeof body.query === 'string' ? body.query : input.query,
    matches: body.matches.flatMap((match) => {
      if (match === null || typeof match !== 'object' || Array.isArray(match))
        return [];
      const candidate = match as Record<string, unknown>;
      if (
        typeof candidate.path !== 'string' ||
        typeof candidate.line !== 'number' ||
        typeof candidate.text !== 'string'
      )
        return [];
      return [
        { path: candidate.path, line: candidate.line, text: candidate.text },
      ];
    }),
    truncated: body.truncated === true,
  };
}

export async function globFilesFromLocalBridge(input: {
  bridgeBaseUrl: string;
  path: string;
  pattern: string;
  limit?: number;
}): Promise<{
  basePath: string;
  pattern: string;
  matches: LocalBridgeGlobMatch[];
}> {
  assertRelativeBridgePath(input.path);
  if (input.pattern.trim().length === 0) {
    throw new Error('Glob pattern must not be empty.');
  }
  if (input.pattern.startsWith('/') || input.pattern.includes('..')) {
    throw new Error(
      'Glob pattern must be relative and stay within bridge root.',
    );
  }

  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  const limit =
    input.limit === undefined
      ? undefined
      : Math.min(Math.max(input.limit, 1), 200);
  const query = new URLSearchParams({
    path: input.path,
    pattern: input.pattern,
  });
  if (limit !== undefined) {
    query.set('limit', String(limit));
  }
  const response = await bridgeFetch(
    'read',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/files/glob?${query.toString()}`,
  );
  if (!response.ok) {
    throw new Error(
      `local bridge glob failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }

  const body = (await response.json()) as Record<string, unknown>;
  const basePath =
    typeof body.base_path === 'string'
      ? body.base_path
      : typeof body.basePath === 'string'
        ? body.basePath
        : input.path;
  const pattern =
    typeof body.pattern === 'string' && body.pattern.length > 0
      ? body.pattern
      : input.pattern;
  if (!Array.isArray(body.matches)) {
    throw new Error('local bridge glob response missing matches.');
  }

  const matches = body.matches.flatMap((match) => {
    if (match === null || typeof match !== 'object' || Array.isArray(match)) {
      return [];
    }
    const candidate = match as Record<string, unknown>;
    if (typeof candidate.path !== 'string' || candidate.path.length === 0) {
      return [];
    }
    const byteLength =
      typeof candidate.byte_length === 'number'
        ? candidate.byte_length
        : typeof candidate.byteLength === 'number'
          ? candidate.byteLength
          : 0;
    return [{ path: candidate.path, byteLength }];
  });

  return { basePath, pattern, matches };
}

export async function readFileFromLocalBridge(input: {
  bridgeBaseUrl: string;
  path: string;
  startLine?: number;
  lineCount?: number;
}): Promise<{
  path: string;
  byteLength: number;
  content: string;
  startLine?: number;
  endLine?: number;
  truncated?: boolean;
}> {
  assertRelativeBridgePath(input.path);
  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  const query = new URLSearchParams({ path: input.path });
  if (input.startLine !== undefined)
    query.set('start_line', String(input.startLine));
  if (input.lineCount !== undefined)
    query.set('line_count', String(input.lineCount));
  const response = await bridgeFetch(
    'read',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/files/read?${query.toString()}`,
  );
  if (!response.ok) {
    throw new Error(
      `local bridge read failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }

  const body = (await response.json()) as Record<string, unknown>;
  if (typeof body.content !== 'string') {
    throw new Error('local bridge read response missing text content.');
  }
  const responsePath =
    typeof body.path === 'string' && body.path.length > 0
      ? body.path
      : input.path;
  const byteLength =
    typeof body.byteLength === 'number'
      ? body.byteLength
      : typeof body.byte_length === 'number'
        ? body.byte_length
        : Buffer.byteLength(body.content, 'utf8');

  return {
    path: responsePath,
    byteLength,
    content: body.content,
    startLine: typeof body.start_line === 'number' ? body.start_line : 1,
    endLine:
      typeof body.end_line === 'number'
        ? body.end_line
        : Math.max(0, body.content.split('\n').length),
    truncated: body.truncated === true,
  };
}

export async function convertPdfToMarkdownFromLocalBridge(input: {
  bridgeBaseUrl: string;
  path: string;
  maxOutputBytes?: number;
}): Promise<{
  path: string;
  byteLength: number;
  pageCount: number;
  markdown: string;
  truncated: boolean;
}> {
  assertRelativeBridgePath(input.path);
  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  const query = new URLSearchParams({ path: input.path });
  if (input.maxOutputBytes !== undefined) {
    query.set('max_output_bytes', String(input.maxOutputBytes));
  }
  const response = await bridgeFetch(
    'read',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/pdf/to-markdown?${query.toString()}`,
  );
  if (!response.ok) {
    throw new Error(
      `local bridge PDF conversion failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }
  const body = (await response.json()) as Record<string, unknown>;
  if (typeof body.markdown !== 'string') {
    throw new Error('local bridge PDF conversion response missing Markdown.');
  }
  return {
    path:
      typeof body.path === 'string' && body.path.length > 0
        ? body.path
        : input.path,
    byteLength:
      typeof body.byte_length === 'number'
        ? body.byte_length
        : Buffer.byteLength(body.markdown, 'utf8'),
    pageCount: typeof body.page_count === 'number' ? body.page_count : 0,
    markdown: body.markdown,
    truncated: body.truncated === true,
  };
}

export async function writeFileToLocalBridge(input: {
  bridgeBaseUrl: string;
  path: string;
  content: string;
}): Promise<{ path: string; byteLength: number }> {
  assertRelativeBridgePath(input.path);
  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  const response = await bridgeFetch(
    'write',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/files/write`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        path: input.path,
        content: input.content,
      }),
    },
  );

  if (!response.ok) {
    throw new Error(
      `local bridge write failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }

  const body = (await response.json()) as Record<string, unknown>;
  const responsePath =
    typeof body.path === 'string' && body.path.length > 0
      ? body.path
      : input.path;
  const byteLength =
    typeof body.byteLength === 'number'
      ? body.byteLength
      : typeof body.byte_length === 'number'
        ? body.byte_length
        : Buffer.byteLength(input.content, 'utf8');

  return { path: responsePath, byteLength };
}

export async function applyPatchOnLocalBridge(input: {
  bridgeBaseUrl: string;
  patch: string;
}): Promise<{
  changes: Array<{
    path: string;
    kind: 'add' | 'update' | 'delete';
    previousContent: string | null;
    newContent: string | null;
  }>;
}> {
  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  const response = await bridgeFetch(
    'write',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/files/apply-patch`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patch: input.patch }),
    },
  );
  if (!response.ok) {
    throw new Error(
      `local bridge apply-patch failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }
  const body = (await response.json()) as Record<string, unknown>;
  if (!Array.isArray(body.changes))
    throw new Error('local bridge patch response missing changes.');
  return {
    changes: body.changes.flatMap((change) => {
      if (
        change === null ||
        typeof change !== 'object' ||
        Array.isArray(change)
      )
        return [];
      const candidate = change as Record<string, unknown>;
      if (
        typeof candidate.path !== 'string' ||
        (candidate.kind !== 'add' &&
          candidate.kind !== 'update' &&
          candidate.kind !== 'delete')
      )
        return [];
      const previousContent =
        candidate.previous_content === null
          ? null
          : typeof candidate.previous_content === 'string'
            ? candidate.previous_content
            : undefined;
      const newContent =
        candidate.new_content === null
          ? null
          : typeof candidate.new_content === 'string'
            ? candidate.new_content
            : undefined;
      if (previousContent === undefined || newContent === undefined) return [];
      return [
        {
          path: candidate.path,
          kind: candidate.kind,
          previousContent,
          newContent,
        },
      ];
    }),
  };
}

export async function runCommandOnLocalBridge(input: {
  bridgeBaseUrl: string;
  command: string;
  workdir?: string;
  timeoutMs?: number;
}): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  workdir: string;
}> {
  const bridgeBaseUrl = normalizeBridgeBaseUrl(input.bridgeBaseUrl);
  if (input.workdir !== undefined) {
    assertRelativeBridgePath(input.workdir);
  }
  const response = await bridgeFetch(
    'exec',
    bridgeBaseUrl,
    `${bridgeBaseUrl}/exec/run`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        command: input.command,
        ...(input.workdir === undefined ? {} : { workdir: input.workdir }),
        ...(input.timeoutMs === undefined
          ? {}
          : { timeout_ms: input.timeoutMs }),
      }),
    },
  );

  if (!response.ok) {
    throw new Error(
      `local bridge exec failed: ${response.status} ${response.statusText} ${await response.text()}`,
    );
  }

  const body = (await response.json()) as Record<string, unknown>;
  if (typeof body.stdout !== 'string' || typeof body.stderr !== 'string') {
    throw new Error('local bridge exec response missing stdout/stderr.');
  }
  const exitCode =
    typeof body.exitCode === 'number'
      ? body.exitCode
      : typeof body.exit_code === 'number'
        ? body.exit_code
        : -1;

  return {
    exitCode,
    stdout: body.stdout,
    stderr: body.stderr,
    truncated: body.truncated === true,
    workdir:
      typeof body.workdir === 'string' && body.workdir.length > 0
        ? body.workdir
        : (input.workdir ?? '.'),
  };
}
