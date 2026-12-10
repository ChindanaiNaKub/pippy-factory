import type { DiffScope } from './diff.js';
import { finding, type Finding } from './findings.js';
import { scanImports } from './importStatements.js';
import { isCodeFile } from './imports.js';
import { isTestPath } from './layers.js';
import { codeText, lineOfOffset, matchingBracket, type LexedSource } from './lexer.js';
import { isCodeSpecifier, resolveSpecifier, type PathAlias } from './resolve.js';

/** Forty lines is about one screen of one job; past it the steps inside a function have to be named. */
const FUNCTION_LIMIT = 40;
/** Three hundred lines is past what a reader can take in as one file with one shape. */
const FILE_LIMIT = 300;
/** Six lines copied is a step being kept in step by hand; below that a repeat is still cheap to fix in both places. */
const REPEATED_BLOCK = 6;
/** More than five importing files makes one module a hub the others all lean on. */
const HUB_IMPORTER_LIMIT = 5;
/** 0, 1, 2 and -1 read as counts, signs and indexes without a name; anything larger asks what it stands for. */
const PLAIN_NUMBERS = new Set([0, 1, 2, -1]);

/**
 * Debt that accumulates quietly: size, duplication, unnamed numbers, hubs and
 * untested changes. Every one warns and never blocks, because each is a cost a
 * person may reasonably accept for now; the advice names the cost and asks.
 */
export function checkDebt(
  sources: readonly LexedSource[],
  aliases: readonly PathAlias[] = [],
  changed?: DiffScope,
): Finding[] {
  const findings: Finding[] = [];
  for (const source of sources) {
    findings.push(...checkFileLength(source));
    findings.push(...checkFunctionLength(source));
    if (!isTestPath(source.path)) findings.push(...checkMagicNumbers(source));
  }
  findings.push(...checkRepeatedBlocks(sources));
  findings.push(...checkHubModules(sources, aliases));
  if (changed !== undefined) findings.push(...checkChangedModules(sources, aliases, changed));
  return findings;
}

function checkFileLength(source: LexedSource): Finding[] {
  if (!isCodeFile(source.path) || source.lines.length <= FILE_LIMIT) return [];
  return [
    finding(
      'debt/file-length',
      source.path,
      FILE_LIMIT + 1,
      `this file is ${source.lines.length} lines, over the ${FILE_LIMIT} a reader can take in at once; split it by the job each part carries.`,
    ),
  ];
}

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'typeof', 'new', 'delete', 'await', 'yield', 'in', 'of']);

