import { languageOf, type Language } from './imports.js';

/**
 * One line, read three ways. `code` has comment and string contents blanked so a
 * rule pattern can only match code; `comment` and `strings` keep the parts rules
 * need to read (stubs live in comments, secrets in strings); `depth` is the block
 * depth the line starts in, which is what "nested too deep" is measured on.
 */
export interface LexedLine {
  readonly number: number;
  readonly raw: string;
  readonly code: string;
  readonly comment: string;
  readonly strings: readonly string[];
  readonly depth: number;
  /** Enclosing conditional and loop blocks only: a function body and an object literal add none. */
  readonly controlDepth: number;
  readonly indent: number;
}

export interface LexedSource {
  readonly path: string;
  readonly language: Language;
  readonly lines: readonly LexedLine[];
}

type Mode = 'code' | 'line-comment' | 'block-comment' | 'single' | 'double' | 'template' | 'triple' | 'regex';

/**
 * Quotes and line comments end at the line break. A backtick string (a template
 * literal, or a Go raw string) spans lines, so it stays open until its closing
 * backtick or the rest of the file would be read as code.
 */
const LINE_END_MODES = new Set<Mode>(['line-comment', 'regex', 'single', 'double']);

/**
 * A regex literal may hold `//`, which would otherwise open a comment. It starts
 * where an expression can start; after a value it is division, so reading the
 * previous code character is enough to tell the two apart.
 */
