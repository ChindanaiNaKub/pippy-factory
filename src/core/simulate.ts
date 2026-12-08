import { nextInt, rngOf } from './random.js';
import { emptyShell, persist, recover, type ShellCrash } from './simShell.js';
import type { FactorySpec, SpecTransitionRule } from './spec.js';
import { FACTORY_STEPS } from './steps.js';
import {
  FACTORY_ACTIONS,
  checkInvariants,
  initialState,
  statesEqual,
  transition,
  type FactoryAction,
  type FactoryState,
} from './state.js';
import type { ProofRule } from './findings.js';
import { checkTrace, isTransitionRule, moveOf, ruleMatchesMove, type TraceMove } from './trace.js';

export interface SimulationViolation {
  /** The per-run seed that replays it; empty when the violation is about the spec itself. */
  readonly seed: string;
  readonly run: number;
  readonly index: number;
  readonly rule: ProofRule;
  readonly detail: string;
}

export interface TransitionExploration {
  readonly states: number;
  readonly accepted: readonly TraceMove[];
  readonly rejected: number;
  readonly covered: readonly SpecTransitionRule[];
  readonly unlisted: readonly TraceMove[];
  readonly dead: readonly SpecTransitionRule[];
}

/**
 * Every state and action the engine can reach from the first step, in full.
 * The engine's answer depends on the step and the statuses, never on the
 * revision, so walking those is a complete look at its transition relation -
 * small enough that a simulation does not have to guess at it.
 */
export function exploreTransitions(spec: FactorySpec): TransitionExploration {
  const rules = spec.transitions.filter(isTransitionRule);
  const start = initialState();
  const seen = new Map<string, FactoryState>([[stateKey(start), start]]);
  const queue: FactoryState[] = [start];
  const accepted: TraceMove[] = [];
  let rejected = 0;

  while (queue.length > 0) {
    const state = queue.shift() as FactoryState;
    for (const action of FACTORY_ACTIONS) {
      const result = transition(state, action);
      if (!result.ok) {
        rejected += 1;
        continue;
      }
      accepted.push(moveOf(state, action, result.state));
      const key = stateKey(result.state);
      if (seen.has(key)) continue;
      seen.set(key, result.state);
      queue.push(result.state);
    }
  }

  return {
    states: seen.size,
    accepted,
    rejected,
    covered: rules.filter((rule) => accepted.some((move) => ruleMatchesMove(rule, move))),
    // One entry per distinct shape: the same move seen from many states is one fact.
    unlisted: distinct(accepted.filter((move) => !rules.some((rule) => ruleMatchesMove(rule, move)))),
    dead: rules.filter((rule) => !accepted.some((move) => ruleMatchesMove(rule, move))),
  };
}

function distinct(moves: readonly TraceMove[]): TraceMove[] {
  const seen = new Map<string, TraceMove>();
  for (const move of moves) seen.set(`${move.from}:${move.action}:${move.to}`, move);
  return [...seen.values()];
}

function stateKey(state: FactoryState): string {
  return `${state.step}|${FACTORY_STEPS.map((step) => state.statuses[step]).join(',')}`;
}

export interface SimulationOptions {
  readonly seed: string | number;
  readonly runs: number;
  readonly steps: number;
}

export interface SimulationReport {
  readonly seed: string;
  readonly runs: number;
  readonly steps: number;
  /** The seed of each run, so a reported failing seed names exactly one replay. */
  readonly runSeeds: readonly string[];
  readonly moves: number;
  readonly states: number;
  readonly invariants: number;
  readonly transitionsDeclared: number;
  readonly transitionsCovered: number;
  readonly verdict: 'pass' | 'fail';
  readonly violations: readonly SimulationViolation[];
  readonly failingSeed: string | undefined;
  readonly failingSequence: readonly FactoryAction[] | undefined;
}

/**
 * The per-run seeds. The first run takes the seed as given, so running the CLI
 * again with a reported failing seed replays that failure first.
 */
export function seedForRun(base: string, run: number): string {
  return run === 0 ? base : `${base}#${run}`;
}

/**
 * Seeded simulation over the Core and a simulated Shell: random action
 * sequences, a crash at an unpredictable point in each write, and after every
 * accepted move the state invariants, the spec's allowed transitions and the
 * recovered state file. One seed replays any failure exactly.
 */
