import { FACTORY_STEPS, type FactoryStep } from './steps.js';

/** Status of one factory step. A state holds exactly one status per step. */
export type StepStatus = 'pending' | 'active' | 'passed' | 'blocked';

export const STEP_STATUSES: readonly StepStatus[] = ['pending', 'active', 'passed', 'blocked'];

export type FactoryAction = 'pass' | 'fail' | 'retry' | 'restart';

export const FACTORY_ACTIONS: readonly FactoryAction[] = ['pass', 'fail', 'retry', 'restart'];

export interface FactoryState {
  /** The step the state is about; after the last pass it stays `ship`. */
  readonly step: FactoryStep;
  readonly statuses: Readonly<Record<FactoryStep, StepStatus>>;
  /** Count of accepted actions, so a state always grows and never silently repeats. */
  readonly revision: number;
}

export interface Invariant {
  readonly id: string;
  readonly rule: string;
}

/**
 * Rules that must hold after every action, in every state, for every sequence.
 * They are stated from the captain's intent (a factory never skips a gate),
 * never from the transition code.
 */
export const STATE_INVARIANTS: readonly Invariant[] = [
  {
    id: 'INV-1',
    rule: 'Every passed step comes before every pending or blocked step, and no step is passed unless every earlier step is passed.',
  },
  {
    id: 'INV-2',
    rule: 'At most one step is active, and it is the current step.',
  },
  {
    id: 'INV-3',
    rule: 'The current step is active or blocked unless every step has passed.',
  },
  {
    id: 'INV-4',
    rule: 'Ship is passed only when every earlier step is passed.',
  },
  {
    id: 'INV-5',
    rule: 'The revision is a whole number that never decreases.',
  },
  {
    id: 'INV-6',
    rule: 'The current step is the first step that has not passed, so no gate is skipped.',
  },
];

export function initialState(): FactoryState {
  const statuses = Object.fromEntries(
    FACTORY_STEPS.map((step) => [step, step === 'brief' ? 'active' : 'pending']),
  ) as Record<FactoryStep, StepStatus>;
  return { step: 'brief', statuses, revision: 0 };
}

/** Returns the invariant ids the state violates; an empty list means the state is legal. */
export function checkInvariants(state: FactoryState): string[] {
  const violations: string[] = [];
  const statuses = FACTORY_STEPS.map((step) => state.statuses[step]);

  const firstNotPassed = statuses.findIndex((status) => status !== 'passed');
  if (firstNotPassed !== -1) {
    for (let index = firstNotPassed + 1; index < statuses.length; index += 1) {
      if (statuses[index] === 'passed') violations.push('INV-1');
    }
  }

  const active = FACTORY_STEPS.filter((step) => state.statuses[step] === 'active');
  if (active.length > 1 || (active.length === 1 && active[0] !== state.step)) {
    violations.push('INV-2');
  }

  const complete = statuses.every((status) => status === 'passed');
  const current = state.statuses[state.step];
  if (!complete && current !== 'active' && current !== 'blocked') {
    violations.push('INV-3');
  }

  if (state.statuses.ship === 'passed') {
    const earlierPassed = FACTORY_STEPS.slice(0, -1).every((step) => state.statuses[step] === 'passed');
    if (!earlierPassed) violations.push('INV-4');
  }

  if (!Number.isInteger(state.revision) || state.revision < 0) {
    violations.push('INV-5');
  }

  if (!complete) {
    const currentIndex = FACTORY_STEPS.indexOf(state.step);
    const earlierPassed = FACTORY_STEPS.slice(0, currentIndex).every((step) => state.statuses[step] === 'passed');
    if (!earlierPassed) violations.push('INV-6');
  }

  return [...new Set(violations)];
}

export function isComplete(state: FactoryState): boolean {
  return FACTORY_STEPS.every((step) => state.statuses[step] === 'passed');
}

export function statesEqual(left: FactoryState, right: FactoryState): boolean {
  if (left.step !== right.step || left.revision !== right.revision) return false;
  return FACTORY_STEPS.every((step) => left.statuses[step] === right.statuses[step]);
}

/**
 * The bytes the shell writes for a state. The simulated shell writes through this
 * too, so a simulation reads exactly the file a real run would have written.
 */
export function serializeState(state: FactoryState): string {
  return `${JSON.stringify(state, null, 2)}\n`;
}

export type TransitionResult =
  | { readonly ok: true; readonly state: FactoryState }
  | { readonly ok: false; readonly reason: string };

/**
 * The only way a state changes. Rejects any action the locked spec does not allow,
 * so an agent cannot skip a gate by calling a command in the wrong order.
 */
export function transition(state: FactoryState, action: FactoryAction): TransitionResult {
  const violations = checkInvariants(state);
  if (violations.length > 0) {
    return { ok: false, reason: `current state violates ${violations.join(', ')}` };
  }

  if (action === 'restart') {
    const fresh = initialState();
    return { ok: true, state: { ...fresh, revision: state.revision + 1 } };
  }

  const current = state.statuses[state.step];
  const index = FACTORY_STEPS.indexOf(state.step);

  if (action === 'pass') {
    if (current !== 'active') {
      return { ok: false, reason: `${state.step} is ${current}; only an active step can pass` };
    }
    const statuses: Record<FactoryStep, StepStatus> = { ...state.statuses, [state.step]: 'passed' };
    const next = FACTORY_STEPS[index + 1];
    if (next !== undefined) statuses[next] = 'active';
    return { ok: true, state: { step: next ?? state.step, statuses, revision: state.revision + 1 } };
  }

  if (action === 'fail') {
    if (current !== 'active') {
      return { ok: false, reason: `${state.step} is ${current}; only an active step can fail` };
    }
    return {
      ok: true,
      state: { ...state, statuses: { ...state.statuses, [state.step]: 'blocked' }, revision: state.revision + 1 },
    };
  }

  if (current !== 'blocked') {
    return { ok: false, reason: `${state.step} is ${current}; only a blocked step can retry` };
  }
  return {
    ok: true,
    state: { ...state, statuses: { ...state.statuses, [state.step]: 'active' }, revision: state.revision + 1 },
  };
}

/** Reads a state back from saved JSON, rejecting anything that is not a legal state. */
export function parseState(value: unknown): FactoryState | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const step = record['step'];
  const revision = record['revision'];
  const statuses = record['statuses'];
  if (typeof step !== 'string' || !(FACTORY_STEPS as readonly string[]).includes(step)) return undefined;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) return undefined;
  if (typeof statuses !== 'object' || statuses === null) return undefined;
  const statusRecord = statuses as Record<string, unknown>;
  const parsed: Record<FactoryStep, StepStatus> = {} as Record<FactoryStep, StepStatus>;
  for (const factoryStep of FACTORY_STEPS) {
    const status = statusRecord[factoryStep];
    if (typeof status !== 'string' || !STEP_STATUSES.includes(status as StepStatus)) return undefined;
    parsed[factoryStep] = status as StepStatus;
  }
  const state: FactoryState = { step: step as FactoryStep, statuses: parsed, revision };
  return checkInvariants(state).length === 0 ? state : undefined;
}
