import {
  checkTamper,
  hashSpec,
  initialState,
  parseDiffEdits,
  parseSpec,
  parseSpecLock,
  parseState,
  parseTrace,
  pippyProofs,
  shortDigest,
  simulate,
  statesEqual,
  validateSpec,
  verifySpecLock,
  verifyTrace,
  type FactorySpec,
  type Finding,
  type GateProofReport,
  type SimulationReport,
  type TraceViolation,
} from '../core/index.js';
import { pippyPaths, readJson, readText, readWorkingDiff } from '../shell/index.js';

export const DEFAULT_SEED = 'pippy';
export const DEFAULT_RUNS = 8;
export const DEFAULT_STEPS = 64;

export interface ProveOptions {
  readonly seed: string;
  readonly runs: number;
  readonly steps: number;
  readonly json: boolean;
}

export interface ProofOutcome {
  /** 0 verified, 1 cannot run, 2 blocked. */
  readonly code: number;
  readonly errors: readonly string[];
  readonly lines: readonly string[];
  readonly payload: unknown;
}

export function proveOptions(values: ReadonlyMap<string, string>): ProveOptions {
  return {
    seed: values.get('seed') ?? DEFAULT_SEED,
    runs: positiveInt(values.get('runs'), DEFAULT_RUNS),
    steps: positiveInt(values.get('steps'), DEFAULT_STEPS),
    json: values.has('json'),
  };
}

/** A missing or silly number falls back to the default rather than failing a gate on an argument. */
function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

interface Proof {
  readonly spec: FactorySpec;
  readonly digest: string;
  readonly report: SimulationReport;
  readonly trace: readonly TraceViolation[];
  readonly tamper: readonly Finding[];
  readonly proofs: readonly GateProofReport[];
}

export function prove(root: string, options: ProveOptions): ProofOutcome {
  const paths = pippyPaths(root);
  const loaded = loadSpec(paths.spec, paths.lock);
  if ('error' in loaded) return { code: loaded.code, errors: [loaded.error], lines: [], payload: { verdict: 'error', error: loaded.error } };

  const { spec, digest } = loaded;
  const report = simulate(spec, { seed: options.seed, runs: options.runs, steps: options.steps });
  const trace = checkRecordedTrace(root, spec);
  const tamper = checkWorkingDiff(root);
  // The planted rules are independent of this project: a user can run them here
  // and see a blind sensor fail even when its own repository has no violation.
  const proofs = pippyProofs();
  const proof: Proof = { spec, digest, report, trace, tamper, proofs };
  const errors = blockersOf(proof);

  if (options.json) {
    return { code: errors.length > 0 ? 2 : 0, errors, lines: [], payload: payloadOf(proof, options) };
  }
  return { code: errors.length > 0 ? 2 : 0, errors, lines: linesOf(proof, options), payload: payloadOf(proof, options) };
}

interface LoadedSpec {
  readonly spec: FactorySpec;
  readonly digest: string;
}

function loadSpec(specPath: string, lockPath: string): LoadedSpec | { readonly error: string; readonly code: number } {
  const spec = parseSpec(readJson(specPath));
  if (spec === undefined) return { error: 'no readable .pippy/spec.json; run pippy init', code: 1 };

  const verification = verifySpecLock(spec, parseSpecLock(readJson(lockPath)));
  if (!verification.ok) return { error: verification.reason, code: 2 };

  const problems = validateSpec(spec);
  if (problems.length > 0) return { error: `the spec weakens the factory: ${problems.join('; ')}`, code: 2 };

  return { spec, digest: shortDigest(hashSpec(spec)) };
}

/** The moves a project recorded, held to the engine and the spec, and the state it claims. */
export function checkRecordedTrace(root: string, spec: FactorySpec): TraceViolation[] {
  const paths = pippyPaths(root);
  const saved = readJson(paths.state);
  const state = saved === undefined ? undefined : parseState(saved);
  if (saved !== undefined && state === undefined) {
    return [{ index: -1, rule: 'proof/recovery', reason: '.pippy/state.json is not a legal factory state' }];
  }

  const text = readText(paths.trace);
  if (text === undefined) {
    // The trace is the only record of how the saved state was reached, so without it
    // a state past the first step proves nothing. A fresh project has neither.
    if (state === undefined || statesEqual(state, initialState())) return [];
    return [
      {
        index: -1,
        rule: 'proof/trace',
        reason: 'no .pippy/trace.jsonl, so the saved state cannot be shown to reach its steps; run pippy step restart to begin again',
      },
    ];
  }

  const moves = parseTrace(text);
  if (moves === undefined) {
    return [{ index: -1, rule: 'proof/trace', reason: '.pippy/trace.jsonl holds a line that is not a recorded move' }];
  }
  return verifyTrace(moves, spec.transitions, state);
}