function checkFunctionLength(source: LexedSource): Finding[] {
  if (source.language === 'python') return checkPythonFunctions(source);
  if (!isCodeFile(source.path)) return [];
  const findings: Finding[] = [];
  const text = codeText(source);
  const seen = new Set<string>();

  const report = (name: string, start: number, bodyOpen: number): void => {
    if (KEYWORDS.has(name)) return;
    const key = `${name}@${start}`;
    if (seen.has(key)) return;
    seen.add(key);
    const close = matchingBracket(text, bodyOpen);
    if (close === -1) return;
    const span = lineOfOffset(text, close) - lineOfOffset(text, start) + 1;
    if (span <= FUNCTION_LIMIT) return;
    findings.push(
      finding(
        'debt/function-length',
        source.path,
        lineOfOffset(text, start),
        `${name} spans ${span} lines, over the ${FUNCTION_LIMIT} that read as one job; split it into named steps.`,
      ),
    );
  };

  for (const match of text.matchAll(/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (match[1] === undefined) continue;
    const bodyOpen = text.indexOf('{', (match.index ?? 0) + match[0].length);
    if (bodyOpen !== -1) report(match[1], match.index ?? 0, bodyOpen);
  }
  for (const match of text.matchAll(/\b(?:func|fn)\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)\s*[<(]/g)) {
    if (match[1] === undefined) continue;
    const bodyOpen = text.indexOf('{', (match.index ?? 0) + match[0].length);
    if (bodyOpen !== -1) report(match[1], match.index ?? 0, bodyOpen);
  }
  for (const match of text.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>\s*\{/g)) {
    if (match[1] === undefined) continue;
    report(match[1], match.index ?? 0, (match.index ?? 0) + match[0].length - 1);
  }
  for (const match of text.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?function\s*(?:[A-Za-z_$][\w$]*)?\s*\(/g)) {
    if (match[1] === undefined) continue;
    const bodyOpen = text.indexOf('{', (match.index ?? 0) + match[0].length);
    if (bodyOpen !== -1) report(match[1], match.index ?? 0, bodyOpen);
  }
  for (const match of text.matchAll(/(?:^|\n)[ \t]*(?:(?:public|private|protected|static|async|get|set|\*)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{;]*)?\{/g)) {
    if (match[1] === undefined) continue;
    report(match[1], (match.index ?? 0) + match[0].indexOf(match[1]), (match.index ?? 0) + match[0].length - 1);
  }

  return findings;
}

/** Python has no braces: a function ends at the last line indented past its `def`. */
function checkPythonFunctions(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  for (const [index, line] of source.lines.entries()) {
    const match = /^\s*(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/.exec(line.code);
    if (match?.[1] === undefined) continue;
    let end = index;
    for (let next = index + 1; next < source.lines.length; next += 1) {
      const candidate = source.lines[next];
      if (candidate === undefined || candidate.raw.trim().length === 0) continue;
      if (candidate.indent <= line.indent) break;
      end = next;
    }
    const span = (source.lines[end]?.number ?? line.number) - line.number + 1;
    if (span <= FUNCTION_LIMIT) continue;
    findings.push(
      finding(
        'debt/function-length',
        source.path,
        line.number,
        `${match[1]} spans ${span} lines, over the ${FUNCTION_LIMIT} that read as one job; split it into named steps.`,
      ),
    );
  }
  return findings;
}

/**
 * A six-line window seen before, in this file or another. Windows made only of
 * imports or closing punctuation repeat by necessity, not by copy-paste, so
 * they are left alone; a repeat is consumed whole so its shifted copies do
 * not report six more times.
 */
function checkRepeatedBlocks(sources: readonly LexedSource[]): Finding[] {
  const findings: Finding[] = [];
  const firstSeen = new Map<string, { path: string; line: number }>();
  for (const source of sources) {
    if (!isCodeFile(source.path)) continue;
    const lines = source.lines.map((line) => line.code.trim());
    for (let start = 0; start + REPEATED_BLOCK <= lines.length; start += 1) {
      const block = lines.slice(start, start + REPEATED_BLOCK);
      if (block.some((entry) => entry.length === 0)) continue;
      if (block.every((entry) => /^(?:import|export\b.*\bfrom\b)/.test(entry))) continue;
      if (block.every((entry) => /^[})\];,.:]+$/.test(entry))) continue;
      if (block.filter((entry) => entry.length >= 3).length < 4) continue;
      const key = block.join('\n');
      const first = firstSeen.get(key);
      if (first === undefined) {
        firstSeen.set(key, { path: source.path, line: start + 1 });
        continue;
      }
      findings.push(
        finding(
          'debt/repeated-block',
          source.path,
          start + 1,
          `these ${REPEATED_BLOCK} lines repeat the block at ${first.path}:${first.line}; extract them into one named helper so both copies stay in step.`,
        ),
      );
      start += REPEATED_BLOCK - 1;
    }
  }
  return findings;
}

