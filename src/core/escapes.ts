import { finding, type Finding } from './findings.js';
import { isTestPath } from './layers.js';
import { codeText, lineOfOffset, matchingBracket, type LexedSource } from './lexer.js';

/**
 * A suppressed type error is a claim the compiler was never allowed to check.
 * The factory blocks the three ways a TypeScript or Python file can silence it,
 * and warns where a switch can silently miss a new state.
 */
export function checkEscapes(sources: readonly LexedSource[]): Finding[] {
  const findings: Finding[] = [];

  for (const source of sources) {
    if (isTestPath(source.path)) continue;

    for (const line of source.lines) {
      if (/\bas\s+any\b/.test(line.code)) {
        findings.push(
          finding('escape/as-any', source.path, line.number, 'casts to any, so the compiler cannot check this value; type it or narrow it.'),
        );
      }
      if (/@ts-ignore|@ts-expect-error|@ts-nocheck/.test(line.comment)) {
        findings.push(
          finding('escape/ts-ignore', source.path, line.number, 'suppresses a compiler error; fix the type instead of ignoring it.'),
        );
      }
      if (source.language === 'python' && /#\s*(?:type|pyright):\s*ignore/.test(line.comment)) {
        findings.push(
          finding('escape/type-ignore', source.path, line.number, 'suppresses a type checker error; annotate or narrow the value instead.'),
        );
      }
    }

    findings.push(...checkSwitches(source));
  }

  return findings;
}

function checkSwitches(source: LexedSource): Finding[] {
  const text = codeText(source);
  const findings: Finding[] = [];
  const pattern = /\bswitch\s*\(/g;
  for (const match of text.matchAll(pattern)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const conditionEnd = matchingBracket(text, open);
    if (conditionEnd === -1) continue;
    const bodyOpen = text.indexOf('{', conditionEnd);
    if (bodyOpen === -1) continue;
    const bodyClose = matchingBracket(text, bodyOpen);
    if (bodyClose === -1) continue;
    const body = text.slice(bodyOpen, bodyClose);
    if (/\bdefault\s*:/.test(body)) continue;
    if (/\bassertNever\b|:\s*never\b/.test(body)) continue;
    findings.push(
      finding(
        'escape/non-exhaustive-switch',
        source.path,
        lineOfOffset(text, match.index ?? 0),
        'switch has no default and no never check, so a new value falls through silently; add a default that throws an unreachable error.',
      ),
    );
  }
  return findings;
}
