import { finding, type Finding } from './findings.js';
import { codeText, lineOfOffset, matchingBracket, type LexedSource } from './lexer.js';

/** A reader holds about four things at once, so a fifth nested block is where the shape stops being visible. */
const NESTING_LIMIT = 4;
/** Four tests joined by and/or have to be re-read to be understood; three still read in one pass. */
const COMPOUND_LIMIT = 4;
/** A class three levels deep is already a decision made in a place far from its use. */
const INHERITANCE_LIMIT = 2;

/**
 * Extraneous cognitive load: shapes that make a correct file expensive to read.
 * These warn and never block - a deep nest is a cost, not a defect - so style
 * never stalls an agent while the reader still sees where the cost is.
 */
export function checkCognitive(sources: readonly LexedSource[]): Finding[] {
  const findings: Finding[] = [];
  for (const source of sources) {
    findings.push(...checkNesting(source));
    findings.push(...checkCompoundConditions(source));
    findings.push(...checkWrappers(source));
  }
  findings.push(...checkInheritance(sources));
  return findings;
}

function checkNesting(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  for (const line of source.lines) {
    if (line.controlDepth < NESTING_LIMIT) continue;
    const code = line.code.trim();
    if (code.length === 0 || /^[})\]]/.test(code)) continue;
    findings.push(
      finding(
        'cognition/nesting',
        source.path,
        line.number,
        `this line sits inside ${line.controlDepth} nested conditions or loops; return early or extract a named step so it reads in one pass.`,
      ),
    );
  }
  return findings;
}