const REGEX_START = new Set(['(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '*', '%', '<', '>', '~', '^']);

export function lexSource(path: string, content: string): LexedSource {
  const language = languageOf(path);
  const python = language === 'python';
  const text = content.replace(/\r\n?/g, '\n');
  const lines: LexedLine[] = [];

  let mode: Mode = 'code';
  let triple = '';
  let depth = 0;
  let lineStartDepth = 0;
  let controlDepth = 0;
  let lineStartControl = 0;
  const blocks: boolean[] = [];
  let raw = '';
  let code = '';
  let comment = '';
  let strings: string[] = [];
  let buffer = '';

  const finish = (): void => {
    lines.push({
      number: lines.length + 1,
      raw,
      code,
      comment,
      strings,
      depth: lineStartDepth,
      controlDepth: lineStartControl,
      indent: indentOf(raw),
    });
    raw = '';
    code = '';
    comment = '';
    strings = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    const next = text[index + 1];

    if (char === '\n') {
      finish();
      if (LINE_END_MODES.has(mode)) mode = 'code';
      lineStartDepth = depth;
      lineStartControl = controlDepth;
      continue;
    }

    raw += char;

    if (mode === 'line-comment') {
      comment += char;
      code += ' ';
      continue;
    }
    if (mode === 'block-comment') {
      comment += char;
      code += ' ';
      if (char === '*' && next === '/') {
        raw += '/';
        comment += '/';
        code += ' ';
        index += 1;
        mode = 'code';
      }
      continue;
    }
    if (mode === 'regex') {
      code += ' ';
      if (char === '\\') {
        raw += next ?? '';
        code += ' ';
        index += 1;
        continue;
      }
      if (char === '/') mode = 'code';
      continue;
    }
    if (mode === 'triple') {
      code += ' ';
      if (char === triple && text[index + 1] === triple && text[index + 2] === triple) {
        const rest = triple + triple;
        raw += rest;
        code += '  ';
        index += 2;
        mode = 'code';
        strings = [...strings, buffer];
        buffer = '';
      } else {
        buffer += char;
      }
      continue;
    }
    if (mode === 'single' || mode === 'double' || mode === 'template') {
      const closing = mode === 'single' ? "'" : mode === 'double' ? '"' : '`';
      if (char === '\\' && mode !== 'template') {
        raw += next ?? '';
        code += ' ';
        buffer += next ?? '';
        index += 1;
        continue;
      }
      if (char === closing) {
        code += char;
        strings = [...strings, buffer];
        buffer = '';
        mode = 'code';
        continue;
      }
      code += ' ';
      buffer += char;
      continue;
    }

    // mode === 'code'
    if (python) {
      if (char === '#') {
        comment += char;
        code += ' ';
        mode = 'line-comment';
        continue;
      }
      if (char === "'" || char === '"') {
        const run = char.repeat(3);
        if (text.startsWith(run, index)) {
          raw += char.repeat(2);
          code += '   ';
          buffer = '';
          triple = run;
          index += 2;
          mode = 'triple';
          continue;
        }
        mode = char === "'" ? ('single' as Mode) : ('double' as Mode);
        code += char;
        continue;
      }
      code += char;
      continue;
    }

    if (char === '/' && next === '/') {
      raw += '/';
      code += '  ';
      comment += '//';
      index += 1;
      mode = 'line-comment';
      continue;
    }
    if (char === '/' && next === '*') {
      raw += '*';
      code += '  ';
      index += 1;
      mode = 'block-comment';
      continue;
    }
    if (char === '/' && startsRegex(code)) {
      code += ' ';
      mode = 'regex';
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      mode = char === '"' ? 'double' : char === '`' ? 'template' : 'single';
      code += char;
      buffer = '';
      continue;
    }
    if (char === '{') {
      depth += 1;
      const control = isControlBlock(code);
      blocks.push(control);
      if (control) controlDepth += 1;
    }
    if (char === '}') {
      depth -= 1;
      if (blocks.pop() === true) controlDepth -= 1;
    }
    code += char;
  }

  if (raw.length > 0 || lines.length === 0) finish();

  if (python) {
    return { path, language, lines: withIndentDepth(lines) };
  }
  return { path, language, lines };
}

function indentOf(raw: string): number {
  let indent = 0;
  for (const char of raw) {
    if (char === ' ') indent += 1;
    else if (char === '\t') indent += 4;
    else break;
  }
  return indent;
}

/** Python has no braces: a block is one indentation step, so the step is measured from the file. */
function withIndentDepth(lines: readonly LexedLine[]): LexedLine[] {
  const indents = lines.filter((line) => line.raw.trim().length > 0).map((line) => line.indent);
  const unit = indents.reduce((smallest, indent) => (indent > 0 && indent < smallest ? indent : smallest), 4);
  return lines.map((line) => {
    const depth = line.raw.trim().length === 0 ? line.depth : Math.round(line.indent / Math.max(unit, 1));
    return { ...line, depth, controlDepth: Math.max(depth - 1, 0) };
  });
}

/** Reads the text before `{` to tell a control block from a function body or a literal. */
function isControlBlock(code: string): boolean {
  const segment = code.slice(Math.max(code.lastIndexOf('{'), code.lastIndexOf('}'), code.lastIndexOf(';')) + 1);
  return /\b(if|for|while|switch|catch|do|else|try|finally)\b/.test(segment);
}

function startsRegex(code: string): boolean {
  const trimmed = code.trimEnd();
  if (trimmed.length === 0) return true;
  const last = trimmed[trimmed.length - 1] as string;
  if (REGEX_START.has(last)) return true;
  return /\b(return|typeof|case|in|of)$/.test(trimmed);
}

/** The file's code with comments and string contents blanked, line breaks kept. */
export function codeText(source: LexedSource): string {
  return source.lines.map((line) => line.code).join('\n');
}

export function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text[index] === '\n') line += 1;
  }
  return line;
}

export function lineOffset(text: string, line: number): number {
  let current = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (current === line) return index;
    if (text[index] === '\n') current += 1;
  }
  return text.length;
}

/** Index of the bracket that closes the one at `open`, or -1 when the text ends first. */
export function matchingBracket(text: string, open: number): number {
  const opener = text[open];
  const closer = opener === '(' ? ')' : opener === '{' ? '}' : opener === '[' ? ']' : '';
  if (closer === '') return -1;
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === opener) depth += 1;
    else if (text[index] === closer) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}
