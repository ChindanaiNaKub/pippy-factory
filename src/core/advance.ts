import { transition, type FactoryAction, type FactoryState } from './state.js';

/**
 * What the shell learned about a project before a move is attempted. The trace
 * is cheap and always read; the proof and the person's intent answer are
 * expensive or slow, so they are only consulted for the actions that need them.
 */
export interface AdvanceGates {
  /** The recorded trace reaches the saved state, or the project is fresh. */
  readonly traceClear: boolean;
  /** No stopping finding stands in the scan; advisory findings never refuse the move. */
  readonly scanClear: boolean;
  readonly proofClear: boolean;
  readonly intentClear: boolean;
}

export type AdvanceDecision =
  | { readonly ok: true; readonly state: FactoryState }
  | { readonly ok: false; readonly gate: 'trace' | 'scan' | 'proof' | 'intent' | 'engine'; readonly reason: string };

/** A gate read only when the action would otherwise move past it. */
export function advanceNeedsProof(state: FactoryState, action: FactoryAction): boolean {
  return action === 'pass' && (state.step === 'prove' || state.step === 'ship');
}

/** Every pass claims the change is guarded, so every pass needs a scan with no stopping finding. */
export function advanceNeedsScan(action: FactoryAction): boolean {
  return action === 'pass';
}

export function advanceNeedsIntent(state: FactoryState, action: FactoryAction): boolean {
  return action === 'pass' && state.step === 'ship';
}

/**
 * The one place a move is allowed or refused, whichever surface asks: the CLI,
 * a hook, or an MCP tool. Gates are checked before the engine so the reason
 * names the thing to fix, and the engine still decides what the locked spec
 * permits. A restart is the way out of a broken trace, so the trace gate never
 * blocks it.
 */
export function decideAdvance(state: FactoryState, action: FactoryAction, gates: AdvanceGates): AdvanceDecision {
  if (action !== 'restart' && !gates.traceClear) {
    return {
      ok: false,
      gate: 'trace',
      reason: 'the recorded trace does not reach the saved state, so the step stays put',
    };
  }
  if (advanceNeedsScan(action) && !gates.scanClear) {
    return { ok: false, gate: 'scan', reason: 'a finding the stopping policy names stands in the scan' };
  }
  if (advanceNeedsProof(state, action) && !gates.proofClear) {
    return { ok: false, gate: 'proof', reason: 'prove did not pass, so the step stays put' };
  }
  if (advanceNeedsIntent(state, action) && !gates.intentClear) {
    return { ok: false, gate: 'intent', reason: 'ship needs the intent check' };
  }

  const moved = transition(state, action);
  return moved.ok ? { ok: true, state: moved.state } : { ok: false, gate: 'engine', reason: moved.reason };
}
