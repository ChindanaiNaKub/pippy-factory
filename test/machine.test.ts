import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FACTORY_STEPS,
  checkInvariants,
  initialState,
  isComplete,
  parseState,
  transition,
  type FactoryState,
} from '../src/core/index.js';

function passAll(): FactoryState {
  let state = initialState();
  for (const _step of FACTORY_STEPS) {
    const result = transition(state, 'pass');
    if (!result.ok) throw new Error(result.reason);
    state = result.state;
  }
  return state;
}

describe('factory state machine', () => {
  it('starts with Brief active and every invariant holding', () => {
    const state = initialState();
    assert.equal(state.step, 'brief');
    assert.equal(state.statuses.brief, 'active');
    assert.deepEqual(checkInvariants(state), []);
  });

  it('walks Brief to Ship in order and completes', () => {
    const state = passAll();
    assert.equal(isComplete(state), true);
    assert.deepEqual(checkInvariants(state), []);
    assert.equal(state.revision, FACTORY_STEPS.length);
    for (const step of FACTORY_STEPS) assert.equal(state.statuses[step], 'passed');
  });

  it('rejects passing a step that is not active', () => {
    const state = passAll();
    const result = transition(state, 'pass');
    assert.equal(result.ok, false);
  });

  it('blocks an active step and only retries a blocked one', () => {
    const blocked = transition(initialState(), 'fail');
    assert.equal(blocked.ok, true);
    if (!blocked.ok) return;
    assert.equal(blocked.state.statuses.brief, 'blocked');
    assert.equal(transition(blocked.state, 'pass').ok, false);
    const retried = transition(blocked.state, 'retry');
    assert.equal(retried.ok, true);
    if (retried.ok) assert.equal(retried.state.statuses.brief, 'active');
  });

  it('restarts to the first step and keeps the revision growing', () => {
    const advanced = passAll();
    const restarted = transition(advanced, 'restart');
    assert.equal(restarted.ok, true);
    if (!restarted.ok) return;
    assert.deepEqual(restarted.state.statuses, initialState().statuses);
    assert.equal(restarted.state.revision, advanced.revision + 1);
  });

  it('refuses a saved state that skips a gate', () => {
    const skipped = {
      step: 'ship',
      statuses: { brief: 'pending', build: 'pending', clean: 'pending', prove: 'pending', ship: 'active' },
      revision: 0,
    };
    assert.equal(parseState(skipped), undefined);
    assert.deepEqual(checkInvariants(skipped as FactoryState), ['INV-6']);
  });

  it('reads back a legal state unchanged', () => {
    const state = passAll();
    assert.deepEqual(parseState(JSON.parse(JSON.stringify(state))), state);
  });
});
