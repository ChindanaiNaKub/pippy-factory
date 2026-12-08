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
  for (const line of source.lines) {
    statements.push(...importsOnLine(source.language, line, state));
  }
  return statements;
}

function importsOnLine(
  language: LexedSource['language'],
  line: LexedLine,
  state: { inGoBlock: boolean },
): ImportStatement[] {
  if (language === 'typescript' || language === 'javascript') return typescriptImports(line);
  if (language === 'python') return pythonImports(line);
  if (language === 'go') return goImports(line, state);
  if (language === 'rust') return rustImports(line);
  return [];
}

function typescriptImports(line: LexedLine): ImportStatement[] {
  const code = line.code.trim();
  const isStatic = /^import\b/.test(code) || /^export\s+(type\s+)?(\*|\{)/.test(code);
  const isDynamic = /\brequire\s*\(/.test(code) || /(^|[^.\w])import\s*\(/.test(code);
  if (!isStatic && !isDynamic) return [];
  const specifier = line.strings.find((value) => value.trim().length > 0);
  return specifier === undefined ? [] : [{ specifier, line: line.number }];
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