function checkCompoundConditions(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  const text = codeText(source);

  for (const match of text.matchAll(/\b(?:if|while)\s*\(/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = matchingBracket(text, open);
    if (close === -1) continue;
    const condition = text.slice(open + 1, close);
    const joins = (condition.match(/&&|\|\|/g) ?? []).length;
    if (joins + 1 < COMPOUND_LIMIT) continue;
    findings.push(
      finding(
        'cognition/compound-condition',
        source.path,
        lineOfOffset(text, match.index ?? 0),
        `condition joins ${joins + 1} tests; give it a name in a predicate so the reader holds one idea.`,
      ),
    );
  }

  if (source.language === 'python') {
    for (const line of source.lines) {
      if (!/^\s*(?:if|elif|while)\s+.+:\s*$/.test(line.code)) continue;
      const condition = line.code.replace(/^\s*(?:if|elif|while)\s+/, '').replace(/:\s*$/, '');
      const joins = (condition.match(/\s+(?:and|or)\s+/g) ?? []).length;
      if (joins + 1 < COMPOUND_LIMIT) continue;
      findings.push(
        finding(
          'cognition/compound-condition',
          source.path,
          line.number,
          `condition joins ${joins + 1} tests; give it a name in a predicate so the reader holds one idea.`,
        ),
      );
    }
  }

  return findings;
}

/**
 * A function whose whole body forwards its own arguments to one call adds a
 * name without adding a decision. Barrels are left alone: re-exporting a module
 * is a boundary, not a wrapper.
 */
function checkWrappers(source: LexedSource): Finding[] {
  const findings: Finding[] = [];
  const text = codeText(source);

  for (const match of text.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = match[1];
    if (name === undefined) continue;
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = matchingBracket(text, open);
    if (close === -1) continue;
    const params = paramNames(text.slice(open + 1, close));
    const bodyOpen = text.indexOf('{', close);
    if (bodyOpen === -1) continue;
    const bodyClose = matchingBracket(text, bodyOpen);
    if (bodyClose === -1) continue;
    const body = text.slice(bodyOpen + 1, bodyClose).replace(/\s+/g, ' ').trim();
    const forwarded = forwardedCall(body);
    if (forwarded === undefined || !sameList(forwarded, params)) continue;
    findings.push(wrapperFinding(source.path, lineOfOffset(text, match.index ?? 0), name, forwarded.target));
  }

  for (const match of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>\s*([^;\n]+);/g)) {
    const name = match[1];
    const params = paramNames(match[2] ?? '');
    const forwarded = forwardedCall((match[3] ?? '').replace(/\s+/g, ' ').trim());
    if (name === undefined || forwarded === undefined || !sameList(forwarded, params)) continue;
    findings.push(wrapperFinding(source.path, lineOfOffset(text, match.index ?? 0), name, forwarded.target));
  }

  return findings;
}

function wrapperFinding(path: string, line: number, name: string, target: string): Finding {
  return finding(
    'structure/shallow-wrapper',
    path,
    line,
    `${name} only passes its arguments to ${target}; call ${target} directly or add the decision that earns the name.`,
  );
}

function paramNames(params: string): string[] {
  return params
    .split(',')
    .map((param) =>
      param
        .replace(/\.\.\./g, '')
        .split(/[:=]/)[0]
        ?.trim()
        .replace(/\?$/, '') ?? '',
    )
    .filter((name) => name.length > 0);
}

function forwardedCall(body: string): { target: string; args: string[] } | undefined {
  const match = /^return\s+([A-Za-z_$][\w$.]*)\s*\((.*?)\)\s*;?$/.exec(body);
  if (match === null || match[1] === undefined) return undefined;
  const args = (match[2] ?? '')
    .split(',')
    .map((argument) => argument.trim())
    .filter((argument) => argument.length > 0);
  return { target: match[1], args };
}

/**
 * Forwarding at least one argument unchanged is what makes a wrapper hollow: a
 * zero-argument function that returns one call still names a step, and flagging
 * it would report every factory helper in a repository.
 */
function sameList(call: { target: string; args: string[] }, params: readonly string[]): boolean {
  if (params.length === 0 || call.args.length !== params.length) return false;
  return call.args.every((argument, index) => argument === params[index]);
}

interface ClassNode {
  /** Path and name, so two files may declare a class with the same name without colliding. */
  readonly key: string;
  readonly name: string;
  readonly parent: string | undefined;
  readonly path: string;
  readonly line: number;
}

function checkInheritance(sources: readonly LexedSource[]): Finding[] {
  const nodes: ClassNode[] = [];
  for (const source of sources) {
    const text = codeText(source);
    for (const match of text.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)([^{]*)\{/g)) {
      const name = match[1];
      if (name === undefined) continue;
      const header = match[2] ?? '';
      const parent = /\bextends\s+([A-Za-z_$][\w$.]*)/.exec(header)?.[1]?.split('.').at(-1);
      nodes.push({ key: `${source.path}::${name}`, name, parent, path: source.path, line: lineOfOffset(text, match.index ?? 0) });
    }
  }

  const byName = new Map<string, ClassNode[]>();
  for (const node of nodes) byName.set(node.name, [...(byName.get(node.name) ?? []), node]);

  const findings: Finding[] = [];
  for (const node of nodes) {
    const depth = chainDepth(node, byName);
    if (depth <= INHERITANCE_LIMIT) continue;
    findings.push(
      finding(
        'cognition/deep-inheritance',
        node.path,
        node.line,
        `${node.name} sits ${depth} classes deep; composing a small named object is easier to follow than extending again.`,
      ),
    );
  }
  return findings;
}

/**
 * Walks the chain iteratively and stops at the first class it has already seen:
 * a cyclic or ambiguous extends graph then answers with the depth it reached
 * instead of recursing until the scan dies.
 */
function chainDepth(start: ClassNode, byName: ReadonlyMap<string, ClassNode[]>): number {
  const seen = new Set<string>([start.key]);
  let depth = 1;
  let current = start;
  for (;;) {
    const parent = parentOf(current, byName);
    if (parent === undefined || seen.has(parent.key)) return depth;
    seen.add(parent.key);
    depth += 1;
    current = parent;
  }
}

/** A parent in the same file wins; a name declared in two other files is ambiguous and ends the chain. */
function parentOf(node: ClassNode, byName: ReadonlyMap<string, ClassNode[]>): ClassNode | undefined {
  if (node.parent === undefined) return undefined;
  const candidates = (byName.get(node.parent) ?? []).filter((candidate) => candidate.key !== node.key);
  const sameFile = candidates.find((candidate) => candidate.path === node.path);
  if (sameFile !== undefined) return sameFile;
  return candidates.length === 1 ? candidates[0] : undefined;
}
