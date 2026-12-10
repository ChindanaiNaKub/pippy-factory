import { ruleFix, ruleVoice, type Finding, type RuleHorizon } from './findings.js';

/** One place a person should look first: where it is, the repair, and the rule's voice. */
export interface Hotspot {
  /** 1 for the first place to look, then 2 and 3. */
  readonly rank: number;
  readonly finding: Finding;
  readonly fix: string;
  readonly why: string;
  readonly later: string;
  readonly horizon: RuleHorizon;
  readonly ask: string;
  readonly goodExample: string;
  readonly badExample: string;
}

/**
 * What a person should look at first if they read one line and stop: a broken
 * boundary or a broken invariant costs more than a deep nest, so the category
 * weighs more than the file. A block always beats a warning, whatever the rule.
 */
const CATEGORY_WEIGHT: readonly { readonly prefix: string; readonly weight: number }[] = [
  { prefix: 'boundary/', weight: 100 },
  { prefix: 'proof/', weight: 95 },
  { prefix: 'spec/', weight: 90 },
  { prefix: 'test/', weight: 80 },
  { prefix: 'purity/', weight: 70 },
  { prefix: 'escape/', weight: 50 },
  { prefix: 'integrity/', weight: 40 },
  { prefix: 'cognition/', weight: 20 },
  { prefix: 'debt/', weight: 25 },
  { prefix: 'structure/', weight: 15 },
];

/** Higher is more urgent. A block adds more than any category can bridge. */
export function hotspotScore(entry: Finding): number {
  const category = CATEGORY_WEIGHT.find((candidate) => entry.rule.startsWith(candidate.prefix));
  return (entry.severity === 'block' ? 1000 : 0) + (category?.weight ?? 30);
}

/**
 * The top handful of findings in one fixed order. The order is total - score,
 * then path, line, rule and message - so the same findings always rank the same
 * way, and the result is a prefix of that order rather than a second opinion.
 */
export function rankHotspots(findings: readonly Finding[], limit = 3): Hotspot[] {
  const ordered = [...findings].sort(
    (left, right) =>
      hotspotScore(right) - hotspotScore(left) ||
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.rule.localeCompare(right.rule) ||
      left.message.localeCompare(right.message),
  );
  return ordered
    .slice(0, Math.max(0, limit))
    .map((finding, index) => ({ rank: index + 1, finding, fix: ruleFix(finding.rule), ...ruleVoice(finding.rule) }));
}
