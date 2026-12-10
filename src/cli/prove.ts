import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILTIN_MUTANTS,
  checkTamper,
  hashSpec,
  initialState,
  parseDiffEdits,
  parseMutantConfig,
  parseSpec,
  parseSpecLock,
  parseState,
  parseTrace,
  pippyProofs,
  replayTrace,
  refusalReasons,
  shortDigest,
  simulate,
  statesEqual,
  validateSpec,
  verifySpecLock,
  verifyTrace,
  type FactorySpec,
  type FactoryState,
  type Finding,
  type GateProofReport,
  type Mutant,
  type MutantOutcome,
  type SimulationReport,
  type TraceViolation,
} from '../core/index.js';
import { pippyPaths, projectCommandEnvironment, readJson, readText, readWorkingDiff, runMutants, treeDigest, writeJson } from '../shell/index.js';
import { collectFindings } from './scan.js';

export const DEFAULT_SEED = 'pippy';
export const DEFAULT_RUNS = 8;
export const DEFAULT_STEPS = 64;

export interface ProveOptions {
  readonly seed: string;
  readonly runs: number;
  readonly steps: number;
  readonly json: boolean;
  /** Run the locked native commands; hosts that only need the simulation pass false. */
  readonly native?: boolean;
  /** Break core lines in a copy and require the locked test command to fail. */
  readonly mutants?: boolean;
  /** Restore the pre-advice answer: every historically blocking scan rule blocks the proof. */
  readonly strict?: boolean;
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
  /** Findings the stopping policy names; prove must not pass over them. Advisory findings do not block. */
  readonly scan: readonly Finding[];
  readonly stops: readonly string[];
  readonly scanRefused: readonly string[];
  readonly native: NativeOutcome;
  readonly mutants: readonly MutantOutcome[];
  readonly mutantBlockers: readonly string[];
}

interface NativeResult {
  readonly id: string;
  readonly command: string;
  readonly code: number;
  readonly tail: readonly string[];
}

interface NativeOutcome {
  readonly results: readonly NativeResult[];
  readonly blockers: readonly string[];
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
  const collected = collectFindings(root, { diff: false, staged: false, base: undefined, strict: options.strict === true });
  const stops = 'error' in collected ? [] : collected.facts.stops;
  const scan = 'error' in collected ? [] : collected.facts.findings.filter((finding) => stops.includes(finding.rule));
  const scanRefused =
    'error' in collected
      ? [collected.error]
      : [...refusalReasons(collected.facts.evidence)];
  const native = options.native === false ? { results: [], blockers: [] } : runNativeCommands(root, spec, digest);
  const mutants = mutantGate(root, spec, options);
  const proof: Proof = { spec, digest, report, trace, tamper, proofs, scan, stops, scanRefused, native, mutants: mutants.outcomes, mutantBlockers: mutants.blockers };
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
  const violations = verifyTrace(moves, spec.transitions, undefined);
  if (violations.length > 0 || state === undefined) return violations;
  // The trace is written before the state, so a crash between the two leaves
  // the state behind, never ahead. Behind is healable; ahead is a forgery.
  const end = replayTrace(moves);
  if (end !== undefined && !statesEqual(end, state)) {
    const prefix = replayTrace(moves.filter((move) => move.revision <= state.revision));
    const behind = prefix !== undefined && statesEqual(prefix, state);
    if (!behind) {
      return [{ index: -1, rule: 'proof/trace', reason: `saved state is at revision ${state.revision} but the trace ends at revision ${end.revision}` }];
    }
  }
  return violations;
}

/** The state the recorded trace ends in, when the trace itself replays clean. */
export function recordedEndState(root: string, spec: FactorySpec): FactoryState | undefined {
  const text = readText(pippyPaths(root).trace);
  if (text === undefined) return undefined;
  const moves = parseTrace(text);
  if (moves === undefined || verifyTrace(moves, spec.transitions, undefined).length > 0) return undefined;
  return replayTrace(moves);
}

function checkWorkingDiff(root: string): Finding[] {
  const working = readWorkingDiff(root);
  if (working === undefined) return [];
  return checkTamper(parseDiffEdits(working.text));
}