function checkWorkingDiff(root: string): Finding[] {
  const working = readWorkingDiff(root);
  if (working === undefined) return [];
  return checkTamper(parseDiffEdits(working.text));
}

function blockersOf(proof: Proof): string[] {
  const reasons: string[] = [];
  for (const violation of proof.report.violations) {
    reasons.push(`${violation.rule} · ${violation.detail}`);
  }
  for (const violation of proof.trace) {
    const where = violation.index >= 0 ? `.pippy/trace.jsonl:${violation.index + 1} · ` : '';
    reasons.push(`${violation.rule} · ${where}${violation.reason}`);
  }
  for (const finding of proof.tamper) {
    reasons.push(`${finding.rule} · ${finding.path}:${finding.line} · ${finding.message}`);
  }
  for (const gate of proof.proofs) {
    for (const failure of proofFailures(gate)) reasons.push(`red proof · ${gate.gate} · ${failure}`);
  }
  return reasons;
}

function proofFailures(gate: GateProofReport): string[] {
  return [
    ...gate.missing.map((rule) => `${rule} has no RED proof`),
    ...gate.red.filter((entry) => !entry.ok).map((entry) => entry.detail),
    ...(gate.green.ok ? [] : [gate.green.detail]),
  ];
}

function proofSummary(gates: readonly GateProofReport[]): string {
  const red = gates.flatMap((gate) => gate.red);
  const green = gates.flatMap((gate) => [gate.green]);
  const gaps = gates.reduce((total, gate) => total + gate.missing.length, 0);
  return `${red.filter((entry) => entry.ok).length}/${red.length} RED · ${green.filter((entry) => entry.ok).length}/${green.length} GREEN · ${gaps} gaps`;
}

function linesOf(proof: Proof, options: ProveOptions): string[] {
  const { report } = proof;
  const verdict = report.verdict === 'pass' && blockersOf(proof).length === 0 ? 'pass' : 'blocked';
  const head = [
    `pippy prove · ${verdict}`,
    `${report.invariants} invariants`,
    `${report.transitionsCovered}/${report.transitionsDeclared} transitions`,
    `${report.runSeeds.length} seeds · ${report.moves} moves`,
    `spec sha256 ${proof.digest}`,
  ].join(' · ');

  const rules = `  rules proven · ${proofSummary(proof.proofs)}`;
  if (verdict === 'pass') {
    return [head, rules, `  seed '${report.seed}' · replay with pippy prove --seed ${report.seed}`];
  }

  const lines = [head, rules];
  for (const reason of blockersOf(proof).slice(0, 1)) lines.push(`  ✕ ${reason}`);
  const failing = report.failingSeed;
  lines.push(
    failing === undefined
      ? '  fix it, then run pippy prove again'
      : `  replay · pippy prove --seed '${failing}' --steps ${options.steps}`,
  );
  return lines;
}

function payloadOf(proof: Proof, options: ProveOptions): unknown {
  const { report } = proof;
  return {
    verdict: blockersOf(proof).length > 0 ? 'blocked' : 'pass',
    seed: report.seed,
    runs: options.runs,
    steps: options.steps,
    runSeeds: report.runSeeds,
    moves: report.moves,
    states: report.states,
    invariants: report.invariants,
    transitions: { declared: report.transitionsDeclared, covered: report.transitionsCovered },
    spec: { digest: proof.digest },
    violations: report.violations,
    proofs: {
      red: proof.proofs.flatMap((gate) => gate.red.map((entry) => ({ gate: gate.gate, ...entry }))),
      green: proof.proofs.map((gate) => ({ gate: gate.gate, ...gate.green })),
      missing: proof.proofs.flatMap((gate) => gate.missing),
      ok: proof.proofs.every((gate) => gate.ok),
    },
    failingSeed: report.failingSeed ?? null,
    failingSequence: report.failingSequence ?? null,
    trace: proof.trace,
    tamper: proof.tamper,
  };
}
