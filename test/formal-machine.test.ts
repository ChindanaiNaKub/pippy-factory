import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FACTORY_ACTIONS,
  FACTORY_STEPS,
  checkInvariants,
  initialState,
  transition,
  type FactoryAction,
  type FactoryState,
} from '../src/core/index.js';

/**
 * Rule: after every action sequence, a factory state never skips a gate -
 * every invariant holds, only the actions the spec allows are accepted,
 * and no passed step becomes unpassed except by an explicit restart.
 *
 * Method: bounded check. Every action sequence up to length 6 is replayed on
 * the real state machine, with the expected accept/reject answer worked out
 * from the rule above, not from the transition code.
 */
const ACTIONS = FACTORY_ACTIONS;
const BOUND = 6;
const EXPECTED_SEQUENCES = Array.from({ length: BOUND + 1 }, (_unused, index) => ACTIONS.length ** index).reduce(
  (total, count) => total + count,
  0,
);

function* sequences(maxLength: number): Generator<readonly FactoryAction[]> {
  for (let length = 0; length <= maxLength; length += 1) {
    if (length === 0) {
      yield [];
      continue;
    }
    const indexes = new Array<number>(length).fill(0);
    for (;;) {
      yield indexes.map((index) => ACTIONS[index] as FactoryAction);
      let position = length - 1;
      while (position >= 0 && indexes[position] === ACTIONS.length - 1) {
        indexes[position] = 0;
        position -= 1;
      }
      if (position < 0) break;
      indexes[position] = (indexes[position] as number) + 1;
    }
  }
}

function expectedAccept(state: FactoryState, action: FactoryAction): boolean {
  if (action === 'restart') return true;
  const current = state.statuses[state.step];
  if (action === 'pass' || action === 'fail') return current === 'active';
  return current === 'blocked';
}

describe('formal: state never skips a gate', () => {
  it(`holds for every action sequence up to length ${BOUND} (${EXPECTED_SEQUENCES} sequences)`, () => {
    let sequencesRun = 0;
    let accepted = 0;
    let rejected = 0;

    for (const sequence of sequences(BOUND)) {
      sequencesRun += 1;
      let state = initialState();

      for (const action of sequence) {
        const before = state;
        const result = transition(before, action);
        assert.equal(
          result.ok,
          expectedAccept(before, action),
          `sequence ${sequence.join(',') || '(empty)'} at ${action} should ${expectedAccept(before, action) ? 'be accepted' : 'be rejected'}`,
        );

        if (!result.ok) {
          rejected += 1;
          assert.equal(JSON.stringify(state), JSON.stringify(before), 'a rejected action must not change the state');
          continue;
        }

        accepted += 1;
        const after = result.state;
        assert.deepEqual(checkInvariants(after), [], `invariants broke after ${sequence.join(',')}`);
        assert.equal(after.revision, before.revision + 1, 'an accepted action bumps the revision once');

        for (const step of FACTORY_STEPS) {
          if (action !== 'restart' && before.statuses[step] === 'passed') {
            assert.equal(after.statuses[step], 'passed', `passed step ${step} regressed without a restart`);
          }
          if (before.statuses[step] === 'pending' && action !== 'restart') {
            assert.notEqual(after.statuses[step], 'passed', `pending step ${step} jumped straight to passed`);
          }
        }
        state = after;
      }
    }

    assert.equal(sequencesRun, EXPECTED_SEQUENCES);
    assert.ok(accepted > 0, 'at least one sequence is accepted');
    assert.ok(rejected > 0, 'at least one sequence is rejected');
  });
});
