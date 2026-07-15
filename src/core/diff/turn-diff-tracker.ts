import { createTwoFilesPatch } from 'diff';

export type PatchChangeKind = 'add' | 'delete' | 'update';

export type FileUpdateChange = {
  path: string;
  kind: PatchChangeKind;
  diff: string;
};

type TrackedPathState = {
  baseline: string | null;
  current: string;
};

export class TurnDiffTracker {
  private readonly paths = new Map<string, TrackedPathState>();

  recordWrite(input: {
    path: string;
    previousContent: string | null;
    newContent: string;
  }): void {
    const normalizedPath = normalizePath(input.path);
    const existing = this.paths.get(normalizedPath);
    if (existing === undefined) {
      this.paths.set(normalizedPath, {
        baseline: input.previousContent,
        current: input.newContent,
      });
      return;
    }
    this.paths.set(normalizedPath, {
      baseline: existing.baseline,
      current: input.newContent,
    });
  }

  getChanges(): FileUpdateChange[] {
    const changes: FileUpdateChange[] = [];
    for (const [path, state] of [...this.paths.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const kind = changeKind(state.baseline, state.current);
      const diff = fileDiff(path, state.baseline, state.current, kind);
      changes.push({ path, kind, diff });
    }
    return changes;
  }

  getUnifiedDiff(): string | undefined {
    const changes = this.getChanges();
    if (changes.length === 0) {
      return undefined;
    }
    return changes.map((change) => change.diff).join('\n');
  }

  getRevertPlan(): Array<{ path: string; content: string | null }> {
    return [...this.paths.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, state]) => ({
        path,
        content: state.baseline,
      }));
  }

  getOriginalContent(path: string): string | null | undefined {
    const state = this.paths.get(normalizePath(path));
    if (state === undefined) {
      return undefined;
    }
    return state.baseline;
  }

  getCurrentContent(path: string): string | undefined {
    const state = this.paths.get(normalizePath(path));
    if (state === undefined) {
      return undefined;
    }
    return state.current;
  }

  hasChanges(): boolean {
    return this.paths.size > 0;
  }
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

function changeKind(baseline: string | null, current: string): PatchChangeKind {
  if (baseline === null) {
    return 'add';
  }
  if (current.length === 0) {
    return 'delete';
  }
  return 'update';
}

function fileDiff(
  path: string,
  baseline: string | null,
  current: string,
  kind: PatchChangeKind,
): string {
  const gitPath = `a/${path}`;
  const gitPathB = `b/${path}`;
  if (kind === 'add') {
    return createTwoFilesPatch(
      '/dev/null',
      gitPathB,
      '',
      current.endsWith('\n') ? current : `${current}\n`,
      undefined,
      undefined,
      { context: 3 },
    );
  }
  if (kind === 'delete') {
    return createTwoFilesPatch(
      gitPath,
      '/dev/null',
      baseline?.endsWith('\n') ? baseline : `${baseline ?? ''}\n`,
      '',
      undefined,
      undefined,
      { context: 3 },
    );
  }
  const oldText = baseline ?? '';
  const newText = current;
  return createTwoFilesPatch(
    gitPath,
    gitPathB,
    oldText.endsWith('\n') ? oldText : `${oldText}\n`,
    newText.endsWith('\n') ? newText : `${newText}\n`,
    undefined,
    undefined,
    { context: 3 },
  );
}
