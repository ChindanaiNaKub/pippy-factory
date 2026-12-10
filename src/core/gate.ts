import { DEFAULT_STOPPING_RULES, isStoppingRule, type Finding, type RuleDefinition } from './findings.js';

/** A gate answers one question about one body of evidence. */
export type GateVerdict = 'pass' | 'needs a look' | 'fail' | 'refuse';
/** The scan's names for the same answers, kept for the existing CLI and card. */
export type ScanVerdict = 'clean' | 'needs a look' | 'blocked' | 'refuse';

export interface GateEvidence {
  /** Units of evidence the check actually read: source files for a scan, diff files for tamper. */
  readonly count: number;
  /** Inputs the check could not read, so their content never reached it. */
  readonly skipped: readonly string[];
  /** The check stopped at a bound before it read everything. */
  readonly capped: boolean;
}

export interface GateResult {
  readonly findings: readonly Finding[];
  readonly evidence: GateEvidence;
}

export interface GateProof<TInput> {
  readonly rule: string;
  readonly label: string;
  readonly input: TInput;
  readonly path: string;
  readonly line: number;
}

export interface GateDefinition<TInput> {
  readonly id: string;
  /** The rules this check can raise, drawn from the one rule table. */
  readonly rules: readonly RuleDefinition[];
  readonly check: (input: TInput) => GateResult;
  /** One planted violation per rule, each checked by `check` itself. */
  readonly proofs: readonly GateProof<TInput>[];
  /** An input with no violation and enough evidence to pass. */
  readonly green: TInput;
}

export interface GateReport extends GateResult {
  readonly verdict: GateVerdict;
  readonly reasons: readonly string[];
}

export interface GateProofOutcome {
  readonly rule: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface GateProofReport {
  readonly gate: string;
  readonly red: readonly GateProofOutcome[];
  readonly green: GateProofOutcome;
  /** Rules the gate claims but has not proven; a gate with a gap is not proven. */
  readonly missing: readonly string[];
  readonly ok: boolean;
}

export interface Gate<TInput> extends GateDefinition<TInput> {
  run(input: TInput): GateReport;
  prove(): GateProofReport;
}

/** An empty or partial read is not a pass: a check that saw nothing proves nothing. */
export function refusalReasons(evidence: GateEvidence): readonly string[] {
  const reasons: string[] = [];
  if (evidence.count === 0) reasons.push('no sources were read');
  if (evidence.skipped.length > 0) reasons.push(`${evidence.skipped.length} unreadable source${evidence.skipped.length === 1 ? '' : 's'} skipped`);
  if (evidence.capped) reasons.push('the file cap stopped the read');
  return reasons;
}

export function gateVerdict(
  result: GateResult,
  stops: readonly string[] = DEFAULT_STOPPING_RULES,
): GateVerdict {
  if (refusalReasons(result.evidence).length > 0) return 'refuse';
  if (result.findings.some((entry) => isStoppingRule(entry.rule, stops))) return 'fail';
  if (result.findings.length === 0) return 'pass';
  return result.findings.some((entry) => entry.severity === 'block') ? 'needs a look' : 'pass';
}

export function scanVerdict(
  findings: readonly Finding[],
  evidence: GateEvidence,
  stops: readonly string[] = DEFAULT_STOPPING_RULES,
): ScanVerdict {
  const verdict = gateVerdict({ findings, evidence }, stops);
  return verdict === 'refuse'
    ? 'refuse'
    : verdict === 'fail'
      ? 'blocked'
      : verdict === 'needs a look'
        ? 'needs a look'
        : 'clean';
}

/** Rules, check and proofs travel together: an adapter supplies all three and gets the same verdict and proof. */
export function createGate<TInput>(definition: GateDefinition<TInput>): Gate<TInput> {
  if (definition.id.length === 0) throw new Error('a gate needs an id');
  if (definition.rules.length === 0) throw new Error(`gate ${definition.id} needs rules`);
  if (definition.proofs.length === 0) throw new Error(`gate ${definition.id} needs proofs`);
  const known = new Set(definition.rules.map((rule) => rule.id));
  if (known.size !== definition.rules.length) throw new Error(`gate ${definition.id} repeats a rule`);
  for (const proof of definition.proofs) {
    if (!known.has(proof.rule)) throw new Error(`gate ${definition.id} has a proof for unknown rule ${proof.rule}`);
  }
  return {
    ...definition,
    run(input) {
      return runGate(definition, input);
    },
    prove() {
      return proveGate(definition);
    },
  };
}

export function runGate<TInput>(definition: GateDefinition<TInput>, input: TInput): GateReport {
  const result = definition.check(input);
  return { ...result, verdict: gateVerdict(result), reasons: refusalReasons(result.evidence) };
}

/** Every RED proof calls the gate's real check; GREEN must find nothing and have enough evidence to pass. */
export function proveGate<TInput>(definition: GateDefinition<TInput>): GateProofReport {
  const red = definition.proofs.map((proof): GateProofOutcome => {
    const result = definition.check(proof.input);
    const found = result.findings.filter(
      (entry) => entry.rule === proof.rule && entry.path === proof.path && entry.line === proof.line,
    );
    const ok = result.findings.length === 1 && found.length === 1;
    return {
      rule: proof.rule,
      ok,
      detail: ok
        ? `${proof.label}: ${proof.rule} at ${proof.path}:${proof.line}`
        : `expected only ${proof.rule} at ${proof.path}:${proof.line}, got ${describeFindings(result.findings)}`,
    };
  });
  const greenResult = definition.check(definition.green);
  const green: GateProofOutcome = {
    rule: 'green',
    ok: greenResult.findings.length === 0 && gateVerdict(greenResult) === 'pass',
    detail: greenResult.findings.length === 0 ? 'clean input found nothing' : `clean input found ${describeFindings(greenResult.findings)}`,
  };
  const missing = definition.rules
    .filter((rule) => !definition.proofs.some((proof) => proof.rule === rule.id))
    .map((rule) => rule.id);
  return { gate: definition.id, red, green, missing, ok: missing.length === 0 && green.ok && red.every((entry) => entry.ok) };
}

function describeFindings(findings: readonly Finding[]): string {
  return findings.length === 0 ? 'nothing' : findings.map((entry) => `${entry.rule}@${entry.path}:${entry.line}`).join(', ');
}
