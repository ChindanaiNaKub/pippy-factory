/**
 * The lines a change touched, so a sensor reports what this edit introduced
 * rather than everything the repository already held. Parsing git's unified
 * diff keeps the scan free of git plumbing knowledge: the shell runs git, the
 * core reads its text.
 */
export interface DiffScope {
  readonly changed: ReadonlyMap<string, ReadonlySet<number>>;
}

export interface DiffLine {
  /** The line in the file as it now stands; a removed line sits where the deletion happened. */
  readonly line: number;
  readonly text: string;
}

export interface DiffFile {
  readonly path: string;
  readonly status: 'added' | 'modified' | 'deleted';
  readonly added: readonly DiffLine[];
  readonly removed: readonly DiffLine[];
}

/**
 * Every file a diff touches, with the text of each line it added or removed.
 * A deletion has no line in the new file, so it is located where it used to sit.
 */
export function parseDiffEdits(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let current: { path: string | undefined; oldPath: string | undefined; status: DiffFile['status']; added: DiffLine[]; removed: DiffLine[] } | undefined;
  let cursor = 0;
  let inHunk = false;

  const finish = (): void => {
    if (current !== undefined) {
      // A deleted file has no path on its `+++` line, so its old path names it.
      const path = current.path ?? current.oldPath;
      if (path !== undefined) files.push({ path, status: current.status, added: current.added, removed: current.removed });
    }
    current = undefined;
  };

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git')) {
      finish();
      current = { path: undefined, oldPath: undefined, status: 'modified', added: [], removed: [] };
      inHunk = false;
      continue;
    }
    if (current === undefined) continue;

    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk !== null) {
      cursor = Number(hunk[1]);
      inHunk = true;
      continue;
    }

    // Only outside a hunk are these file headers: a removed line `-- x` and an added
    // line `++ x` are rendered as `--- x` and `+++ x` too, and must stay content.
    if (!inHunk && line.startsWith('--- ')) {
      current.oldPath = diffPath(line.slice(4));
      current.status = current.oldPath === undefined ? 'added' : 'modified';
      continue;
    }
    if (!inHunk && line.startsWith('+++ ')) {
      const path = diffPath(line.slice(4));
      if (path === undefined) {
        current.status = 'deleted';
      } else {
        current.path = path;
      }
      continue;
    }
    if (!inHunk || current.path === undefined) continue;

    if (line.startsWith('+')) {
      current.added.push({ line: cursor, text: line.slice(1) });
      cursor += 1;
      continue;
    }
    if (line.startsWith('-')) {
      current.removed.push({ line: cursor, text: line.slice(1) });
      continue;
    }
    if (line.startsWith('\\')) continue;
    cursor += 1;
  }

  finish();
  return files;
}

/** The lines a change added, which is what a diff-scoped sensor reports on. */
export function parseUnifiedDiff(text: string): DiffScope {
  const changed = new Map<string, Set<number>>();
  for (const file of parseDiffEdits(text)) {
    if (file.status === 'deleted') continue;
    const lines = new Set(file.added.map((entry) => entry.line));
    if (lines.size > 0) changed.set(file.path, lines);
  }
  return { changed };
}

export function wholeFiles(paths: readonly { path: string; lines: number }[]): DiffScope {
  const changed = new Map<string, Set<number>>();
  for (const entry of paths) {
    const lines = new Set<number>();
    for (let line = 1; line <= entry.lines; line += 1) lines.add(line);
    changed.set(entry.path, lines);
  }
  return { changed };
}

export function mergeScopes(...scopes: readonly DiffScope[]): DiffScope {
  const changed = new Map<string, Set<number>>();
  for (const scope of scopes) {
    for (const [path, lines] of scope.changed) {
      const into = changed.get(path) ?? new Set<number>();
      for (const line of lines) into.add(line);
      changed.set(path, into);
    }
  }
  return { changed };
}

export function withinScope<T extends { path: string; line: number }>(items: readonly T[], scope: DiffScope): T[] {
  return items.filter((item) => scope.changed.get(item.path)?.has(item.line) ?? false);
}

function diffPath(raw: string): string | undefined {
  let value = raw.split('\t')[0]?.trim() ?? '';
  if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).replace(/\\(.)/g, '$1');
  if (value === '/dev/null' || value.length === 0) return undefined;
  return value.replace(/^[ab]\//, '');
}
