/**
 * The lines a change touched, so a sensor reports what this edit introduced
 * rather than everything the repository already held. Parsing git's unified
 * diff keeps the scan free of git plumbing knowledge: the shell runs git, the
 * core reads its text.
 */
export interface DiffScope {
  readonly changed: ReadonlyMap<string, ReadonlySet<number>>;
}

export function parseUnifiedDiff(text: string): DiffScope {
  const changed = new Map<string, Set<number>>();
  let currentPath: string | undefined;
  let cursor = 0;
  let inHunk = false;

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git') || line.startsWith('+++ ')) {
      currentPath = line.startsWith('+++ ') ? diffPath(line.slice(4)) : undefined;
      inHunk = false;
      continue;
    }
    if (line.startsWith('--- ')) continue;

    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk !== null) {
      cursor = Number(hunk[1]);
      inHunk = true;
      continue;
    }

    if (!inHunk || currentPath === undefined) continue;
    if (line.startsWith('+')) {
      const lines = changed.get(currentPath) ?? new Set<number>();
      lines.add(cursor);
      changed.set(currentPath, lines);
      cursor += 1;
      continue;
    }
    if (line.startsWith('-') || line.startsWith('\\')) continue;
    cursor += 1;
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
