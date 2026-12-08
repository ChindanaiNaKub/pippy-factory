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
}

/**
 * Every rule the sensors can report, and whether it blocks. The severity lives
 * here and nowhere else so one place answers "does this stop an agent?".
 * Boundary leaks, purity, compiler escapes and integrity slop block; cognitive
 * load is style, so it warns and the change still moves.
 */
export const RULES: readonly RuleDefinition[] = [
  { id: 'boundary/import', severity: 'block', tier: 'integrity', title: 'inner layer imports an outer layer' },
  { id: 'purity/clock', severity: 'block', tier: 'integrity', title: 'Core reads the clock' },
  { id: 'purity/random', severity: 'block', tier: 'integrity', title: 'Core uses unseeded randomness' },
  { id: 'purity/io', severity: 'block', tier: 'integrity', title: 'Core touches the world' },
  { id: 'purity/db', severity: 'block', tier: 'integrity', title: 'Core reaches a database or browser store' },
  { id: 'escape/as-any', severity: 'block', tier: 'integrity', title: 'cast silences the compiler' },
  { id: 'escape/ts-ignore', severity: 'block', tier: 'integrity', title: 'compiler error suppressed' },
  { id: 'escape/type-ignore', severity: 'block', tier: 'integrity', title: 'type checker suppressed' },
  { id: 'escape/non-exhaustive-switch', severity: 'warn', tier: 'structure', title: 'switch has no default' },
  { id: 'cognition/nesting', severity: 'warn', tier: 'cognitive', title: 'nested too deep' },
  { id: 'cognition/compound-condition', severity: 'warn', tier: 'cognitive', title: 'unnamed compound condition' },
  { id: 'cognition/deep-inheritance', severity: 'warn', tier: 'cognitive', title: 'inheritance too deep' },
  { id: 'structure/shallow-wrapper', severity: 'warn', tier: 'cognitive', title: 'wrapper adds nothing' },
  { id: 'integrity/phantom-import', severity: 'block', tier: 'integrity', title: 'import points at nothing' },
  { id: 'integrity/swallowed-error', severity: 'block', tier: 'integrity', title: 'error swallowed' },
  { id: 'integrity/stub', severity: 'block', tier: 'integrity', title: 'stub left in runtime code' },
  { id: 'integrity/secret', severity: 'block', tier: 'integrity', title: 'secret in source' },
  { id: 'test/hollow', severity: 'block', tier: 'proof', title: 'test asserts nothing' },
  { id: 'test/focused', severity: 'block', tier: 'proof', title: 'only or skip left in a test' },
  { id: 'test/deleted', severity: 'block', tier: 'proof', title: 'test file deleted' },
  { id: 'test/weakened', severity: 'block', tier: 'proof', title: 'assertions removed from a test' },
  { id: 'spec/tampered', severity: 'block', tier: 'proof', title: 'locked spec changed' },
  { id: 'proof/transition', severity: 'block', tier: 'proof', title: 'the spec and the engine allow different moves' },
  { id: 'proof/trace', severity: 'block', tier: 'proof', title: 'a recorded move is not one the spec allows' },
  { id: 'proof/invariant', severity: 'block', tier: 'proof', title: 'a simulated state broke an invariant' },
  { id: 'proof/recovery', severity: 'block', tier: 'proof', title: 'the saved state file holds no legal state' },
  { id: 'proof/engine', severity: 'block', tier: 'proof', title: 'the engine rejects a recorded action' },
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
