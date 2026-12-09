import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FACTORY_ACTIONS,
  advanceNeedsIntent,
  advanceNeedsProof,
  checkInvariants,
  decideAdvance,
  initialState,
  transition,
  type AdvanceGates,
  type FactoryAction,
  type FactoryState,
} from '../src/core/index.js';
import { sampleSpec } from './helpers/spec.js';

/**
 * Intent, from the captain's words ("verify and validate systems like know that
 * the ai code is match what our intention want", "learn to state what must
 * always be true about a system, then build so it can't be violated") and the
 * plan's rule "an agent cannot skip a gate": no surface, MCP included, can move
 * the factory to a state the locked spec forbids or past a gate it has not cleared.
 *
 * This is a bounded check: it walks every state the engine can reach from the
 * initial state and tries every action with every combination of gate results,
 * so it covers the whole reachable space rather than a sample of it.
 */
const spec = sampleSpec();
const states = reachableStates();

describe('formal: the factory never moves past a closed gate', () => {
  it('walks a finite reachable space and every state in it is legal', () => {
    assert.ok(states.length > 5, `reachable states: ${states.length}`);
    for (const state of states) assert.deepEqual(checkInvariants(state), [], `state ${show(state)} breaks an invariant`);
  });

  it('accepts only moves the locked spec lists, from every reachable state', () => {
    let accepted = 0;
    for (const state of states) {
      for (const action of FACTORY_ACTIONS) {
        for (const gates of gateCombinations()) {
          const decision = decideAdvance(state, action, gates);
          if (!decision.ok) continue;
          accepted += 1;
          assert.deepEqual(checkInvariants(decision.state), [], `accepted move breaks an invariant: ${show(state)} ${action}`);
          assert.equal(decision.state.revision, state.revision + 1, 'an accepted move advances the revision by one');
          // The locked spec states a move as a status going to a status, so the walk
          // compares the step's status before and after rather than the step name.
          const from = String(state.statuses[state.step]);
          const to = String(decision.state.statuses[state.step]);
          const allowed = spec.transitions.some(
            (rule) =>
              rule.action === action &&
              (action === 'restart' ? rule.to === 'reset' : String(rule.from) === from && String(rule.to) === to),
          );
          assert.ok(allowed, `spec does not list ${state.step}:${action} from ${from} to ${to}`);
        }
      }
    }
    assert.ok(accepted > 0, 'the walk found moves to allow');
  });

  it('refuses every move the engine refuses, and never invents a refusal', () => {
    for (const state of states) {
      for (const action of FACTORY_ACTIONS) {
        const open = decideAdvance(state, action, openGates());
        const engine = transition(state, action);
        assert.equal(open.ok, engine.ok, `with every gate open, ${show(state)} ${action} should follow the engine`);
      }
    }
  });

  it('refuses a proof-gated pass until the proof is clear', () => {
    for (const state of states) {
      for (const action of FACTORY_ACTIONS) {
        const gates = { ...openGates(), proofClear: false };
        const decision = decideAdvance(state, action, gates);
        if (advanceNeedsProof(state, action)) {
          assert.equal(decision.ok, false, `${state.step} pass without a proof was allowed`);
        } else {
          assert.equal(decision.ok, transition(state, action).ok, `${state.step} ${action} should not read the proof`);
        }
      }
    }
  });

  it('refuses a ship pass until a person confirmed the intent', () => {
    for (const state of states) {
      const gates: AdvanceGates = { ...openGates(), intentClear: false };
      const decision = decideAdvance(state, 'pass', gates);
      if (advanceNeedsIntent(state, 'pass')) assert.equal(decision.ok, false, 'ship passed without an intent answer');
      else assert.equal(decision.ok, transition(state, 'pass').ok);
    }
  });

  it('refuses every move but restart when the recorded trace does not reach the state', () => {
    for (const state of states) {
      for (const action of FACTORY_ACTIONS) {
        const decision = decideAdvance(state, action, { ...openGates(), traceClear: false });
        if (action === 'restart') assert.equal(decision.ok, transition(state, action).ok, 'restart is the way out');
        else assert.equal(decision.ok, false, `${show(state)} ${action} moved on an untrusted trace`);
      }
    }
  });
});

function openGates(): AdvanceGates {
  return { traceClear: true, scanClear: true, proofClear: true, intentClear: true };
}

/** All sixteen combinations, because a gate the code reads wrongly would show up as an allowed move. */
function gateCombinations(): AdvanceGates[] {
  const combinations: AdvanceGates[] = [];
  for (const traceClear of [true, false]) {
    for (const scanClear of [true, false]) {
      for (const proofClear of [true, false]) {
        for (const intentClear of [true, false]) combinations.push({ traceClear, scanClear, proofClear, intentClear });
      }
    }
  }
  return combinations;
}

/**
 * Breadth-first over every action. The walk is keyed by the five statuses and the
 * current step, not by the revision, because a restart adds a revision forever and
 * a keyed-by-revision walk would never end. The revision rule is checked per move.
 */
function reachableStates(): FactoryState[] {
  const seen = new Map<string, FactoryState>();
  const queue: FactoryState[] = [initialState()];
  while (queue.length > 0) {
    const state = queue.shift();
    if (state === undefined) break;
    const key = keyOf(state);
    if (seen.has(key)) continue;
    seen.set(key, state);
    for (const action of FACTORY_ACTIONS as readonly FactoryAction[]) {
      const moved = transition(state, action);
      if (moved.ok && !seen.has(keyOf(moved.state))) queue.push(moved.state);
    }
  }
  return [...seen.values()];
}

function keyOf(state: FactoryState): string {
  return `${state.step}:${Object.values(state.statuses).join('')}`;
}

function show(state: FactoryState): string {
  return `${keyOf(state)}@${state.revision}`;
}