interface MutantGate {
  readonly outcomes: readonly MutantOutcome[];
  readonly blockers: readonly string[];
}

/**
 * A survivor is a behavior no test is watching: the break landed and the
 * locked test command stayed green. Unapplied mutants skip, so projects
 * without the built-in target files are never blocked by absence.
 */
/** The project's own mutants merged ahead of the built-ins, or one blocker when the config shape is wrong. */
function mutantList(root: string): { readonly mutants: readonly Mutant[]; readonly blockers: readonly string[] } {
  const path = join(root, '.pippy', 'mutants.json');
  if (!existsSync(path)) return { mutants: BUILTIN_MUTANTS, blockers: [] };
  const custom = parseMutantConfig(readJson(path));
  if (custom === undefined) {
    return { mutants: [], blockers: ['mutants · .pippy/mutants.json must be a JSON array of {id, file, find, replace}; fix it or remove it'] };
  }
  const customIds = new Set(custom.map((mutant) => mutant.id));
  return { mutants: [...custom, ...BUILTIN_MUTANTS.filter((mutant) => !customIds.has(mutant.id))], blockers: [] };
}

function mutantGate(root: string, spec: FactorySpec, options: ProveOptions): MutantGate {
  if (options.mutants === false) return { outcomes: [], blockers: [] };
  const test = spec.context.commands.find((command) => command.id === 'test');
  if (test === undefined) return { outcomes: [], blockers: ['mutants · no locked test command in the spec; run pippy init after adding a test script'] };
  const list = mutantList(root);
  if (list.blockers.length > 0) return { outcomes: [], blockers: list.blockers };
  const outcomes = runMutants(root, test.command, list.mutants);
  const blockers = outcomes
    .filter((outcome) => outcome.applied && !outcome.killed)
    .map((outcome) => `mutant survived · ${outcome.id} · the test command stayed green with that break in place`);
  return { outcomes, blockers };
}

function mutantSummary(proof: Proof): string {
  const applied = proof.mutants.filter((outcome) => outcome.applied);
  const killed = applied.filter((outcome) => outcome.killed).length;
  const skipped = proof.mutants.length - applied.length;
  return `  mutants · ${killed}/${applied.length} killed · ${applied.length - killed} survived · ${skipped} skipped`;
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
  for (const finding of proof.tamper.filter((entry) => proof.stops.includes(entry.rule))) {
    reasons.push(`${finding.rule} · ${finding.path}:${finding.line} · ${finding.message}`);
  }
  for (const reason of proof.scanRefused) reasons.push(`evidence refused · ${reason}`);
  for (const finding of proof.scan) {
    reasons.push(`${finding.rule} · ${finding.path}:${finding.line} · ${finding.message}`);
  }
  reasons.push(...proof.native.blockers);
  reasons.push(...proof.mutantBlockers);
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
    const lines = [head, rules];
    // Tamper findings the policy does not name are advice here too, not a refusal.
    for (const finding of proof.tamper.filter((entry) => !proof.stops.includes(entry.rule)).slice(0, 2)) {
      lines.push(`  advice · ${finding.rule} · ${finding.path}:${finding.line} · ${finding.message}`);
    }
    if (proof.mutants.some((outcome) => outcome.applied)) lines.push(mutantSummary(proof));
    lines.push(`  seed '${report.seed}' · replay with pippy prove --seed ${report.seed}`);
    return lines;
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
    tamperAdvice: proof.tamper.filter((entry) => !proof.stops.includes(entry.rule)),
    scan: { blocking: proof.scan.length, findings: proof.scan },
    stops: proof.stops,
    native: { commands: proof.native.results.map((result) => result.id), results: proof.native.results },
    mutants: proof.mutants,
  };
}