export function simulate(spec: FactorySpec, options: SimulationOptions): SimulationReport {
  const base = String(options.seed);
  const runs = Math.max(1, Math.trunc(options.runs));
  const steps = Math.max(1, Math.trunc(options.steps));
  const exploration = exploreTransitions(spec);
  const violations: SimulationViolation[] = specViolations(exploration);
  const summary = {
    seed: base,
    runs,
    steps,
    states: exploration.states,
    invariants: spec.invariants.length,
    transitionsDeclared: spec.transitions.length,
    transitionsCovered: exploration.covered.length,
  };

  if (violations.length > 0) {
    return { ...summary, runSeeds: [], moves: 0, verdict: 'fail', violations, failingSeed: undefined, failingSequence: undefined };
  }

  const runSeeds: string[] = [];
  let moves = 0;
  for (let run = 0; run < runs; run += 1) {
    const seed = seedForRun(base, run);
    runSeeds.push(seed);
    const result = simulateRun(spec, seed, steps, run);
    moves += result.moves.length;
    if (result.violations.length === 0) continue;
    return {
      ...summary,
      runSeeds,
      moves,
      verdict: 'fail',
      // One violation is enough: a list of them buries the seed that replays it.
      violations: [...result.violations.slice(0, 1)],
      failingSeed: seed,
      failingSequence: result.sequence,
    };
  }

  return { ...summary, runSeeds, moves, verdict: 'pass', violations: [], failingSeed: undefined, failingSequence: undefined };
}

function specViolations(exploration: TransitionExploration): SimulationViolation[] {
  const violations: SimulationViolation[] = [];
  for (const move of exploration.unlisted) {
    violations.push({
      seed: '',
      run: -1,
      index: -1,
      rule: 'proof/transition',
      detail: `the engine accepts ${move.action} from ${move.from} to ${move.to}, which the spec never allows`,
    });
  }
  for (const rule of exploration.dead) {
    violations.push({
      seed: '',
      run: -1,
      index: -1,
      rule: 'proof/transition',
      detail: `the spec allows ${rule.action} from ${rule.from} to ${rule.to}, which the engine never does`,
    });
  }
  return violations;
}

interface RunResult {
  readonly violations: readonly SimulationViolation[];
  readonly moves: readonly TraceMove[];
  readonly sequence: readonly FactoryAction[];
}

const CRASH_ODDS = 6;

/** Two of every six writes are cut short, one on each side of the rename. */
function crashAt(draw: number): ShellCrash {
  if (draw === 0) return 'before-rename';
  if (draw === 1) return 'after-rename';
  return 'none';
}

function simulateRun(spec: FactorySpec, seed: string, steps: number, run: number): RunResult {
  const rules = spec.transitions.filter(isTransitionRule);
  const violations: SimulationViolation[] = [];
  const moves: TraceMove[] = [];
  const sequence: FactoryAction[] = [];
  let state = initialState();
  let shell = persist(emptyShell, state);
  /** The last state whose write finished; a cut-short write leaves this one in place. */
  let saved = state;
  let rng = rngOf(seed);

  for (let index = 0; index < steps && violations.length === 0; index += 1) {
    const draw = nextInt(rng, FACTORY_ACTIONS.length);
    rng = draw.rng;
    const action = FACTORY_ACTIONS[draw.value] as FactoryAction;
    const previous = state;
    const result = transition(previous, action);
    if (!result.ok) continue;
    const move = moveOf(previous, action, result.state);
    moves.push(move);
    sequence.push(action);

    const traceProblem = checkTrace([move], rules)[0];
    if (traceProblem !== undefined) {
      violations.push({ seed, run, index, rule: 'proof/trace', detail: traceProblem.reason });
    }
    const broken = checkInvariants(result.state);
    if (broken.length > 0) {
      violations.push({ seed, run, index, rule: 'proof/invariant', detail: `the state violates ${broken.join(', ')} after ${action}` });
    }

    const fault = nextInt(rng, CRASH_ODDS);
    rng = fault.rng;
    const crash = crashAt(fault.value);
    shell = persist(shell, result.state, crash);
    if (crash !== 'before-rename') saved = result.state;
    const reloaded = recover(shell);
    if (reloaded === undefined || !statesEqual(reloaded, saved)) {
      violations.push({ seed, run, index, rule: 'proof/recovery', detail: 'a fresh process would not read back the last state whose write finished' });
    }
    state = result.state;
  }

  return { violations, moves, sequence };
}
