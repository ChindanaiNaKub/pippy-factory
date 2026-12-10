import { finding, type Finding } from './findings.js';
import { isTestPath } from './layers.js';
import { codeText, lineOfOffset, matchingBracket, type LexedSource } from './lexer.js';
import { scanImports } from './importStatements.js';
import { isCodeSpecifier, isRelativeSpecifier, resolveSpecifier, type PathAlias } from './resolve.js';

const STUB_COMMENT = /\b(?:TODO|FIXME|HACK|XXX)\b/;
const STUB_CODE = /\bNotImplementedError\b|\bnot implemented\b|\btodo!\(|\bunimplemented!\(/i;
const SECRET_PATTERNS: readonly RegExp[] = [
  /(?:api[_-]?key|secret|token|password|passwd|auth[_-]?key)["']?\s*[:=]\s*["'][^"']{8,}["']/i,
  /\bsk-[A-Za-z0-9]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
const ASSERTION = /\bassert|expect\s*\(|\.toBe\b|\bshould\b|\bt\.(?:equal|deepEqual|true)\b/;

/**
 * Slop that makes a change look finished when it is not: an import of a file
 * that is not there, an error nobody sees, a stub in a runtime path, a secret in
 * source, a test that asserts nothing. Each one is advice by default; the
 * stopping policy decides which of them refuse a change.
 */
export function checkSlop(sources: readonly LexedSource[], aliases: readonly PathAlias[] = []): Finding[] {
  const known = new Set(sources.map((source) => source.path));
  const findings: Finding[] = [];

  for (const source of sources) {
    const test = isTestPath(source.path);
    findings.push(...checkPhantomImports(source, known, aliases));
    if (test) {
      findings.push(...checkTests(source));
      continue;
    }
    findings.push(...checkSwallowedErrors(source));
    findings.push(...checkStubs(source));
    findings.push(...checkSecrets(source));
  }

  return findings;
}

function checkPhantomImports(source: LexedSource, known: ReadonlySet<string>, aliases: readonly PathAlias[]): Finding[] {
  const findings: Finding[] = [];
  for (const statement of scanImports(source)) {
    const aliased = aliases.some((alias) => (alias.exact === true ? statement.specifier === alias.prefix : statement.specifier.startsWith(alias.prefix)));
    if ((!isRelativeSpecifier(statement.specifier) && !aliased) || !isCodeSpecifier(statement.specifier)) continue;
    if (resolveSpecifier(source.path, statement.specifier, known, aliases) !== undefined) continue;
    findings.push(
      finding(
        'integrity/phantom-import',
        source.path,
        statement.line,
        `imports ${statement.specifier}, which is not a file in this project; point it at the real module or delete it.`,
      ),
    );
  }
  return findings;
}

function checkSwallowedErrors(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  const text = codeText(source);

  for (const match of text.matchAll(/\bcatch\s*(?:\([^)]*\))?\s*\{/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = matchingBracket(text, open);
    if (close === -1) continue;
    const body = text.slice(open + 1, close).replace(/\s+/g, '');
    if (body.length > 0) continue;
    findings.push(
      finding(
        'integrity/swallowed-error',
        source.path,
        lineOfOffset(text, match.index ?? 0),
        'catch is empty, so the failure disappears; handle it, rethrow it with context, or let it fail loudly.',
      ),
    );
  }

  if (source.language === 'python') {
    for (let index = 0; index < source.lines.length; index += 1) {
      const line = source.lines[index];
      if (line === undefined || !/^\s*except\b.*:\s*$/.test(line.code)) continue;
      const next = source.lines.slice(index + 1).find((candidate) => candidate.code.trim().length > 0);
      if (next === undefined || next.code.trim() !== 'pass') continue;
      findings.push(
        finding(
          'integrity/swallowed-error',
          source.path,
          line.number,
          'except swallows the error with pass; handle it or let it fail loudly.',
        ),
      );
    }
  }

  return findings;
}

function checkStubs(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  for (const line of source.lines) {
    if (STUB_COMMENT.test(line.comment)) {
      findings.push(
        finding(
          'integrity/stub',
          source.path,
          line.number,
          'unfinished work marker in runtime code; finish it, or move the note to an issue and delete the marker.',
        ),
      );
      continue;
    }
    if (STUB_CODE.test(line.code)) {
      findings.push(
        finding(
          'integrity/stub',
          source.path,
          line.number,
          'stub left in a runtime path; implement it or make the missing case impossible.',
        ),
      );
    }
  }
  return findings;
}

function checkSecrets(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  for (const line of source.lines) {
    if (!SECRET_PATTERNS.some((pattern) => pattern.test(line.raw))) continue;
    findings.push(
      finding(
        'integrity/secret',
        source.path,
        line.number,
        'a credential is written in source; read it from the environment or a secret store and revoke this value.',
      ),
    );
  }
  return findings;
}

function checkTests(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  const text = codeText(source);

  // A leading dot is a method call such as `pattern.test(text)`, never a test declaration.
  for (const match of text.matchAll(/(?<![.\w$])(it|test)\s*((?:\.\w+)*)\s*\(/g)) {
    const start = match.index ?? 0;
    if (modifierSegments(match[2] ?? '').some(isFocus)) {
      findings.push(focusedFinding(source.path, text, start));
    }

    const call = lastCall(text, start + match[0].length - 1);
    if (call === undefined) continue;
    const body = text.slice(call.open + 1, call.close);
    if (ASSERTION.test(body)) continue;
    findings.push(
      finding(
        'test/hollow',
        source.path,
        lineOfOffset(text, start),
        'this test asserts nothing, so it passes whatever the code does; assert the outcome the brief promised.',
      ),
    );
  }

  for (const match of text.matchAll(/\bdescribe\s*((?:\.\w+)+)\s*\(/g)) {
    if (!modifierSegments(match[1] ?? '').some(isFocus)) continue;
    findings.push(focusedFinding(source.path, text, match.index ?? 0));
  }

  return findings;
}

/** `it.skip.each` and `test.only` both leave the suite incomplete, so every modifier is read. */
function modifierSegments(modifiers: string): string[] {
  return modifiers.split('.').filter((segment) => segment.length > 0);
}

function isFocus(segment: string): boolean {
  return segment === 'only' || segment === 'skip';
}

function focusedFinding(path: string, text: string, start: number): Finding {
  return finding(
    'test/focused',
    path,
    lineOfOffset(text, start),
    'only or skip is left on a test, so the rest of the suite is not running; remove it.',
  );
}

/**
 * A parameterized test is called twice - once with its table, once with the test
 * itself - so the assertion lives in the last call of the statement, not the first.
 */
function lastCall(text: string, open: number): { open: number; close: number } | undefined {
  const close = matchingBracket(text, open);
  if (close === -1) return undefined;
  let current = { open, close };
  for (;;) {
    let index = current.close + 1;
    while (index < text.length && /\s/.test(text[index] ?? '')) index += 1;
    if (text[index] !== '(') return current;
    const next = matchingBracket(text, index);
    if (next === -1) return current;
    current = { open: index, close: next };
  }
}