const NATIVE_IDS = new Set(['typecheck', 'build', 'test']);
const NATIVE_TIMEOUT_MS = 180_000;
const UNSAFE_COMMAND = /[;|&$><`\\\n\r]/;

/**
 * The locked typecheck, build and test commands, run for real and cached
 * by tree plus spec digest, so a studio request or a repeat prove does not
 * re-run a suite that already answered for this exact tree. A nested prove
 * inside a native command never recurses.
 */
function runNativeCommands(root: string, spec: FactorySpec, digest: string): NativeOutcome {
  const commands = spec.context.commands.filter((command) => NATIVE_IDS.has(command.id));
  if (commands.length === 0) return { results: [], blockers: [] };
  const paths = pippyPaths(root);
  const tree = treeDigest(root);
  // A native command on this very tree may itself call prove here; that
  // nested prove must not recurse. Proves of other trees still run native.
  if (process.env['PIPPY_NATIVE_TREE'] === tree) return { results: [], blockers: [] };
  // The locked command is `npm test`; its script body lives in package.json and can
  // change without the tree digest noticing, so the body is part of the cache key.
  const bodies = scriptBodies(root, commands);
  const signature = [...commands.map((command) => `${command.id}=${command.command}`), ...bodies].join('\n');
  const cached = parseNativeCache(readJson(paths.native));
  const cacheHit = cached !== undefined && cached.tree === tree && cached.spec === digest && cached.signature === signature;
  if (cacheHit) return { results: cached.results, blockers: nativeBlockers(cached.results) };
  const results: NativeResult[] = [];
  for (const command of commands) {
    if (UNSAFE_COMMAND.test(command.command)) {
      results.push({ id: command.id, command: command.command, code: 2, tail: ['refused: command text holds shell characters'] });
      break;
    }
    const run = spawnSync(command.command, {
      shell: true,
      cwd: root,
      encoding: 'utf8',
      timeout: NATIVE_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...projectCommandEnvironment(process.env), PIPPY_NATIVE_TREE: tree, CI: '1' },
    });
    const timedOut = run.error !== undefined && (run.error as NodeJS.ErrnoException).code === 'ETIMEDOUT';
    const code = timedOut ? 124 : (run.status ?? 1);
    results.push({ id: command.id, command: command.command, code, tail: tailOf(`${run.stdout ?? ''}\n${run.stderr ?? ''}`) });
    if (code !== 0) break;
  }
  // The cache is an optimisation; a failed write leaves the verdict standing.
  try {
    writeJson(paths.native, { schema: 'pippy.native/v1', tree, spec: digest, signature, results });
    return { results, blockers: nativeBlockers(results) };
  } catch {
    return { results, blockers: nativeBlockers(results) };
  }
}

/** The current script body behind each locked `npm <id>` command, one line per command. */
function scriptBodies(root: string, commands: readonly { readonly id: string }[]): readonly string[] {
  const pkg = readJson(join(root, 'package.json')) as { readonly scripts?: Readonly<Record<string, string>> } | undefined;
  return commands.map((command) => `${command.id} body=${pkg?.scripts?.[command.id] ?? ''}`);
}

function nativeBlockers(results: readonly NativeResult[]): string[] {
  return results
    .filter((result) => result.code !== 0)
    .map((result) => `native · ${result.command} failed (exit ${result.code})`);
}

function tailOf(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trim().slice(0, 200))
    .filter((line) => line.length > 0)
    .slice(-3);
}

interface NativeCache {
  readonly tree: string;
  readonly spec: string;
  readonly signature: string;
  readonly results: NativeResult[];
}

function parseNativeCache(value: unknown): NativeCache | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record['schema'] !== 'pippy.native/v1') return undefined;
  if (typeof record['tree'] !== 'string' || typeof record['spec'] !== 'string' || typeof record['signature'] !== 'string') return undefined;
  if (!Array.isArray(record['results'])) return undefined;
  const results: NativeResult[] = [];
  for (const entry of record['results']) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const result = entry as Record<string, unknown>;
    if (typeof result['id'] !== 'string' || typeof result['command'] !== 'string' || typeof result['code'] !== 'number') return undefined;
    if (!Array.isArray(result['tail']) || result['tail'].some((line) => typeof line !== 'string')) return undefined;
    results.push({ id: result['id'], command: result['command'], code: result['code'], tail: result['tail'] as string[] });
  }
  return { tree: record['tree'], spec: record['spec'], signature: record['signature'], results };
}
