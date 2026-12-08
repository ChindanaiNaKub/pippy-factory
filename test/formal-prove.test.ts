import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import fc from 'fast-check';
import { checkRecordedTrace } from '../src/cli/prove.js';
import {
  FACTORY_ACTIONS,
  PROOF_RULES,
  RULES,
  FACTORY_STEPS,
  STATE_INVARIANTS,
  checkInvariants,
  emptyShell,
  initialState,
  persist,
  recover,
  ruleMatchesMove,
  serializeState,
  statesEqual,
  simulate,
  transition,
  type FactoryAction,
  type FactoryState,
  type StepStatus,
} from '../src/core/index.js';
import { runFacts } from './helpers/simulation.js';
import { sampleSpec } from './helpers/spec.js';

/**
 * Rule 1 (from the captain's words "tests sample behavior. invariants rule it
 * out" and PIF-3 part 3): for every state the factory can reach and every action,
 * the engine accepts exactly the moves the locked spec allows, and every spec
 * rule is exercised somewhere.
 *
 * Method: bounded check. The factory's answer depends on the step and its
 * statuses, never on the revision, so walking every reachable state and every
 * action is the whole domain, not a sample. The expected answer is worked out
 * from the rule above - a step passes or fails only while active, retries only
 * while blocked, and a restart applies whatever the state.
 */
const SEED = 20261208;

const ACCEPTED: Record<StepStatus, readonly FactoryAction[]> = {
  active: ['pass', 'fail', 'restart'],
  blocked: ['retry', 'restart'],
  pending: ['restart'],
  passed: ['restart'],
};

function reachableStates(): FactoryState[] {
  const start = initialState();
  const key = (state: FactoryState): string => `${state.step}|${FACTORY_STEPS.map((step) => state.statuses[step]).join(',')}`;
  const seen = new Map<string, FactoryState>([[key(start), start]]);
  const queue: FactoryState[] = [start];
  while (queue.length > 0) {
    const state = queue.shift() as FactoryState;
    for (const action of FACTORY_ACTIONS) {
      const result = transition(state, action);
      if (!result.ok) continue;
      if (!seen.has(key(result.state))) {
        seen.set(key(result.state), result.state);
        queue.push(result.state);
      }
    }
  }
  return [...seen.values()];
}

describe('the prover names its rules once', () => {
  it('gives every prover rule a blocking definition in the one rule table', () => {
    for (const rule of PROOF_RULES) {
      const definition = RULES.find((candidate) => candidate.id === rule);
      assert.ok(definition !== undefined, `${rule} is missing from RULES`);
      assert.equal(definition.severity, 'block', `${rule} must block`);
    }
    assert.equal(PROOF_RULES.length, 5);
  });
});

describe('formal: the engine accepts exactly what the spec allows', () => {
  const spec = sampleSpec();
  const states = reachableStates();

  it('holds for every reachable state and every action', () => {
    let accepted = 0;
    let rejected = 0;
    const usedRules = new Set<string>();

    for (const state of states) {
      const status = state.statuses[state.step];
      for (const action of FACTORY_ACTIONS) {
        const result = transition(state, action);
        assert.equal(
          result.ok,
          ACCEPTED[status].includes(action),
          `${action} from ${status} at ${state.step} should ${ACCEPTED[status].includes(action) ? 'be accepted' : 'be rejected'}`,
        );
        if (!result.ok) {
          rejected += 1;
          continue;
        }
        accepted += 1;
        const move = { revision: result.state.revision, step: state.step, from: status, action, to: result.state.statuses[state.step], active: result.state.step };
        const rule = spec.transitions.find((candidate) => ruleMatchesMove(candidate, move));
        assert.ok(rule !== undefined, `${action} from ${status} is not a move the spec allows`);
        usedRules.add(`${rule.from}:${rule.action}:${rule.to}`);
        assert.deepEqual(checkInvariants(result.state), [], `${action} from ${status} left an illegal state`);
      }
    }

    assert.ok(accepted > 0 && rejected > 0, 'the walk saw both answers');
    assert.deepEqual(
      [...usedRules].sort(),
      spec.transitions.map((rule) => `${rule.from}:${rule.action}:${rule.to}`).sort(),
      'every spec rule is one the engine really takes',
    );
    assert.equal(states.length, 11, 'the complete reachable state set');
    assert.equal(STATE_INVARIANTS.length, 6);
  });
});

/**
 * Rule 2 (from PIF-3 part 3 "reporting one reproducible failing seed"): the same
 * seed and plan always produce the same run, and a reported seed names exactly
 * one sequence, so a failure replays.
 *
 * Method: property test over seeds and plan sizes - the cases are values rather
 * than a closed set, and replay is what makes a seed worth printing.
 */
describe('formal: a seed always replays the same run', () => {
  it('holds for every generated seed and plan', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 12 }), fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 12 }), (seed, runs, steps) => {
        const spec = sampleSpec();
        const plan = { seed, runs, steps };
        const first = simulate(spec, plan);
        const again = simulate(spec, plan);
        assert.deepEqual(again, first);
        assert.equal(first.runSeeds[0], seed);
        assert.equal(first.verdict, 'pass');
      }),
      { seed: SEED, numRuns: 60 },
    );
  });

  it('runs another sequence for another seed', () => {
    const spec = sampleSpec();
    const runs = ['alpha', 'beta', 'gamma'].map((seed) => simulate(spec, { seed, runs: 2, steps: 40 }));
    const shapes = new Set(runs.map(runFacts));
    assert.equal(shapes.size, runs.length, 'each seed must reach the generator');
  });
});

/**
 * Rule 4 (from a review of this change: the saved state is only worth as much as
 * the record of how it was reached): a state the factory saved is accepted only
 * when a recorded trace reaches it, so deleting the trace never opens a gate. A
 * fresh project with neither file stays usable.
 *
 * Method: bounded check over every reachable state, written to a throwaway
 * project with no trace file.
 */
describe('formal: a saved state is accepted only with a trace that reaches it', () => {
  const root = mkdtempSync(join(tmpdir(), 'pippy-trace-'));
  after(() => rmSync(root, { recursive: true, force: true }));

  it('holds for every reachable state', () => {
    const spec = sampleSpec();
    mkdirSync(join(root, '.pippy'), { recursive: true });
    for (const state of reachableStates()) {
      writeFileSync(join(root, '.pippy', 'state.json'), serializeState(state));
      const violations = checkRecordedTrace(root, spec);
      if (statesEqual(state, initialState())) {
        assert.deepEqual(violations, [], 'the first state needs no history');
        continue;
      }
      assert.equal(violations.length, 1, `a state at revision ${state.revision} passed without a trace`);
      assert.equal(violations[0]?.rule, 'proof/trace');
    }
  });
});

/**
 * Rule 3 (from the captain's words "reading gives back what was written", as the
 * factory depends on it): a state the shell wrote is the state a fresh process
 * reads, and a write cut short before its rename leaves the file it replaced.
 *
 * Method: bounded check over every reachable state, the whole domain of the
 * question, each written through the simulated shell.
 */
describe('formal: the saved state reads back as what was written', () => {
  it('holds for every reachable state', () => {
    for (const state of reachableStates()) {
      const written = persist(emptyShell, state);
      assert.deepEqual(recover(written), state);

      const cutShort = persist(persist(emptyShell, state), initialState(), 'before-rename');
      assert.deepEqual(recover(cutShort), state, 'a cut-short write keeps the file it replaced');
    }
  });
});
