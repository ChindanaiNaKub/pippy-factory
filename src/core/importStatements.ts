import type { LexedLine, LexedSource } from './lexer.js';

export interface ImportStatement {
  /** The module path exactly as written: `./core/state.js`, `node:fs` or `app.domain`. */
  readonly specifier: string;
  readonly line: number;
}

/**
 * Import specifiers with the line they sit on. The body of a statement must look
 * like code, so a specifier quoted inside a comment or a string is never an
 * import; the specifier itself is read from the string the lexer already found.
 */
export function scanImports(source: LexedSource): ImportStatement[] {
  const state = { inGoBlock: false };
  const statements: ImportStatement[] = [];
  for (let index = 0; index < source.lines.length; index += 1) {
    const line = source.lines[index] as LexedLine;
    if (source.language === 'typescript' || source.language === 'javascript') {
      const statement = typescriptStatement(source.lines, index);
      statements.push(...statement.found);
      index = statement.next;
      continue;
    }
    statements.push(...importsOnLine(source.language, line, state));
  }
  return statements;
}

function importsOnLine(
  language: LexedSource['language'],
  line: LexedLine,
  state: { inGoBlock: boolean },
): ImportStatement[] {
  if (language === 'python') return pythonImports(line);
  if (language === 'go') return goImports(line, state);
  if (language === 'rust') return rustImports(line);
  return [];
}

/** One import statement, gathered across the lines a formatter split it over. */
function typescriptStatement(lines: readonly LexedLine[], start: number): { found: ImportStatement[]; next: number } {
  const line = lines[start] as LexedLine;
  const code = line.code.trim();
  const isStatic = /^import\b/.test(code) || /^export\s+(type\s+)?(\*|\{)/.test(code);
  const isDynamic = /\brequire\s*\(/.test(code) || /(^|[^.\w])import\s*\(/.test(code);
  if (!isStatic && !isDynamic) return { found: [], next: start };
  for (let index = start; index < Math.min(start + 10, lines.length); index += 1) {
    const current = lines[index] as LexedLine;
    const specifier = current.strings.find((value) => value.trim().length > 0);
    if (specifier !== undefined) return { found: [{ specifier, line: line.number }], next: index };
    if (current.code.includes(';')) break;
  }
  return { found: [], next: start };
}

function pythonImports(line: LexedLine): ImportStatement[] {
  const code = line.code.trim();
  const from = /^from\s+(\.*[\w.]*)\s+import\b/.exec(code);
  if (from !== null && from[1] !== undefined) return [{ specifier: from[1], line: line.number }];

  const direct = /^import\s+(.+)$/.exec(code);
  if (direct?.[1] === undefined) return [];
  return direct[1]
    .split(',')
    .map((part) => part.trim().split(/\s+as\s+/)[0]?.trim() ?? '')
    .filter((name) => name.length > 0)
    .map((specifier) => ({ specifier, line: line.number }));
}

function goImports(line: LexedLine, state: { inGoBlock: boolean }): ImportStatement[] {
  const code = line.code.trim();
  if (/^import\s*\($/.test(code)) {
    state.inGoBlock = true;
    return [];
  }
  if (!state.inGoBlock) {
    return /^import\b/.test(code)
      ? line.strings.map((specifier) => ({ specifier, line: line.number }))
      : [];
  }
  if (/^\)/.test(code)) {
    state.inGoBlock = false;
    return [];
  }
  return line.strings.map((specifier) => ({ specifier, line: line.number }));
}

function rustImports(line: LexedLine): ImportStatement[] {
  const use = /^(?:pub\s+)?use\s+([\w:]+)/.exec(line.code.trim());
  return use?.[1] === undefined ? [] : [{ specifier: use[1], line: line.number }];
}