const NUMBER = /(?<![\w$.])-?(?:0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
/**
 * A number already assigned to a name carries that name beside it, so the
 * reader can question the name; a number used inline in an expression has
 * nothing beside it at all.
 */
function isNamedValue(code: string, index: number): boolean {
  const prefix = code.slice(0, index);
  return /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?\s*[:=]\s*[^=]*$/.test(prefix) && !/(?:==|!=|<=|>=)\s*[^=]*$/.test(prefix);
}

/** One finding per line, at the first inline number that needs a name; tests are skipped because expected values are the point there. */
function checkMagicNumbers(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  for (const line of source.lines) {
    if (/^\s*(?:import|export)\b.*\bfrom\b/.test(line.code.trim())) continue;
    for (const match of line.code.matchAll(NUMBER)) {
      const raw = match[0];
      const value = /^[-]?0[xX]/.test(raw) ? Number.parseInt(raw.replace('_', ''), 16) : Number(raw.replace(/_/g, ''));
      if (PLAIN_NUMBERS.has(value)) continue;
      if (isNamedValue(line.code, match.index ?? 0)) continue;
      findings.push(
        finding(
          'debt/magic-number',
          source.path,
          line.number,
          `${raw} is a bare number with no name saying what it stands for; name it where its meaning lives.`,
        ),
      );
      break;
    }
  }
  return findings;
}

/**
 * A module imported by more than five production files. Barrel `index` modules
 * exist to be imported, so they are exempt, and test importers do not make a
 * hub because tests are meant to reach everything.
 */
function checkHubModules(sources: readonly LexedSource[], aliases: readonly PathAlias[]): Finding[] {
  const known = new Set(sources.map((source) => source.path));
  const importers = new Map<string, Set<string>>();
  for (const source of sources) {
    if (isTestPath(source.path)) continue;
    for (const statement of scanImports(source)) {
      if (!isCodeSpecifier(statement.specifier)) continue;
      const target = resolveSpecifier(source.path, statement.specifier, known, aliases);
      if (target === undefined || target === source.path) continue;
      const into = importers.get(target) ?? new Set<string>();
      into.add(source.path);
      importers.set(target, into);
    }
  }
  const findings: Finding[] = [];
  for (const [target, from] of importers) {
    if (from.size <= HUB_IMPORTER_LIMIT) continue;
    if (stemOf(target) === 'index') continue;
    findings.push(
      finding(
        'debt/hub-module',
        target,
        1,
        `${from.size} files import this module, so one change here can break them all; split it so each takes only the part it uses.`,
      ),
    );
  }
  return findings;
}

/** Entrypoints and barrels are wired up by hand rather than unit-tested beside, so a missing test beside them is expected. */
const ENTRY_STEMS = new Set(['index', 'main', '__init__', 'mod']);

/**
 * The change itself, in diff scope: a module this change touched with no test
 * file of the same stem anywhere in the project, and no test importing it.
 * Only diff scans pass a scope, so a whole-project scan never nags per file.
 */
function checkChangedModules(
  sources: readonly LexedSource[],
  aliases: readonly PathAlias[],
  changed: DiffScope,
): Finding[] {
  const known = new Set(sources.map((source) => source.path));
  const testStems = new Set<string>();
  const covered = new Set<string>();
  for (const source of sources) {
    if (!isTestPath(source.path)) continue;
    testStems.add(stemOf(source.path));
    for (const statement of scanImports(source)) {
      const target = resolveSpecifier(source.path, statement.specifier, known, aliases);
      if (target !== undefined) covered.add(target);
    }
  }
  const byPath = new Map(sources.map((source) => [source.path, source]));
  const findings: Finding[] = [];
  for (const [path, lines] of changed.changed) {
    const source = byPath.get(path);
    if (source === undefined || !isCodeFile(path) || isTestPath(path)) continue;
    if (path.endsWith('.d.ts') || ENTRY_STEMS.has(stemOf(path))) continue;
    if (covered.has(path) || testStems.has(stemOf(path))) continue;
    const where = lines.size > 0 ? Math.min(...lines) : 1;
    findings.push(
      finding(
        'debt/untested-module',
        path,
        where,
        'this changed module has no test beside it, so a break here fails nothing; add a test naming its behaviour or say what covers it.',
      ),
    );
  }
  return findings;
}

/** `pricing.test.ts`, `test_pricing.py` and `pricing_test.go` all name the module `pricing`. */
function stemOf(path: string): string {
  const base = path.split('/').at(-1) ?? path;
  const withoutExtension = base.replace(/\.[^/.]+$/, '');
  return withoutExtension
    .replace(/\.(?:test|spec)$/, '')
    .replace(/^test_/, '')
    .replace(/_test$/, '');
}
