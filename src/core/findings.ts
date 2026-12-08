/** A blocking finding stops the factory; a warning is style and never stops it. */
export type Severity = 'block' | 'warn';

export type RuleTier = 'integrity' | 'structure' | 'cognitive' | 'proof';

/** The rules the prover can raise, named once so its violations cannot drift from RULES. */
export const PROOF_RULES = [
  'proof/transition',
  'proof/trace',
  'proof/invariant',
  'proof/recovery',
  'proof/engine',
] as const;

export type ProofRule = (typeof PROOF_RULES)[number];

export interface RuleDefinition {
  readonly id: string;
  readonly severity: Severity;
  readonly tier: RuleTier;
  readonly title: string;
  /** One imperative line an agent can act on without reading the full sentence. */
  readonly fix: string;
}

/**
 * Every rule the sensors can report, whether it blocks and the shortest repair
 * that clears it. The severity and the fix live here and nowhere else so one
 * place answers "does this stop an agent?" and "what do I do next?".
 * Boundary leaks, purity, compiler escapes and integrity slop block; cognitive
 * load is style, so it warns and the change still moves.
 */
export const RULES: readonly RuleDefinition[] = [
  { id: 'boundary/import', severity: 'block', tier: 'integrity', title: 'inner layer imports an outer layer', fix: 'move the import outward or depend on an interface you own' },
  { id: 'purity/clock', severity: 'block', tier: 'integrity', title: 'Core reads the clock', fix: 'pass the instant in from the shell' },
  { id: 'purity/random', severity: 'block', tier: 'integrity', title: 'Core uses unseeded randomness', fix: 'take a seeded source as an argument' },
  { id: 'purity/io', severity: 'block', tier: 'integrity', title: 'Core touches the world', fix: 'move the call to the shell and pass its result in' },
  { id: 'purity/db', severity: 'block', tier: 'integrity', title: 'Core reaches a database or browser store', fix: 'call it through a repository the shell implements' },
  { id: 'escape/as-any', severity: 'block', tier: 'integrity', title: 'cast silences the compiler', fix: 'narrow the type instead of casting' },
  { id: 'escape/ts-ignore', severity: 'block', tier: 'integrity', title: 'compiler error suppressed', fix: 'fix the error the comment hides' },
  { id: 'escape/type-ignore', severity: 'block', tier: 'integrity', title: 'type checker suppressed', fix: 'fix the error the comment hides' },
  { id: 'escape/non-exhaustive-switch', severity: 'warn', tier: 'structure', title: 'switch has no default', fix: 'add a default that names the unhandled case' },
  { id: 'cognition/nesting', severity: 'warn', tier: 'cognitive', title: 'nested too deep', fix: 'return early to flatten the nesting' },
  { id: 'cognition/compound-condition', severity: 'warn', tier: 'cognitive', title: 'unnamed compound condition', fix: 'name the condition in a predicate' },
  { id: 'cognition/deep-inheritance', severity: 'warn', tier: 'cognitive', title: 'inheritance too deep', fix: 'use composition instead of another subclass' },
  { id: 'structure/shallow-wrapper', severity: 'warn', tier: 'cognitive', title: 'wrapper adds nothing', fix: 'inline the wrapper and call the real function' },
  { id: 'integrity/phantom-import', severity: 'block', tier: 'integrity', title: 'import points at nothing', fix: 'remove the import or add the module' },
  { id: 'integrity/swallowed-error', severity: 'block', tier: 'integrity', title: 'error swallowed', fix: 'rethrow the error with context or handle it' },
  { id: 'integrity/stub', severity: 'block', tier: 'integrity', title: 'stub left in runtime code', fix: 'implement the path or remove it' },
  { id: 'integrity/secret', severity: 'block', tier: 'integrity', title: 'secret in source', fix: 'read the secret from the environment and revoke this value' },
  { id: 'test/hollow', severity: 'block', tier: 'proof', title: 'test asserts nothing', fix: 'assert the outcome the brief promised' },
  { id: 'test/focused', severity: 'block', tier: 'proof', title: 'only or skip left in a test', fix: 'remove .only or .skip' },
  { id: 'test/deleted', severity: 'block', tier: 'proof', title: 'test file deleted', fix: 'restore the test file or say what now covers it' },
  { id: 'test/weakened', severity: 'block', tier: 'proof', title: 'assertions removed from a test', fix: 'restore the removed assertions' },
  { id: 'spec/tampered', severity: 'block', tier: 'proof', title: 'locked spec changed', fix: 'review the edit, then run pippy spec lock' },
  { id: 'proof/transition', severity: 'block', tier: 'proof', title: 'the spec and the engine allow different moves', fix: 'align the engine and the locked spec' },
  { id: 'proof/trace', severity: 'block', tier: 'proof', title: 'a recorded move is not one the spec allows', fix: 'run pippy step restart, then replay the moves' },
  { id: 'proof/invariant', severity: 'block', tier: 'proof', title: 'a simulated state broke an invariant', fix: 'fix the move, then replay the failing seed' },
  { id: 'proof/recovery', severity: 'block', tier: 'proof', title: 'the saved state file holds no legal state', fix: 'run pippy step restart' },
  { id: 'proof/engine', severity: 'block', tier: 'proof', title: 'the engine rejects a recorded action', fix: 'fix the action the engine rejects' },
];

export interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly path: string;
  readonly line: number;
  /** One plain sentence naming what is wrong and where to move it, for a person and an agent. */
  readonly message: string;
}

export function ruleSeverity(rule: string): Severity {
  const definition = RULES.find((candidate) => candidate.id === rule);
  if (definition === undefined) throw new Error(`unknown rule: ${rule}`);
  return definition.severity;
}

/** The rule's repair in one line; an unknown rule still asks for a fix rather than hiding the finding. */
export function ruleFix(rule: string): string {
  return RULES.find((candidate) => candidate.id === rule)?.fix ?? 'fix the finding before the next step';
}

export function finding(rule: string, path: string, line: number, message: string): Finding {
  return { rule, severity: ruleSeverity(rule), path, line, message };
}

export interface FindingCounts {
  readonly blocking: number;
  readonly warnings: number;
  readonly verdict: 'clean' | 'blocked';
}

export function countFindings(findings: readonly Finding[]): FindingCounts {
  const blocking = findings.filter((entry) => entry.severity === 'block').length;
  return { blocking, warnings: findings.length - blocking, verdict: blocking === 0 ? 'clean' : 'blocked' };
}

export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (left, right) =>
      (left.severity === right.severity ? 0 : left.severity === 'block' ? -1 : 1) ||
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.rule.localeCompare(right.rule),
  );
}

export function dedupeFindings(findings: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  const kept: Finding[] = [];
  for (const entry of findings) {
    const key = `${entry.rule}\u0000${entry.path}\u0000${entry.line}\u0000${entry.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(entry);
  }
  return kept;
}
