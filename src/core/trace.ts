import { FACTORY_STEPS, type FactoryStep } from './steps.js';
import {
  FACTORY_ACTIONS,
  STEP_STATUSES,
  initialState,
  statesEqual,
  transition,
  type FactoryAction,
  type FactoryState,
  type StepStatus,
} from './state.js';
import type { ProofRule } from './findings.js';
import type { SpecTransitionRule } from './spec.js';

/**
 * One accepted move, written down so it can be replayed and compared with the
 * locked spec. `step` is the step the action applied to; `active` is the step
 * that is current after it, which is how a `reset` rule is recognised.
 */
export interface TraceMove {
  readonly revision: number;
  readonly step: FactoryStep;
  readonly from: StepStatus;
  readonly action: FactoryAction;
  readonly to: StepStatus;
  readonly active: FactoryStep;
}

export function moveOf(state: FactoryState, action: FactoryAction, next: FactoryState): TraceMove {
  return {
    revision: next.revision,
    step: state.step,
    from: state.statuses[state.step],
    action,
    to: next.statuses[state.step],
    active: next.step,
  };
}

const RESET_TARGETS: readonly StepStatus[] = ['active', 'pending'];

/** Whether one spec rule accounts for one observed move. */
export function ruleMatchesMove(rule: SpecTransitionRule, move: TraceMove): boolean {
  if (rule.action !== move.action) return false;
  if (rule.from !== 'any' && rule.from !== move.from) return false;
  if (rule.to === 'reset') return move.active === 'brief' && RESET_TARGETS.includes(move.to);
  return rule.to === move.to;
}

export function isTransitionRule(value: unknown): value is SpecTransitionRule {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const from = record['from'];
  const to = record['to'];
  const action = record['action'];
  return (
    (from === 'active' || from === 'blocked' || from === 'any') &&
    (to === 'passed' || to === 'blocked' || to === 'active' || to === 'reset') &&
    typeof action === 'string' &&
    FACTORY_ACTIONS.includes(action as FactoryAction)
  );
}

export function isTraceMove(value: unknown): value is TraceMove {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const step = record['step'];
  const active = record['active'];
  const from = record['from'];
  const to = record['to'];
  const action = record['action'];
  const revision = record['revision'];
  return (
    typeof step === 'string' &&
    typeof active === 'string' &&
    (FACTORY_STEPS as readonly string[]).includes(step) &&
    (FACTORY_STEPS as readonly string[]).includes(active) &&
    typeof from === 'string' &&
    typeof to === 'string' &&
    STEP_STATUSES.includes(from as StepStatus) &&
    STEP_STATUSES.includes(to as StepStatus) &&
    typeof action === 'string' &&
    FACTORY_ACTIONS.includes(action as FactoryAction) &&
    typeof revision === 'number' &&
    Number.isInteger(revision) &&
    revision >= 0
  );
}

export interface TraceViolation {
  /** 0-based move index, or -1 when the violation is about the trace as a whole. */
  readonly index: number;
  readonly rule: ProofRule;
  readonly reason: string;
}

/** One line per move, so a trace file is readable and appending never rewrites it. */
export function formatTrace(moves: readonly TraceMove[]): string {
  return moves.map((move) => JSON.stringify(move)).join('\n');
}

export function parseTrace(text: string): TraceMove[] | undefined {
  const moves: TraceMove[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let value: unknown;
    try {
      value = JSON.parse(trimmed) as unknown;
    } catch {
      return undefined;
    }
    if (!isTraceMove(value)) return undefined;
    moves.push(value);
  }
  return moves;
}

/** Every move must be one the locked spec allows. This is refinement: code inside spec. */
export function checkTrace(moves: readonly TraceMove[], transitions: readonly SpecTransitionRule[]): TraceViolation[] {
  const violations: TraceViolation[] = [];
  moves.forEach((move, index) => {
    if (!transitions.some((rule) => ruleMatchesMove(rule, move))) {
      violations.push({
        index,
        rule: 'proof/trace',
        reason: `${move.action} from ${move.from} to ${move.to} is not a transition the spec allows`,
      });
    }
  });
  return violations;
}

/**
 * Replays a recorded trace on the real engine and holds it to three things at
 * once: the engine accepts every recorded action, each recorded move is what the
 * engine would do, and the state a project saved is the state the trace ends in.
 * A saved state no trace reaches is how an agent would fake reaching Ship.
 */
export function verifyTrace(
  moves: readonly TraceMove[],
  transitions: readonly SpecTransitionRule[],
  saved: FactoryState | undefined,
): TraceViolation[] {
  const replayed = replayMoves(moves);
  const violations: TraceViolation[] = [...replayed.violations];
  violations.push(...checkTrace(moves, transitions));

  if (saved !== undefined && !statesEqual(replayed.state, saved)) {
    violations.push({
      index: -1,
      rule: 'proof/trace',
      reason: `saved state is at revision ${saved.revision} but the trace ends at revision ${replayed.state.revision}`,
    });
  }
  return violations;
}

/** The state a recorded trace ends in, or undefined when any move does not replay. */
export function replayTrace(moves: readonly TraceMove[]): FactoryState | undefined {
  const replayed = replayMoves(moves);
  return replayed.violations.length === 0 ? replayed.state : undefined;
}

function replayMoves(moves: readonly TraceMove[]): { state: FactoryState; violations: TraceViolation[] } {
  const violations: TraceViolation[] = [];
  let state = initialState();

  moves.forEach((move, index) => {
    if (move.action === 'restart') {
      // A restart may follow any state, so the trace rebases here: the replayed
      // state becomes the restarted one, and every later move is held to it.
      if (move.revision <= state.revision) {
        violations.push({ index, rule: 'proof/trace', reason: `a restart cannot lower revision ${state.revision} to ${move.revision}` });
        return;
      }
      state = { ...initialState(), revision: move.revision };
      if (move.active !== state.step) {
        violations.push({ index, rule: 'proof/trace', reason: `a restart must make ${state.step} the current step, not ${move.active}` });
      }
      return;
    }
    const result = transition(state, move.action);
    if (!result.ok) {
      violations.push({ index, rule: 'proof/engine', reason: `the engine rejects ${move.action} from ${state.step}: ${result.reason}` });
      return;
    }
    const expected = moveOf(state, move.action, result.state);
    for (const key of ['step', 'from', 'to', 'active', 'revision'] as const) {
      if (expected[key] !== move[key]) {
        violations.push({
          index,
          rule: 'proof/trace',
          reason: `recorded ${key} ${String(move[key])} does not match the engine's ${String(expected[key])}`,
        });
      }
    }
    state = result.state;
  });

  return { state, violations };
}
